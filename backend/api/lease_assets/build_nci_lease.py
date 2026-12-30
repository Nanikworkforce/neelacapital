"""
Rebuild the NCI lease master from the Word file (Windows + Microsoft Word + python-docx).

    python api/lease_assets/build_nci_lease.py "../NCI_Comprehensive_Lease_and_Application.docx"

The wording is taken from the Word file as is; the logo is added and the drafting note to have an
attorney review it is left out (the office asked for both). Writes, next to this file:
  nci_lease_template.docx  the Word file with the logo
  nci_lease_template.pdf   what the app fills in and signs
  nci_lease_layout.json    where every blank and tick box sits
  nci_lease_text.txt       the same wording as text, shown on the signing page
"""
import copy
import json
import re
import subprocess
import sys
from pathlib import Path

import docx
import fitz
from docx.enum.text import WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt

HERE = Path(__file__).resolve().parent
TOKEN = re.compile(r'_{3,}|☐')

# Every blank / tick box in reading order. sig_/date_/namedate_ are filled when that person signs.
KEYS = """
app_fee applicant_name sig_tenant date_tenant coapplicant_name sig_occupant date_occupant
address move_in rent deposit
name former_name dob ssn drivers_license phone email emergency
cur_address cur_city cur_dates cur_rent cur_landlord cur_landlord_phone reason_moving
prev_address prev_city prev_landlord prev_landlord_phone
employer position supervisor supervisor_phone employer_address employment_start income other_income
vehicle1 plate1 vehicle2 plate2 pets vaccinated_yes vaccinated_no bite_yes bite_no bite_details
evicted_yes evicted_no bankruptcy_yes bankruptcy_no convicted_yes convicted_no smoke_yes smoke_no
will_insure_yes will_insure_no military_yes military_no
sig_tenant date_tenant sig_occupant date_occupant
lease_tenants phone_email lease_address zip lease_start lease_rent lease_deposit late_fee late_after
repair1 repair2 repair3
utilities insurance_required insurance_recommended flood_not_aware flood_attached lead_post_1978 lead_pre_1978
sig_tenant namedate_tenant sig_occupant namedate_occupant sig_landlord date_landlord
""".split()


def _cell_props(cell, width, fill=None, border=None):
    pr = cell._tc.get_or_add_tcPr()
    pr.find(qn('w:tcW')).set(qn('w:w'), str(width))
    if fill:
        pr.find(qn('w:shd')).set(qn('w:fill'), fill)
    if border:
        b = OxmlElement('w:tcBorders')
        for side in ('top', 'left', 'bottom'):
            e = OxmlElement(f'w:{side}')
            for k, v in (('val', 'single'), ('sz', '8'), ('space', '0'), ('color', border)):
                e.set(qn(f'w:{k}'), v)
            b.append(e)
        pr.find(qn('w:tcW')).addnext(b)


def add_logo(d):
    """New white cell at the left of each navy header band, holding the NCI logo."""
    widths = (1560, 4420, 4100)
    for t in d.tables:
        if 'NEELA CAPITAL INVESTMENTS' not in t.rows[0].cells[0].text or len(t.columns) != 2:
            continue
        first = t.rows[0].cells[0]._tc
        first.addprevious(copy.deepcopy(first))
        grid = t._tbl.tblGrid
        grid.insert(0, copy.deepcopy(grid[0]))
        for col, w in zip(grid, widths):
            col.set(qn('w:w'), str(w))
        logo, name, contact = t.rows[0].cells
        _cell_props(logo, widths[0], 'FFFFFF', '1B365D')
        _cell_props(name, widths[1])
        _cell_props(contact, widths[2])
        for side in ('top', 'bottom', 'left', 'right'):
            logo._tc.tcPr.find(qn('w:tcMar')).find(qn(f'w:{side}')).set(qn('w:w'), '40')
        p = logo.paragraphs[0]
        for r in list(p.runs):
            r._r.getparent().remove(r._r)
        p.alignment = 1
        p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.SINGLE
        p.add_run().add_picture(str(HERE / 'nci_logo.png'), height=Inches(0.36))


def shrink_page_breaks(d):
    """The page-break lines spill over and leave empty pages in Word; make them take no room."""
    for p in d.paragraphs:
        if p._p.findall('.//' + qn('w:br') + f'[@{qn("w:type")}="page"]'):
            f = p.paragraph_format
            f.space_before = f.space_after = Pt(0)
            f.line_spacing_rule = WD_LINE_SPACING.EXACTLY
            f.line_spacing = Pt(1)
            prev = p._p.getprevious()
            if prev is not None and prev.tag == qn('w:p') and not ''.join(prev.itertext()).strip():
                prev.getparent().remove(prev)


def drop_attorney_note(d):
    notes = [p for p in d.paragraphs if p.text.strip().startswith('Note: Review final statutory language')]
    assert len(notes) <= 1
    for p in notes:
        for r in list(p.runs):
            r._r.getparent().remove(r._r)


def to_text(d):
    parts, keys, first_band = [], iter(KEYS), True
    fill = lambda s: TOKEN.sub(lambda _m: '{{nci_%s}}' % next(keys), s)
    for el in d.element.body:
        if el.tag == qn('w:p'):
            s = docx.text.paragraph.Paragraph(el, d).text.strip()
            if s:
                parts.append(fill(s))
        elif el.tag == qn('w:tbl'):
            t = docx.table.Table(el, d)
            rows = [[c.text.strip().replace('\n', ' ') for c in r.cells] for r in t.rows]
            if 'NEELA CAPITAL INVESTMENTS' in rows[0]:
                if first_band:
                    parts.append('\n'.join(c for c in rows[0] if c))
                first_band = False
                continue
            if rows[0][:2] == ['Name', 'Relationship']:
                rows = [rows[0]] + [['{{nci_occ%d_%s}}' % (i, k) for k in ('name', 'relationship', 'age', 'dob')]
                                    for i in range(1, len(rows))]
            parts.append('\n'.join('  |  '.join(fill(c) for c in r if c) for r in rows))
    assert next(keys, None) is None, 'KEYS does not match the document'
    return '\n\n'.join(parts) + '\n'


def layout(pdf):
    spots, keys, occ = [], iter(KEYS), []
    for pno, page in enumerate(pdf):
        cells = []
        for t in page.find_tables().tables:
            cells += [fitz.Rect(c) for c in t.cells if c]
            if [str(x) for x in t.extract()[0][:2]] == ['Name', 'Relationship']:
                for i, row in enumerate(t.rows[1:], 1):
                    for k, c in zip(('name', 'relationship', 'age', 'dob'), row.cells):
                        r = fitz.Rect(c)
                        occ.append({'key': f'occ{i}_{k}', 'kind': 'blank', 'page': pno, 'x0': r.x0 + 5,
                                    'x1': r.x1 - 5, 'limit': r.x1 - 3, 'y': (r.y0 + r.y1) / 2 + 3})
        for b in page.get_text('rawdict')['blocks']:
            for line in b.get('lines', []):
                ch = [c for s in line['spans'] for c in s['chars']]
                for m in TOKEN.finditer(''.join(c['c'] for c in ch)):
                    a, z = ch[m.start()], ch[m.end() - 1]
                    mid = fitz.Point((a['bbox'][0] + z['bbox'][2]) / 2, (a['bbox'][1] + a['bbox'][3]) / 2)
                    limit = next((c.x1 - 3 for c in cells if mid in c), page.rect.x1 - 56)
                    after = next((c['bbox'][0] - 2 for c in ch[m.end():] if c['c'].strip()), None)
                    if after:
                        limit = min(limit, after)
                    spots.append({'key': next(keys), 'kind': 'box' if m.group() == '☐' else 'blank', 'page': pno,
                                  'x0': a['bbox'][0], 'x1': z['bbox'][2], 'limit': limit, 'y': a['origin'][1]})
    assert next(keys, None) is None, 'KEYS does not match the PDF'
    assert len(occ) == 12
    return [{k: round(v, 2) if isinstance(v, float) else v for k, v in s.items()} for s in spots + occ]


def main(src):
    d = docx.Document(src)
    drop_attorney_note(d)
    text = to_text(d)
    add_logo(d)
    shrink_page_breaks(d)
    out = HERE / 'nci_lease_template.docx'
    raw = HERE / 'nci_lease_raw.pdf'
    d.save(out)
    subprocess.run(['powershell', '-NoProfile', '-Command', (
        "$w=New-Object -ComObject Word.Application; try { "
        f"$x=$w.Documents.Open('{out}',$false,$true); $x.ExportAsFixedFormat('{raw}',17); $x.Close($false) "
        "} finally { $w.Quit() }")], check=True)
    pdf = fitz.open(raw)
    assert all(p.get_text().strip() for p in pdf), 'There is an empty page'
    spots = layout(pdf)
    pdf.set_metadata({'title': 'NCI Comprehensive Lease and Application', 'author': 'Neela Capital Investments'})
    pdf.save(HERE / 'nci_lease_template.pdf', garbage=4, deflate=True)
    print(len(pdf), 'pages,', len(spots), 'spots')
    pdf.close()
    raw.unlink()
    (HERE / 'nci_lease_layout.json').write_text(json.dumps(spots, indent=0), encoding='utf-8')
    (HERE / 'nci_lease_text.txt').write_text(text, encoding='utf-8')


if __name__ == '__main__':
    main(sys.argv[1])
