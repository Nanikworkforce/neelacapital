"""
Fill the polished Neela Texas lease PDF (logo + layout preserved) by overlaying
values onto underscore blanks and checkbox glyphs.
"""
from __future__ import annotations

import logging
import re
from io import BytesIO
from pathlib import Path
from typing import Any

import fitz

logger = logging.getLogger(__name__)

TEMPLATE_PDF_PATH = Path(__file__).resolve().parent / "lease_assets" / "neela_texas_lease_template.pdf"
_CHECK_EMPTY = ("☐", "□", "❑", "❒")


def template_pdf_available() -> bool:
    return TEMPLATE_PDF_PATH.is_file()


def flatten_form_fields(pdf_bytes: bytes) -> bytes:
    """
    Bake AcroForm widgets into page content so filled values look like normal
    printed text (no blue/lavender field backgrounds in PDF viewers).

    No-widget PDFs are returned unchanged — re-saving a ~5MB branded lease on
    every preview was a major source of slow admin/tenant loads.
    """
    if not pdf_bytes:
        return pdf_bytes
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        has_widgets = any(bool(list(page.widgets() or [])) for page in doc)
        if not has_widgets:
            return pdf_bytes
        if hasattr(doc, "bake"):
            doc.bake(annots=True, widgets=True)
        out = BytesIO()
        doc.save(out, deflate=True, garbage=3)
        out.seek(0)
        return out.read()
    finally:
        doc.close()


def _is_checked(value: Any) -> bool:
    if value is True:
        return True
    s = str(value or "").strip().lower()
    return s in ("[x]", "[✓]", "[✔]", "x", "true", "1", "yes", "on", "☑", "✓", "✔")


def _is_empty_fill(value: Any) -> bool:
    if value is None:
        return True
    text = str(value).strip()
    if not text:
        return True
    if re.fullmatch(r"_+", text):
        return True
    if text.startswith("[_"):
        return True
    return False


def _money_text(value: Any) -> str | None:
    if _is_empty_fill(value):
        return None
    return str(value).strip().lstrip("$").strip() or None


def _plain_text(value: Any) -> str | None:
    if _is_empty_fill(value):
        return None
    text = str(value).strip()
    # Skip leftover checkbox tokens accidentally mapped to blanks
    if text in ("[x]", "[ ]", "[X]", "[✓]", "[✔]"):
        return None
    return text


def _line_chars(line: dict) -> list[dict]:
    chars: list[dict] = []
    for sp in line.get("spans", []):
        chars.extend(sp.get("chars") or [])
    return chars


def _line_text(chars: list[dict]) -> str:
    return "".join(c.get("c", "") for c in chars)


def _underscore_runs(chars: list[dict]) -> list[tuple[int, int]]:
    runs: list[tuple[int, int]] = []
    i = 0
    n = len(chars)
    while i < n:
        if chars[i].get("c") == "_":
            j = i
            while j < n and chars[j].get("c") == "_":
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
        b = c.get("bbox")
        if not b:
            continue
        xs0.append(b[0])
        ys0.append(b[1])
        xs1.append(b[2])
        ys1.append(b[3])
    if not xs0:
        return fitz.Rect(0, 0, 0, 0)
    return fitz.Rect(min(xs0), min(ys0), max(xs1), max(ys1))


def _fill_blank(page: fitz.Page, rect: fitz.Rect, text: str, fontsize: float = 10.0) -> None:
    """White out only enough of the blank for the value, then write it.

    Full-run whiteout made short values look empty (huge blank white gaps).
    Cover text-width only so leftover underscores remain and the fill reads clearly.
    """
    if rect.is_empty or not text:
        return

    size = max(8.0, min(fontsize, max(8.0, rect.height * 1.05)))
    max_w = max(8.0, rect.width - 1.0)
    # Approx Helvetica width ~0.5em; shrink / truncate to fit the blank
    while size >= 7.5 and (len(text) * size * 0.50) > max_w:
        size -= 0.35
    fitted = text
    while fitted and (len(fitted) * size * 0.50) > max_w:
        fitted = fitted[:-1]
    if not fitted:
        fitted = text[:1]

    text_w = max(size * 1.2, len(fitted) * size * 0.50)
    cover_w = min(rect.width + 0.5, text_w + 3.0)
    cover = fitz.Rect(
        rect.x0 - 0.4,
        rect.y0 - 0.6,
        rect.x0 + cover_w,
        rect.y1 + 0.6,
    )
    page.draw_rect(cover, color=(1, 1, 1), fill=(1, 1, 1), width=0)

    baseline = fitz.Point(rect.x0 + 0.4, rect.y1 - 0.6)
    page.insert_text(
        baseline,
        fitted,
        fontsize=size,
        fontname="helv",
        color=(0, 0, 0),
    )


def _queue_checkbox(page: fitz.Page, box_rect: fitz.Rect, pending_marks: list) -> None:
    """Keep the printed ☐ and queue a tick to draw inside it."""
    if box_rect.is_empty:
        return
    pending_marks.append(box_rect)


def _visible_box(glyph_rect: fitz.Rect) -> fitz.Rect:
    """Approximate the drawn square of a ☐ glyph inside its (taller) font bbox."""
    side = min(glyph_rect.width * 0.82, glyph_rect.height * 0.62)
    cx = (glyph_rect.x0 + glyph_rect.x1) / 2
    bottom = glyph_rect.y1 - glyph_rect.height * 0.22
    return fitz.Rect(cx - side / 2, bottom - side, cx + side / 2, bottom)


def _draw_tick(page: fitz.Page, glyph_rect: fitz.Rect) -> None:
    box = _visible_box(glyph_rect)
    w, h = box.width, box.height
    page.draw_polyline(
        [
            fitz.Point(box.x0 + w * 0.18, box.y0 + h * 0.52),
            fitz.Point(box.x0 + w * 0.42, box.y0 + h * 0.80),
            fitz.Point(box.x0 + w * 0.86, box.y0 + h * 0.12),
        ],
        color=(0, 0, 0),
        width=max(1.0, w * 0.14),
        closePath=False,
        lineCap=1,
        lineJoin=1,
    )


def _draw_checkbox_marks(page: fitz.Page, marks: list[fitz.Rect]) -> None:
    for box_rect in marks:
        _draw_tick(page, box_rect)


class _FontCache:
    """Reuse the lease's own embedded fonts so reflowed text matches the document."""

    def __init__(self, doc: fitz.Document):
        self.doc = doc
        self._by_base: dict[str, tuple[str, fitz.Font] | None] = {}
        self._inserted: set[tuple[int, str]] = set()
        self._xrefs: dict[str, int] = {}
        for page in doc:
            for xref, _ext, ftype, basefont, _name, _enc in page.get_fonts():
                base = basefont.split("+", 1)[-1]
                if ftype == "TrueType" and base not in self._xrefs:
                    self._xrefs[base] = xref

    def get(self, base: str) -> tuple[str, fitz.Font] | None:
        if base in self._by_base:
            return self._by_base[base]
        entry = None
        xref = self._xrefs.get(base)
        if xref:
            try:
                _n, _e, _t, buf = self.doc.extract_font(xref)
                if buf:
                    alias = "nl_" + re.sub(r"[^A-Za-z0-9]", "", base)[:20]
                    entry = (alias, fitz.Font(fontbuffer=buf), buf)
            except Exception as e:
                logger.warning("Could not extract lease font %s: %s", base, e)
        self._by_base[base] = entry
        return entry

    def ensure_on_page(self, page: fitz.Page, base: str) -> tuple[str, fitz.Font] | None:
        entry = self.get(base)
        if entry is None:
            return None
        alias, font, buf = entry
        key = (page.number, alias)
        if key not in self._inserted:
            page.insert_font(fontname=alias, fontbuffer=buf)
            self._inserted.add(key)
        return alias, font


def _span_chars(line: dict) -> list[dict]:
    out = []
    for sp in line.get("spans", []):
        base = str(sp.get("font") or "").split("+", 1)[-1]
        for c in sp.get("chars") or []:
            out.append({**c, "_font": base, "_size": float(sp.get("size") or 10.0), "_color": sp.get("color", 0)})
    return out


def _rgb(color_int: int) -> tuple[float, float, float]:
    c = int(color_int or 0) & 0xFFFFFF
    return ((c >> 16) / 255.0, ((c >> 8) & 0xFF) / 255.0, (c & 0xFF) / 255.0)


_RIGHT_MARGIN = 545.0


def _plan_reflow(chars: list[dict], filled: dict[int, tuple]) -> dict | None:
    """filled: run_start_index -> (run_end_index, value[, underline]). Returns redact rect + tail."""
    if not filled:
        return None
    start = min(filled)
    tail = chars[start:]
    if not tail:
        return None
    ys0 = [c["bbox"][1] for c in tail]
    ys1 = [c["bbox"][3] for c in tail]
    band_top = min(ys0) + 1.5
    band_bot = max(ys1) - 1.5
    rect = fitz.Rect(tail[0]["bbox"][0] - 0.3, band_top, max(c["bbox"][2] for c in tail) + 0.6, band_bot)
    return {"start": start, "rect": rect, "filled": filled}


def _draw_reflow(page: fitz.Page, chars: list[dict], plan: dict, fonts: _FontCache, value_size: float,
                 check_shift: dict) -> None:
    start = plan["start"]
    filled = plan["filled"]
    # Values use regular Calibri: the bold subset lacks many glyphs (x, J, @, +).
    value_font = fonts.ensure_on_page(page, "Calibri")
    if value_font:
        all_values = "".join(entry[1] for entry in filled.values())
        if any(not value_font[1].has_glyph(ord(ch)) for ch in all_values if not ch.isspace()):
            value_font = None
    baseline = chars[start]["origin"][1]
    x0 = chars[start]["bbox"][0]

    # Build drawing segments: ("value", text, underline) | ("text", ...) | ("box", ...)
    segments: list[tuple] = []
    i, n = start, len(chars)
    while i < n:
        if i in filled:
            entry = filled[i]
            end, value = entry[0], entry[1]
            underline = bool(entry[2]) if len(entry) > 2 else False
            segments.append(("value", value, underline))
            i = end
            continue
        c = chars[i]
        if "Symbol" in c["_font"]:
            segments.append(("box", c))
            i += 1
            continue
        j = i
        while j < n and j not in filled and chars[j]["_font"] == c["_font"] and "Symbol" not in chars[j]["_font"]:
            j += 1
        segments.append(("text", "".join(ch["c"] for ch in chars[i:j]), c["_font"], c["_size"], c["_color"]))
        i = j

    def seg_width(seg, vsize):
        if seg[0] == "value":
            return value_font[1].text_length(seg[1], vsize) if value_font else len(seg[1]) * vsize * 0.5
        if seg[0] == "box":
            b = seg[1]["bbox"]
            return b[2] - b[0]
        f = fonts.get(seg[2])
        return f[1].text_length(seg[1], seg[3]) if f else len(seg[1]) * seg[3] * 0.5

    vsize = value_size
    while vsize > 7.0 and x0 + sum(seg_width(s, vsize) for s in segments) > _RIGHT_MARGIN:
        vsize -= 0.25

    x = x0
    for seg in segments:
        w = seg_width(seg, vsize)
        if seg[0] == "value":
            if value_font:
                page.insert_text(fitz.Point(x, baseline), seg[1], fontname=value_font[0], fontsize=vsize, color=(0, 0, 0))
            else:
                page.insert_text(fitz.Point(x, baseline), seg[1], fontname="helv", fontsize=vsize * 0.92, color=(0, 0, 0))
            if seg[2]:
                # Short underline under initials so prefilled values read like a signed blank.
                uy = baseline + 1.6
                page.draw_line(fitz.Point(x, uy), fitz.Point(x + max(w, vsize * 1.2), uy), color=(0, 0, 0), width=0.75)
        elif seg[0] == "box":
            b = fitz.Rect(seg[1]["bbox"])
            moved = fitz.Rect(x, b.y0, x + b.width, b.y1)
            vb = _visible_box(moved)
            page.draw_rect(vb, color=(0, 0, 0), width=0.6)
            check_shift[(round(b.x0, 1), round(b.y0, 1))] = x - b.x0
        else:
            f = fonts.ensure_on_page(page, seg[2])
            page.insert_text(
                fitz.Point(x, baseline), seg[1],
                fontname=f[0] if f else "helv", fontsize=seg[3], color=_rgb(seg[4]),
            )
        x += w


_NA_KEY = "{{__na__}}"


def _is_signing_line(text: str, replacements: dict[str, Any]) -> bool:
    """Blanks filled when the parties sign (signatures, dates, tenant initials)."""
    t = " ".join(text.split())
    if t.startswith("Occupant's Signature"):
        if not _plain_text(replacements.get("{{occupant_print_name}}")):
            return False  # no occupant: whole block reads N/A
        # Prefill with initials when provided (e.g. verbal deal / no e-sign for occupant).
        if _plain_text(replacements.get("{{occupant_initials}}")):
            return False
        return True
    return (
        "Signature" in t
        or "Date:" in t
        or "Lessee received" in t
        or t.startswith("Tenant _")
        or t.startswith("Initials:")
    )


def _write_runs(page, chars, runs, values: list[str | None], fontsize: float) -> None:
    for run, value in zip(runs, values):
        if not value:
            continue
        _fill_blank(page, _bbox_for_range(chars, run[0], run[1]), value, fontsize=fontsize)


def _resolve_blank_line(text: str, counters: dict[str, int]) -> list[str] | None:
    """
    Return replacement keys for underscore runs on this line (left-to-right),
    or None if the line is not a known fillable blank line.
    """
    t = " ".join(text.split())

    def take(name: str) -> int:
        n = counters.get(name, 0)
        counters[name] = n + 1
        return n

    # --- Unique / high-priority patterns ---
    if t.startswith("Tenant's Name:"):
        take("tenant_name")
        return ["{{tenant_name}}"]
    if t.startswith("Tenant's Phone:"):
        return ["{{tenant_phone}}"]
    if t.startswith("Tenant's Email:"):
        return ["{{tenant_email}}"]
    if t.startswith("Occupants:"):
        return ["{{occupants}}"]
    if t.startswith("Occupant's Phone:"):
        return ["{{occupant_phone}}"]
    if t.startswith("Occupant's Signature"):
        # Signature blank + Date blank; initials prefill signature when set.
        return ["{{occupant_initials}}", "{{occupant_sign_date}}"]
    if t.startswith("Property Address:"):
        return ["{{property_address}}"]
    if t.startswith("Residence Type:"):
        return ["{{residence_type}}"]
    if t.startswith("Bedroom(s):"):
        return ["{{bedrooms}}"]
    if t.startswith("Bathroom(s):"):
        return ["{{bathrooms}}"]
    tn = t.replace("\u2010", "-")
    if "Semi-furnished (" in tn:
        return ["{{furnish_semi_items}}"]
    if "Fully furnished (" in tn:
        return ["{{furnish_full_items}}"]
    if t.startswith("Appliances Included:"):
        return ["{{appliances_list}}"]
    if t.startswith("Monthly Rent:"):
        return ["{{rent_amount}}"]
    if "otherwise agreed as" in t and "of the month" in t:
        return ["{{rent_due_day}}"]
    if t.startswith("☐ Other:") or t.startswith("Other:"):
        # Payment other vs utilities other vs amounts other — use counters
        n = take("other_blank")
        if n == 0:
            return ["{{payment_other}}"]
        if n == 1:
            return ["{{utilities_other}}"]
        # Amounts page: Other: ____ $____
        return ["{{due_other_label}}", "{{due_other_amount}}"]
    # Month-to-month: start-date blank is on the continuation line
    if t.startswith("________________") and "and terminates upon either the Landlord or Tenant" in t:
        return ["{{lease_start_date}}"]
    if "of at least" in t and "days" in t and "_" in text:
        return ["{{notice_days}}"]
    if "Standard lease: This Agreement has a start date of" in t:
        # start + possibly "end date of" on same line; end often continues next line
        if "end date of" in t and text.count("_") > 10:
            counters["await_end_date"] = 1
            return ["{{lease_start_date}}"]
        return ["{{lease_start_date}}"]
    if t.startswith("________________") and t.rstrip().endswith("."):
        # Standard-lease end-date continuation: ______________________.
        n = take("std_end_cont")
        if n == 0:
            return ["{{lease_end_date}}"]
    if "and an end date of" in t and "_" in text:
        return ["{{lease_end_date}}"]
    if "The Tenant is permitted to move in on" in t:
        return ["{{early_move_in_date}}", "{{early_move_in_prorated}}"]
    if "A security deposit of $" in t or "A security deposit of $" in text or (
        "A security deposit of" in t and "$" in t
    ):
        return ["{{deposit_amount}}"]
    if "The Tenant shall pre-pay rent of" in t:
        # amount on this line; period may continue next lines — fill first run only here
        return ["{{prepaid_rent_amount}}"]
    if "for the period" in t and "pre-pay" not in t:
        # period blanks (may be two dates)
        return ["{{prepaid_rent_period}}"]
    if "fixed amount equal to" in t:
        return ["{{late_fee_amount}}"]
    if "a penalty equal to" in t and ("$" in t or "☐ $" in text or "☐ $" in t):
        return ["{{nsf_amount}}"]
    if "following utilities and services:" in t:
        # blank may be on next line — if this line has underscores
        if "_" in text:
            return ["{{utilities_list}}"]
    if t.startswith("______________________________________________") and counters.get("await_util_list"):
        counters["await_util_list"] = 0
        return ["{{utilities_list}}"]
    if "Pets are allowed subject to the following:" in t:
        return ["{{pet_terms}}"]
    if t.startswith("Pet Fee:"):
        n = take("pet_fee")
        return ["{{pet_fee}}"] if n == 0 else ["{{due_pet_fee}}"]
    if "shall be completed by" in t:
        return ["{{inspection_by}}"]
    if "Smoking is permitted only in the following areas:" in t:
        if "_" in text:
            return ["{{smoking_areas}}"]
    if "minimum liability coverage of" in t:
        return ["{{insurance_min}}"]
    # Landlord initials are fixed (NCI); tenant initials are stamped at signing
    if t.startswith("Initials:") and "Landlord" in t:
        return ["{{landlord_initials}}", ""]
    if "Agent has informed the lessor" in t or t.startswith("Landlord _"):
        return ["{{landlord_initials}}"]
    if t.startswith("Landlord's Name:"):
        # Page 1 is already filled with NEELA; only blank ones need fill
        if "_" in text:
            return ["{{landlord_name}}"]
    if t.startswith("Mailing Address:"):
        # p1 landlord, p4 landlord (blank if needed), p5 tenant mailing
        n = take("mailing")
        if n == 0:
            return ["{{landlord_address}}"]
        if n == 1:
            return ["{{landlord_address}}"]
        return ["{{tenant_mailing_address}}"]
    if "no more than" in t and "hours" in t:
        return ["{{guest_hours}}"]
    # Execution block Print Name lines: landlord, tenant, occupant (in that order)
    if t.startswith("Print Name:"):
        n = take("print_name")
        return [
            ("{{landlord_print_name}}", "{{tenant_print_name}}", "{{occupant_print_name}}")[n]
            if n < 3
            else ""
        ]
    # NSF clause wraps: "...a penalty equal to" / "☐ $____ ☐ the maximum allowable..."
    if "maximum allowable statutory" in t and "$" in t:
        return ["{{nsf_amount}}"]
    # Guests clause wraps: "...no more" / "than ______ hours."
    if t.startswith("than") and "hours" in t:
        return ["{{guest_hours}}"]
    if "Within" in t and "hours of the Tenant" in t and "occupancy" in t:
        return ["{{occupancy_accept_hours}}"]
    if "by providing" in t and "hours' notice" in t:
        return ["{{entry_notice_hours}}"]
    if "cure such violation within" in t:
        return ["{{default_cure_days}}"]
    if "continues for" in t and "days after the Tenant" in t:
        return ["{{landlord_default_days}}"]
    if t.startswith("Co-Signer's Name:"):
        return ["{{cosigner_name}}"]
    if t.startswith("Co-Signer's Address:"):
        return ["{{cosigner_address}}"]
    if t.startswith("Co-Signer's Phone:"):
        return ["{{cosigner_phone}}"]
    if "First (1st) Month's Rent:" in t:
        return ["{{due_first_month}}"]
    if t.startswith("Security Deposit:") and "$" in t:
        return ["{{due_deposit}}"]
    if t.startswith("Pre-Paid Rent:"):
        return ["{{due_prepaid}}"]
    if t.startswith("Total Due at Signing:"):
        return ["{{due_total}}"]
    if "Known lead-based paint and/or hazards are present" in t and "_" in text:
        return ["{{lead_explain}}"]
    if "The Landlord is responsible for the following utilities and services:" in t and "_" not in text:
        counters["await_util_list"] = 1
        return None
    if "Smoking is permitted only in the following areas:" in t and "_" not in text:
        counters["await_smoking"] = 1
        return None
    if counters.get("await_smoking") and "_" in text:
        counters["await_smoking"] = 0
        return ["{{smoking_areas}}"]

    # Continuation end-date line for standard lease
    if counters.get("await_end_date") and t.startswith("________________"):
        counters["await_end_date"] = 0
        return ["{{lease_end_date}}"]

    # Prepaid period continuation
    if counters.get("await_prepaid_period") and "_" in text:
        counters["await_prepaid_period"] = 0
        return ["{{prepaid_rent_period}}"]
    if "The Tenant shall pre-pay rent of" in t and "period" not in t:
        counters["await_prepaid_period"] = 1

    return None


def _resolve_checkbox_line(text: str, counters: dict[str, int]) -> str | None:
    """Return replacement key for a line that begins with an empty checkbox."""
    t = " ".join(text.split())
    # Strip leading checkbox glyph for matching
    for g in _CHECK_EMPTY:
        if t.startswith(g):
            t = t[len(g) :].strip()
            break

    def take(name: str) -> int:
        n = counters.get(name, 0)
        counters[name] = n + 1
        return n

    t = t.replace("\u2010", "-")
    if t == "Unfurnished":
        return "{{furnished_none}}"
    if t.startswith("Semi-furnished"):
        return "{{furnished_semi}}"
    if t.startswith("Fully furnished"):
        return "{{furnished_full}}"

    rules = [
        ("ACH (electronic bank transfer)", "{{pay_ach}}"),
        ("Cash", "{{pay_cash}}"),
        ("Check", "{{pay_check}}"),
        ("Zelle: neelarealestatellc@gmail.com", "{{pay_zelle}}"),
        ("Month-to-month: This Agreement is a month-to-month lease", "{{term_month_to_month}}"),
        ("Standard lease: This Agreement has a start date of", "{{term_standard}}"),
        ("The Tenant is not permitted to move into the Property before the Start Date.", "{{early_move_in_no}}"),
        ("The Tenant is permitted to move in on", "{{early_move_in_yes}}"),
        ("No security deposit is required as part of this Agreement.", "{{deposit_none}}"),
        ("A security deposit of", "{{deposit_required}}"),
        ("The Tenant is not required to pre-pay rent other than the 1st month's rent", "{{prepaid_none}}"),
        ("The Tenant shall pre-pay rent of", "{{prepaid_required}}"),
        ("The Landlord is not responsible for any utilities and services.", "{{utilities_tenant}}"),
        ("The Landlord is responsible for the following utilities and services:", "{{utilities_landlord}}"),
        ("Water", "{{util_water}}"),
        ("Electricity", "{{util_electricity}}"),
        ("Gas", "{{util_gas}}"),
        ("Internet", "{{util_internet}}"),
        ("No pets are allowed on the Property except for animals legally recognized", "{{pets_none}}"),
        ("Pets are allowed subject to the following:", "{{pets_allowed}}"),
        ("No move-in inspection is required to be completed as part of this Agreement.", "{{inspection_none}}"),
        ("A move-in inspection is required and shall be completed by", "{{inspection_required}}"),
        ("Smoking is not permitted anywhere on the Property.", "{{smoking_no}}"),
        ("Smoking is permitted only in the following areas:", "{{smoking_yes}}"),
        ("The Tenant is not legally obligated to obtain or maintain renters insurance", "{{insurance_optional}}"),
        ("The Tenant is required to obtain and maintain renters insurance", "{{insurance_required}}"),
        ("The Property was constructed prior to January 1, 1978.", "{{lead_pre_1978}}"),
        ("The Property was constructed on or after January 1, 1978", "{{lead_post_1978}}"),
        ("There is no co-signer to this Agreement", "{{cosigner_none}}"),
        ("The following co-signer personally guarantees", "{{cosigner_yes}}"),
        ("Must Not", "{{electricity_must_not}}"),
        ("Must", "{{electricity_must}}"),
        ("Lessor has no knowledge of lead-based paint", "{{lead_no_knowledge}}"),
        ("Known lead-based paint and/or hazards are present", "{{lead_known}}"),
        ("Lessor has no reports or records pertaining to lead-based paint", "{{lead_no_reports}}"),
        ("Lessor has provided the lessee with all available records", "{{lead_has_reports}}"),
        ("The Landlord is aware that the dwelling you are renting is in a 100-year floodplain.", "{{flood_yes}}"),
        # Final PDF may glue the next sentence onto this line (no space after period)
        ("The Landlord is not aware that the dwelling you are renting is in a 100-year floodplain", "{{flood_no}}"),
    ]
    if t.startswith("Other:"):
        n = take("other_check")
        return "{{pay_other}}" if n == 0 else "{{util_other}}"

    # Prefer longer needles first
    rules.sort(key=lambda x: len(x[0]), reverse=True)
    for needle, key in rules:
        # Exact for short utility/payment labels so "Cash" doesn't match longer text
        if len(needle) <= 12:
            head = t.split()[0] if t.split() else t
            # Allow "Cash" / "Check" / "Water" / "Gas" / "Internet" / "Electricity" / "Must"
            if head.rstrip(":") == needle.rstrip(":") or t == needle or t.startswith(needle + " "):
                return key
            continue
        if t == needle or t.startswith(needle):
            return key
    return None


def _value_for_key(key: str, replacements: dict[str, Any]) -> str | None:
    raw = replacements.get(key)
    money_keys = {
        "{{rent_amount}}",
        "{{deposit_amount}}",
        "{{early_move_in_prorated}}",
        "{{prepaid_rent_amount}}",
        "{{late_fee_amount}}",
        "{{nsf_amount}}",
        "{{pet_fee}}",
        "{{insurance_min}}",
        "{{due_first_month}}",
        "{{due_deposit}}",
        "{{due_prepaid}}",
        "{{due_pet_fee}}",
        "{{due_other_amount}}",
        "{{due_total}}",
    }
    if key in money_keys:
        return _money_text(raw)
    return _plain_text(raw)


def _replace_term_note(page: fitz.Page, fonts: _FontCache, note_text: str) -> bool:
    """Swap the month-to-month note (after its bold label) for the approved 12-month wording."""
    lines = []
    collecting = False
    for block in page.get_text("dict").get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            spans = line.get("spans") or []
            text = "".join(s.get("text", "") for s in spans)
            if not collecting and "LEASE TERM NOTE" in text:
                collecting = True
            if collecting:
                lines.append((line, spans))
                if "establish a 12-month tenancy" in text:
                    collecting = False
                    break
        if lines and not collecting:
            break
    if not lines or collecting:
        return False

    first_line, first_spans = lines[0]
    label = next((s for s in first_spans if "LEASE TERM NOTE" in s.get("text", "")), None)
    if label is None:
        return False
    size = float(label.get("size") or 11.0)
    start_x = label["bbox"][2]
    left_x = first_line["bbox"][0]
    baselines = [ln["spans"][0]["origin"][1] for ln, _s in lines if ln.get("spans")]
    line_gap = (baselines[1] - baselines[0]) if len(baselines) > 1 else size * 1.32

    page.add_redact_annot(fitz.Rect(start_x + 0.5, first_line["bbox"][1], _RIGHT_MARGIN + 6, first_line["bbox"][3]), fill=None)
    for ln, _s in lines[1:]:
        b = ln["bbox"]
        page.add_redact_annot(fitz.Rect(b[0] - 1, b[1], _RIGHT_MARGIN + 6, b[3]), fill=None)
    page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_NONE)

    body = fonts.ensure_on_page(page, "Calibri")
    if body and any(not body[1].has_glyph(ord(ch)) for ch in note_text if not ch.isspace()):
        body = None
    fontname = body[0] if body else "helv"
    fsize = size if body else size * 0.92

    def width(s: str) -> float:
        return body[1].text_length(s, fsize) if body else fitz.get_text_length(s, fontname="helv", fontsize=fsize)

    x, y = start_x + width(" "), baselines[0]
    line_words: list[str] = []
    for word in note_text.split():
        trial = " ".join(line_words + [word])
        if line_words and x + width(trial) > _RIGHT_MARGIN:
            page.insert_text(fitz.Point(x, y), " ".join(line_words), fontname=fontname, fontsize=fsize, color=(0, 0, 0))
            x, y, line_words = left_x, y + line_gap, [word]
        else:
            line_words.append(word)
    if line_words:
        page.insert_text(fitz.Point(x, y), " ".join(line_words), fontname=fontname, fontsize=fsize, color=(0, 0, 0))
    return True


def render_filled_template_pdf(replacements: dict[str, Any]) -> bytes:
    """Overlay lease field values onto the branded Neela Texas lease PDF."""
    if not template_pdf_available():
        raise FileNotFoundError(f"Lease template PDF missing: {TEMPLATE_PDF_PATH}")

    doc = fitz.open(str(TEMPLATE_PDF_PATH))
    out = BytesIO()
    counters: dict[str, int] = {}
    fonts = _FontCache(doc)
    try:
        note_text = _plain_text(replacements.get("{{term_note_text}}")) or ""
        for page in doc:
            if note_text and page.number == 0:
                _replace_term_note(page, fonts, note_text)
            pending_checks: list[fitz.Rect] = []
            pending_reflows: list[tuple[list[dict], dict, float]] = []
            raw = page.get_text("rawdict")
            for block in raw.get("blocks", []):
                if block.get("type") != 0:
                    continue
                for line in block.get("lines", []):
                    chars = _span_chars(line)
                    if not chars:
                        continue
                    text = _line_text(chars)
                    fontsize = 10.0
                    if line.get("spans"):
                        try:
                            fontsize = float(line["spans"][0].get("size") or 10.0)
                        except (TypeError, ValueError):
                            pass

                    # Leading checkbox
                    if chars and chars[0].get("c") in _CHECK_EMPTY:
                        key = _resolve_checkbox_line(text, counters)
                        if key and _is_checked(replacements.get(key)):
                            _queue_checkbox(page, _bbox_for_range(chars, 0, 1), pending_checks)

                    # Inline mid-line checkboxes (late fee / NSF)
                    if "one time" in text or "for each day" in text:
                        for ci, ch in enumerate(chars):
                            if ch.get("c") not in _CHECK_EMPTY:
                                continue
                            after = _line_text(chars[ci + 1 : ci + 48]).strip().lower()
                            if after.startswith("one time") and _is_checked(
                                replacements.get("{{late_fee_one_time}}")
                            ):
                                _queue_checkbox(
                                    page, _bbox_for_range(chars, ci, ci + 1), pending_checks
                                )
                            # "for each day" may wrap, leaving only "for" on this line
                            elif after.startswith("for") and _is_checked(
                                replacements.get("{{late_fee_daily}}")
                            ):
                                _queue_checkbox(
                                    page, _bbox_for_range(chars, ci, ci + 1), pending_checks
                                )

                    if "maximum allowable statutory" in text or "penalty equal to" in text:
                        for ci, ch in enumerate(chars):
                            if ch.get("c") not in _CHECK_EMPTY:
                                continue
                            after = _line_text(chars[ci + 1 : ci + 60]).strip()
                            if after.lstrip().startswith("$") and _is_checked(
                                replacements.get("{{nsf_fixed}}")
                            ):
                                _queue_checkbox(
                                    page, _bbox_for_range(chars, ci, ci + 1), pending_checks
                                )
                            elif "maximum allowable" in after and _is_checked(
                                replacements.get("{{nsf_max_statutory}}")
                            ):
                                _queue_checkbox(
                                    page, _bbox_for_range(chars, ci, ci + 1), pending_checks
                                )

                    runs = _underscore_runs(chars)
                    if not runs:
                        continue

                    keys = _resolve_blank_line(text, counters)
                    if not keys:
                        if _is_signing_line(text, replacements):
                            continue
                        keys = [_NA_KEY] * len(runs)
                    elif len(keys) < len(runs) and not _is_signing_line(text, replacements):
                        keys = list(keys) + [_NA_KEY] * (len(runs) - len(keys))

                    # Blanks of an unselected term type read N/A
                    is_mtm_line = (
                        "and terminates upon either the Landlord or Tenant" in text
                        or ("of at least" in text and "days" in text)
                    )
                    is_std_line = "Standard lease:" in text or (
                        text.strip().startswith("________________") and text.rstrip().endswith(".")
                    )
                    if (is_mtm_line and not _is_checked(replacements.get("{{term_month_to_month}}"))) or (
                        is_std_line and not _is_checked(replacements.get("{{term_standard}}"))
                    ):
                        keys = [_NA_KEY] * len(runs)

                    filled = {}
                    for run, key in zip(runs, keys):
                        if key == "":
                            continue  # stamped at signing
                        value = None if key == _NA_KEY else _value_for_key(key, replacements)
                        if value:
                            underline = key in (
                                "{{landlord_initials}}",
                                "{{occupant_initials}}",
                            )
                            filled[run[0]] = (run[1], value, underline)
                            continue
                        start = run[0]
                        # "$____" with nothing to show reads "N/A", not "$N/A"
                        if start > 0 and chars[start - 1].get("c") == "$":
                            start -= 1
                        filled[start] = (run[1], "N/A")
                    plan = _plan_reflow(chars, filled)
                    if plan:
                        pending_reflows.append((chars, plan, fontsize))

            # Remove each filled line's tail (blank + following words), then redraw it
            # with the value in place so no wide gap is left where the blank was.
            for _chars, plan, _size in pending_reflows:
                page.add_redact_annot(plan["rect"], fill=None)
            if pending_reflows:
                page.apply_redactions(
                    images=fitz.PDF_REDACT_IMAGE_NONE,
                    graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                )
            check_shift: dict[tuple[float, float], float] = {}
            for chars, plan, size in pending_reflows:
                _draw_reflow(page, chars, plan, fonts, size, check_shift)
            for box in pending_checks:
                dx = check_shift.get((round(box.x0, 1), round(box.y0, 1)), 0.0)
                _draw_tick(page, fitz.Rect(box.x0 + dx, box.y0, box.x1 + dx, box.y1))

        doc.save(out, deflate=True, garbage=4)
    finally:
        doc.close()
    out.seek(0)
    return out.read()
