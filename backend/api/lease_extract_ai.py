"""
AI enrichment for lease autofill (hosted APIs only — no local GPU).

Primary (recommended):
  GEMINI_API_KEY → Google AI Studio Gemini Flash (text + scans/photos)
                   also accepts GOOGLE_API_KEY / GOOGLE_GEMINI_API_KEY

Optional backup (skip if sign-in fails — not required):
  GROQ_API_KEY → Meta Llama text-only gap fill

Flow: deterministic extract → Gemini fills gaps → optional Groq if still weak.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import re
from typing import Any

import fitz
import requests

logger = logging.getLogger(__name__)

_JSON_OBJECT_RE = re.compile(r'\{[\s\S]*\}')

_AI_FIELD_KEYS = (
    'first_name',
    'last_name',
    'email',
    'phone',
    'property_address',
    'rent_amount',
    'deposit',
    'lease_start',
    'lease_end',
    'other_occupants',
)

_EXTRACT_SCHEMA_HINT = """
Return ONLY a JSON object with these keys (use "" when unknown, never invent):
{
  "first_name": "",
  "last_name": "",
  "email": "",
  "phone": "",
  "property_address": "",
  "rent_amount": "",
  "deposit": "",
  "lease_start": "YYYY-MM-DD",
  "lease_end": "YYYY-MM-DD",
  "other_occupants": ""
}
Rules:
- Tenant/resident/lessee person only — not landlord or company.
- Ignore glossary prose ("Tenant means…", "as identified in this Agreement").
- Reject sample/placeholder emails (example.com) and fictional 555 phone numbers — leave "".
- rent_amount and deposit as numbers like "1850.00" (no currency words).
- Dates ISO YYYY-MM-DD when possible.
"""


def _env(name: str, default: str = '') -> str:
    return (os.environ.get(name) or default).strip()


def ai_enabled() -> bool:
    mode = _env('LEASE_AI_MODE', 'auto').lower()
    if mode in ('0', 'false', 'off', 'no'):
        return False
    return bool(_groq_key() or _gemini_key())


def _groq_key() -> str:
    return _env('GROQ_API_KEY')


def _gemini_key() -> str:
    return (
        _env('GEMINI_API_KEY')
        or _env('GOOGLE_GEMINI_API_KEY')
        or _env('GOOGLE_API_KEY')
    )


def _groq_model() -> str:
    return _env('GROQ_MODEL', 'llama-3.1-8b-instant')


def _gemini_model() -> str:
    # Flash is free-tier friendly on Google AI Studio
    return _env('GEMINI_MODEL', 'gemini-2.0-flash')


def _critical_filled(result: dict[str, Any]) -> int:
    keys = (
        'first_name',
        'email',
        'phone',
        'property_address',
        'rent_amount',
        'lease_start',
        'lease_end',
    )
    return sum(1 for k in keys if str(result.get(k) or '').strip())


def _needs_ai(result: dict[str, Any], full_text: str) -> bool:
    mode = _env('LEASE_AI_MODE', 'auto').lower()
    if mode in ('force', 'always', '1', 'true', 'on'):
        return True
    filled = _critical_filled(result)
    if filled < 4:
        return True
    # Missing identity even if money/dates exist
    if not str(result.get('first_name') or '').strip():
        return True
    if not full_text.strip() and filled < 5:
        return True
    return False


def _parse_json_object(text: str) -> dict[str, Any]:
    raw = (text or '').strip()
    if not raw:
        return {}
    # Strip markdown fences
    if raw.startswith('```'):
        raw = re.sub(r'^```(?:json)?\s*', '', raw, flags=re.I)
        raw = re.sub(r'\s*```$', '', raw)
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        m = _JSON_OBJECT_RE.search(raw)
        if not m:
            return {}
        try:
            data = json.loads(m.group(0))
            return data if isinstance(data, dict) else {}
        except json.JSONDecodeError:
            return {}


def _coerce_ai_fields(data: dict[str, Any]) -> dict[str, str]:
    out: dict[str, str] = {}
    if not data:
        return out
    # Allow tenant_name → first/last split later by caller validators
    tenant_name = str(data.get('tenant_name') or data.get('name') or '').strip()
    if tenant_name and not (data.get('first_name') or data.get('last_name')):
        parts = tenant_name.split(None, 1)
        data = {
            **data,
            'first_name': parts[0] if parts else '',
            'last_name': parts[1] if len(parts) > 1 else '',
        }
    for key in _AI_FIELD_KEYS:
        val = data.get(key)
        if val is None:
            continue
        s = str(val).strip()
        if s and s.lower() not in ('null', 'none', 'n/a', 'na', 'unknown', '-'):
            out[key] = s
    return out


def _sanitize_ai_fields(fields: dict[str, str]) -> dict[str, str]:
    """Reuse lease_extract validators so AI can't reintroduce garbage."""
    from .lease_extract import (
        _is_placeholder_phone,
        _is_skipped_email,
        _looks_like_address,
        _looks_like_person_name,
        _parse_date,
        _parse_money,
        _sanitize_person_name_raw,
    )

    out: dict[str, str] = {}
    first = _sanitize_person_name_raw(fields.get('first_name', ''))
    last = _sanitize_person_name_raw(fields.get('last_name', ''))
    full = f'{first} {last}'.strip()
    if full and _looks_like_person_name(full):
        out['first_name'] = first
        out['last_name'] = last
    elif first and _looks_like_person_name(first):
        out['first_name'] = first
        out['last_name'] = ''

    email = fields.get('email', '')
    if email and '@' in email and not _is_skipped_email(email):
        out['email'] = email

    phone = fields.get('phone', '')
    if phone and not _is_placeholder_phone(phone):
        out['phone'] = phone

    addr = fields.get('property_address', '')
    if addr and _looks_like_address(addr):
        out['property_address'] = addr

    for money_key in ('rent_amount', 'deposit'):
        money = _parse_money(fields.get(money_key, ''))
        if money:
            out[money_key] = money

    for date_key in ('lease_start', 'lease_end'):
        parsed = _parse_date(fields.get(date_key, ''))
        if parsed:
            out[date_key] = parsed

    occ = (fields.get('other_occupants') or '').strip()
    if occ and len(occ) <= 120 and not re.search(
        r'\b(?:agreement|means|shall|identified|hereinafter)\b', occ, re.I
    ):
        out['other_occupants'] = occ

    return out


def _recount_fields(merged: dict[str, Any]) -> int:
    count_keys = (
        'first_name',
        'email',
        'phone',
        'property_address',
        'rent_amount',
        'deposit',
        'lease_start',
        'lease_end',
        'other_occupants',
    )
    return sum(1 for k in count_keys if str(merged.get(k) or '').strip())


def _merge_ai_into_result(
    result: dict[str, Any],
    ai_fields: dict[str, str],
    source_tag: str,
    *,
    prefer_ai: bool = False,
) -> dict[str, Any]:
    """
    Merge AI fields into result.
    prefer_ai=True → Gemini wins over deterministic values (primary mode).
    prefer_ai=False → only fill empty gaps (backup mode).
    """
    if not ai_fields:
        return result
    merged = dict(result)
    changed = False
    for key, val in ai_fields.items():
        if not val:
            continue
        existing = str(merged.get(key) or '').strip()
        if existing and not prefer_ai:
            continue
        if existing == val:
            continue
        merged[key] = val
        changed = True
        if key == 'property_address' and (
            prefer_ai or not str(merged.get('unit_label') or '').strip()
        ):
            merged['unit_label'] = val

    if changed:
        prev = merged.get('source')
        if prefer_ai:
            merged['source'] = source_tag if not prev or prev == source_tag else f'{source_tag}+{prev}'
        elif prev and prev not in (None, source_tag):
            merged['source'] = f'hybrid+{source_tag}'
        else:
            merged['source'] = source_tag
        merged['fields_found'] = _recount_fields(merged)
        warns = list(merged.get('warnings') or [])
        note = (
            f'AI ({source_tag}) primary extract — review before saving.'
            if prefer_ai
            else f'AI ({source_tag}) filled missing fields — review before saving.'
        )
        if note not in warns:
            warns.append(note)
        if merged['fields_found'] > 0:
            warns = [
                w
                for w in warns
                if 'Could not auto-read' not in w and 'No readable text found' not in w
            ]
        merged['warnings'] = warns
    return merged


def _call_groq_text(full_text: str) -> dict[str, str]:
    key = _groq_key()
    if not key or not full_text.strip():
        return {}
    # Cap prompt size for free-tier / latency
    text = full_text.strip()
    if len(text) > 14000:
        text = text[:14000]

    payload = {
        'model': _groq_model(),
        'temperature': 0,
        'response_format': {'type': 'json_object'},
        'messages': [
            {
                'role': 'system',
                'content': (
                    'You extract tenant fields from residential lease text for property managers. '
                    'Output strict JSON only.'
                    + _EXTRACT_SCHEMA_HINT
                ),
            },
            {
                'role': 'user',
                'content': f'Lease text:\n\n{text}',
            },
        ],
    }
    try:
        resp = requests.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={
                'Authorization': f'Bearer {key}',
                'Content-Type': 'application/json',
            },
            json=payload,
            timeout=25,
        )
        if resp.status_code >= 400:
            logger.warning('Groq lease extract HTTP %s: %s', resp.status_code, resp.text[:300])
            return {}
        body = resp.json()
        content = (
            ((body.get('choices') or [{}])[0].get('message') or {}).get('content') or ''
        )
        return _sanitize_ai_fields(_coerce_ai_fields(_parse_json_object(content)))
    except Exception as e:
        logger.warning('Groq lease extract failed: %s', e)
        return {}


def _pdf_page_pngs_b64(pdf_bytes: bytes, max_pages: int = 2, dpi: int = 110) -> list[str]:
    out: list[str] = []
    try:
        doc = fitz.open(stream=pdf_bytes, filetype='pdf')
    except Exception:
        return out
    try:
        zoom = dpi / 72.0
        mat = fitz.Matrix(zoom, zoom)
        for i, page in enumerate(doc):
            if i >= max_pages:
                break
            pix = page.get_pixmap(matrix=mat, alpha=False)
            out.append(base64.b64encode(pix.tobytes('png')).decode('ascii'))
    finally:
        try:
            doc.close()
        except Exception:
            pass
    return out


def _call_gemini(
    *,
    full_text: str,
    pdf_bytes: bytes | None,
    prefer_vision: bool,
) -> dict[str, str]:
    key = _gemini_key()
    if not key:
        return {}

    model = _gemini_model()
    url = (
        f'https://generativelanguage.googleapis.com/v1beta/models/'
        f'{model}:generateContent?key={key}'
    )
    parts: list[dict[str, Any]] = [
        {
            'text': (
                'Extract tenant autofill fields from this residential lease. '
                'Output a single JSON object only.'
                + _EXTRACT_SCHEMA_HINT
            )
        }
    ]

    images = _pdf_page_pngs_b64(pdf_bytes, max_pages=2) if (prefer_vision and pdf_bytes) else []
    for b64 in images:
        parts.append({'inline_data': {'mime_type': 'image/png', 'data': b64}})

    text = (full_text or '').strip()
    if text:
        if len(text) > 12000:
            text = text[:12000]
        parts.append({'text': f'Lease text (may be incomplete):\n\n{text}'})
    elif not images:
        return {}

    payload = {
        'contents': [{'role': 'user', 'parts': parts}],
        'generationConfig': {
            'temperature': 0,
            'responseMimeType': 'application/json',
        },
    }
    try:
        resp = requests.post(url, json=payload, timeout=40)
        if resp.status_code >= 400:
            logger.warning('Gemini lease extract HTTP %s: %s', resp.status_code, resp.text[:300])
            return {}
        body = resp.json()
        candidates = body.get('candidates') or []
        parts_out = ((candidates[0] or {}).get('content') or {}).get('parts') or []
        text_out = ''
        for p in parts_out:
            if isinstance(p, dict) and p.get('text'):
                text_out += p['text']
        return _sanitize_ai_fields(_coerce_ai_fields(_parse_json_object(text_out)))
    except Exception as e:
        logger.warning('Gemini lease extract failed: %s', e)
        return {}


def enrich_lease_fields_with_ai(
    result: dict[str, Any],
    *,
    full_text: str = '',
    pdf_bytes: bytes | None = None,
) -> dict[str, Any]:
    """
    Gemini runs first and wins on fields it returns; classic extract keeps leftovers.
    Groq is optional backup only. Safe no-op when AI is off / no keys.
    """
    if not ai_enabled():
        return result

    before = _critical_filled(result)
    enriched = dict(result)
    warns = list(enriched.get('warnings') or [])

    # 1) Gemini FIRST — overwrites deterministic when it has a confident value
    if _gemini_key():
        gem_fields = _call_gemini(
            full_text=full_text,
            pdf_bytes=pdf_bytes,
            prefer_vision=True,  # always send page images so scans work
        )
        enriched = _merge_ai_into_result(
            enriched, gem_fields, 'ai-gemini', prefer_ai=True
        )
    elif _needs_ai(result, full_text) and not _groq_key():
        warns.append('Automatic fill was limited — please complete any empty fields.')
        enriched['warnings'] = list(dict.fromkeys([*(result.get('warnings') or []), *warns]))
        return enriched

    # 2) Optional Groq — only fill gaps Gemini left empty
    still_weak = _critical_filled(enriched) < 4 or not str(enriched.get('first_name') or '').strip()
    if still_weak and _groq_key() and full_text.strip():
        groq_fields = _call_groq_text(full_text)
        enriched = _merge_ai_into_result(
            enriched, groq_fields, 'ai-groq-llama', prefer_ai=False
        )

    if (
        _gemini_key()
        and _critical_filled(enriched) <= before
        and _needs_ai(result, full_text)
    ):
        warns.append('Some fields could not be read automatically — please fill those in.')
        enriched['warnings'] = list(dict.fromkeys([*(enriched.get('warnings') or []), *warns]))

    return enriched
