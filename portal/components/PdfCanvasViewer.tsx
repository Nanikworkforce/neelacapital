import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { pdfjsLib } from '../utils/pdfWorker';

type Props = {
  /** Blob / object URL (or same-origin URL) of the PDF. */
  src: string;
  /** Pass overflow classes here (e.g. `overflow-auto`) when the viewer should scroll on its own. */
  className?: string;
  /** Called if pdf.js cannot open the file, so the parent can show a fallback. */
  onError?: (err: unknown) => void;
};

/**
 * Renders every page of a PDF to canvases that fit the container width.
 * Works on phones, where browsers (iOS Safari, Android Chrome) will not show a PDF inside an iframe.
 */
const PdfCanvasViewer: React.FC<Props> = ({ src, className = '', onError }) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pagesRef = useRef<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // Load the document.
  useEffect(() => {
    let cancelled = false;
    let loaded: pdfjsLib.PDFDocumentProxy | null = null;
    setDoc(null);
    setFailed(false);
    const task = pdfjsLib.getDocument(src);
    task.promise
      .then((pdf) => {
        loaded = pdf;
        if (cancelled) {
          void pdf.destroy();
          return;
        }
        setDoc(pdf);
      })
      .catch((err) => {
        if (cancelled) return;
        setFailed(true);
        onErrorRef.current?.(err);
      });
    return () => {
      cancelled = true;
      void task.destroy();
      if (loaded) void loaded.destroy();
    };
  }, [src]);

  // Track the available width (debounced so rotating a phone re-renders once).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const measure = () => {
      const w = Math.floor(el.clientWidth);
      setWidth((prev) => (Math.abs(prev - w) > 4 ? w : prev));
    };
    measure();
    const ro = new ResizeObserver(() => {
      if (t) clearTimeout(t);
      t = setTimeout(measure, 150);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (t) clearTimeout(t);
    };
  }, []);

  // Render pages whenever the doc or width changes.
  useEffect(() => {
    const host = pagesRef.current;
    if (!doc || !host || width <= 0) return;
    let cancelled = false;
    const tasks: { cancel: () => void }[] = [];
    host.innerHTML = '';
    const pad = width < 640 ? 8 : 16;
    const pageWidth = Math.max(200, width - pad * 2);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    (async () => {
      for (let n = 1; n <= doc.numPages; n++) {
        if (cancelled) return;
        const page = await doc.getPage(n);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = pageWidth / base.width;
        const viewport = page.getViewport({ scale: scale * dpr });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(base.width * scale)}px`;
        canvas.style.height = `${Math.floor(base.height * scale)}px`;
        canvas.className = 'block mx-auto bg-white shadow-sm ring-1 ring-slate-200';
        canvas.setAttribute('aria-label', `Page ${n} of ${doc.numPages}`);
        host.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        const task = page.render({ canvasContext: ctx, viewport });
        tasks.push(task);
        try {
          await task.promise;
        } catch {
          if (cancelled) return;
        }
      }
    })();

    return () => {
      cancelled = true;
      tasks.forEach((t) => t.cancel());
    };
  }, [doc, width]);

  return (
    <div
      ref={scrollRef}
      className={`relative min-h-[240px] bg-slate-100 ${className}`}
      style={{ WebkitOverflowScrolling: 'touch' }}
    >
      {!doc && !failed && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Rendering lease…
        </div>
      )}
      <div ref={pagesRef} className="flex flex-col gap-2 sm:gap-4 py-2 sm:py-4" />
    </div>
  );
};

export default PdfCanvasViewer;
