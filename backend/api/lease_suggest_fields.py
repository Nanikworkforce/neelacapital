"""
Suggest signature / date / initials placements on an uploaded lease PDF.

Primary: label + underscore search (same logic as lease stamping).
Secondary: Gemini vision on the last pages when labels are missing (third-party PDFs).
Staff still review/adjust in Place fields before Send Lease.
"""
from __future__ import annotations

import base64
import json
import logging
import re
from typing import Any

import fitz

from .lease_extract_ai import _gemini_key, _gemini_model, ai_enabled
from .lease_stamp import (
    _LABEL_TARGETS,
    _expand_for_signature,
    _expand_for_text,
    _iter_label_targets,
)

logger = logging.getLogger(__name__)

_JSON_ARRAY_RE = re.compile(r'\[[\s\S]*\]')

# Keys the Place fields UI expects (one box each — unique field_key per version).
_SUGGEST_META: dict[str, dict[str, Any]] = {
    'tenant_signature': {
        'field_type': 'signature',
        'signer_role': 'tenant',
        'label': 'Tenant Signature',
        'stamp': True,
    },
    'tenant_signature_date': {
        'field_type': 'date',
        'signer_role': 'tenant',
        'label': 'Tenant Date',
        'stamp': True,
    },
    'occupant_signature': {
        'field_type': 'signature',
        'signer_role': 'occupant',
        'label': 'Occupant Signature',
        'stamp': True,
    },
    'occupant_signature_date': {
        'field_type': 'date',
        'signer_role': 'occupant',
        'label': 'Occupant Date',
        'stamp': True,
    },
    'landlord_signature': {
        'field_type': 'signature',
        'signer_role': 'landlord',
        'label': 'Landlord Signature',
        'stamp': True,
    },
    'landlord_signature_date': {
        'field_type': 'date',
        'signer_role': 'landlord',
        'label': 'Landlord Date',
        'stamp': True,
    },
    'tenant_initials': {
        'field_type': 'initials',
        'signer_role': 'tenant',
        'label': 'Tenant Initials',
        'stamp': True,
    },
}

_GEMINI_BOX_HINT = """
Return ONLY a JSON array of signature-area boxes found on these lease page images.
Each item:
{
  "field_key": "tenant_signature" | "tenant_signature_date" | "occupant_signature" |
               "occupant_signature_date" | "landlord_signature" | "landlord_signature_date" |
               "tenant_initials",
  "page_number": <1-based page number matching the image labels>,
  "x": 0-1,
  "y": 0-1,
  "width": 0-1,
  "height": 0-1
}
Rules:
- Coordinates are normalized from the top-left of that page (0–1).
- Prefer blanks next to Tenant's / Landlord's / Occupant's Signature and Initials labels.
- One box per field_key maximum.
- Omit keys you cannot see. Do not invent boxes.
"""


def _rect_to_field(page: fitz.Page, page_index: int, field_key: str, rect: fitz.Rect) -> dict[str, Any] | None:
    meta = _SUGGEST_META.get(field_key)
    if not meta or rect is None or rect.is_empty:
        return None
    kind = meta['field_type']
    band = _expand_for_signature(rect) if kind == 'signature' else _expand_for_text(rect)
    pw = float(page.rect.width or 612.0)
    ph = float(page.rect.height or 792.0)
    if pw <= 0 or ph <= 0:
        return None
    x = max(0.0, min(1.0, band.x0 / pw))
    y = max(0.0, min(1.0, band.y0 / ph))
    w = max(0.02, min(1.0 - x, (band.x1 - band.x0) / pw))
    h = max(0.012, min(1.0 - y, (band.y1 - band.y0) / ph))
    # Keep signature pads usable in the placer UI
    if kind == 'signature':
        w = max(w, 0.22)
        h = max(h, 0.035)
    elif kind == 'date':
        w = max(w, 0.12)
        h = max(h, 0.018)
    elif kind == 'initials':
        w = max(w, 0.05)
        h = max(h, 0.016)
    return {
        'field_key': field_key,
        'field_type': meta['field_type'],
        'label': meta['label'],
        'page_number': page_index + 1,
        'x': round(x, 5),
        'y': round(y, 5),
        'width': round(min(w, 1.0 - x), 5),
        'height': round(min(h, 1.0 - y), 5),
        'required': True,
        'signer_role': meta['signer_role'],
        'stamp': meta['stamp'],
    }


def suggest_fields_from_labels(pdf_bytes: bytes) -> list[dict[str, Any]]:
    """Locate blanks via signature/date/initials labels + underscore runs."""
    try:
        doc = fitz.open(stream=pdf_bytes, filetype='pdf')
    except Exception as e:
        logger.warning('suggest_fields_from_labels: open failed: %s', e)
        return []

    found: dict[str, dict[str, Any]] = {}
    try:
        for field_key in _SUGGEST_META:
            target = _LABEL_TARGETS.get(field_key)
            if not target:
                continue
            hits = _iter_label_targets(doc, target)
            if not hits:
                continue
            page_index, rect = hits[0]
            page = doc[page_index]
            item = _rect_to_field(page, page_index, field_key, rect)
            if item:
                found[field_key] = item
    finally:
        try:
            doc.close()
        except Exception:
            pass
    return list(found.values())


def _page_pngs_tail_b64(pdf_bytes: bytes, max_pages: int = 3, dpi: int = 110) -> list[tuple[int, str]]:
    """Return (1-based page_number, png_b64) for the last N pages."""
    out: list[tuple[int, str]] = []
    try:
        doc = fitz.open(stream=pdf_bytes, filetype='pdf')
    except Exception:
        return out
    try:
        n = doc.page_count
        if n <= 0:
            return out
        start = max(0, n - max_pages)
        zoom = dpi / 72.0
        mat = fitz.Matrix(zoom, zoom)
        for i in range(start, n):
            pix = doc[i].get_pixmap(matrix=mat, alpha=False)
            out.append((i + 1, base64.b64encode(pix.tobytes('png')).decode('ascii')))
    finally:
        try:
            doc.close()
        except Exception:
            pass
    return out


def _parse_json_array(text: str) -> list[Any]:
    raw = (text or '').strip()
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except Exception:
        m = _JSON_ARRAY_RE.search(raw)
        if not m:
            return []
        try:
            data = json.loads(m.group(0))
            return data if isinstance(data, list) else []
        except Exception:
            return []


def _sanitize_ai_boxes(items: list[Any], valid_pages: set[int]) -> list[dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        key = str(item.get('field_key') or '').strip()
        meta = _SUGGEST_META.get(key)
        if not meta:
            continue
        try:
            page = int(item.get('page_number') or item.get('page') or 0)
            x = float(item.get('x', -1))
            y = float(item.get('y', -1))
            w = float(item.get('width', 0))
            h = float(item.get('height', 0))
        except (TypeError, ValueError):
            continue
        if page not in valid_pages:
            continue
        if not (0 <= x < 1 and 0 <= y < 1 and 0.01 <= w <= 1 and 0.008 <= h <= 1):
            continue
        if x + w > 1.05 or y + h > 1.05:
            continue
        out[key] = {
            'field_key': key,
            'field_type': meta['field_type'],
            'label': meta['label'],
            'page_number': page,
            'x': round(max(0.0, min(x, 0.98)), 5),
            'y': round(max(0.0, min(y, 0.98)), 5),
            'width': round(min(w, 1.0 - x), 5),
            'height': round(min(h, 1.0 - y), 5),
            'required': True,
            'signer_role': meta['signer_role'],
            'stamp': meta['stamp'],
        }
    return list(out.values())


def suggest_fields_from_gemini(pdf_bytes: bytes) -> list[dict[str, Any]]:
    """Vision fallback: ask Gemini for signature boxes on the last pages."""
    if not ai_enabled() or not _gemini_key():
        return []

    pages = _page_pngs_tail_b64(pdf_bytes, max_pages=3)
    if not pages:
        return []

    import requests

    model = _gemini_model()
    url = (
        f'https://generativelanguage.googleapis.com/v1beta/models/'
        f'{model}:generateContent?key={_gemini_key()}'
    )
    parts: list[dict[str, Any]] = [
        {
            'text': (
                'Find signature, date, and initials blanks on these residential lease pages. '
                'Output a single JSON array only.'
                + _GEMINI_BOX_HINT
                + '\nPage images follow, labeled by page_number.'
            )
        }
    ]
    valid_pages: set[int] = set()
    for page_no, b64 in pages:
        valid_pages.add(page_no)
        parts.append({'text': f'page_number={page_no}'})
        parts.append({'inline_data': {'mime_type': 'image/png', 'data': b64}})

    payload = {
        'contents': [{'role': 'user', 'parts': parts}],
        'generationConfig': {
            'temperature': 0,
            'responseMimeType': 'application/json',
        },
    }
    try:
        resp = requests.post(url, json=payload, timeout=45)
        if resp.status_code >= 400:
            logger.warning('Gemini suggest-fields HTTP %s: %s', resp.status_code, resp.text[:300])
            return []
        body = resp.json()
        candidates = body.get('candidates') or []
        parts_out = ((candidates[0] or {}).get('content') or {}).get('parts') or []
        text_out = ''
        for p in parts_out:
            if isinstance(p, dict) and p.get('text'):
                text_out += p['text']
        return _sanitize_ai_boxes(_parse_json_array(text_out), valid_pages)
    except Exception as e:
        logger.warning('Gemini suggest-fields failed: %s', e)
        return []


def _merge_suggestions(
    primary: list[dict[str, Any]],
    secondary: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_key: dict[str, dict[str, Any]] = {f['field_key']: f for f in primary if f.get('field_key')}
    for f in secondary:
        key = f.get('field_key')
        if key and key not in by_key:
            by_key[key] = f
    # Stable order matching Place fields presets
    order = list(_SUGGEST_META.keys())
    return [by_key[k] for k in order if k in by_key]


def suggest_signing_fields(pdf_bytes: bytes) -> dict[str, Any]:
    """
    Return {fields, source, warnings} for Place fields seeding.
    Label search first; Gemini fills missing keys when configured.
    """
    warnings: list[str] = []
    if not pdf_bytes:
        return {'fields': [], 'source': 'none', 'warnings': ['Empty PDF.']}

    label_fields = suggest_fields_from_labels(pdf_bytes)
    source = 'labels' if label_fields else 'none'

    need_ai = not label_fields or not any(
        f.get('field_key') == 'tenant_signature' for f in label_fields
    )
    ai_fields: list[dict[str, Any]] = []
    if need_ai:
        if ai_enabled() and _gemini_key():
            ai_fields = suggest_fields_from_gemini(pdf_bytes)
            if ai_fields:
                source = 'labels+ai-gemini' if label_fields else 'ai-gemini'
            elif not label_fields:
                warnings.append('AI could not confidently find signature blanks. Place fields manually.')
        elif not label_fields:
            warnings.append(
                'No signature labels found. Set GEMINI_API_KEY for AI suggestions, or place fields manually.'
            )

    fields = _merge_suggestions(label_fields, ai_fields)
    return {
        'fields': fields,
        'source': source,
        'warnings': warnings,
        'count': len(fields),
    }
