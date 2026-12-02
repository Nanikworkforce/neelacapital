"""
Extract tenant/lease fields from an uploaded residential lease PDF.

Strategy:
1. AcroForm widget values (Neela fillable / Acrobat-filled leases)
2. Plain-text regex after known Texas lease labels (stamped / flattened PDFs)
"""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any

import fitz


_MONEY_RE = re.compile(
    r'\$?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)'
)
_EMAIL_RE = re.compile(r'[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}', re.I)
_PHONE_RE = re.compile(
    r'(?:\+?1[\s\-.]*)?(?:\(?\d{3}\)?[\s\-.]*)\d{3}[\s\-.]*\d{4}'
)
_DATE_RE = re.compile(
    r'\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}-\d{2}-\d{2}|'
    r'(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})\b',
    re.I,
)

_ACRO_MAP = {
    'tenant_name': 'tenant_name',
    'tenant_name_1': 'tenant_name',
    'tenant_email': 'email',
    'tenant_phone': 'phone',
    'property_address': 'property_address',
    'rent_amount': 'rent_amount',
    'deposit_amount': 'deposit',
    'lease_start_date': 'lease_start',
    'lease_start_date_1': 'lease_start',
    'lease_end_date': 'lease_end',
    'lease_end_date_1': 'lease_end',
    'occupants': 'other_occupants',
}


def _clean(value: Any) -> str:
    if value is None:
        return ''
    s = str(value).strip()
    if not s or s.lower() in ('off', 'yes', 'no', 'true', 'false'):
        return ''
    # Strip leftover underscore blanks
    s = re.sub(r'_{2,}', ' ', s)
    s = re.sub(r'\s+', ' ', s).strip(' :\t\r\n-')
    return s


def _parse_money(raw: str) -> str | None:
    if not raw:
        return None
    m = _MONEY_RE.search(raw.replace(' ', ''))
    if not m:
        m = _MONEY_RE.search(raw)
    if not m:
        return None
    try:
        return f'{float(m.group(1).replace(",", "")):.2f}'
    except ValueError:
        return None


def _parse_date(raw: str) -> str | None:
    raw = _clean(raw)
    if not raw:
        return None
    m = _DATE_RE.search(raw)
    if not m:
        return None
    token = m.group(1)
    for fmt in (
        '%Y-%m-%d',
        '%m/%d/%Y',
        '%m-%d-%Y',
        '%m.%d.%Y',
        '%m/%d/%y',
        '%m-%d-%y',
        '%B %d, %Y',
        '%b %d, %Y',
        '%B %d %Y',
        '%b %d %Y',
    ):
        try:
            return datetime.strptime(token.replace(',', ''), fmt.replace(',', '')).date().isoformat()
        except ValueError:
            continue
    # retry with original token for formats that include comma
    for fmt in ('%B %d, %Y', '%b %d, %Y'):
        try:
            return datetime.strptime(token, fmt).date().isoformat()
        except ValueError:
            continue
    return None


def _split_name(full: str) -> tuple[str, str]:
    full = _clean(full)
    if not full:
        return '', ''
    parts = full.split()
    if len(parts) == 1:
        return parts[0], ''
    return parts[0], ' '.join(parts[1:])


def _after_label(text: str, label: str, max_len: int = 120) -> str:
    """Return text immediately after a label on the same line / nearby."""
    # Same-line first
    pat = re.compile(
        re.escape(label) + r'\s*(.+?)(?:\n|$)',
        re.I,
    )
    m = pat.search(text)
    if not m:
        return ''
    val = _clean(m.group(1))
    if not val or set(val) <= {'_', '-', '.', ' '}:
        return ''
    return val[:max_len]


def _extract_acroform(doc: fitz.Document) -> dict[str, str]:
    out: dict[str, str] = {}
    for page in doc:
        widgets = page.widgets()
        if not widgets:
            continue
        for w in widgets:
            key = _ACRO_MAP.get((w.field_name or '').strip())
            if not key:
                continue
            val = _clean(w.field_value)
            if not val:
                continue
            # Prefer first non-empty; lease_start_date_1 only if primary empty
            if key in out and out[key]:
                continue
            if key in ('rent_amount', 'deposit'):
                money = _parse_money(val)
                if money:
                    out[key] = money
            elif key in ('lease_start', 'lease_end'):
                date = _parse_date(val)
                if date:
                    out[key] = date
            else:
                out[key] = val
    return out


def _extract_text_patterns(full_text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    t = full_text.replace('\u00a0', ' ')

    name = _after_label(t, "Tenant's Name:")
    if name:
        out['tenant_name'] = name

    email = _after_label(t, "Tenant's Email:")
    if not email:
        m = _EMAIL_RE.search(t)
        # Prefer email near Tenant's Email label
        near = re.search(r"Tenant's Email:.{0,80}", t, re.I | re.S)
        if near:
            em = _EMAIL_RE.search(near.group(0))
            if em:
                email = em.group(0)
        elif m and 'neelarealestatellc' not in m.group(0).lower():
            # Avoid picking landlord Zelle email as tenant
            email = ''
    if email and 'neelarealestatellc' not in email.lower():
        out['email'] = email.strip()

    phone = _after_label(t, "Tenant's Phone:")
    if phone:
        pm = _PHONE_RE.search(phone)
        out['phone'] = pm.group(0) if pm else phone
    else:
        near = re.search(r"Tenant's Phone:.{0,60}", t, re.I | re.S)
        if near:
            pm = _PHONE_RE.search(near.group(0))
            if pm:
                out['phone'] = pm.group(0)

    addr = _after_label(t, 'Property Address:', max_len=200)
    if addr:
        out['property_address'] = addr

    rent_line = _after_label(t, 'Monthly Rent:')
    if rent_line:
        money = _parse_money(rent_line)
        if money:
            out['rent_amount'] = money
    else:
        m = re.search(r'Monthly Rent:\s*\$?\s*([\d,]+\.?\d*)', t, re.I)
        if m:
            money = _parse_money(m.group(1))
            if money:
                out['rent_amount'] = money

    dep = re.search(
        r'A security deposit of\s*\$?\s*([\d,]+\.?\d*)',
        t,
        re.I,
    )
    if dep:
        money = _parse_money(dep.group(1))
        if money:
            out['deposit'] = money

    # Standard lease dates
    std = re.search(
        r'start date of\s+([^\n]+?)\s+and an end date of\s+([^\n\.]+)',
        t,
        re.I,
    )
    if std:
        start = _parse_date(std.group(1))
        end = _parse_date(std.group(2))
        if start:
            out['lease_start'] = start
        if end:
            out['lease_end'] = end
    else:
        mtm = re.search(
            r'month-to-month lease with a start date of\s+([^\n]+)',
            t,
            re.I,
        )
        if mtm:
            start = _parse_date(mtm.group(1))
            if start:
                out['lease_start'] = start

    occ = _after_label(t, 'Occupants:', max_len=200)
    if occ and not re.match(r'^_+$', occ):
        out['other_occupants'] = occ

    return out


def extract_lease_fields_from_bytes(raw: bytes, filename: str = '') -> dict[str, Any]:
    """
    Return autofill payload for Add Existing Tenant.

    Keys: first_name, last_name, email, phone, property_address,
          rent_amount, deposit, lease_start, lease_end, other_occupants,
          source, fields_found, warnings
    """
    warnings: list[str] = []
    if not raw:
        return {
            'fields_found': 0,
            'warnings': ['Empty file.'],
            'source': None,
        }

    # Convert image uploads to single-page PDF for text (OCR not available)
    open_bytes = raw
    lower = (filename or '').lower()
    if not raw.startswith(b'%PDF'):
        try:
            img = fitz.open(stream=raw, filetype=(lower.rsplit('.', 1)[-1] or 'png'))
            open_bytes = img.convert_to_pdf()
            warnings.append(
                'Image upload converted to PDF. Scanned pages without text cannot be read — use a text PDF or fill fields manually.'
            )
        except Exception:
            return {
                'fields_found': 0,
                'warnings': ['Could not open file as PDF or image.'],
                'source': None,
            }

    try:
        doc = fitz.open(stream=open_bytes, filetype='pdf')
    except Exception:
        return {
            'fields_found': 0,
            'warnings': ['Invalid or unreadable PDF.'],
            'source': None,
        }

    acro = _extract_acroform(doc)
    full_text = '\n'.join(page.get_text('text') for page in doc)
    text_fields = _extract_text_patterns(full_text)

    merged: dict[str, str] = {}
    # Prefer AcroForm when present (typed values), else text
    for key in (
        'tenant_name',
        'email',
        'phone',
        'property_address',
        'rent_amount',
        'deposit',
        'lease_start',
        'lease_end',
        'other_occupants',
    ):
        merged[key] = acro.get(key) or text_fields.get(key) or ''

    source = 'acroform' if any(acro.values()) else ('text' if any(text_fields.values()) else None)

    if not any(merged.values()):
        # Detect image-only pages
        has_text = bool(full_text.strip())
        if not has_text:
            warnings.append(
                'No readable text found in this PDF (likely a scan). Type details manually or upload a text-based lease.'
            )
        else:
            warnings.append(
                'Could not match lease fields. Confirm this is a Texas / Neela residential lease, or fill manually.'
            )

    first, last = _split_name(merged.get('tenant_name', ''))
    result = {
        'first_name': first,
        'last_name': last,
        'email': merged.get('email') or '',
        'phone': merged.get('phone') or '',
        'property_address': merged.get('property_address') or '',
        'unit_label': merged.get('property_address') or '',
        'rent_amount': merged.get('rent_amount') or '',
        'deposit': merged.get('deposit') or '',
        'lease_start': merged.get('lease_start') or '',
        'lease_end': merged.get('lease_end') or '',
        'other_occupants': merged.get('other_occupants') or '',
        'source': source,
        'fields_found': sum(1 for k, v in merged.items() if v and k != 'tenant_name')
        + (1 if first else 0),
        'warnings': warnings,
    }
    return result
