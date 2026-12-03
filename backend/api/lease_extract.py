"""
Extract tenant/lease fields from an uploaded residential lease PDF.

Works for Neela Texas leases and generic leases:
1. AcroForm / fillable field values (any naming that looks like tenant/rent/dates)
2. Spatial label → value (filled/flattened PDFs where value sits beside the label)
3. Label-based same-line text extraction + loose heuristics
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
_STREET_RE = re.compile(
    r'\d{1,6}\s+[A-Za-z0-9][A-Za-z0-9\'\.\-]*(?:\s+[A-Za-z0-9\'\.\-]*){0,8}',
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

# Values that are really the next form label / section header
_LABEL_LIKE = re.compile(
    r"^(?:"
    r"tenant'?s?\s*(?:name|email|phone|telephone|address)?|"
    r"lessee'?s?\s*(?:name|email|phone)?|"
    r"resident'?s?\s*(?:name|email|phone)?|"
    r"landlord'?s?\s*(?:name|email|phone|signature)?|"
    r"occupants?|other\s+occupants?|"
    r"property(?:\s+address)?|premises|residence(?:\s+type)?|"
    r"monthly\s+rent|base\s+rent|rent(?:\s+amount)?|"
    r"security\s+deposit|deposit|phone|email|address|"
    r"lease\s+(?:start|end)|start\s+date|end\s+date|"
    r"print\s+name|signature|date|unit|type"
    r")\s*:?\s*$",
    re.I,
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

# Prefer explicit *Name* labels. Bare "Tenant:" / "Resident:" often match glossary prose.
_NAME_LABELS = (
    "Tenant's Name:",
    "Tenant’s Name:",
    'Tenant Name:',
    'Name of Tenant:',
    'Lessee Name:',
    'Resident Name:',
    'Renter Name:',
    'Tenant Full Name:',
    'Full Name:',
    'Tenant(s):',
    'Tenants:',
)

# Legal / form words that must never become a person name
_NAME_JUNK_RE = re.compile(
    r'\b(?:'
    r'agreement|identified|hereinafter|referred|means|shall|party|parties|'
    r'landlord|tenant|lessee|lessor|resident|renter|occupant|occupants|'
    r'below|above|made|dated|county|state|between|among|collectively|'
    r'print|signature|sign|page|section|article|exhibit|witness|whereof|'
    r'undersigned|premises|property|address|email|phone|telephone|deposit|'
    r'monthly|rent|lease|term|commencement|expiration'
    r')\b',
    re.I,
)
_PERSON_NAME_RE = re.compile(
    r"^[A-Za-z][A-Za-z'\.\-]*(?:\s+[A-Za-z][A-Za-z'\.\-]*){0,3}$"
)
_PLACEHOLDER_EMAIL_DOMAINS = (
    'example.com',
    'example.org',
    'example.net',
    'email.com',
    'test.com',
    'domain.com',
    'yourdomain.com',
)
_EMAIL_LABELS = (
    "Tenant's Email:",
    "Tenant’s Email:",
    'Tenant Email:',
    'Email Address:',
    'Email:',
    'Lessee Email:',
    'Resident Email:',
)
_PHONE_LABELS = (
    "Tenant's Phone:",
    "Tenant’s Phone:",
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
    'Rental Address:',
    'Unit Address:',
)
_RENT_LABELS = (
    'Monthly Rent:',
    'Monthly Rent',
    'Base Rent:',
    'Rent Amount:',
    'Monthly Rental Amount:',
    'Rental Amount:',
)
_DEPOSIT_LABELS = (
    'Security Deposit:',
    'Deposit Amount:',
    'A security deposit of $',
    'A security deposit of',
)
_OCCUPANT_LABELS = (
    'Occupants:',
    'Other Occupants:',
    'Additional Occupants:',
    'Authorized Occupants:',
)
_START_LABELS = (
    'Lease Start Date:',
    'Start Date:',
    'Commencement Date:',
)
_END_LABELS = (
    'Lease End Date:',
    'End Date:',
    'Expiration Date:',
)


def _normalize_text(value: str) -> str:
    """Normalize Unicode punctuation that breaks phone/date regexes."""
    if not value:
        return ''
    s = str(value)
    for ch in ('\u00a0', '\u202f', '\u2007'):
        s = s.replace(ch, ' ')
    for ch in ('\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2212', '‐', '–', '—'):
        s = s.replace(ch, '-')
    s = s.replace('’', "'").replace('‘', "'")
    return s


def _clean(value: Any) -> str:
    if value is None:
        return ''
    s = _normalize_text(str(value)).strip()
    if not s or s.lower() in ('off', 'yes', 'no', 'true', 'false', 'n/a', 'na', 'none'):
        return ''
    s = re.sub(r'_{2,}', ' ', s)
    s = re.sub(r'\s+', ' ', s).strip(' :\t\r\n-')
    return s


def _is_label_like(value: str) -> bool:
    v = _clean(value)
    if not v:
        return True
    if _LABEL_LIKE.match(v):
        return True
    # Truncated next-label fragments from bad reading order
    low = v.lower()
    if low in ("'s", "'s name", "'s phone", "'s email", 'phone:', 'email:', 'name:'):
        return True
    # "Occupant's Phone: N/A" style bleed from neighboring fields
    if re.search(r":\s*(?:n/?a)?\s*$", v, re.I) and re.search(
        r"\b(?:phone|email|name|address|signature|date|occupants?|tenant|lessee)\b",
        v,
        re.I,
    ):
        return True
    if "occupant's phone" in low or "occupant's email" in low:
        return True
    return False


def _parse_money(raw: str) -> str | None:
    if not raw:
        return None
    raw = _normalize_text(raw)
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


def _sanitize_person_name_raw(raw: str) -> str:
    """Clip spatial/text bleed before name validation."""
    v = _clean(raw)
    if not v:
        return ''
    # Stop at quotes / closing paren common in "Agreement") prose
    v = re.split(r'["”\)\(]|,\s*(?:LLC|Inc\.?|LP|LLP)\b', v, maxsplit=1)[0]
    v = re.split(
        r'\b(?:Tenant\'?s|Lessee|Resident|Email|Phone|Occupant|Property|Address|'
        r'Agreement|identified|hereinafter|referred|means|shall)\b',
        v,
        maxsplit=1,
        flags=re.I,
    )[0]
    v = _clean(v.strip(' ,.;:"\''))
    # Keep at most 4 name tokens
    parts = v.split()
    if len(parts) > 4:
        v = ' '.join(parts[:4])
    return v


def _looks_like_person_name(value: str) -> bool:
    """True only for plausible people names — reject lease boilerplate."""
    v = _sanitize_person_name_raw(value)
    if not v or len(v) < 2 or len(v) > 60:
        return False
    if _is_label_like(v):
        return False
    if _NAME_JUNK_RE.search(v):
        return False
    if re.search(r'\d', v):
        return False
    if not _PERSON_NAME_RE.match(v):
        return False
    words = v.split()
    # Single lowercase fragments like "identified"
    if len(words) == 1 and words[0].islower():
        return False
    if v.lower() in {
        'n/a', 'na', 'none', 'tbd', 'unknown', 'identified', 'agreement',
        'tenant', 'lessee', 'resident', 'renter', 'landlord',
    }:
        return False
    # Require at least one capital letter (filled names / Title Case)
    if not re.search(r'[A-Z]', v):
        return False
    return True


def _split_name(full: str) -> tuple[str, str]:
    full = _sanitize_person_name_raw(full)
    if not full or not _looks_like_person_name(full):
        return '', ''
    full = re.sub(r'\b(tenant|lessee|resident|renter)s?\b', '', full, flags=re.I).strip(' ,')
    parts = [p for p in full.split() if p and not _is_label_like(p)]
    if not parts or not _looks_like_person_name(' '.join(parts)):
        return '', ''
    if len(parts) == 1:
        return parts[0], ''
    return parts[0], ' '.join(parts[1:])


def _is_skipped_email(email: str) -> bool:
    e = (email or '').lower().strip()
    if any(part in e for part in _SKIP_EMAIL_PARTS):
        return True
    domain = e.rsplit('@', 1)[-1] if '@' in e else ''
    if domain in _PLACEHOLDER_EMAIL_DOMAINS:
        return True
    return False


def _is_placeholder_phone(phone: str) -> bool:
    """Reject NANP 555 fictional numbers commonly used in sample leases."""
    digits = re.sub(r'\D', '', phone or '')
    if digits.startswith('1') and len(digits) == 11:
        digits = digits[1:]
    if len(digits) < 7:
        return False
    # Exchange 555 is reserved for fiction in the US/Canada
    if re.search(r'555\d{4}$', digits):
        return True
    return False


def _looks_like_address(value: str) -> bool:
    v = _clean(value)
    if not v or _is_label_like(v):
        return False
    if _STREET_RE.search(v):
        return True
    # "Unit 1, 6705 Sherman St" style without leading street number on first token
    if re.search(r'\b(?:unit|apt|suite|#)\s*[A-Za-z0-9\-]+', v, re.I) and re.search(r'[A-Za-z]{3,}', v):
        return True
    return False


def _after_label(text: str, label: str, max_len: int = 120) -> str:
    pat = re.compile(re.escape(label) + r'\s*(.+?)(?:\n|$)', re.I)
    m = pat.search(text)
    if not m:
        return ''
    val = _clean(m.group(1))
    if not val or set(val) <= {'_', '-', '.', ' '} or _is_label_like(val):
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
        if not val or set(val) <= {'_', '-', '.', ' '} or _is_label_like(val):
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
            if not val or _is_label_like(val):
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
                em = _EMAIL_RE.search(val)
                email = em.group(0) if em else val
                if email and not _is_skipped_email(email):
                    out[key] = email
            elif key == 'phone':
                pm = _PHONE_RE.search(_normalize_text(val))
                phone = pm.group(0) if pm else val
                if phone and not _is_placeholder_phone(phone):
                    out[key] = phone
            elif key == 'property_address':
                if _looks_like_address(val) or len(val) > 8:
                    out[key] = val
            elif key == 'tenant_name':
                name = _sanitize_person_name_raw(val)
                if name and _looks_like_person_name(name):
                    out[key] = name
            else:
                out[key] = val
    return out


def _collect_words_right(page: fitz.Page, label_rect: fitz.Rect, *, y_tol: float = 14.0, max_x: float = 420.0) -> str:
    words = page.get_text('words') or []
    label_mid = (label_rect.y0 + label_rect.y1) / 2.0
    hits: list[tuple[float, str]] = []
    for w in words:
        x0, y0, x1, y1, token = w[0], w[1], w[2], w[3], w[4]
        mid_y = (y0 + y1) / 2.0
        if abs(mid_y - label_mid) > y_tol:
            continue
        if x0 < label_rect.x1 - 1.5:
            continue
        if x0 > label_rect.x1 + max_x:
            continue
        tok = _normalize_text(str(token))
        if not tok or set(tok) <= {'_', '-', '.', '·', '$'}:
            continue
        hits.append((x0, tok))
    hits.sort(key=lambda item: item[0])
    return _clean(' '.join(tok for _, tok in hits))


def _collect_words_below(page: fitz.Page, label_rect: fitz.Rect, *, max_dy: float = 36.0) -> str:
    words = page.get_text('words') or []
    hits: list[tuple[float, float, str]] = []
    for w in words:
        x0, y0, x1, y1, token = w[0], w[1], w[2], w[3], w[4]
        if y0 < label_rect.y1 - 1:
            continue
        if y0 > label_rect.y1 + max_dy:
            continue
        # Prefer content starting near the label's left edge
        if x1 < label_rect.x0 - 20 or x0 > label_rect.x1 + 380:
            continue
        tok = _normalize_text(str(token))
        if not tok or set(tok) <= {'_', '-', '.', '·', '$'}:
            continue
        hits.append((y0, x0, tok))
    hits.sort()
    if not hits:
        return ''
    # Keep the first line cluster only
    first_y = hits[0][0]
    line = [tok for y, x, tok in hits if abs(y - first_y) <= 8]
    return _clean(' '.join(line))


def _clip_text_after_label(page: fitz.Page, label_rect: fitz.Rect, *, width: float = 280.0, height: float = 40.0) -> str:
    band = fitz.Rect(
        label_rect.x1 - 2,
        max(0.0, label_rect.y0 - 6),
        min(page.rect.width - 4, label_rect.x1 + width),
        min(page.rect.height - 4, label_rect.y1 + height),
    )
    return _normalize_text(page.get_text('text', clip=band) or '')


def _spatial_value_for_labels(doc: fitz.Document, labels: tuple[str, ...]) -> str:
    for page in doc:
        for label in labels:
            # Try exact label and label without trailing colon
            needles = [label, label.rstrip(':').strip()]
            seen: set[str] = set()
            for needle in needles:
                if not needle or needle in seen:
                    continue
                seen.add(needle)
                try:
                    rects = page.search_for(needle) or []
                except Exception:
                    rects = []
                for rect in rects:
                    val = _collect_words_right(page, rect)
                    if not val:
                        val = _collect_words_below(page, rect)
                    if not val:
                        val = _clean(_clip_text_after_label(page, rect))
                    if val and not _is_label_like(val):
                        return val
    return ''


def _spatial_money_for_labels(doc: fitz.Document, labels: tuple[str, ...]) -> str | None:
    raw = _spatial_value_for_labels(doc, labels)
    money = _parse_money(raw) if raw else None
    if money:
        return money
    # Money often sits slightly below / right of "Monthly Rent:" with only "$" on the line
    for page in doc:
        for label in labels:
            try:
                rects = page.search_for(label) or page.search_for(label.rstrip(':')) or []
            except Exception:
                rects = []
            for rect in rects:
                band = fitz.Rect(rect.x1 - 2, rect.y0 - 4, min(page.rect.width - 8, rect.x1 + 260), rect.y1 + 36)
                snippet = _normalize_text(page.get_text('text', clip=band) or '')
                money = _parse_money(snippet)
                if money:
                    return money
    return None


def _extract_spatial(doc: fitz.Document) -> dict[str, str]:
    """Read values sitting beside labels — works after AcroForm flatten / blank fill."""
    out: dict[str, str] = {}

    name = _spatial_value_for_labels(doc, _NAME_LABELS)
    name = _sanitize_person_name_raw(name) if name else ''
    if name and _looks_like_person_name(name):
        out['tenant_name'] = name

    email_raw = _spatial_value_for_labels(doc, _EMAIL_LABELS)
    if email_raw:
        em = _EMAIL_RE.search(email_raw)
        email = em.group(0) if em else email_raw
        if email and not _is_skipped_email(email) and '@' in email:
            out['email'] = email

    phone_raw = _spatial_value_for_labels(doc, _PHONE_LABELS)
    if phone_raw:
        pm = _PHONE_RE.search(_normalize_text(phone_raw))
        phone = ''
        if pm:
            phone = pm.group(0)
        elif re.search(r'\d{7,}', re.sub(r'\D', '', phone_raw)):
            phone = phone_raw
        if phone and not _is_placeholder_phone(phone):
            out['phone'] = phone

    addr = _spatial_value_for_labels(doc, _ADDRESS_LABELS)
    if addr and _looks_like_address(addr):
        out['property_address'] = addr

    rent = _spatial_money_for_labels(doc, _RENT_LABELS)
    if rent:
        out['rent_amount'] = rent

    deposit = _spatial_money_for_labels(doc, _DEPOSIT_LABELS)
    if deposit:
        out['deposit'] = deposit

    start_raw = _spatial_value_for_labels(doc, _START_LABELS)
    start = _parse_date(start_raw) if start_raw else None
    if start:
        out['lease_start'] = start

    end_raw = _spatial_value_for_labels(doc, _END_LABELS)
    end = _parse_date(end_raw) if end_raw else None
    if end:
        out['lease_end'] = end

    # Neela term sentence: filled dates sit on underscore blanks near the phrase.
    # End date often wraps to the next left-aligned line after "end date of".
    if 'lease_start' not in out or 'lease_end' not in out:
        for page in doc:
            for needle, key in (
                ('start date of', 'lease_start'),
                ('an end date of', 'lease_end'),
                ('end date of', 'lease_end'),
            ):
                if key in out:
                    continue
                try:
                    rects = page.search_for(needle) or []
                except Exception:
                    rects = []
                for rect in rects:
                    snippet = (
                        _collect_words_right(page, rect, y_tol=18, max_x=260)
                        or _clip_text_after_label(page, rect, width=300, height=44)
                    )
                    parsed = _parse_date(snippet)
                    if not parsed:
                        # Next-line wrap: take words in a band just below, any x
                        words = page.get_text('words') or []
                        below = sorted(
                            (w[0], w[4])
                            for w in words
                            if rect.y1 - 1 <= w[1] <= rect.y1 + 28
                        )
                        snippet = _clean(' '.join(tok for _, tok in below[:8]))
                        parsed = _parse_date(snippet)
                    if parsed:
                        out[key] = parsed
                        break

    occ = _spatial_value_for_labels(doc, _OCCUPANT_LABELS)
    if occ and not _is_label_like(occ) and not re.match(r'^_+$', occ):
        # Empty / placeholder occupant lines, or glossary prose mistaken for names
        if re.fullmatch(r'(?:n/?a|none|nil)(?:\s*/\s*n/?a)?', occ, re.I):
            occ = ''
        elif len(occ) > 80 or occ.count(' ') > 10:
            occ = ''
        elif re.search(r'\b(?:referred to|individuals who|means|shall|agreement)\b', occ, re.I):
            occ = ''
        if occ:
            out['other_occupants'] = occ

    return out


def _extract_text_patterns(full_text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    t = _normalize_text(full_text)

    name = _first_labeled(t, _NAME_LABELS)
    if not name:
        name = _fuzzy_after(
            t,
            (
                r'(?:tenant|lessee|resident|renter)\s*names?\s*[:\-]\s*([A-Za-z][A-Za-z\'\-\s\.]{1,60})',
                r'(?:tenant|lessee|resident)\s*\(\s*s\s*\)\s*[:\-]\s*([A-Za-z][A-Za-z\'\-\s\.]{1,60})',
            ),
        )
    name = _sanitize_person_name_raw(name) if name else ''
    if name and _looks_like_person_name(name):
        out['tenant_name'] = name

    email = _first_labeled(t, _EMAIL_LABELS)
    if email:
        em = _EMAIL_RE.search(email)
        email = em.group(0) if em else email
    if not email or _is_skipped_email(email) or _is_label_like(email):
        near = re.search(
            r'(?:tenant|lessee|resident).{0,40}?(?:email|e-mail).{0,80}',
            t,
            re.I | re.S,
        )
        if near:
            em = _EMAIL_RE.search(near.group(0))
            if em and not _is_skipped_email(em.group(0)):
                email = em.group(0)
        if not email or _is_skipped_email(email) or _is_label_like(email or ''):
            for em in _EMAIL_RE.finditer(t):
                if not _is_skipped_email(em.group(0)):
                    email = em.group(0)
                    break
            else:
                email = ''
    if email and not _is_skipped_email(email) and '@' in email:
        out['email'] = email.strip()

    phone = _first_labeled(t, _PHONE_LABELS)
    if phone and not _is_label_like(phone):
        pm = _PHONE_RE.search(_normalize_text(phone))
        phone_val = pm.group(0) if pm else phone
        if phone_val and not _is_placeholder_phone(phone_val):
            out['phone'] = phone_val
    else:
        near = re.search(
            r'(?:tenant|lessee|resident).{0,40}?(?:phone|telephone|mobile|cell).{0,60}',
            t,
            re.I | re.S,
        )
        if near:
            pm = _PHONE_RE.search(_normalize_text(near.group(0)))
            if pm and not _is_placeholder_phone(pm.group(0)):
                out['phone'] = pm.group(0)

    addr = _first_labeled(t, _ADDRESS_LABELS, max_len=200)
    if not addr:
        addr = _fuzzy_after(
            t,
            (
                r'(?:property|premises|dwelling|rental)\s+address\s*[:\-]\s*(.+)',
                # Require a street-like token so "property at the end of the Term" does not match
                r'(?:located at|premises at)\s*[:\-]?\s*(\d{1,6}\s+.+)',
            ),
            max_len=200,
        )
    if addr and _looks_like_address(addr):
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

    std = re.search(
        r'start date of\s+([^\n]+?)\s+and an end date of\s+([^\n\.]+)',
        t,
        re.I,
    )
    if not std:
        # Wrapped fill: "01/01/2026 and an end date of\n12/31/2026."
        std = re.search(
            r'(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\s+and an end date of\s*'
            r'(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})',
            t,
            re.I | re.S,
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
    if occ and not re.match(r'^_+$', occ) and not _is_label_like(occ):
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

    try:
        acro = _extract_acroform(doc)
        spatial = _extract_spatial(doc)
        full_text = '\n'.join(_normalize_text(page.get_text('text') or '') for page in doc)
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
            # Prefer real form values, then spatial (flattened fills), then text heuristics
            merged[key] = acro.get(key) or spatial.get(key) or text_fields.get(key) or ''

        if any(acro.values()):
            source = 'acroform'
        elif any(spatial.values()):
            source = 'spatial'
        elif any(text_fields.values()):
            source = 'text'
        else:
            source = None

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
        # Reject garbage name splits from next-label / boilerplate pollution
        if not _looks_like_person_name(f'{first} {last}'.strip()):
            first, last = '', ''

        email = merged.get('email') or ''
        if email and _is_skipped_email(email):
            email = ''
        phone = merged.get('phone') or ''
        if phone and _is_placeholder_phone(phone):
            phone = ''

        result = {
            'first_name': first,
            'last_name': last,
            'email': email,
            'phone': phone,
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
        # Gemini first (when GEMINI_API_KEY set); classic extract keeps leftovers
        try:
            from .lease_extract_ai import enrich_lease_fields_with_ai

            result = enrich_lease_fields_with_ai(
                result,
                full_text=full_text,
                pdf_bytes=open_bytes,
            )
        except Exception as ai_err:
            warnings.append(f'AI autofill skipped ({ai_err}).')
            result['warnings'] = warnings
        return result
    finally:
        try:
            doc.close()
        except Exception:
            pass
