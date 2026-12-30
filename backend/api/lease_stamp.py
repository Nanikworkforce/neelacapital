"""
Label-based PDF stamping for signed leases.

Finds real signature / date / initials blanks on the branded lease PDF
(by line text) instead of relying on hardcoded page-1 coordinates.
"""
from __future__ import annotations

import base64
import logging
import re
from io import BytesIO
from typing import Any

import fitz

logger = logging.getLogger(__name__)

# UI-only acknowledgements — never paint onto the lease body.
_NON_STAMP_FIELD_IDS = frozenset({
    'agree_terms',
    'agree_rules',
})

# field_id → how to locate blanks on the PDF
# occurrence: which matching line (0-based) when several pages share the label
# blank_index: which underscore run on that line (0 = signature, 1 = date on same line)
_LABEL_TARGETS: dict[str, dict[str, Any]] = {
    'landlord_signature': {
        'line_contains': "Landlord's Signature:",
        'blank_index': 0,
        'kind': 'signature',
        'all_occurrences': True,
    },
    'landlord_signature_date': {
        'line_contains': "Landlord's Signature:",
        'blank_index': 1,
        'kind': 'text',
        'all_occurrences': True,
    },
    'landlord_print_name': {
        'line_contains': 'Print Name:',
        'blank_index': 0,
        'kind': 'text',
        # First Print Name under landlord block (page 12)
        'occurrence': 0,
        'all_occurrences': False,
    },
    'tenant_signature': {
        'line_contains': "Tenant's Signature:",
        'blank_index': 0,
        'kind': 'signature',
        'all_occurrences': True,
    },
    'tenant_signature_date': {
        'line_contains': "Tenant's Signature:",
        'blank_index': 1,
        'kind': 'text',
        'all_occurrences': True,
    },
    'tenant_print_name': {
        'line_contains': 'Print Name:',
        'blank_index': 0,
        'kind': 'text',
        # Second Print Name on execution page (under tenant signature)
        'occurrence': 1,
        'all_occurrences': False,
    },
    'occupant_signature': {
        'line_contains': "Occupant's Signature",
        'blank_index': 0,
        'kind': 'signature',
        'all_occurrences': True,
    },
    'occupant_signature_date': {
        'line_contains': "Occupant's Signature",
        'blank_index': 1,
        'kind': 'text',
        'all_occurrences': True,
    },
    'occupant_print_name': {
        'line_contains': 'Print Name:',
        'blank_index': 0,
        'kind': 'text',
        # Third Print Name on execution page (under occupant signature)
        'occurrence': 2,
        'all_occurrences': False,
    },
    'tenant_initials': {
        'line_contains': 'Initials:',
        'blank_index': 0,
        # Landlord blank is prefilled (NCI), so take the first blank after "Tenant"
        'run_after': 'Tenant',
        'kind': 'text',
        'all_occurrences': True,
        'prefer_contains': 'Tenant',
    },
    'landlord_initials': {
        'line_contains': 'Initials:',
        'blank_index': 0,
        'kind': 'text',
        'all_occurrences': True,
        'prefer_contains': 'Landlord',
    },
}

# Additional blanks for the same field (lead-paint disclosure, wrapped initials lines)
_EXTRA_LABEL_TARGETS: dict[str, list[dict[str, Any]]] = {
    'tenant_initials': [
        {'line_contains': 'Lessee received copies', 'blank_index': 0, 'all_occurrences': True},
        {'line_contains': 'Lessee received the pamphlet', 'blank_index': 0, 'all_occurrences': True},
        # "Tenant ______" left on its own line (p16, or p14 after the NCI prefill reflow)
        {'line_contains': 'Tenant ___', 'run_after': 'Tenant', 'blank_index': 0, 'all_occurrences': True},
    ],
    'landlord_initials': [
        {'line_contains': 'Agent has informed the lessor', 'blank_index': 0, 'all_occurrences': True},
        # p16: "Initials:" / "Landlord ______" / "Tenant ______" on separate lines
        {'line_startswith': 'Landlord ___', 'blank_index': 0, 'all_occurrences': True},
    ],
}


def _line_chars(line: dict) -> list[dict]:
    chars: list[dict] = []
    for sp in line.get('spans', []):
        chars.extend(sp.get('chars') or [])
    return chars


def _line_text(chars: list[dict]) -> str:
    return ''.join(c.get('c', '') for c in chars)


def _underscore_runs(chars: list[dict]) -> list[tuple[int, int]]:
    runs: list[tuple[int, int]] = []
    i = 0
    n = len(chars)
    while i < n:
        if chars[i].get('c') == '_':
            j = i
            while j < n and chars[j].get('c') == '_':
                j += 1
            if j - i >= 3:
                runs.append((i, j))
            i = j
        else:
            i += 1
    return runs


def _bbox_for_range(chars: list[dict], start: int, end: int) -> fitz.Rect:
    xs0, ys0, xs1, ys1 = [], [], [], []
    for c in chars[start:end]:
        b = c.get('bbox')
        if not b:
            continue
        xs0.append(b[0])
        ys0.append(b[1])
        xs1.append(b[2])
        ys1.append(b[3])
    if not xs0:
        return fitz.Rect(0, 0, 0, 0)
    return fitz.Rect(min(xs0), min(ys0), max(xs1), max(ys1))


def _expand_for_signature(rect: fitz.Rect) -> fitz.Rect:
    """
    Underscore runs are ~11pt tall; grow a signature band upward from the line.
    ~20pt fits ink without covering the Print Name row (~22pt spacing).
    """
    if rect.is_empty:
        return rect
    height = min(20.0, max(16.0, rect.height * 1.8))
    return fitz.Rect(rect.x0, max(0.0, rect.y1 - height), rect.x1, rect.y1 + 0.8)


def _expand_for_text(rect: fitz.Rect) -> fitz.Rect:
    if rect.is_empty:
        return rect
    return fitz.Rect(rect.x0 - 0.5, rect.y0 - 2.0, rect.x1 + 0.5, rect.y1 + 2.0)


def _iter_label_targets(
    doc: fitz.Document, target: dict[str, Any]
) -> list[tuple[int, fitz.Rect]]:
    needle = target.get('line_contains') or ''
    prefix = target.get('line_startswith')
    blank_index = int(target.get('blank_index', 0))
    all_occ = bool(target.get('all_occurrences'))
    occurrence = int(target.get('occurrence', 0))
    prefer = (target.get('prefer_contains') or '').strip()
    results: list[tuple[int, fitz.Rect]] = []
    match_i = 0

    for page_index, page in enumerate(doc):
        raw = page.get_text('rawdict')
        for block in raw.get('blocks', []):
            if block.get('type') != 0:
                continue
            for line in block.get('lines', []):
                chars = _line_chars(line)
                if not chars:
                    continue
                text = _line_text(chars)
                text_norm = text.replace('\xa0', ' ')
                if needle and needle not in text_norm:
                    continue
                if prefix and not text_norm.strip().startswith(prefix):
                    continue
                if prefer and prefer not in text_norm:
                    continue
                runs = _underscore_runs(chars)
                run_after = target.get('run_after')
                if run_after:
                    anchor = text.find(run_after)
                    runs = [r for r in runs if anchor >= 0 and r[0] > anchor]
                if not runs:
                    continue
                if blank_index >= len(runs):
                    continue
                if not all_occ:
                    if match_i != occurrence:
                        match_i += 1
                        continue
                    rect = _bbox_for_range(chars, runs[blank_index][0], runs[blank_index][1])
                    if not rect.is_empty:
                        results.append((page_index, rect))
                    return results
                rect = _bbox_for_range(chars, runs[blank_index][0], runs[blank_index][1])
                if not rect.is_empty:
                    results.append((page_index, rect))
                match_i += 1
    return results


def _whiteout(page: fitz.Page, rect: fitz.Rect) -> None:
    pad = fitz.Rect(rect.x0 - 0.4, rect.y0 - 0.4, rect.x1 + 0.4, rect.y1 + 0.4)
    page.draw_rect(pad, color=(1, 1, 1), fill=(1, 1, 1), width=0)


def _stamp_text(page: fitz.Page, rect: fitz.Rect, text: str) -> bool:
    text = (text or '').strip()
    if not text or rect.is_empty:
        return False
    _whiteout(page, _expand_for_text(rect))
    size = min(10.5, max(8.0, rect.height * 0.9))
    # Baseline sits on the underscore row
    page.insert_text(
        fitz.Point(rect.x0 + 0.5, rect.y1 - 0.8),
        text[:64],
        fontsize=size,
        fontname='helv',
        color=(0, 0, 0),
    )
    return True


def _stamp_signature(page: fitz.Page, rect: fitz.Rect, data_url: str) -> bool:
    if not isinstance(data_url, str) or not data_url.startswith('data:image'):
        return False
    try:
        payload = data_url.split(',', 1)[1]
        image_bytes = base64.b64decode(payload)
    except Exception as e:
        logger.warning('Bad signature data URL: %s', e)
        return False
    if not image_bytes:
        return False
    image_bytes, aspect = _crop_signature(image_bytes)
    band = _expand_for_signature(rect)
    # Signature pads leave wide transparent margins; after cropping to the ink,
    # size it to the band and sit it at the start of the line (line stays visible).
    height = band.height + 4.0
    width = min(rect.width, height * aspect) if aspect else rect.width
    if aspect and width < height * aspect:
        height = width / aspect
    box = fitz.Rect(rect.x0 + 2.0, rect.y1 - height + 2.0, rect.x0 + 2.0 + width, rect.y1 + 2.0)
    try:
        page.insert_image(box, stream=image_bytes, keep_proportion=True)
        return True
    except Exception as e:
        logger.warning('Failed to insert signature image: %s', e)
        return False


def _crop_signature(image_bytes: bytes) -> tuple[bytes, float]:
    """Trim transparent / white margins around the ink. Returns (png bytes, width/height)."""
    try:
        from io import BytesIO
        from PIL import Image, ImageChops

        img = Image.open(BytesIO(image_bytes)).convert('RGBA')
        alpha_box = img.getchannel('A').getbbox()
        white = Image.new('RGBA', img.size, (255, 255, 255, 255))
        flat = Image.alpha_composite(white, img).convert('L')
        ink_box = ImageChops.invert(flat).point(lambda v: 255 if v > 40 else 0).getbbox()
        bbox = ink_box or alpha_box
        if bbox:
            pad = 4
            bbox = (
                max(0, bbox[0] - pad), max(0, bbox[1] - pad),
                min(img.width, bbox[2] + pad), min(img.height, bbox[3] + pad),
            )
            img = img.crop(bbox)
        out = BytesIO()
        img.save(out, format='PNG')
        return out.getvalue(), (img.width / img.height if img.height else 0.0)
    except Exception as e:
        logger.warning('Could not crop signature image: %s', e)
        return image_bytes, 0.0


def _format_date(raw: Any) -> str:
    text = str(raw or '').strip()
    if not text:
        return ''
    # HTML date input → MM/DD/YYYY
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})', text)
    if m:
        return f'{m.group(2)}/{m.group(3)}/{m.group(1)}'
    return text


def _coord_fallback_rect(page: fitz.Page, field: dict) -> fitz.Rect | None:
    # Only Place-fields (or other real overlays) carry explicit geometry. Injected
    # label-guarantee stubs must not invent mid-page boxes — those land on the
    # landlord signature / Print Name band and wipe ink with "NC".
    if not all(k in field for k in ('x', 'y', 'width', 'height')):
        return None
    try:
        x = float(field['x'])
        y = float(field['y'])
        w = float(field['width'])
        h = float(field['height'])
    except (TypeError, ValueError):
        return None
    page_num = int(field.get('page', 1) or 1)
    # Ignore legacy page-1 furniture-zone coords (clearly wrong for branded lease)
    if page_num <= 1 and y >= 0.65:
        return None
    # Reject the historical stamp_and_save placeholder (page 13, y≈0.5, w≈0.3)
    if page_num >= 12 and abs(y - 0.5) < 0.03 and abs(w - 0.3) < 0.05:
        return None
    pw = page.rect.width or 612.0
    ph = page.rect.height or 792.0
    return fitz.Rect(x * pw, y * ph, (x + w) * pw, (y + h) * ph)


def _place_on_rect(page: fitz.Page, ftype: str, fid: str, raw: Any, rect: fitz.Rect) -> bool:
    if ftype == 'checkbox':
        checked = raw is True or str(raw).lower() in ('true', '1', 'yes', 'x')
        if checked:
            size = min(12.0, rect.height * 0.85)
            page.insert_text(
                fitz.Point(rect.x0 + 1, rect.y1 - 1),
                'X',
                fontsize=size,
                fontname='helv',
                color=(0, 0, 0),
            )
            return True
        return False
    if ftype == 'signature':
        return _stamp_signature(page, rect, str(raw))
    text = _format_date(raw) if 'date' in fid else str(raw).strip()
    return _stamp_text(page, rect, text)


_CANONICAL_SIGNATURE_IDS = (
    'tenant_signature',
    'landlord_signature',
    'occupant_signature',
)
_CANONICAL_TEXT_IDS = (
    'tenant_signature_date',
    'landlord_signature_date',
    'occupant_signature_date',
    'tenant_initials',
    'landlord_initials',
    'tenant_print_name',
    'landlord_print_name',
    'occupant_print_name',
)


def _field_type_for_id(fid: str, fallback: str = 'text') -> str:
    if fid in _CANONICAL_SIGNATURE_IDS or (fid.endswith('_signature') and not fid.endswith('_date')):
        return 'signature'
    if fid in _NON_STAMP_FIELD_IDS:
        return 'checkbox'
    return fallback


def _iter_label_fallback_after_label(
    doc: fitz.Document, label: str
) -> list[tuple[int, fitz.Rect]]:
    """
    When underscores were removed by fill, still stamp just to the right of the label.
    """
    results: list[tuple[int, fitz.Rect]] = []
    needle = (label or '').replace('\xa0', ' ')
    if not needle:
        return results
    for page_index, page in enumerate(doc):
        hits = page.search_for(needle)
        for hit in hits or []:
            # Signature band to the right of the label on the same baseline
            x0 = min(page.rect.width - 40.0, hit.x1 + 4.0)
            x1 = min(page.rect.width - 8.0, x0 + 220.0)
            y0 = max(0.0, hit.y0 - 6.0)
            y1 = min(page.rect.height, hit.y1 + 8.0)
            rect = fitz.Rect(x0, y0, x1, y1)
            if not rect.is_empty:
                results.append((page_index, rect))
    return results


def _iter_print_name_fallback(
    doc: fitz.Document, occurrence: int
) -> list[tuple[int, fitz.Rect]]:
    """
    Stamp to the right of the Nth 'Print Name:' label when underscores were filled away.
    occurrence 0/1/2 → landlord / tenant / occupant on the execution page.
    Rect starts just past the label so whiteout clears a prefilled N/A without
    covering 'Print Name:' itself.
    """
    hits: list[tuple[int, fitz.Rect]] = []
    for page_index, page in enumerate(doc):
        for hit in page.search_for('Print Name:') or []:
            # Match the label baseline; start just past the colon so N/A can whiteout.
            x0 = min(page.rect.width - 40.0, hit.x1 + 4.0)
            x1 = min(page.rect.width - 8.0, x0 + 220.0)
            rect = fitz.Rect(x0, hit.y0, x1, hit.y1)
            if not rect.is_empty:
                hits.append((page_index, rect))
    if 0 <= occurrence < len(hits):
        return [hits[occurrence]]
    return []


def _iter_party_initials_fallback(
    doc: fitz.Document, party: str
) -> list[tuple[int, fitz.Rect]]:
    """
    When Initials blanks were prefilled (N/A), stamp a small box after the party
    word on pages that also contain an Initials label — never the execution page.
    """
    results: list[tuple[int, fitz.Rect]] = []
    party_l = (party or '').strip().lower()
    if not party_l:
        return results
    for page_index, page in enumerate(doc):
        if not page.search_for('Initials:'):
            continue
        # Skip the main execution/signature page — initials belong on disclosure pages
        page_text = (page.get_text() or '').replace('\xa0', ' ')
        if "Landlord's Signature:" in page_text and "Tenant's Signature:" in page_text:
            continue
        for hit in page.search_for(party) or []:
            # Prefer hits that sit near an Initials label (same neighborhood)
            near_initials = any(
                abs(hit.y0 - ini.y0) < 40.0
                for ini in (page.search_for('Initials:') or [])
            )
            if not near_initials and party_l not in (
                page.get_textbox(fitz.Rect(0, hit.y0 - 8, page.rect.width, hit.y1 + 8))
                .replace('\xa0', ' ')
                .lower()
            ):
                continue
            x0 = min(page.rect.width - 36.0, hit.x1 + 4.0)
            x1 = min(page.rect.width - 8.0, x0 + 36.0)
            y0 = max(0.0, hit.y0 - 1.0)
            y1 = min(page.rect.height, hit.y1 + 2.0)
            rect = fitz.Rect(x0, y0, x1, y1)
            if not rect.is_empty:
                results.append((page_index, rect))
    return results


def stamp_signed_pdf(pdf_bytes: bytes, fields: list[dict], values: dict[str, Any]) -> bytes:
    """
    Stamp signature / date / initials onto the lease PDF.

    Label search on the branded Texas lease is authoritative. Placed-field coords
    are a fallback only. Canonical signature ids in `values` are always stamped
    even when DocumentField rows use different keys (Place fields).
    """
    if not pdf_bytes or not isinstance(fields, list):
        raise ValueError('pdf_bytes and fields required')
    values = values if isinstance(values, dict) else {}

    doc = fitz.open(stream=pdf_bytes, filetype='pdf')
    if len(doc) == 0:
        doc.close()
        raise ValueError('PDF has no pages')

    from . import nci_lease
    if nci_lease.is_nci_pdf(doc):
        try:
            nci_lease.stamp(doc, values)
            return doc.tobytes(deflate=True, garbage=3)
        finally:
            doc.close()

    out = BytesIO()
    placed_ids: set[str] = set()
    try:
        field_by_id: dict[str, dict] = {}
        work_items: list[tuple[str, str, dict | None]] = []
        seen: set[str] = set()

        for field in fields:
            if not isinstance(field, dict):
                continue
            fid = field.get('id')
            ftype = field.get('type')
            if ftype in ('date', 'initials'):
                ftype = 'text'
            if not fid or ftype not in ('checkbox', 'text', 'signature'):
                continue
            if fid in _NON_STAMP_FIELD_IDS:
                continue
            # Never skip canonical ink fields because a placer set stamp=false
            if field.get('stamp') is False and fid not in _LABEL_TARGETS:
                continue
            if values.get(fid) is None:
                continue
            field_by_id[fid] = field
            if fid not in seen:
                work_items.append((fid, ftype, field))
                seen.add(fid)

        # Always stamp canonical branded-lease blanks when values were submitted,
        # even if Place-fields metadata used different field_key ids.
        for fid in list(_LABEL_TARGETS.keys()) + list(_CANONICAL_TEXT_IDS):
            if fid in seen:
                continue
            raw = values.get(fid)
            if raw in (None, ''):
                continue
            ftype = _field_type_for_id(fid, 'text')
            work_items.append((fid, ftype, field_by_id.get(fid)))
            seen.add(fid)

        for fid, ftype, field in work_items:
            raw = values.get(fid)
            if raw in (None, ''):
                continue

            placed = False
            stamped_pages: set[int] = set()
            target = _LABEL_TARGETS.get(fid)
            if target:
                kind = target.get('kind') or ftype
                use_type = 'signature' if (kind == 'signature' or ftype == 'signature') else ftype
                for page_index, rect in _iter_label_targets(doc, target):
                    if _place_on_rect(doc[page_index], use_type, fid, raw, rect):
                        placed = True
                        stamped_pages.add(page_index)
            for extra in _EXTRA_LABEL_TARGETS.get(fid, []):
                for page_index, rect in _iter_label_targets(doc, extra):
                    if _place_on_rect(doc[page_index], 'text', fid, raw, rect):
                        placed = True
                        stamped_pages.add(page_index)

            # Label exists but underscores were wiped / wrapped — stamp beside
            # every label occurrence that still lacks ink (covers lead-disclosure
            # ACKNOWLEDGMENT page even when the execution page already stamped).
            if target and target.get('kind') == 'signature':
                label = target.get('line_contains') or ''
                for page_index, rect in _iter_label_fallback_after_label(doc, label):
                    if page_index in stamped_pages:
                        continue
                    if _place_on_rect(doc[page_index], 'signature', fid, raw, rect):
                        placed = True
                        stamped_pages.add(page_index)

            # Print Name lines often lose underscores after template fill — place
            # text clearly to the right of the label (landlord / tenant / occupant).
            if not placed and fid in (
                'landlord_print_name',
                'tenant_print_name',
                'occupant_print_name',
            ):
                occ = int((target or {}).get('occurrence', 0))
                for page_index, rect in _iter_print_name_fallback(doc, occ):
                    if _place_on_rect(doc[page_index], 'text', fid, raw, rect):
                        placed = True
                        stamped_pages.add(page_index)
                        break

            # Initials blanks may be prefilled N/A — stamp beside the party word on
            # disclosure pages only (never the execution signature block).
            if not placed and fid in ('landlord_initials', 'tenant_initials'):
                party = 'Landlord' if fid == 'landlord_initials' else 'Tenant'
                for page_index, rect in _iter_party_initials_fallback(doc, party):
                    if _place_on_rect(doc[page_index], 'text', fid, raw, rect):
                        placed = True
                        stamped_pages.add(page_index)

            if not placed and field:
                page_index = max(0, int(field.get('page', 1)) - 1)
                if page_index < len(doc):
                    page = doc[page_index]
                    rect = _coord_fallback_rect(page, field)
                    if rect is not None and not rect.is_empty:
                        if _place_on_rect(page, ftype, fid, raw, rect):
                            placed = True

            if placed:
                placed_ids.add(fid)
            else:
                logger.warning('Skipping stamp for %s — no label match and no safe coords', fid)

        missing_sigs = [
            sid for sid in _CANONICAL_SIGNATURE_IDS
            if isinstance(values.get(sid), str)
            and str(values.get(sid)).startswith('data:image')
            and sid not in placed_ids
        ]
        if missing_sigs:
            raise ValueError(
                'Could not place signature ink on the lease PDF for: '
                + ', '.join(missing_sigs)
            )

        has_widgets = any(bool(list(page.widgets() or [])) for page in doc)
        if has_widgets and hasattr(doc, 'bake'):
            doc.bake(annots=True, widgets=True)

        doc.save(out, deflate=True, garbage=3)
        out.seek(0)
        result = out.read()
    finally:
        try:
            doc.close()
        except Exception:
            pass
    return result
