import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { SEO_PAGES, usePageMeta } from '../utils/seo';
import ViewportPortal from './ViewportPortal';
import { withBase } from '../utils/basePath';
import { getApiOrigin } from '../utils/apiOrigin';
import { browserFetch, userFacingError } from '../utils/userFacingError';
import { PenTool, X } from 'lucide-react';
import AdobePdfEmbedViewer, { adobePdfEmbedConfigured } from './AdobePdfEmbedViewer';
import LoadingProgressPanel from './LoadingProgressPanel';
import PdfCanvasViewer from './PdfCanvasViewer';
import { resolveLeaseSigningToken } from '../utils/leaseSigningToken';

const BASE_URL = getApiOrigin();

// ─── Types ───────────────────────────────────────────────────────────────────
interface Field {
  id: string;
  type: string;
  label: string;
  required: boolean;
  page?: number;
  x?: number; y?: number; width?: number; height?: number;
  stamp?: boolean;
}

interface TokenData {
  id: string;
  tenant_name: string;
  occupant_name?: string;
  property_unit: string;
  type: string;
  status: string;
  generated_content: string;
  fields: Field[];
  party?: 'tenant' | 'landlord' | 'occupant';
  tenant_signed?: boolean;
  already_signed?: boolean;
  pdf_url?: string;
  saved_signature?: string;
}

// ─── Signature Pad ───────────────────────────────────────────────────────────
interface SigPadProps {
  label: string;
  required?: boolean;
  value: string;
  onChange: (dataUrl: string) => void;
}

const SigPad: React.FC<SigPadProps> = ({ label, required, value, onChange }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [mode, setMode] = useState<'draw' | 'upload'>('upload');
  const [isOpen, setIsOpen] = useState(false);

  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);

  const initCanvas = useCallback(() => {
    const c = canvasRef.current; if (!c) return;
    const d = dpr(); const rect = c.getBoundingClientRect();
    const w = Math.round(rect.width * d); const h = Math.round(rect.height * d);
    if (c.width !== w || c.height !== h) {
      c.width = w; c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.scale(d, d);
      ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 2.5;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    }
  }, []);

  useEffect(() => { if (isOpen) setTimeout(initCanvas, 50); }, [isOpen, initCanvas]);

  const pos = (e: React.MouseEvent | React.TouchEvent) => {
    const c = canvasRef.current!; const r = c.getBoundingClientRect();
    if ('touches' in e) return { x: e.touches[0].clientX - r.left, y: e.touches[0].clientY - r.top };
    return { x: (e as React.MouseEvent).nativeEvent.offsetX, y: (e as React.MouseEvent).nativeEvent.offsetY };
  };

  const start = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault(); initCanvas();
    const ctx = canvasRef.current?.getContext('2d'); if (!ctx) return;
    drawing.current = true;
    const { x, y } = pos(e); ctx.beginPath(); ctx.moveTo(x, y);
  };
  const move = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault(); if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext('2d'); if (!ctx) return;
    const { x, y } = pos(e); ctx.lineTo(x, y); ctx.stroke();
  };
  const end = () => {
    if (!drawing.current) return; drawing.current = false;
    try { onChange(canvasRef.current!.toDataURL('image/png')); } catch { /**/ }
  };
  const clear = () => {
    const c = canvasRef.current; const ctx = c?.getContext('2d'); if (!c || !ctx) return;
    const r = c.getBoundingClientRect(); ctx.clearRect(0, 0, r.width, r.height); onChange('');
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // Keep a high-res PNG for clean PDF stamping (not tiny UI box size)
        const maxW = 900; const maxH = 280;
        const scale = Math.min(maxW / img.width, maxH / img.height, 1);
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.round(img.width * scale));
        off.height = Math.max(1, Math.round(img.height * scale));
        const ctx = off.getContext('2d')!;
        ctx.clearRect(0, 0, off.width, off.height);
        ctx.drawImage(img, 0, 0, off.width, off.height);
        try { onChange(off.toDataURL('image/png')); setIsOpen(false); } catch { /**/ }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file); e.target.value = '';
  };

  // Screen-only sign button
  const signButton = (
    <button type="button" onClick={() => setIsOpen(true)}
      className="no-print flex items-center justify-center gap-2 w-full sm:w-auto min-h-[44px] px-4 py-2 sm:py-1.5 text-sm sm:text-xs font-semibold border-2 border-dashed border-indigo-400 text-indigo-700 rounded-lg hover:bg-indigo-50 transition-colors">
      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
      </svg>
      Click to sign{required && <span className="text-red-500">*</span>}
    </button>
  );

  return (
    <div className="w-full">
      {/* Label */}
      <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 print:text-black print:text-sm">
        {label}{required && <span className="text-red-500 ml-0.5 no-print">*</span>}
      </p>

      {/* Signed preview OR sign button */}
      {value ? (
        <div className="relative">
          {/* Signature image line */}
          <div className="border-b-2 border-slate-400 pb-1 flex items-end gap-2 print:border-black">
            <img src={value} alt={label} className="h-12 object-contain" />
            <button type="button" onClick={() => { clear(); setIsOpen(true); }}
              className="no-print text-xs text-slate-400 hover:text-red-500 mb-0.5 min-h-[44px] px-2 -mb-2">
              ✕ redo
            </button>
          </div>
        </div>
      ) : (
        <div className="border-b-2 border-slate-400 py-3 print:border-black">
          {signButton}
          {/* Print placeholder */}
          <div className="print-only h-8" />
        </div>
      )}

      {/* Drawer / modal */}
      {isOpen && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-stretch sm:items-center justify-center bg-black/40 no-print"
          style={{ position: 'fixed', inset: 0 }}
          onClick={(e) => { if (e.target === e.currentTarget) setIsOpen(false); }}
        >
          <div className="bg-white sm:rounded-2xl shadow-2xl w-full sm:max-w-md sm:mx-4 h-[100dvh] sm:h-auto sm:max-h-[92dvh] flex flex-col overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 pt-[max(1rem,env(safe-area-inset-top))] sm:pt-6 pb-3">
              <h4 className="font-bold text-slate-900 min-w-0 break-words flex-1">{label}</h4>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setMode('upload')}
                  className={`text-sm sm:text-xs px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 rounded-lg ${mode === 'upload' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                  Upload
                </button>
                <button type="button" onClick={() => setMode('draw')}
                  className={`text-sm sm:text-xs px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 rounded-lg ${mode === 'draw' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                  Draw
                </button>
                <button type="button" onClick={() => setIsOpen(false)} aria-label="Close"
                  className="ml-1 w-11 h-11 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-4 sm:px-6">

            {mode === 'upload' && (
              <label className="border-2 border-dashed border-slate-300 rounded-xl bg-slate-50 flex items-center justify-center text-center px-4 text-slate-500 text-sm cursor-pointer hover:bg-slate-100 h-48 sm:h-[140px]">
                Upload signature image (PNG or JPG)
                <input type="file" accept="image/png,image/jpeg" onChange={handleFile} className="sr-only" />
              </label>
            )}
            {mode === 'draw' && (
              <div className="border-2 border-slate-300 rounded-xl bg-slate-50 overflow-hidden h-56 sm:h-[140px]">
                <canvas ref={canvasRef}
                  onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end}
                  onTouchStart={start} onTouchMove={move} onTouchEnd={end}
                  className="w-full h-full block touch-none"
                  style={{ width: '100%', height: '100%' }}
                />
              </div>
            )}

            </div>
            <div className="flex gap-2 px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 border-t border-slate-100 sm:border-t-0">
              {mode === 'draw' && (
                <button type="button" onClick={clear}
                  className="flex-1 min-h-[44px] py-2 text-sm border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50">
                  Clear
                </button>
              )}
              <button type="button"
                onClick={() => {
                  if (mode === 'draw') {
                    try { onChange(canvasRef.current!.toDataURL('image/png')); } catch { /**/ }
                  }
                  setIsOpen(false);
                }}
                className="flex-1 min-h-[44px] py-2 text-sm bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700">
                Apply
              </button>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}
    </div>
  );
};

// ─── Interactive inline field renderer ───────────────────────────────────────
// Converts blank fields (____) to text inputs and [ ] / ☐ to checkboxes inline.
// Pre-filled [x]/[✓] in text render as ticks; split regex stays empty-only so
// field ids (p{n}l{n}_t{n}) stay stable for bake/submit.
const BLANK_SPLIT_RE = /(_{4,}|\[\s*\]|☐)/g;
const CHECKED_IN_TEXT_RE = /(\[(?:x|X|✓|✔)\]|☑)/g;

const TickMark = () => (
  <span
    className="inline-flex items-center justify-center w-[1.05em] h-[1.05em] mx-0.5 align-middle border border-slate-800 text-[11px] leading-none font-bold text-slate-900 print:border-black"
    aria-label="checked"
  >
    ✓
  </span>
);

const renderTextWithTicks = (text: string, keyPrefix: string): React.ReactNode => {
  const parts = text.split(CHECKED_IN_TEXT_RE);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    /^\[(?:x|X|✓|✔)\]$/.test(part) || part === '☑' ? (
      <TickMark key={`${keyPrefix}_tick_${i}`} />
    ) : (
      <React.Fragment key={`${keyPrefix}_txt_${i}`}>{part}</React.Fragment>
    ),
  );
};

const bakeInlineFills = (
  content: string,
  vals: Record<string, string | boolean>,
): string => {
  const paragraphs = content.split(/\n\n+/);
  return paragraphs
    .map((para, pi) =>
      para
        .split('\n')
        .map((line, li) => {
          const tokens = line.split(BLANK_SPLIT_RE);
          if (tokens.length === 1) return line.replace(CHECKED_IN_TEXT_RE, '[✓]');
          return tokens
            .map((token, ti) => {
              const fid = `p${pi}l${li}_t${ti}`;
              if (/^_{4,}$/.test(token)) {
                const v = String(vals[fid] ?? '').trim();
                return v || token;
              }
              if (/^\[\s*\]$/.test(token) || token === '☐') {
                return vals[fid] ? '[✓]' : '[ ]';
              }
              return token.replace(CHECKED_IN_TEXT_RE, '[✓]');
            })
            .join('');
        })
        .join('\n'),
    )
    .join('\n\n');
};

const renderLineInteractive = (
  line: string,
  keyPrefix: string,
  vals: Record<string, string | boolean>,
  updateFn: (id: string, val: string | boolean) => void
): React.ReactNode => {
  // Split line by 4+ underscores (blank fields) or unchecked checkbox markers
  const tokens = line.split(BLANK_SPLIT_RE);
  if (tokens.length === 1) return <>{renderTextWithTicks(tokens[0], keyPrefix)}</>;

  return (
    <>
      {tokens.map((token, ti) => {
        const fid = `${keyPrefix}_t${ti}`;

        if (/^_{4,}$/.test(token)) {
          const v = (vals[fid] as string) ?? '';
          // Cap width so blanks don't force wrap collisions with neighboring text
          const w = Math.min(280, Math.max(96, Math.min(token.length, 32) * 7));
          return (
            <React.Fragment key={ti}>
              <input
                type="text"
                value={v}
                onChange={(e) => updateFn(fid, e.target.value)}
                className="no-print border-b border-indigo-500 bg-indigo-50/30 focus:outline-none focus:border-indigo-700 text-[13px] text-slate-900 inline-block align-baseline leading-normal px-1 mx-0.5 rounded-none max-w-full"
                style={{ width: w, minHeight: '1.35em' }}
                aria-label="fill in field"
                placeholder="…"
              />
              <span
                className="print-only border-b border-black inline-block align-baseline mx-0.5"
                style={{ minWidth: Math.min(w, 200) }}
              >
                {v || '\u00a0'}
              </span>
            </React.Fragment>
          );
        }

        if (/^\[\s*\]$/.test(token) || token === '☐') {
          const checked = !!vals[fid];
          return (
            <React.Fragment key={ti}>
              <label className="no-print inline-flex items-center cursor-pointer align-middle mx-0.5">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => updateFn(fid, e.target.checked)}
                  className="w-4 h-4 rounded border-slate-400 text-indigo-600 focus:ring-indigo-500"
                />
              </label>
              <span className="print-only">{checked ? <TickMark /> : '[ ]'}</span>
            </React.Fragment>
          );
        }

        return <React.Fragment key={ti}>{renderTextWithTicks(token, fid)}</React.Fragment>;
      })}
    </>
  );
};

const renderInteractiveBody = (
  content: string,
  vals: Record<string, string | boolean>,
  updateFn: (id: string, val: string | boolean) => void
): React.ReactNode[] => {
  const paragraphs = content.split(/\n\n+/).filter(Boolean);
  return paragraphs.map((para, pi) => {
    const lines = para.split('\n').filter(Boolean);
    if (!lines.length) return null;
    const first = lines[0].trim();
    const isHeader =
      /^[A-Z][A-Z\s]{2,}$/.test(first) ||
      /^\d+\.\s+[A-Z]/.test(first);
    if (isHeader && lines.length === 1) {
      return (
        <h3 key={pi} className="font-bold text-slate-900 text-sm uppercase tracking-wide mt-7 mb-1.5 print:text-black">
          {first}
        </h3>
      );
    }
    return (
      <div key={pi} className="text-[13px] text-slate-800 leading-[1.55] mb-3 print:text-black space-y-1">
        {lines.map((line, li) => (
          <div key={li} className="break-words">
            {renderLineInteractive(line, `p${pi}l${li}`, vals, updateFn)}
          </div>
        ))}
      </div>
    );
  }).filter(Boolean) as React.ReactNode[];
};

/** Read-only lease body — signing must not change terms (co-signer, utilities, etc.). */
const renderReadOnlyBody = (content: string): React.ReactNode[] => {
  const paragraphs = content.split(/\n\n+/).filter(Boolean);
  return paragraphs.map((para, pi) => {
    const lines = para.split('\n').filter(Boolean);
    if (!lines.length) return null;
    const first = lines[0].trim();
    const isHeader =
      /^[A-Z][A-Z\s]{2,}$/.test(first) ||
      /^\d+\.\s+[A-Z]/.test(first);
    if (isHeader && lines.length === 1) {
      return (
        <h3 key={pi} className="font-bold text-slate-900 text-sm uppercase tracking-wide mt-7 mb-1.5 print:text-black">
          {first}
        </h3>
      );
    }
    return (
      <div key={pi} className="text-[13px] text-slate-800 leading-[1.55] mb-3 print:text-black space-y-1">
        {lines.map((line, li) => (
          <div key={li} className="break-words whitespace-pre-wrap">
            {renderTextWithTicks(line, `ro_p${pi}l${li}`)}
          </div>
        ))}
      </div>
    );
  }).filter(Boolean) as React.ReactNode[];
};

// ─── Content renderer ─────────────────────────────────────────────────────────
// Returns { beforeSig, introText } — content split at the SIGNATURES section.
function splitAtSignatures(content: string): { body: string; sigIntro: string } {
  // We split the template text at the start of the "signature area"
  // so the HTML signing UI can render the signature blocks itself.
  //
  // Residential template commonly uses a `SIGNATURES` header.
  // Other templates use different headings like "Landlord's Signature" or
  // "Applicant's Signature", etc.
  const signatureStartPatterns: RegExp[] = [
    /^8\.\s*SIGNATURES\b/im,
    /^SIGNATURES\b/im,
    /^Applicant's Signature\b/im,
    /^Applicant Signature\b/im,
    /^Landlord's Signature\b/im,
    /^Landlord Signature\b/im,
    /^Tenant's Signature\b/im,
    /^Tenant Signature\b/im,
    /^Server Signature\b/im,
    /^Signature of Deliverer\b/im,
  ];

  let best: { index: number; match: RegExpExecArray } | null = null;
  for (const re of signatureStartPatterns) {
    const m = re.exec(content);
    if (!m || m.index === undefined) continue;
    if (!best || m.index < best.index) best = { index: m.index, match: m };
  }

  if (!best) return { body: content, sigIntro: '' };

  const body = content.slice(0, best.index).trim();
  // Grab the intro paragraph that follows the signature start marker (up to first blank line)
  const rest = content.slice(best.index + best.match[0].length).trim();
  const firstBlank = rest.search(/\n\n/);
  const sigIntro = firstBlank > -1 ? rest.slice(0, firstBlank).trim() : rest.trim();
  return { body, sigIntro };
}

// Pull only the Landlord / Tenant print names out of the signature block text;
// the signature/date lines themselves are rendered by the signing UI below.
function extractSigPrintNames(sigIntro: string): { role: string; name: string }[] {
  if (!/Print Name:/i.test(sigIntro)) return [];
  const roles = ['Landlord', 'Tenant'];
  const names: string[] = [];
  const re = /Print Name:\s*([^_\n]*?)(?=\s*(?:Landlord's|Tenant's|Occupant's|_|$))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sigIntro)) && names.length < roles.length) {
    names.push(m[1].trim());
  }
  return names
    .map((name, i) => ({ role: roles[i], name }))
    .filter((p) => p.name);
}

// ─── Signature block ──────────────────────────────────────────────────────────
interface SigBlockProps {
  sigField: Field | undefined;
  dateFieldId: string;
  signerLabel: string;
  signerName: string;
  values: Record<string, string | boolean>;
  update: (id: string, val: string | boolean) => void;
}

const SigBlock: React.FC<SigBlockProps> = ({ sigField, dateFieldId, signerLabel, signerName, values, update }) => {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-x-8 gap-y-3 items-end">
      {/* Signature pad — takes full width on mobile, left col on sm+ */}
      <div>
        {sigField && (
          <SigPad
            label={sigField.label}
            required={sigField.required}
            value={(values[sigField.id] as string) ?? ''}
            onChange={(v) => update(sigField.id, v)}
          />
        )}
        {!sigField && (
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">{signerLabel}</p>
            <div className="border-b-2 border-slate-400 print:border-black h-8" />
          </div>
        )}
        <p className="text-xs text-slate-500 mt-1 print:text-black">{signerName}</p>
      </div>

      {/* Date — right col */}
      <div className="min-w-0 sm:min-w-[160px]">
        <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 print:text-black">
          Date{sigField?.required && <span className="text-red-500 ml-0.5 no-print">*</span>}
        </label>
        <input
          type="date"
          value={(values[dateFieldId] as string) ?? ''}
          onChange={(e) => update(dateFieldId, e.target.value)}
          className="no-print w-full min-h-[44px] px-2 py-1.5 text-sm border-b-2 border-slate-400 bg-transparent focus:outline-none focus:border-indigo-500"
        />
        {/* Print view */}
        <div className="print-only border-b-2 border-black pb-1 min-h-[24px] text-sm">
          {(values[dateFieldId] as string) || ''}
        </div>
        {/* Matches the signer-name line under the signature so both underlines sit level */}
        <p className="text-xs mt-1 invisible" aria-hidden="true">&nbsp;</p>
      </div>
    </div>
  );
};

// ─── Main page ────────────────────────────────────────────────────────────────
const LeaseSigningPage: React.FC = () => {
  // Prefer path token (/portal/sign-lease/<uuid>) — email Safe Links often strip ?token=
  const { token: pathToken } = useParams<{ token?: string }>();
  const token = resolveLeaseSigningToken(pathToken, window.location.search);
  usePageMeta(SEO_PAGES.signLease);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<TokenData | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [signedPdfUrl, setSignedPdfUrl] = useState<string | null>(null);
  const [signedPdfBlobUrl, setSignedPdfBlobUrl] = useState<string | null>(null);
  const [savingCopy, setSavingCopy] = useState(false);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const signedPdfBlobUrlRef = useRef<string | null>(null);
  const [pdfBlobLoading, setPdfBlobLoading] = useState(false);
  const [pdfBlobError, setPdfBlobError] = useState<string | null>(null);
  const [pdfCanvasFailed, setPdfCanvasFailed] = useState(false);
  const [signedCanvasFailed, setSignedCanvasFailed] = useState(false);
  const pdfBlobUrlRef = useRef<string | null>(null);
  const [signerNote, setSignerNote] = useState('');
  const [sendingNote, setSendingNote] = useState(false);
  const [noteSent, setNoteSent] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) { setError('No signing token found. Please use the link from your email.'); setLoading(false); return; }
    browserFetch(`${BASE_URL}/api/sign-lease/?token=${encodeURIComponent(token)}`)
      .then(async (r) => {
        if (!r.ok) { const b = await r.json().catch(() => ({})); throw new Error(b.error || 'Invalid or expired link.'); }
        return r.json();
      })
      .then((d: TokenData) => {
        setData(d);
        const init: Record<string, string | boolean> = {};
        (d.fields || []).forEach((f) => { init[f.id] = f.type === 'checkbox' ? false : ''; });
        setValues(init);
        // Lease already finished for this link — show the signed copy, do not ask again.
        if (d.already_signed || d.status === 'Signed') {
          const pdf = d.pdf_url || '';
          if (pdf) {
            setSignedPdfUrl(pdf);
            void (async () => {
              try {
                const pdfRes = await fetch(pdf, { method: 'GET', credentials: 'omit', cache: 'no-store' });
                if (!pdfRes.ok) return;
                const blob = await pdfRes.blob();
                if (signedPdfBlobUrlRef.current) URL.revokeObjectURL(signedPdfBlobUrlRef.current);
                const blobUrl = URL.createObjectURL(blob);
                signedPdfBlobUrlRef.current = blobUrl;
                setSignedCanvasFailed(false);
                setSignedPdfBlobUrl(blobUrl);
              } catch {
                /* Open Lease PDF still uses signedPdfUrl */
              }
            })();
          }
          setDone(true);
        }
      })
      .catch((e) => setError(userFacingError(e, 'This signing link could not be opened. Please try again.')))
      .finally(() => setLoading(false));
  }, [token]);

  const [useAdobePreview, setUseAdobePreview] = useState(() => adobePdfEmbedConfigured());
  const adobeConfigured = adobePdfEmbedConfigured();
  const handleAdobeUnavailable = useCallback(() => setUseAdobePreview(false), []);

  // Fetch PDF as same-origin blob so iframe / Adobe never hit Render X-Frame / CORS issues.
  // Show branded lease PDF for every party (tenant included) — not HTML-only.
  useEffect(() => {
    const pdfUrl = data?.pdf_url;
    if (!pdfUrl) {
      if (pdfBlobUrlRef.current) {
        URL.revokeObjectURL(pdfBlobUrlRef.current);
        pdfBlobUrlRef.current = null;
      }
      setPdfBlobUrl(null);
      setPdfBlobError(null);
      setPdfBlobLoading(false);
      return;
    }

    let cancelled = false;
    setPdfBlobLoading(true);
    setPdfBlobError(null);
    setUseAdobePreview(adobePdfEmbedConfigured());

    browserFetch(pdfUrl, { method: 'GET', credentials: 'omit' })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Could not load lease PDF (${response.status})`);
        }
        return response.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        if (pdfBlobUrlRef.current) URL.revokeObjectURL(pdfBlobUrlRef.current);
        const url = URL.createObjectURL(blob);
        pdfBlobUrlRef.current = url;
        setPdfCanvasFailed(false);
        setPdfBlobUrl(url);
      })
      .catch((e: Error) => {
        if (!cancelled) {
          setPdfBlobUrl(null);
          setPdfBlobError(userFacingError(e, 'Could not load the lease PDF. Try View lease PDF only.'));
        }
      })
      .finally(() => {
        if (!cancelled) setPdfBlobLoading(false);
      });

    return () => {
      cancelled = true;
      if (pdfBlobUrlRef.current) {
        URL.revokeObjectURL(pdfBlobUrlRef.current);
        pdfBlobUrlRef.current = null;
      }
    };
  }, [data?.pdf_url, data?.party, data?.status]);

  const update = useCallback((id: string, val: string | boolean) => {
    setValues((prev) => ({ ...prev, [id]: val }));
  }, []);

  const handleSubmit = async () => {
    if (!data || !token) return;
    setSubmitError(null);
    const missing = (data.fields || []).filter((f) => {
      if (!f.required) return false;
      const v = values[f.id];
      if (f.type === 'checkbox') return v !== true;
      return !v || (typeof v === 'string' && !v.trim());
    });
    if (missing.length > 0) {
      setSubmitError(`Please complete: ${missing.map((f) => f.label).join(', ')}`);
      return;
    }
    setSubmitting(true);
    try {
      const fieldsPayload = (data.fields || []).map((f) => ({
        id: f.id, type: f.type, page: f.page ?? 1,
        x: f.x ?? 0, y: f.y ?? 0, width: f.width ?? 0.1, height: f.height ?? 0.05,
        stamp: f.stamp,
      }));
      // Do not bake HTML blank edits into the lease — terms are locked at generate time.
      const res = await browserFetch(
        `${BASE_URL}/api/sign-lease/?token=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            values,
            fields: fieldsPayload,
            signer_note: signerNote.trim() || undefined,
          }),
        },
        120_000,
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Submission failed.');
      const nextPdf =
        (typeof body.pdf_url === 'string' && body.pdf_url) ||
        (data.pdf_url
          ? data.pdf_url
          : `${BASE_URL}/api/legal-documents/${data.id}/pdf/?token=${encodeURIComponent(token)}`);
      // The preview already downloaded the unsigned file. A new address forces the
      // signed copy, with the signature on the line, instead of that older download.
      const freshPdf = `${nextPdf}${nextPdf.includes('?') ? '&' : '?'}fresh=${Date.now()}`;
      setSignedPdfUrl(freshPdf);
      // Show success immediately — do not block submit on a second full PDF download.
      if (body?.status) {
        setData((prev) => (prev ? { ...prev, status: body.status } : prev));
      }
      setDone(true);
      void (async () => {
        try {
          const pdfRes = await fetch(freshPdf, { method: 'GET', credentials: 'omit', cache: 'no-store' });
          if (!pdfRes.ok) return;
          const blob = await pdfRes.blob();
          if (signedPdfBlobUrlRef.current) URL.revokeObjectURL(signedPdfBlobUrlRef.current);
          const blobUrl = URL.createObjectURL(blob);
          signedPdfBlobUrlRef.current = blobUrl;
          setSignedCanvasFailed(false);
          setSignedPdfBlobUrl(blobUrl);
        } catch {
          /* open/download can still use nextPdf */
        }
      })();
    } catch (e: any) {
      setSubmitError(userFacingError(e, 'Something went wrong. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendNote = async () => {
    if (!token) return;
    const note = signerNote.trim();
    if (!note) {
      setNoteError('Please enter your question or concern first.');
      return;
    }
    setSendingNote(true);
    setNoteError(null);
    try {
      const res = await browserFetch(`${BASE_URL}/api/sign-lease/?token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send_note', signer_note: note }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not send message.');
      setNoteSent(true);
      setSignerNote('');
    } catch (e: any) {
      setNoteError(userFacingError(e, 'Could not send your message. Please try again.'));
    } finally {
      setSendingNote(false);
    }
  };

  const printLeasePdf = async () => {
    let url = pdfBlobUrl;
    let revoke = false;
    if (!url && data?.pdf_url) {
      const res = await browserFetch(data.pdf_url, { method: 'GET', credentials: 'omit' });
      if (!res.ok) throw new Error('Could not load lease PDF');
      url = URL.createObjectURL(await res.blob());
      revoke = true;
    }
    if (!url) return;
    const win = window.open(url, '_blank');
    if (!win) return;
    let printed = false;
    const trigger = () => {
      if (printed) return;
      printed = true;
      try {
        win.focus();
        win.print();
      } catch {
        /* the PDF tab is open if the browser blocks automatic print */
      }
      if (revoke) window.setTimeout(() => URL.revokeObjectURL(url!), 60_000);
    };
    win.addEventListener('load', trigger);
    window.setTimeout(trigger, 800);
  };

  const saveLeaseCopy = async () => {
    const remoteUrl = signedPdfUrl || data?.pdf_url;
    setSavingCopy(true);
    try {
      let objectUrl = signedPdfBlobUrl;
      if (!objectUrl && remoteUrl) {
        const res = await fetch(remoteUrl, { method: 'GET', credentials: 'omit' });
        if (!res.ok) throw new Error('Could not download lease PDF');
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
      }
      if (!objectUrl) throw new Error('No PDF available');
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `Lease_${(data?.property_unit || 'copy').replace(/[^\w\-]+/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Also open print dialog on the PDF blob for "Print a Copy"
      const printWin = window.open(objectUrl, '_blank', 'noopener,noreferrer');
      if (printWin) {
        setTimeout(() => {
          try { printWin.print(); } catch { /* ignore */ }
        }, 750);
      }
    } catch {
      if (remoteUrl) window.open(remoteUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setSavingCopy(false);
    }
  };

  // ── Loading ──
  if (loading) return (
    <div className="min-h-[100dvh] min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <LoadingProgressPanel
        className="!bg-transparent !min-h-0 py-0"
        label="Loading your lease…"
        detail="Fetching signing details"
      />
    </div>
  );

  // ── Error ──
  if (error) return (
    <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-lg p-6 sm:p-8 text-center">
        <div className="w-14 h-14 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <svg className="w-7 h-7 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-slate-900 mb-2">Link Not Valid</h2>
        <p className="text-slate-600 text-sm">{error}</p>
        <p className="text-slate-400 text-xs mt-4">Contact your property manager if you believe this is an error.</p>
      </div>
    </div>
  );

  // ── Done ──
  if (done) {
    const isLandlord = data?.party === 'landlord';
    const isOccupant = data?.party === 'occupant';
    const thankName = isLandlord
      ? 'Landlord'
      : isOccupant
        ? (data?.occupant_name || 'Occupant')
        : data?.tenant_name;
    const fullyExecuted = isLandlord && data?.status === 'Signed';
    const headline = fullyExecuted
      ? 'Lease Fully Executed!'
      : isLandlord
        ? 'Landlord Signature Submitted!'
      : isOccupant
        ? 'Occupant Signature Submitted!'
        : 'Tenant Signature Submitted!';
    const detail = fullyExecuted
      ? `The lease for ${data?.property_unit} is now signed by all parties. The tenant will receive their account setup email.`
      : isLandlord
        ? `Your signature for ${data?.property_unit} has been submitted.`
      : isOccupant
        ? `Your signature for ${data?.property_unit} has been submitted. The landlord will counter-sign next.`
        : `Your signature for ${data?.property_unit} has been submitted. Any adult occupant (if listed with email) and then the landlord will sign next; you will receive a confirmation email once the lease is fully signed.`
    const copyUrl = signedPdfBlobUrl || signedPdfUrl || data?.pdf_url || null;
    const openUrl = signedPdfBlobUrl || signedPdfUrl || data?.pdf_url || null;
    return (
    <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center px-3 py-6 sm:px-4 sm:py-8">
      <div className="max-w-3xl w-full bg-white rounded-2xl shadow-lg p-4 sm:p-8 text-center">
        <div className="w-14 h-14 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <svg className="w-7 h-7 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-slate-900 mb-2">{headline}</h2>
        <p className="text-slate-600 text-sm mb-1">Thank you, <strong>{thankName}</strong>.</p>
        <p className="text-slate-600 text-sm">{detail}</p>
        <div className="mt-6 flex flex-col sm:flex-row gap-2 justify-center">
          <button
            type="button"
            onClick={saveLeaseCopy}
            disabled={!copyUrl || savingCopy}
            className="flex-1 sm:flex-none min-h-[44px] px-6 py-2.5 bg-indigo-600 text-white font-semibold rounded-xl hover:bg-indigo-700 text-sm disabled:opacity-50 disabled:cursor-not-allowed">
            {savingCopy ? 'Preparing PDF…' : 'Save / Print a Copy'}
          </button>
          {openUrl && (
            <a
              href={openUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 sm:flex-none inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 border border-slate-300 text-slate-700 font-semibold rounded-xl hover:bg-slate-50 text-sm">
              Open Lease PDF
            </a>
          )}
        </div>
        <div className="mt-6 border border-slate-200 rounded-xl overflow-hidden bg-slate-100 text-left">
          {signedPdfBlobUrl ? (
            signedCanvasFailed ? (
              <div className="min-h-[30dvh] flex flex-col items-center justify-center gap-3 px-6 py-8 text-center text-sm text-slate-600">
                <p>Preview isn&apos;t available in this browser.</p>
                <a
                  href={signedPdfBlobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700"
                >
                  Open Lease PDF
                </a>
              </div>
            ) : (
              <PdfCanvasViewer
                key={signedPdfBlobUrl}
                src={signedPdfBlobUrl}
                className="w-full h-[60dvh] sm:h-[70dvh] overflow-auto bg-slate-100"
                onError={() => setSignedCanvasFailed(true)}
              />
            )
          ) : (
            <div className="h-[40dvh] flex items-center justify-center px-6 text-center text-sm text-slate-600">
              {data?.already_signed || data?.status === 'Signed'
                ? 'Loading the signed lease…'
                : 'Adding your signature to the lease…'}
            </div>
          )}
        </div>
        {!isLandlord && !isOccupant && (
          <p className="text-slate-400 text-xs mt-4">
            To access your tenant portal after both parties sign, visit <a href={withBase('/tenant')} className="text-indigo-600 underline">your login page</a>.
          </p>
        )}
      </div>
    </div>
  );
  }

  // ── Helpers ──
  const fields = data?.fields ?? [];
  const isLandlordParty = data?.party === 'landlord';
  const isOccupantParty = data?.party === 'occupant';
  const checkboxFields = fields.filter((f) => f.type === 'checkbox');
  const initialsField = fields.find((f) => f.id === 'tenant_initials');
  const tenantSig = fields.find((f) => f.id === 'tenant_signature');
  const landlordSig = fields.find((f) => f.id === 'landlord_signature');
  const occupantSig = fields.find((f) => f.id === 'occupant_signature');

  const { body, sigIntro } = splitAtSignatures(data?.generated_content ?? '');
  const sigPrintNames = extractSigPrintNames(sigIntro);
  const tenantName = data?.tenant_name ?? '';

  return (
    <>
      <style>{`
        @media print {
          .no-print { display: none !important; }
          .print-only { display: block !important; }
          body { background: white; }
          .lease-paper { box-shadow: none !important; border: none !important; max-width: 100% !important; }
        }
        @media screen { .print-only { display: none; } }
      `}</style>

      <div className="min-h-[100dvh] bg-slate-100 print:bg-white overflow-x-clip">
        {/* Top bar */}
        <div className="no-print sticky top-0 z-50 bg-white border-b border-slate-200 shadow-sm px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-bold text-slate-900 text-sm">Lease Agreement</p>
            {data && <p className="text-xs text-slate-500 truncate">{tenantName} · {data.property_unit}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => { void printLeasePdf(); }}
              disabled={!pdfBlobUrl && !data?.pdf_url}
              className="min-h-[40px] px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-50">
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
              Save / Print
            </button>
            <div className={`px-2 py-1 rounded-full text-[10px] sm:text-xs font-bold whitespace-nowrap ${
              isLandlordParty ? 'bg-indigo-100 text-indigo-700'
                : isOccupantParty ? 'bg-violet-100 text-violet-700'
                : 'bg-amber-100 text-amber-700'
            }`}>
              <span className="sm:hidden">Sign</span>
              <span className="hidden sm:inline">
                {isLandlordParty ? 'Signature Required'
                  : isOccupantParty ? 'Occupant Signature Required'
                  : 'Tenant Signature Required'}
              </span>
            </div>
          </div>
        </div>

        {/* Document */}
        <div className="max-w-3xl mx-auto px-3 py-4 sm:px-4 sm:py-8 print:px-0 print:py-0">
          {isLandlordParty ? (
            <div className="no-print mb-4 flex items-start gap-3 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-900">
              <svg className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              <span>
                <strong>{tenantName}</strong> has already signed. Review the lease on this page, then continue to the bottom to complete your signature.
                {' '}Opening “View lease PDF only” is for reading — come back here to sign.
              </span>
            </div>
          ) : isOccupantParty ? (
            <div className="no-print mb-4 flex items-start gap-3 px-4 py-3 bg-violet-50 border border-violet-200 rounded-xl text-sm text-violet-900">
              <svg className="w-4 h-4 text-violet-600 mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              <span>
                <strong>{tenantName}</strong> has signed. Review the lease on this page, then continue to the bottom to add your signature.
                {' '}Opening “View lease PDF only” is for reading — come back here to sign.
              </span>
            </div>
          ) : (
            <div className="no-print mb-4 flex items-start gap-3 px-4 py-3 bg-blue-50 border border-blue-200 rounded-xl text-sm text-blue-800">
              <svg className="w-4 h-4 text-blue-500 mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M12 2a10 10 0 100 20A10 10 0 0012 2z" />
              </svg>
              <span>
                Please review the full lease on this page — scroll through every page — then continue to the bottom to sign.
                {' '}“View lease PDF only” opens the file to read; return to this tab to sign.
              </span>
            </div>
          )}

          {data?.pdf_url && (
            <div className="no-print mb-6 bg-white rounded-2xl shadow-md border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <p className="text-sm font-semibold text-slate-800">
                    {isOccupantParty
                      ? 'Lease PDF'
                      : isLandlordParty
                        ? 'Tenant-signed lease PDF'
                        : 'Lease agreement PDF'}
                  </p>
                  <a
                    href={pdfBlobUrl || data.pdf_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center min-h-[44px] sm:min-h-0 text-xs font-semibold text-indigo-600 hover:text-indigo-800 shrink-0"
                    title="Opens the lease PDF to read only — come back to this page to sign"
                  >
                    View lease PDF only
                  </a>
                </div>
                <p className="text-[11px] sm:text-xs text-slate-500 leading-snug">
                  Opens the lease PDF to read or print. Come back to this page to sign at the bottom.
                </p>
              </div>
              {pdfBlobLoading && (
                <LoadingProgressPanel
                  label="Loading lease PDF…"
                  detail="Downloading the agreement for preview"
                />
              )}
              {!pdfBlobLoading && pdfBlobUrl && useAdobePreview && adobeConfigured && (
                <AdobePdfEmbedViewer
                  pdfUrl={pdfBlobUrl}
                  fileName={
                    isLandlordParty
                      ? 'Tenant-signed lease.pdf'
                      : isOccupantParty
                        ? 'Lease.pdf'
                        : 'Lease agreement.pdf'
                  }
                  onUnavailable={handleAdobeUnavailable}
                />
              )}
              {!pdfBlobLoading && pdfBlobUrl && !pdfCanvasFailed && !(useAdobePreview && adobeConfigured) && (
                <PdfCanvasViewer
                  key={pdfBlobUrl}
                  src={pdfBlobUrl}
                  className="w-full h-[70dvh] md:h-[75dvh] overflow-auto bg-slate-100"
                  onError={() => setPdfCanvasFailed(true)}
                />
              )}
              {!pdfBlobLoading && (!pdfBlobUrl || (pdfCanvasFailed && !(useAdobePreview && adobeConfigured))) && (
                <div className="w-full min-h-[30dvh] sm:min-h-[36dvh] flex flex-col items-center justify-center gap-3 bg-slate-100 px-4 sm:px-6 py-10 text-center">
                  <p className="text-sm sm:text-base text-slate-700 max-w-sm">
                    {pdfBlobError || 'Could not embed the lease PDF in this page.'}
                  </p>
                  <a
                    href={data.pdf_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center min-h-[44px] px-4 py-2.5 text-sm font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
                    title="Opens the lease PDF to read only — come back to this page to sign"
                  >
                    View lease PDF only
                  </a>
                  <p className="text-xs text-slate-500 max-w-xs">
                    That opens the lease PDF to read. Return to this page to sign.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="lease-paper bg-white rounded-2xl shadow-md border border-slate-200 p-4 sm:p-8 md:p-12 print:rounded-none print:shadow-none print:border-none">

            {/* Prefer branded PDF; HTML fallback is read-only (no term edits). */}
            {!isLandlordParty && !isOccupantParty && !data?.pdf_url && renderReadOnlyBody(body)}

            {/* ── SIGNATURES section ── */}
            <div className={`${data?.pdf_url || isLandlordParty || isOccupantParty ? '' : 'mt-8 pt-6 border-t-2 border-slate-300'} print:border-black`}>
              <h3 className="font-bold text-slate-900 text-sm uppercase tracking-wide mb-3 print:text-black">
                {isLandlordParty || isOccupantParty ? 'Complete Signature' : 'Signatures'}
              </h3>
              {!isLandlordParty && !isOccupantParty && sigIntro && (
                sigPrintNames.length > 0 ? (
                  <div className="mb-5 space-y-1 text-[13px] text-slate-700 print:text-black">
                    {sigPrintNames.map((p) => (
                      <p key={p.role}>
                        <span className="font-semibold">{p.role} Print Name:</span> {p.name}
                      </p>
                    ))}
                  </div>
                ) : (
                  <p className="text-[13px] text-slate-700 mb-5 print:text-black">{sigIntro}</p>
                )
              )}

              {/* Acknowledgements + Initials (tenant only) */}
              {!isLandlordParty && !isOccupantParty && (checkboxFields.length > 0 || initialsField) && (
                <div className="mb-6 p-4 bg-slate-50 rounded-xl border border-slate-200 no-print">
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Acknowledgements</p>
                  <div className="flex flex-col gap-3 mb-4">
                    {checkboxFields.map((f) => (
                      <label key={f.id} className={`flex items-start gap-3 p-2.5 rounded-lg border cursor-pointer transition-colors ${values[f.id] ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-white hover:border-indigo-300'}`}>
                        <input type="checkbox" checked={!!values[f.id]} onChange={(e) => update(f.id, e.target.checked)}
                          className="mt-0.5 w-5 h-5 sm:w-4 sm:h-4 rounded text-indigo-600 border-slate-400 shrink-0" />
                        <span className="text-sm text-slate-700 min-w-0 break-words">
                          {f.label}{f.required && <span className="text-red-500 ml-1">*</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                  {initialsField && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">
                        Initials{initialsField.required && <span className="text-red-500 ml-0.5">*</span>}
                      </label>
                      <input type="text" maxLength={6}
                        value={(values[initialsField.id] as string) ?? ''}
                        onChange={(e) => update(initialsField.id, e.target.value)}
                        placeholder="e.g. NC"
                        className="w-32 min-h-[44px] px-3 py-1.5 text-sm border-b-2 border-slate-400 bg-transparent focus:outline-none focus:border-indigo-500" />
                    </div>
                  )}
                </div>
              )}

              {/* Landlord signature block */}
              {landlordSig && (
                <div className="mb-8">
                  {isLandlordParty && data?.saved_signature && (
                    values.landlord_signature === data.saved_signature ? (
                      <p className="no-print mb-3 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                        Saved signature added. Click Complete Signature to finish, or use redo to sign differently.
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const now = new Date();
                          update('landlord_signature', data.saved_signature as string);
                          if (!values.landlord_signature_date) {
                            update('landlord_signature_date', `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
                          }
                        }}
                        className="no-print mb-3 w-full sm:w-auto justify-center min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm"
                      >
                        <PenTool className="w-4 h-4" /> Sign with saved signature
                      </button>
                    )
                  )}
                  <SigBlock
                    sigField={landlordSig}
                    dateFieldId="landlord_signature_date"
                    signerLabel="Authorized Signature"
                    signerName="Neela Capital Investments"
                    values={values}
                    update={update}
                  />
                </div>
              )}

              {/* Occupant signature block */}
              {occupantSig && (
                <div className="mb-8">
                  <SigBlock
                    sigField={occupantSig}
                    dateFieldId="occupant_signature_date"
                    signerLabel="Occupant Signature"
                    signerName={data?.occupant_name || 'Adult Occupant'}
                    values={values}
                    update={update}
                  />
                </div>
              )}

              {/* Tenant signature block */}
              {!isLandlordParty && !isOccupantParty && tenantSig && (
                <>
                  <div className="border-t border-slate-200 my-6 print:border-slate-400" />
                  <div className="mb-8">
                    <SigBlock
                      sigField={tenantSig}
                      dateFieldId="tenant_signature_date"
                      signerLabel="Tenant Signature"
                      signerName={tenantName}
                      values={values}
                      update={update}
                    />
                  </div>
                </>
              )}

              {/* Pre-sign question — sends without signing */}
              {!isLandlordParty && (
                <div className="mb-6 no-print p-4 rounded-xl border border-slate-200 bg-slate-50">
                  <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wide mb-1.5">
                    Message to landlord (optional)
                  </label>
                  <p className="text-xs text-slate-500 mb-2">
                    Have a concern before you sign? Send it here — this does not sign the lease and does not change the terms. Staff will follow up.
                  </p>
                  {noteSent ? (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800 space-y-2">
                      <p>Message sent. You can keep reviewing and sign when you’re ready.</p>
                      <button
                        type="button"
                        onClick={() => setNoteSent(false)}
                        className="text-xs font-semibold text-emerald-900 underline underline-offset-2 min-h-[44px] sm:min-h-0"
                      >
                        Send another message
                      </button>
                    </div>
                  ) : (
                    <>
                      <textarea
                        value={signerNote}
                        onChange={(e) => {
                          setSignerNote(e.target.value.slice(0, 2000));
                          if (noteError) setNoteError(null);
                        }}
                        rows={3}
                        placeholder="e.g. I have a question about the move-in date…"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                      />
                      {noteError && (
                        <p className="mt-2 text-sm text-rose-600">{noteError}</p>
                      )}
                      <button
                        type="button"
                        onClick={() => { void handleSendNote(); }}
                        disabled={sendingNote || !signerNote.trim()}
                        className="mt-3 w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-slate-800 text-white text-sm font-semibold hover:bg-slate-900 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {sendingNote ? 'Sending…' : 'Send message'}
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Submit */}
              <div className="mt-6 no-print">
                {submitError && (
                  <div className="mb-3 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
                    {submitError}
                  </div>
                )}
                <button onClick={handleSubmit} disabled={submitting}
                  className="w-full min-h-[48px] py-3.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm">
                  {submitting
                    ? 'Submitting…'
                    : isLandlordParty || isOccupantParty
                      ? 'Complete Signature'
                      : 'Complete & Sign Lease'}
                </button>
                <p className="text-xs text-slate-400 text-center mt-2">
                  {isLandlordParty
                    ? 'By signing, you confirm this lease for Neela Capital Investments.'
                    : 'By signing, you agree to all terms stated in this lease. Lease terms cannot be edited here.'}
                </p>
              </div>
            </div>

          </div>
        </div>
      </div>
    </>
  );
};

export default LeaseSigningPage;
