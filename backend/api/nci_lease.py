"""
NCI Comprehensive Lease and Application: fills and signs the packaged master PDF.

The master, the position of every blank and the text version are built from the Word file by
lease_assets/build_nci_lease.py. Nothing here changes the wording: blanks we have no answer for
stay blank, and anything staff agree on top of the lease goes on a signed addendum page.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from html import escape
from io import BytesIO
from pathlib import Path

import fitz

ASSETS = Path(__file__).resolve().parent / 'lease_assets'
TEMPLATE_NAME = 'NCI Comprehensive Lease and Application'
PDF_PATH = ASSETS / 'nci_lease_template.pdf'
TEXT_PATH = ASSETS / 'nci_lease_text.txt'
ADDENDUM_TITLE = 'ADDENDUM TO RESIDENTIAL LEASE AGREEMENT'
_MARK = 'PART 3: RESIDENTIAL LEASE AGREEMENT (MONTH-TO-MONTH)'
_SIGN_MARK = 'Tenant 1 Signature'
_INK = (0.05, 0.1, 0.35)
_NAVY = (0.106, 0.212, 0.365)
_BLANK = '____________'
_PARTIES = ('tenant', 'occupant', 'landlord')
# Yes/No questions on the lease -> the applicant's answer
_YES_NO = {
    'vaccinated': 'petsVaccinated', 'bite': 'petBiteHistory', 'evicted': 'everEvicted',
    'bankruptcy': 'everBankrupt', 'convicted': 'everConvicted', 'smoke': 'smokes',
    'will_insure': 'willInsure', 'military': 'activeMilitary',
}
# Addendum signature rows: party -> (label, baseline from the top of the last page)
_ADDENDUM_ROWS = {
    'tenant': ('Tenant 1 Signature:', 660),
    'occupant': ('Tenant 2 Signature:', 686),
    'landlord': ('Landlord / Agent Signature:', 712),
}


def is_nci_template(template) -> bool:
    return bool(template) and (template.name or '').strip().lower() == TEMPLATE_NAME.lower()


def is_nci_text(content) -> bool:
    return _MARK in (content or '') and _SIGN_MARK in (content or '')


@lru_cache(maxsize=1)
def layout() -> tuple:
    return tuple(json.loads((ASSETS / 'nci_lease_layout.json').read_text(encoding='utf-8')))


@lru_cache(maxsize=1)
def page_count() -> int:
    with fitz.open(PDF_PATH) as doc:
        return doc.page_count


def is_nci_pdf(doc) -> bool:
    n = page_count()
    if len(doc) < n:
        return False
    squash = lambda i: ' '.join(doc[i].get_text().split())
    last = layout_page('sig_landlord')
    return _MARK in squash(layout_page('lease_rent')) and _SIGN_MARK in squash(last)


def layout_page(key: str) -> int:
    return next(s['page'] for s in layout() if s['key'] == key)


# ── Values ────────────────────────────────────────────────────────────────────

def _clean(value) -> str:
    text = ' '.join(str(value if value is not None else '').split())
    return '' if re.fullmatch(r'[_\s$]*|\[.*\]', text) else text


def _money(value) -> str:
    text = _clean(value).lstrip('$').replace(',', '')
    try:
        return f'{float(text):,.2f}' if text else ''
    except ValueError:
        return _clean(value).lstrip('$')


def _date(value) -> str:
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})', _clean(value))
    return f'{m.group(2)}/{m.group(3)}/{m.group(1)}' if m else _clean(value)


def _split_address(raw) -> tuple[str, str]:
    """'12 Oak St, Houston, TX 77011' -> ('12 Oak St', 'Houston, TX 77011')."""
    parts = [p.strip() for p in _clean(raw).split(',') if p.strip()]
    for i, part in enumerate(parts):
        if i and re.match(r'^(TX|Texas|[A-Z]{2})\b(\s+\d{5}(-\d{4})?)?$', part):
            return ', '.join(parts[:i - 1]) or parts[0], ', '.join(parts[max(1, i - 1):])
    return ', '.join(parts), ''


def _home_address(tenant, prop) -> tuple[str, str]:
    """Street with unit, and ZIP code, for the home being leased."""
    unit, unit_city = _split_address(tenant.property_unit)
    street, street_city = _split_address(getattr(prop, 'address', '') or '')
    zip_code = next((m.group() for m in (
        re.search(r'\b\d{5}\b(?!.*\b\d{5}\b)', c) for c in (unit_city, street_city)) if m), '')
    if street and street.lower() not in unit.lower() and not re.match(r'^\d+\s+\S', unit):
        unit = f'{street}, {unit}' if unit else street
    return unit, zip_code


def _join(*parts, sep=' ') -> str:
    return sep.join(p for p in (_clean(x) for x in parts) if p)


def build_values(tenant, r: dict) -> tuple[dict, set]:
    """(answers for the blanks, tick boxes to tick). `r` is build_lease_replacements(tenant)."""
    from .lease_service import match_property
    from .lease_signing import first_adult_occupant

    app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
    opts = app.get('leaseOptions') if isinstance(app.get('leaseOptions'), dict) else {}
    job = app.get('employment') if isinstance(app.get('employment'), dict) else {}
    get = lambda k: _clean(r.get('{{%s}}' % k))

    home, zip_code = _home_address(tenant, match_property(tenant))
    zip_code = _clean(opts.get('propertyZip')) or zip_code
    cur, cur_city = _split_address(app.get('currentAddress') or get('tenant_current_address'))
    prev, prev_city = _split_address(app.get('previousAddress') or get('previous_address'))
    second = (first_adult_occupant(tenant) or {}).get('name', '')
    pays = opts.get('landlordPaysUtilities')
    if pays is None:
        pays = app.get('rentIncludesUtilities')
    repairs = [_clean(opts.get(f'repair{i}')) for i in (1, 2, 3)]

    v = {
        'app_fee': _money(opts.get('applicationFee')),
        'applicant_name': tenant.name, 'coapplicant_name': second,
        'address': _join(home, 'Houston, TX' if zip_code else '', sep=', ') + (f' {zip_code}' if zip_code else ''),
        'move_in': _date(app.get('desiredMoveInDate')) or get('lease_start_date'),
        'rent': _money(get('rent_amount')), 'deposit': _money(get('deposit_amount')),
        'name': tenant.name, 'former_name': app.get('formerName'),
        'dob': _date(get('date_of_birth')),
        'drivers_license': _join(get('driver_license'), get('dl_state')),
        'phone': tenant.phone, 'email': tenant.email,
        'emergency': _join(get('emergency_contact_name'), get('emergency_contact_relationship'),
                           get('emergency_contact_phone'), sep=', '),
        'cur_address': cur, 'cur_city': cur_city,
        'cur_dates': f"{_clean(app.get('currentLivingSince'))} - present" if _clean(app.get('currentLivingSince')) else '',
        'cur_rent': _money(app.get('currentRent')),
        'cur_landlord': app.get('currentLandlordName'), 'cur_landlord_phone': app.get('currentLandlordPhone'),
        'prev_address': prev, 'prev_city': prev_city,
        'prev_landlord': get('previous_landlord_name'), 'prev_landlord_phone': get('previous_landlord_phone'),
        'reason_moving': get('reason_for_leaving'),
        'employer': get('employer'), 'position': get('job_title'), 'supervisor': get('supervisor_name'),
        'supervisor_phone': get('supervisor_phone'), 'employer_address': job.get('address'),
        'employment_start': _date(get('employment_start_date')), 'income': _money(get('monthly_income')),
        'other_income': _money(app.get('otherIncome')), 'bite_details': app.get('petBiteDetails'),
        'pets': 'None' if app.get('hasPets') is False else (get('pets_description') if app.get('hasPets') else ''),
        'lease_tenants': _join(tenant.name, second, sep=', '),
        'phone_email': _join(tenant.phone, tenant.email, sep=' / '),
        'lease_address': home, 'zip': zip_code,
        'lease_start': get('lease_start_date'),
        'lease_rent': _money(get('rent_amount')), 'lease_deposit': _money(get('deposit_amount')),
        'late_fee': _money(get('late_fee_amount')),
        'late_after': _clean(opts.get('lateFeeAfterDay')) or '3rd',
        'repair1': repairs[0] or ('' if any(repairs) else 'NONE'), 'repair2': repairs[1], 'repair3': repairs[2],
        'utilities': 'N/A',
    }
    if pays:
        included = opts.get('utilitiesIncluded') if isinstance(opts.get('utilitiesIncluded'), dict) else {}
        names = [label for k, label in (('water', 'Water'), ('electricity', 'Electricity'), ('gas', 'Gas'),
                                        ('internet', 'Internet')) if included.get(k)]
        names.append(_clean(included.get('other')))
        listed = _clean(opts.get('utilitiesList')) or _join(*names, sep=', ')
        v['utilities'] = f'Landlord pays: {listed}' if listed else ''
    people = [o for o in (app.get('otherOccupantsList') or []) if isinstance(o, dict) and _clean(o.get('name'))]
    for i, o in enumerate(people[:3], 1):
        v.update({f'occ{i}_name': o.get('name'), f'occ{i}_relationship': o.get('relationship'),
                  f'occ{i}_age': o.get('age'), f'occ{i}_dob': _date(o.get('dob') or o.get('dateOfBirth'))})
    if isinstance(app.get('vehicles'), str):  # typed as one line on the resident profile page
        v['vehicle1'] = app['vehicles']
    for i, car in enumerate([c for c in (app.get('vehicles') or []) if isinstance(c, dict)][:2], 1):
        v[f'vehicle{i}'] = _join(car.get('make'), car.get('model'), car.get('year'), car.get('color'))
        v[f'plate{i}'] = _join(car.get('plate') or car.get('licensePlate'), car.get('state'))

    ticks = {
        'insurance_required' if opts.get('rentersInsuranceRequired') else 'insurance_recommended',
        'flood_attached' if opts.get('floodplainAware') else 'flood_not_aware',
        'lead_pre_1978' if opts.get('leadPaintPre1978') else 'lead_post_1978',
    }
    # Tick only what the applicant answered
    for key, field in _YES_NO.items():
        if isinstance(app.get(field), bool):
            ticks.add(f"{key}_{'yes' if app[field] else 'no'}")
    v = {k: _clean(x) for k, x in v.items() if _clean(x)}
    # More people than the form has rows for
    if len(people) > 3:
        v['_more_occupants'] = '; '.join(
            _join(o.get('name'), f"age {_clean(o.get('age'))}" if _clean(o.get('age')) else '', sep=', ')
            for o in people[3:])
    return v, ticks


def addendum_items(tenant, r: dict, values: dict) -> list[tuple[str, str]]:
    """Terms staff agreed that the lease has no blank for: (heading, text)."""
    app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
    opts = app.get('leaseOptions') if isinstance(app.get('leaseOptions'), dict) else {}
    items = []
    start, end = _clean(r.get('{{lease_start_date}}')), _clean(r.get('{{lease_end_date}}'))
    term = str(opts.get('termType') or 'month_to_month').strip().lower()
    if term == 'twelve_month':
        items.append(('12-Month Lease Approval', (
            'Landlord and Tenant approve a 12-month fixed-term lease for this tenancy, as required by Section 1.1. '
            f'This Agreement begins on {start} and ends on {end}.')))
    elif term == 'standard':
        items.append(('Fixed-Term Lease Approval', (
            'Landlord and Tenant approve a fixed-term lease for this tenancy. '
            f'This Agreement begins on {start} and ends on {end}.')))
    if opts.get('earlyMoveInAllowed') and _clean(opts.get('earlyMoveInDate')):
        text = f"Tenant may move in early, on {_date(opts.get('earlyMoveInDate'))}."
        if _money(opts.get('earlyMoveInProrated')):
            text += f" Prorated rent for that period: ${_money(opts.get('earlyMoveInProrated'))}."
        items.append(('Early Move-In', text))
    if opts.get('petsAllowed'):
        text = f"Landlord approves the following pet(s): {_clean(opts.get('petTerms')) or values.get('pets') or _BLANK}."
        if _money(opts.get('petFee')):
            text += f" Pet fee: ${_money(opts.get('petFee'))}."
        items.append(('Pets', text))
    if values.get('_more_occupants'):
        items.append(('Other Occupants (continued)', values['_more_occupants']))
    note = str(opts.get('specialTermsNote') or '').strip()
    if note:
        items.append(('Special Terms', note))
    return items


# ── Drawing ───────────────────────────────────────────────────────────────────

_FONT = fitz.Font('helv')
_PLAIN = str.maketrans({'‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '\u00a0': ' '})


def _fit(text: str, width: float, size: float = 9.0, smallest: float = 6.0) -> float | None:
    while size >= smallest:
        if _FONT.text_length(text, size) <= width:
            return size
        size -= 0.25
    return None


def _write(page, x, y, text, size=9.0, color=_INK):
    page.insert_text((x, y), text, fontsize=size, fontname='helv', color=color)


def _tick(page, spot):
    w = spot['x1'] - spot['x0']
    x, y = spot['x0'], spot['y']
    page.draw_polyline([(x + w * .2, y - w * .35), (x + w * .42, y - w * .08), (x + w * .95, y - w * .85)],
                       color=_INK, width=1.3, lineCap=1, lineJoin=1)


def render_pdf(values: dict, ticks: set, items: list | None = None) -> bytes:
    """Master PDF with the answers written on its blanks, plus an addendum when there are extra terms."""
    items = list(items or [])
    doc = fitz.open(PDF_PATH)
    try:
        for spot in layout():
            page = doc[spot['page']]
            if spot['kind'] == 'box':
                if spot['key'] in ticks:
                    _tick(page, spot)
                continue
            text = values.get(spot['key'], '').translate(_PLAIN)
            if not text:
                continue
            size = _fit(text, spot['limit'] - spot['x0'] - 2)
            if spot['key'] == 'emergency' and (size is None or size < 7) and ', ' in text:
                # Small blank, long answer: name and relationship above, phone below
                lines = text.rsplit(', ', 1)
                small = [_fit(line, spot['limit'] - spot['x0'] - 2, 6.5, 5) for line in lines]
                if all(small):
                    for line, drop in zip(lines, (7, 0.5)):
                        _write(page, spot['x0'] + 1, spot['y'] - drop, line, min(small))
                    continue
            if size is None:
                # Never cut an answer short: print it in full on the addendum instead.
                items.append((spot['key'].replace('_', ' ').title(), text))
                text = 'See addendum'
                size = _fit(text, spot['limit'] - spot['x0'] - 2, smallest=3) or 3
            _write(page, spot['x0'] + 1, spot['y'] - 0.5, text, size)
        if items:
            _add_addendum(doc, values, items)
        return doc.tobytes(garbage=3, deflate=True)
    finally:
        doc.close()


def _add_addendum(doc, values, items):
    # Header band copied from the lease itself
    src = fitz.open(PDF_PATH)
    band_page = layout_page('lease_rent')
    title = src[band_page].search_for('PART 3')[0]
    band = fitz.Rect(48, 40, 564, title.y0 - 6)
    who = _join(values.get('lease_tenants'), values.get('lease_address'), sep='  |  ')
    body = f'<p>This addendum is part of the Residential Lease Agreement for {escape(who)}, starting ' \
           f'{escape(values.get("lease_start") or _BLANK)}.</p>'
    for heading, text in items:
        paras = ''.join(f'<p>{escape(p.strip())}</p>' for p in str(text).split('\n') if p.strip())
        body += f'<h3>{escape(heading)}</h3>{paras}'
    story = fitz.Story(html=body, user_css=(
        'body{font-family:sans-serif;font-size:10px;line-height:1.4} p{margin:0 0 6px}'
        'h3{font-size:11px;color:#1B365D;margin:10px 0 3px}'))
    more = True
    top = band.y1 + 34
    while more:
        page = doc.new_page(width=612, height=792)
        page.show_pdf_page(band, src, band_page, clip=band)
        _write(page, 54, band.y1 + 14, ADDENDUM_TITLE, 13, _NAVY)
        more, _ = story.place(fitz.Rect(54, top, 558, 625))
        out = BytesIO()
        writer = fitz.DocumentWriter(out)
        dev = writer.begin_page(fitz.Rect(0, 0, 612, 792))
        story.draw(dev)
        writer.end_page()
        writer.close()
        buf = fitz.open('pdf', out.getvalue())
        page.show_pdf_page(page.rect, buf, 0)
    for label, y in _ADDENDUM_ROWS.values():
        _write(page, 54, y, label, 9, (0, 0, 0))
        page.draw_line((180, y + 1.5), (330, y + 1.5), width=0.6)
        _write(page, 342, y, 'Printed Name / Date:', 9, (0, 0, 0))
        page.draw_line((432, y + 1.5), (558, y + 1.5), width=0.6)
    src.close()


# ── Text version (what the signing page shows) ────────────────────────────────

def fill_text(content: str, values: dict, ticks: set, items: list | None = None) -> str:
    boxes = {s['key'] for s in layout() if s['kind'] == 'box'}

    def sub(m):
        key = m.group(1)
        if key in boxes:
            return '[✓]' if key in ticks else '[ ]'
        return values.get(key) or _BLANK

    text = re.sub(r'\{\{nci_(\w+)\}\}', sub, content).strip()
    if items:
        text += f'\n\n{ADDENDUM_TITLE}\n\n' + '\n\n'.join(f'{h}: {t}' for h, t in items)
    return text


def signed_rent_terms(content: str) -> dict:
    """Billing terms printed on a signed NCI lease: due on the 1st, one late fee after the agreed day."""
    if not is_nci_text(content):
        return {}
    m = re.search(r'Late Fee: \$([\d.,]+) after the (\d+)\w* day', content)
    out = {'rentDueDay': '1st', 'lateFeeDaily': False}
    if m:
        out.update(lateFeeAmount=m.group(1).replace(',', ''), billLateFeeAfterDay=int(m.group(2)))
    return out


# ── Signing ───────────────────────────────────────────────────────────────────

def signing_fields(role: str) -> list[dict]:
    """What each person is asked for on the signing page."""
    if role not in _PARTIES:
        role = 'tenant'
    spot = [s for s in layout() if s['key'] == f'sig_{role}'][-1]
    labels = {'tenant': 'Tenant Signature', 'occupant': 'Tenant 2 / Co-Applicant Signature',
              'landlord': 'Authorized Signature'}
    where = {'page': spot['page'] + 1, 'x': round(spot['x0'] / 612, 4), 'y': round((spot['y'] - 16) / 792, 4),
             'height': 0.022, 'required': True}
    fields = []
    if role == 'tenant':
        for fid, label in (('agree_terms', 'I have read and agree to this lease, application and any addendum'),
                           ('agree_rules', 'I have reviewed the tenant selection criteria')):
            fields.append({**where, 'id': fid, 'type': 'checkbox', 'label': label, 'width': 0.04, 'stamp': False})
    fields.append({**where, 'id': f'{role}_signature', 'type': 'signature', 'label': labels[role],
                   'width': round((spot['limit'] - spot['x0']) / 612, 4)})
    fields.append({**where, 'id': f'{role}_signature_date', 'type': 'text', 'label': 'Date', 'x': 0.6, 'width': 0.15})
    return fields


def stamp(doc, values: dict) -> None:
    """Put each signer's signature, date and printed name on every one of their lines."""
    from .lease_stamp import _format_date, _stamp_signature

    lines = [(doc[s['page']], s['key'], s['x0'], s['limit'], s['y']) for s in layout()
             if s['key'].split('_')[0] in ('sig', 'date', 'namedate')]
    if len(doc) > page_count():
        last = doc[len(doc) - 1]
        for party, (_label, y) in _ADDENDUM_ROWS.items():
            lines += [(last, f'sig_{party}', 180, 330, y), (last, f'namedate_{party}', 432, 558, y)]
    for party in _PARTIES:
        ink = values.get(f'{party}_signature')
        if not (isinstance(ink, str) and ink.startswith('data:image')):
            continue
        date = _format_date(values.get(f'{party}_signature_date')).translate(_PLAIN)
        name = _clean(values.get(f'{party}_print_name')).translate(_PLAIN)
        for page, key, x0, limit, y in lines:
            if key == f'sig_{party}':
                if not _stamp_signature(page, fitz.Rect(x0, y - 6, limit, y), ink):
                    raise ValueError(f'Could not place signature ink on the lease PDF for: {party}_signature')
            elif key in (f'date_{party}', f'namedate_{party}'):
                text = _join(name, date, sep=' / ') if key.startswith('namedate') else date
                if text:
                    size = _fit(text, limit - x0 - 2, smallest=4.5) or 4.5
                    _write(page, x0 + 1, y - 0.5, text, size)
