"""
Staff tenant data export helpers — CSV roster + per-tenant ZIP packets.
"""
from __future__ import annotations

import csv
import io
import json
import re
import zipfile
from datetime import datetime
from typing import Iterable

from django.core.files.storage import default_storage
from django.utils import timezone

from .models import LegalDocument, Payment, Tenant


def csv_cell(value) -> str:
    s = '' if value is None else str(value)
    return s.replace('\r\n', ' ').replace('\n', ' ').replace('\r', ' ')


def _app(tenant: Tenant) -> dict:
    return tenant.application_data if isinstance(tenant.application_data, dict) else {}


def tenant_roster_row(tenant: Tenant) -> dict:
    app = _app(tenant)
    try:
        balance = float(tenant.calculate_balance())
    except Exception:
        balance = float(tenant.balance or 0)
    return {
        'id': tenant.id,
        'name': tenant.name or '',
        'email': tenant.email or '',
        'phone': tenant.phone or '',
        'status': tenant.status or '',
        'property_unit': tenant.property_unit or '',
        'property_id': tenant.property_id or '',
        'unit_id': tenant.unit_id or '',
        'lease_start': tenant.lease_start.isoformat() if tenant.lease_start else '',
        'lease_end': tenant.lease_end.isoformat() if tenant.lease_end else '',
        'rent_amount': float(tenant.rent_amount or 0),
        'deposit': float(tenant.deposit or 0),
        'balance': balance,
        'lease_status': tenant.lease_status or '',
        'credit_score': tenant.credit_score if tenant.credit_score is not None else '',
        'background_check_status': tenant.background_check_status or '',
        'first_name': app.get('firstName') or '',
        'last_name': app.get('lastName') or '',
        'date_of_birth': app.get('dateOfBirth') or '',
        'employer': app.get('currentEmployer') or '',
        'job_title': app.get('jobTitle') or '',
        'monthly_income': app.get('monthlyIncome') or '',
        'emergency_contact': app.get('emergencyContact')
            or ', '.join(
                filter(
                    None,
                    [
                        app.get('emergencyContactName'),
                        app.get('emergencyContactRelationship'),
                        app.get('emergencyContactPhone'),
                    ],
                )
            ),
        'other_occupants': app.get('otherOccupants') or '',
        'has_pets': app.get('hasPets') if 'hasPets' in app else '',
        'pets': app.get('petsWhich') or app.get('petCount') or '',
        'vehicles': app.get('vehicles') or '',
        'added_by_staff': bool(app.get('addedByStaff')),
    }


ROSTER_COLUMNS = [
    'id', 'name', 'first_name', 'last_name', 'email', 'phone', 'status',
    'property_unit', 'property_id', 'unit_id', 'lease_start', 'lease_end',
    'rent_amount', 'deposit', 'balance', 'lease_status', 'credit_score',
    'background_check_status', 'date_of_birth', 'employer', 'job_title',
    'monthly_income', 'emergency_contact', 'other_occupants', 'has_pets',
    'pets', 'vehicles', 'added_by_staff',
]


def write_csv(rows: Iterable[dict], columns: list[str]) -> bytes:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=columns, extrasaction='ignore', lineterminator='\n')
    writer.writeheader()
    for row in rows:
        writer.writerow({k: csv_cell(row.get(k, '')) for k in columns})
    # UTF-8 BOM helps Excel open accents correctly
    return ('\ufeff' + buf.getvalue()).encode('utf-8')


def build_tenants_roster_csv(tenants: Iterable[Tenant]) -> bytes:
    return write_csv((tenant_roster_row(t) for t in tenants), ROSTER_COLUMNS)


PAYMENT_COLUMNS = [
    'id', 'date', 'type', 'method', 'status', 'amount', 'confirmed_amount',
    'reference', 'confirmed_at', 'has_proof',
]


def payment_row(p: Payment) -> dict:
    return {
        'id': p.id,
        'date': p.date.isoformat() if p.date else '',
        'type': p.type or '',
        'method': p.method or '',
        'status': p.status or '',
        'amount': float(p.amount or 0),
        'confirmed_amount': (
            float(p.confirmed_amount)
            if p.confirmed_amount is not None
            else ''
        ),
        'reference': p.reference or '',
        'confirmed_at': p.confirmed_at.isoformat() if getattr(p, 'confirmed_at', None) else '',
        'has_proof': bool(p.proof_of_payment_files),
    }


DOC_COLUMNS = [
    'id', 'type', 'kind', 'status', 'created_at', 'signed_at',
    'delivery_method', 'has_pdf', 'signed_pdf_url', 'filename',
]


def document_row(d: LegalDocument) -> dict:
    filename = ''
    if d.pdf_file:
        try:
            filename = d.pdf_file.name.rsplit('/', 1)[-1]
        except Exception:
            filename = str(d.pdf_file)
    return {
        'id': d.id,
        'type': d.type or '',
        'kind': getattr(d, 'kind', '') or '',
        'status': d.status or '',
        'created_at': d.created_at.isoformat() if d.created_at else '',
        'signed_at': d.signed_at.isoformat() if d.signed_at else '',
        'delivery_method': d.delivery_method or '',
        'has_pdf': bool(d.pdf_file),
        'signed_pdf_url': d.signed_pdf_url or '',
        'filename': filename,
    }


def _safe_zip_name(name: str) -> str:
    cleaned = re.sub(r'[^A-Za-z0-9._-]+', '_', (name or 'file').strip())[:80]
    return cleaned or 'file'


def _read_stored_file(path: str) -> bytes | None:
    if not path:
        return None
    try:
        with default_storage.open(path, 'rb') as fh:
            return fh.read()
    except Exception:
        return None


def build_tenant_export_zip(tenant: Tenant, include_files: bool = True) -> bytes:
    """ZIP packet: profile CSV, payments CSV, documents CSV, README, optional PDFs."""
    payments = list(tenant.payments.order_by('date', 'id'))
    docs = list(tenant.legal_documents.order_by('-created_at', '-id'))
    app = _app(tenant)

    buf = io.BytesIO()
    stamp = timezone.now().strftime('%Y%m%d')
    folder = f"tenant_{tenant.id}_{_safe_zip_name(tenant.name)}"

    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            f'{folder}/tenant_profile.csv',
            write_csv([tenant_roster_row(tenant)], ROSTER_COLUMNS),
        )
        zf.writestr(
            f'{folder}/payments.csv',
            write_csv((payment_row(p) for p in payments), PAYMENT_COLUMNS),
        )
        zf.writestr(
            f'{folder}/documents.csv',
            write_csv((document_row(d) for d in docs), DOC_COLUMNS),
        )
        zf.writestr(
            f'{folder}/application_data.json',
            json.dumps(app, indent=2, default=str).encode('utf-8'),
        )
        readme = (
            f'Neela Capital tenant export\n'
            f'Tenant: {tenant.name} (id {tenant.id})\n'
            f'Exported: {timezone.now().isoformat()}\n'
            f'Files:\n'
            f'- tenant_profile.csv — contact, lease, balance\n'
            f'- payments.csv — payment ledger\n'
            f'- documents.csv — legal document index\n'
            f'- application_data.json — raw application fields\n'
            f'- documents/ — PDF copies when available in storage\n'
        )
        zf.writestr(f'{folder}/README.txt', readme.encode('utf-8'))

        if include_files:
            for d in docs:
                if not d.pdf_file:
                    continue
                raw = _read_stored_file(d.pdf_file.name)
                if not raw:
                    continue
                base = _safe_zip_name(document_row(d)['filename'] or f'doc_{d.id}.pdf')
                if not base.lower().endswith('.pdf'):
                    base = f'{base}.pdf'
                zf.writestr(f'{folder}/documents/{d.id}_{base}', raw)

            # Application file path lists (photo ID / income) — paths only if bytes readable
            for label, paths in (
                ('photo_id', tenant.photo_id_files or []),
                ('income', tenant.income_verification_files or []),
                ('background', tenant.background_check_files or []),
            ):
                if not isinstance(paths, list):
                    continue
                for i, path in enumerate(paths):
                    if not isinstance(path, str):
                        continue
                    raw = _read_stored_file(path)
                    if not raw:
                        continue
                    ext = path.rsplit('.', 1)[-1] if '.' in path else 'bin'
                    zf.writestr(
                        f'{folder}/application_files/{label}_{i + 1}.{ext}',
                        raw,
                    )

    return buf.getvalue()


def export_filename_roster() -> str:
    return f"neela_tenants_{datetime.utcnow().strftime('%Y%m%d')}.csv"


def export_filename_tenant_zip(tenant: Tenant) -> str:
    return f"neela_tenant_{tenant.id}_{_safe_zip_name(tenant.name)}_{datetime.utcnow().strftime('%Y%m%d')}.zip"
