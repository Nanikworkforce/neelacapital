"""
Extract tenant/lease fields from an uploaded residential lease PDF.

Works for Neela Texas leases and generic leases:
1. AcroForm / fillable field values (any naming that looks like tenant/rent/dates)
2. Label-based text extraction (Neela labels + common lease wording)
3. Loose heuristics for email, phone, money, and date ranges in the body text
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

# Landlord / company emails that should not be treated as the tenant
_SKIP_EMAIL_PARTS = (
    'neelarealestatellc',
    'neelacapital',
    'noreply',
    'no-reply',
    'donotreply',
    'landlord',
    'property@',
    'leasing@',
    'info@neela',
)

_ACRO_EXACT = {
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

# Common label variants found across Texas TAR, generic residential, and Neela leases
_NAME_LABELS = (
    "Tenant's Name:",
    'Tenant Name:',
    'Tenant(s):',
    'Tenants:',
    'Lessee Name:',
    'Lessee:',
    'Resident Name:',
    'Resident:',
    'Renter Name:',
    'Name of Tenant:',
)
_EMAIL_LABELS = (
    "Tenant's Email:",
    'Tenant Email:',
    'Email Address:',
    'Email:',
    'Lessee Email:',
    'Resident Email:',
)
_PHONE_LABELS = (
    "Tenant's Phone:",
    'Tenant Phone:',
    'Phone Number:',
    'Telephone:',
    'Mobile:',
    'Cell Phone:',
    'Lessee Phone:',
    'Resident Phone:',
)
_ADDRESS_LABELS = (
    'Property Address:',
    'Premises Address:',
    'Premises:',
    'Leased Premises:',
    'Dwelling Address:',
    'Address of Premises:',
    'Property:',
    'Rental Address:',
    'Unit Address:',
)
_RENT_LABELS = (
    'Monthly Rent:',
    'Base Rent:',
    'Rent Amount:',
    'Monthly Rental Amount:',
    'Rent:',
    'Rental Amount:',
)
_OCCUPANT_LABELS = (
    'Occupants:',
    'Other Occupants:',
    'Additional Occupants:',
    'Authorized Occupants:',
)


def _clean(value: Any) -> str:
    if value is None:
        return ''
    s = str(value).strip()
    if not s or s.lower() in ('off', 'yes', 'no', 'true', 'false'):
        return ''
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
        val = float(m.group(1).replace(',', ''))
        if val <= 0 or val > 100000:
            return None
        return f'{val:.2f}'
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
    # Drop trailing role words
    full = re.sub(r'\b(tenant|lessee|resident|renter)s?\b', '', full, flags=re.I).strip(' ,')
    parts = [p for p in full.split() if p]
    if not parts:
        return '', ''
    if len(parts) == 1:
        return parts[0], ''
    return parts[0], ' '.join(parts[1:])


def _is_skipped_email(email: str) -> bool:
    e = (email or '').lower()
    return any(part in e for part in _SKIP_EMAIL_PARTS)


def _after_label(text: str, label: str, max_len: int = 120) -> str:
    pat = re.compile(re.escape(label) + r'\s*(.+?)(?:\n|$)', re.I)
    m = pat.search(text)
    if not m:
        return ''
    val = _clean(m.group(1))
    if not val or set(val) <= {'_', '-', '.', ' '}:
        return ''
    return val[:max_len]


def _first_labeled(text: str, labels: tuple[str, ...], max_len: int = 120) -> str:
    for label in labels:
        val = _after_label(text, label, max_len=max_len)
        if val:
            return val
    return ''


def _fuzzy_after(text: str, patterns: tuple[str, ...], max_len: int = 160) -> str:
    """Match flexible label patterns like 'Tenant Name .... value'."""
    for pat in patterns:
        m = re.search(pat, text, re.I | re.M)
        if not m:
            continue
        val = _clean(m.group(1) if m.lastindex else m.group(0))
        if not val or set(val) <= {'_', '-', '.', ' '}:
            continue
        return val[:max_len]
    return ''


def _map_acro_field_name(name: str) -> str | None:
    key = (name or '').strip()
    if key in _ACRO_EXACT:
        return _ACRO_EXACT[key]
    n = re.sub(r'[^a-z0-9]+', '_', key.lower()).strip('_')
    if not n:
        return None
    # Skip landlord-only fields
    if 'landlord' in n and 'tenant' not in n:
        return None
    if any(x in n for x in ('tenant_email', 'lessee_email', 'resident_email', 'renter_email')) or (
        'email' in n and 'tenant' in n
    ):
        return 'email'
    if any(x in n for x in ('tenant_phone', 'lessee_phone', 'resident_phone', 'renter_phone')) or (
        'phone' in n and 'tenant' in n
    ):
        return 'phone'
    if any(x in n for x in ('tenant_name', 'lessee_name', 'resident_name', 'renter_name')) or n in (
        'tenant',
        'lessee',
        'resident',
    ):
        return 'tenant_name'
    if any(x in n for x in ('property_address', 'premises', 'unit_address', 'rental_address', 'dwelling')):
        return 'property_address'
    if 'address' in n and 'landlord' not in n and 'mail' not in n:
        return 'property_address'
    if any(x in n for x in ('rent_amount', 'monthly_rent', 'base_rent')) or n == 'rent':
        return 'rent_amount'
    if any(x in n for x in ('deposit_amount', 'security_deposit', 'sec_deposit')) or n == 'deposit':
        return 'deposit'
    if any(x in n for x in ('lease_start', 'start_date', 'commencement', 'begin_date')):
        return 'lease_start'
    if any(x in n for x in ('lease_end', 'end_date', 'expiration', 'termination_date')):
        return 'lease_end'
    if 'occupant' in n:
        return 'other_occupants'
    if n.endswith('_email') or n == 'email':
        return 'email'
    if n.endswith('_phone') or n in ('phone', 'telephone', 'mobile'):
        return 'phone'
    return None


def _extract_acroform(doc: fitz.Document) -> dict[str, str]:
    out: dict[str, str] = {}
    for page in doc:
        widgets = page.widgets()
        if not widgets:
            continue
        for w in widgets:
            key = _map_acro_field_name(w.field_name or '')
            if not key:
                continue
            val = _clean(w.field_value)
            if not val:
                continue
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
            elif key == 'email':
                if not _is_skipped_email(val):
                    out[key] = val
            else:
                out[key] = val
    return out


def _extract_text_patterns(full_text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    t = full_text.replace('\u00a0', ' ')

    name = _first_labeled(t, _NAME_LABELS)
    if not name:
        name = _fuzzy_after(
            t,
            (
                r'(?:tenant|lessee|resident|renter)\s*names?\s*[:\-]\s*([A-Za-z][A-Za-z\'\-\s\.]{1,60})',
                r'(?:tenant|lessee|resident)\s*\(\s*s\s*\)\s*[:\-]\s*([A-Za-z][A-Za-z\'\-\s\.]{1,60})',
            ),
        )
    if name:
        out['tenant_name'] = name

    email = _first_labeled(t, _EMAIL_LABELS)
    if email:
        em = _EMAIL_RE.search(email)
        email = em.group(0) if em else email
    if not email or _is_skipped_email(email):
        # Prefer emails near tenant wording
        near = re.search(
            r'(?:tenant|lessee|resident).{0,40}?(?:email|e-mail).{0,40}',
            t,
            re.I | re.S,
        )
        if near:
            em = _EMAIL_RE.search(near.group(0))
            if em and not _is_skipped_email(em.group(0)):
                email = em.group(0)
        if not email or _is_skipped_email(email):
            for em in _EMAIL_RE.finditer(t):
                if not _is_skipped_email(em.group(0)):
                    email = em.group(0)
                    break
            else:
                email = ''
    if email and not _is_skipped_email(email):
        out['email'] = email.strip()

    phone = _first_labeled(t, _PHONE_LABELS)
    if phone:
        pm = _PHONE_RE.search(phone)
        out['phone'] = pm.group(0) if pm else phone
    else:
        near = re.search(
            r'(?:tenant|lessee|resident).{0,40}?(?:phone|telephone|mobile|cell).{0,40}',
            t,
            re.I | re.S,
        )
        if near:
            pm = _PHONE_RE.search(near.group(0))
            if pm:
                out['phone'] = pm.group(0)

    addr = _first_labeled(t, _ADDRESS_LABELS, max_len=200)
    if not addr:
        addr = _fuzzy_after(
            t,
            (
                r'(?:property|premises|dwelling|rental)\s+address\s*[:\-]\s*(.+)',
                r'(?:located at|premises at|property at)\s*[:\-]?\s*(.+)',
            ),
            max_len=200,
        )
    if addr:
        out['property_address'] = addr

    rent_line = _first_labeled(t, _RENT_LABELS)
    if rent_line:
        money = _parse_money(rent_line)
        if money:
            out['rent_amount'] = money
    if 'rent_amount' not in out:
        m = re.search(
            r'(?:monthly\s+)?(?:base\s+)?rent(?:al)?(?:\s+amount)?\s*(?:is|:|of)?\s*\$?\s*([\d,]+\.?\d*)',
            t,
            re.I,
        )
        if m:
            money = _parse_money(m.group(1))
            if money:
                out['rent_amount'] = money

    dep = re.search(
        r'(?:security\s+)?deposit(?:\s+of)?\s*(?:is|:|of)?\s*\$?\s*([\d,]+\.?\d*)',
        t,
        re.I,
    )
    if not dep:
        dep = re.search(
            r'A security deposit of\s*\$?\s*([\d,]+\.?\d*)',
            t,
            re.I,
        )
    if dep:
        money = _parse_money(dep.group(1))
        if money:
            out['deposit'] = money

    # Date ranges — Neela wording + generic lease term wording
    std = re.search(
        r'start date of\s+([^\n]+?)\s+and an end date of\s+([^\n\.]+)',
        t,
        re.I,
    )
    if not std:
        std = re.search(
            r'(?:commenc(?:e|ing)|begin(?:ning)?|start(?:ing)?)\s*(?:date|on)?\s*(?:of|:)?\s*([^\n,]{4,40}).{0,80}?'
            r'(?:end(?:ing)?|expir(?:e|ing|ation)|terminat(?:e|ion))\s*(?:date|on)?\s*(?:of|:)?\s*([^\n\.]{4,40})',
            t,
            re.I | re.S,
        )
    if not std:
        std = re.search(
            r'(?:lease\s+term|term\s+of\s+(?:this\s+)?(?:lease|agreement)).{0,60}?'
            r'(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}).{0,40}?'
            r'(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})',
            t,
            re.I | re.S,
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
            r'(?:month-to-month|month to month).{0,80}?start(?:\s+date)?\s*(?:of|on)?\s*([^\n\.]{4,40})',
            t,
            re.I | re.S,
        )
        if mtm:
            start = _parse_date(mtm.group(1))
            if start:
                out['lease_start'] = start
        # Lone start / end labels
        if 'lease_start' not in out:
            start_l = _fuzzy_after(
                t,
                (
                    r'(?:lease\s+)?start(?:\s+date)?\s*[:\-]\s*([^\n]{4,40})',
                    r'commencement\s+date\s*[:\-]\s*([^\n]{4,40})',
                ),
            )
            start = _parse_date(start_l)
            if start:
                out['lease_start'] = start
        if 'lease_end' not in out:
            end_l = _fuzzy_after(
                t,
                (
                    r'(?:lease\s+)?end(?:\s+date)?\s*[:\-]\s*([^\n]{4,40})',
                    r'expir(?:ation|y)\s+date\s*[:\-]\s*([^\n]{4,40})',
                ),
            )
            end = _parse_date(end_l)
            if end:
                out['lease_end'] = end

    occ = _first_labeled(t, _OCCUPANT_LABELS, max_len=200)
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

    open_bytes = raw
    lower = (filename or '').lower()
    if not raw.startswith(b'%PDF'):
        try:
            img = fitz.open(stream=raw, filetype=(lower.rsplit('.', 1)[-1] or 'png'))
            open_bytes = img.convert_to_pdf()
            warnings.append(
                'Image upload converted to PDF. Scanned pages without selectable text often cannot be read — use a text PDF when possible, or fill remaining fields manually.'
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
        has_text = bool(full_text.strip())
        if not has_text:
            warnings.append(
                'No readable text found in this PDF (likely a scan). Fill details manually, or upload a text-based / fillable lease PDF.'
            )
        else:
            warnings.append(
                'Could not auto-read enough fields from this lease. Fill the form manually — any lease file can still be saved with the tenant.'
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
