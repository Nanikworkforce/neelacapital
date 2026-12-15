import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { Loader2, Plus, Trash2, X, Check, AlertTriangle } from 'lucide-react';
import type { DesignerField } from './LeaseTemplateDesigner';
import Modal from './Modal';
import { pdfjsLib } from '../utils/pdfWorker';

type FieldType = 'signature' | 'date' | 'initials' | 'text' | 'checkbox';
type SignerRole = 'tenant' | 'landlord' | 'occupant' | 'either';

const FIELD_PRESETS: { key: string; type: FieldType; role: SignerRole; label: string; stamp: boolean }[] = [
  { key: 'tenant_signature', type: 'signature', role: 'tenant', label: 'Tenant Signature', stamp: true },
  { key: 'tenant_signature_date', type: 'date', role: 'tenant', label: 'Tenant Date', stamp: true },
  { key: 'occupant_signature', type: 'signature', role: 'occupant', label: 'Occupant Signature', stamp: true },
  { key: 'occupant_signature_date', type: 'date', role: 'occupant', label: 'Occupant Date', stamp: true },
  { key: 'landlord_signature', type: 'signature', role: 'landlord', label: 'Landlord Signature', stamp: true },
  { key: 'landlord_signature_date', type: 'date', role: 'landlord', label: 'Landlord Date', stamp: true },
  { key: 'tenant_initials', type: 'initials', role: 'tenant', label: 'Tenant Initials', stamp: true },
];

const defaultSize = (t: FieldType) => {
  if (t === 'signature') return { width: 0.28, height: 0.045 };
  if (t === 'checkbox') return { width: 0.035, height: 0.02 };
  if (t === 'initials') return { width: 0.06, height: 0.02 };
  return { width: 0.14, height: 0.022 };
};

export interface DocumentFieldPlacerProps {
  templateId: number;
  versionId: number;
  title?: string;
  /** When the version has no fields yet, ask the server to suggest placements. */
  autoSuggest?: boolean;
  onClose: () => void;
  onSaved?: (fields: DesignerField[]) => void;
}

const DocumentFieldPlacer: React.FC<DocumentFieldPlacerProps> = ({
  templateId,
  versionId,
  title = 'Place signature fields',
  autoSuggest = true,
  onClose,
  onSaved,
}) => {
  const [fields, setFields] = useState<DesignerField[]>([]);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [placeMode, setPlaceMode] = useState<FieldType | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const dragRef = useRef<{ key: string; ox: number; oy: number } | null>(null);

  const renderPage = useCallback(async (p: number) => {
    const pdf = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!pdf || !canvas) return;
    const pg = await pdf.getPage(p);
    const viewport = pg.getViewport({ scale: 1.35 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    await pg.render({ canvasContext: ctx, viewport, canvas } as any).promise;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setBusy(true);
      setError(null);
      try {
        const versions = await api.getLeaseTemplateVersions(templateId);
        const ver = (versions || []).find((v: any) => Number(v.id) === Number(versionId));
        const existing: DesignerField[] = ver?.fields || [];
        if (!cancelled) {
          setFields(existing);
          setPageCount(ver?.page_count || 1);
        }
        let openOnPage = 1;
        if (autoSuggest && existing.length === 0) {
          try {
            const suggested = await api.suggestLeaseTemplateVersionFields(templateId, versionId);
            const next = (suggested?.fields || []) as DesignerField[];
            if (!cancelled && next.length) {
              setFields(next);
              openOnPage = next[0]?.page_number || 1;
              const via = String(suggested.source || '').includes('gemini')
                ? 'AI suggested'
                : 'Suggested';
              setMessage(
                `${via} ${next.length} field${next.length === 1 ? '' : 's'}. Review them, then Save fields before sending.`,
              );
            } else if (!cancelled && suggested?.warnings?.[0]) {
              setMessage(suggested.warnings[0]);
            }
          } catch {
            // Suggestions are optional — staff can still place fields by hand.
          }
        }
        const blob = await api.getLeaseTemplateVersionPdfBlob(templateId, versionId);
        if (cancelled) return;
        if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
        const url = URL.createObjectURL(blob);
        blobUrlRef.current = url;
        const pdf = await pdfjsLib.getDocument(url).promise;
        pdfDocRef.current = pdf;
        if (!cancelled) {
          setPageCount(pdf.numPages);
          const start = Math.min(Math.max(1, openOnPage), pdf.numPages);
          setPage(start);
          await renderPage(start);
        }
      } catch (e: any) {
        if (!cancelled) {
          setError(
            e.message ||
              'Could not open the lease PDF for placing fields. Try again, or re-upload the Neela Texas lease PDF in Legal → Lease templates.',
          );
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    };
  }, [templateId, versionId, renderPage, autoSuggest]);

  useEffect(() => {
    renderPage(page).catch(() => undefined);
  }, [page, renderPage]);

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!placeMode || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const size = defaultSize(placeMode);
    const preset = FIELD_PRESETS.find((p) => p.type === placeMode && !fields.some((f) => f.field_key === p.key));
    const key = preset?.key || `${placeMode}_${page}_${Math.floor(nx * 100)}_${Math.floor(ny * 100)}`;
    if (fields.some((f) => f.field_key === key)) {
      setError(`Field key "${key}" already exists`);
      return;
    }
    const next: DesignerField = {
      field_key: key,
      field_type: placeMode,
      label: preset?.label || key.replace(/_/g, ' '),
      page_number: page,
      x: Math.max(0, Math.min(1 - size.width, nx - size.width / 2)),
      y: Math.max(0, Math.min(1 - size.height, ny - size.height / 2)),
      width: size.width,
      height: size.height,
      required: true,
      signer_role: (preset?.role || 'tenant') as any,
      stamp: preset?.stamp ?? true,
    };
    setFields((prev) => [...prev, next]);
    setSelectedKey(key);
    setPlaceMode(null);
    setMessage(`Placed ${next.label}`);
  };

  const onFieldPointerDown = (e: React.PointerEvent, key: string) => {
    if (!canvasRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    setSelectedKey(key);
    const rect = canvasRef.current.getBoundingClientRect();
    const f = fields.find((x) => x.field_key === key);
    if (!f) return;
    dragRef.current = {
      key,
      ox: (e.clientX - rect.left) / rect.width - f.x,
      oy: (e.clientY - rect.top) / rect.height - f.y,
    };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onFieldPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - drag.ox;
    const ny = (e.clientY - rect.top) / rect.height - drag.oy;
    setFields((prev) =>
      prev.map((f) =>
        f.field_key !== drag.key
          ? f
          : {
              ...f,
              x: Math.max(0, Math.min(1 - f.width, nx)),
              y: Math.max(0, Math.min(1 - f.height, ny)),
              page_number: page,
            },
      ),
    );
  };

  const handleSave = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.saveLeaseTemplateVersionFields(templateId, versionId, fields);
      setMessage('Fields saved');
      onSaved?.(fields);
    } catch (e: any) {
      setError(e.message || 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const pageFields = fields.filter((f) => f.page_number === page);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-none sm:rounded-2xl shadow-2xl w-full max-w-6xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[92vh] sm:max-h-[min(92dvh,92vh)] overflow-hidden flex flex-col">
        <div className="px-3 sm:px-5 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:py-4 border-b border-slate-200 flex items-start sm:items-center justify-between gap-3 flex-shrink-0">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-slate-900 break-words">{title}</h3>
            <p className="text-xs text-slate-600">Suggested fields are a starting point. Move them if needed, then save before sending.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-100 min-h-11 min-w-11"
            aria-label="Close place fields"
          >
            <X className="w-4 h-4" />
            <span className="hidden min-[360px]:inline">Close</span>
          </button>
        </div>

        <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-100 flex flex-wrap items-center gap-2 justify-between bg-slate-50 flex-shrink-0">
          <div className="flex items-center gap-2">
            <button type="button" className="min-h-10 px-3 py-1 text-sm border rounded-lg bg-white disabled:opacity-40" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</button>
            <span className="text-sm font-semibold whitespace-nowrap">Page {page} / {pageCount}</span>
            <button type="button" className="min-h-10 px-3 py-1 text-sm border rounded-lg bg-white disabled:opacity-40" disabled={page >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>Next</button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['signature', 'date', 'initials'] as FieldType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setPlaceMode((m) => (m === t ? null : t))}
                className={`min-h-10 px-2.5 py-1 text-xs font-semibold rounded-lg border capitalize ${
                  placeMode === t ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                <Plus className="w-3 h-3 inline mr-1" />
                {t}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy || fields.length === 0}
            onClick={handleSave}
            className="w-full min-[480px]:w-auto inline-flex items-center justify-center gap-1.5 min-h-11 px-4 py-2 rounded-xl text-sm font-semibold bg-emerald-600 text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            Save fields
          </button>
        </div>

        {message && !error && (
          <p className="mx-3 sm:mx-5 mt-3 flex-shrink-0 text-sm text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
            <span className="min-w-0 break-words">{message}</span>
            <button type="button" onClick={() => setMessage(null)} className="shrink-0 min-h-10 text-emerald-800 font-semibold text-xs px-2 py-1 rounded hover:bg-emerald-100">
              Dismiss
            </button>
          </p>
        )}

        <div className="flex-1 min-h-0 overflow-auto overscroll-contain p-2 sm:p-4 bg-slate-100 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_240px] gap-3 sm:gap-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-4">
          <div className="relative max-w-full mx-auto min-h-[280px] w-full min-w-0">
            {busy && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50">
                <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
              </div>
            )}
            {!busy && error && !pdfDocRef.current && (
              <div className="w-full min-h-[280px] flex flex-col items-center justify-center gap-3 bg-white rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center">
                <AlertTriangle className="w-8 h-8 text-amber-500" />
                <p className="text-sm font-semibold text-slate-800">Lease PDF did not load</p>
                <p className="text-xs text-slate-500 max-w-sm">
                  You can still close this window. After the latest deploy, reopen Place fields on the Neela Texas lease, or upload the PDF again under Legal.
                </p>
              </div>
            )}
            {/* Shrink-wrap the canvas so field % positions match the canvas rect at any rendered width */}
            <div className="relative mx-auto w-fit max-w-full">
            <canvas
              ref={canvasRef}
              className={`block max-w-full h-auto shadow-md bg-white ${placeMode ? 'cursor-crosshair' : ''} ${!pdfDocRef.current && error ? 'hidden' : ''}`}
              onClick={onCanvasClick}
            />
            {pageFields.map((f) => (
              <div
                key={f.field_key}
                onPointerDown={(e) => onFieldPointerDown(e, f.field_key)}
                onPointerMove={onFieldPointerMove}
                onPointerUp={() => { dragRef.current = null; }}
                className={`absolute border-2 rounded-sm text-[10px] font-bold px-0.5 overflow-hidden select-none cursor-move touch-none ${
                  selectedKey === f.field_key ? 'border-indigo-600 bg-indigo-500/25' : 'border-amber-500 bg-amber-400/20'
                }`}
                style={{
                  left: `${f.x * 100}%`,
                  top: `${f.y * 100}%`,
                  width: `${f.width * 100}%`,
                  height: `${f.height * 100}%`,
                }}
              >
                {f.label}
              </div>
            ))}
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2 h-fit min-w-0">
            <h4 className="text-sm font-bold text-slate-900">Fields ({fields.length})</h4>
            {fields.length === 0 && <p className="text-xs text-slate-500">Click a place button, then click the PDF.</p>}
            {fields.map((f) => (
              <div key={f.field_key} className="flex items-start justify-between gap-2 text-xs border border-slate-100 rounded-lg p-2">
                <button type="button" className="text-left flex-1 min-w-0 min-h-10 break-words" onClick={() => { setSelectedKey(f.field_key); setPage(f.page_number); }}>
                  <div className="font-semibold text-slate-800">{f.label}</div>
                  <div className="text-slate-500">{f.signer_role} · p{f.page_number}</div>
                </button>
                <button
                  type="button"
                  className="shrink-0 p-2.5 text-red-500 hover:bg-red-50 rounded"
                  aria-label="Remove field"
                  onClick={() => setFields((prev) => prev.filter((x) => x.field_key !== f.field_key))}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Modal
        isOpen={!!error}
        onClose={() => setError(null)}
        title="Could not show the lease PDF"
        message={
          error
            ? `${error}\n\nClose this message with Got it. You can also close the Place fields window with the X at the top right.`
            : ''
        }
        type="warning"
        confirmText="Got it"
      />
    </div>
  );
};

export default DocumentFieldPlacer;
