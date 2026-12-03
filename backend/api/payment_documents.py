"""Generate PDF invoices / receipts for Payment rows."""
from __future__ import annotations

from io import BytesIO

from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer


def build_payment_pdf(payment) -> tuple[bytes, str]:
    """
    Return (pdf_bytes, kind) where kind is 'receipt' or 'invoice'.
    Paid / confirmed → receipt; otherwise → invoice.
    """
    tenant = payment.tenant
    kind = 'receipt' if payment.status == 'Paid' else 'invoice'
    title = 'Payment Receipt' if kind == 'receipt' else 'Payment Invoice'
    amount = payment.confirmed_amount if (
        payment.status == 'Paid' and payment.confirmed_amount is not None
    ) else payment.amount

    buffer = BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=letter, topMargin=0.7 * inch, bottomMargin=0.7 * inch)
    styles = getSampleStyleSheet()
    unit = (getattr(tenant, 'property_unit', None) or '').strip() or 'N/A'
    story = [
        Paragraph(f'<b>Neela Capital</b>', styles['Title']),
        Paragraph(title, styles['Heading2']),
        Spacer(1, 0.15 * inch),
        Paragraph(f'Tenant: {tenant.name if tenant else "—"}', styles['Normal']),
        Paragraph(f'Unit: {unit}', styles['Normal']),
        Spacer(1, 0.15 * inch),
        Paragraph(f'Document #: {payment.id}', styles['Normal']),
        Paragraph(f'Date: {payment.date}', styles['Normal']),
        Paragraph(f'Type: {payment.type}', styles['Normal']),
        Paragraph(f'Method: {payment.method or "—"}', styles['Normal']),
        Paragraph(f'Status: {payment.status}', styles['Normal']),
        Paragraph(f'<b>Amount: ${float(amount or 0):,.2f}</b>', styles['Normal']),
    ]
    if payment.reference:
        story.append(Paragraph(f'Reference: {payment.reference}', styles['Normal']))
    if payment.status == 'Paid' and payment.confirmed_at:
        story.append(Paragraph(f'Confirmed: {payment.confirmed_at.strftime("%Y-%m-%d %H:%M")}', styles['Normal']))
    if payment.variance_notes:
        story.append(Spacer(1, 0.1 * inch))
        story.append(Paragraph(f'Notes: {payment.variance_notes}', styles['Normal']))
    story.append(Spacer(1, 0.25 * inch))
    if kind == 'receipt':
        story.append(Paragraph('Thank you for your payment. Keep this receipt for your records.', styles['Normal']))
    else:
        story.append(Paragraph('Please pay this invoice by the date shown and upload proof in your tenant portal.', styles['Normal']))
    story.append(Spacer(1, 0.2 * inch))
    story.append(Paragraph('Neela Capital Property Management', styles['Normal']))
    doc.build(story)
    return buffer.getvalue(), kind
