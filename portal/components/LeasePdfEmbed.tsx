import React, { useEffect, useRef, useState } from 'react';
import { pdfjsLib } from '../utils/pdfWorker';
import LoadingProgressPanel from './LoadingProgressPanel';

export interface LeasePdfEmbedProps {
  /** Same-origin blob URL for the private lease. */
  pdfUrl: string;
  className?: string;
  /** Called when the pages cannot be drawn — parent can fall back to the browser viewer. */
  onUnavailable?: (reason: string) => void;
}

function contentWidth(el: HTMLElement): number {
  const style = getComputedStyle(el);
  const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return Math.max(0, el.clientWidth - pad);
}

/**
 * Draws the lease pages on the signing page so they fit the screen and scroll with it.
 * The file stays in the browser. Nothing is sent to Adobe.
 */
const LeasePdfEmbed: React.FC<LeasePdfEmbedProps> = ({
  pdfUrl,
  className = '',
  onUnavailable,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(8);
  const [detail, setDetail] = useState('Opening the lease');

  useEffect(() => {
    const host = hostRef.current;
    if (!pdfUrl || !host) return;

    let cancelled = false;
    let lastWidth = 0;
    let painting = false;
    let paintAgain = false;
    let resizeTimer = 0;
    const task = pdfjsLib.getDocument({ url: pdfUrl, disableStream: true, disableRange: true });

    const paint = async (doc: Awaited<typeof task.promise>) => {
      if (cancelled || !hostRef.current) return;
      const target = hostRef.current;
      const cssWidth = Math.max(240, Math.floor(contentWidth(target)));
      if (target.childElementCount > 0 && Math.abs(cssWidth - lastWidth) < 24) return;
      if (painting) {
        paintAgain = true;
        return;
      }
      painting = true;
      lastWidth = cssWidth;
      const narrow = cssWidth < 520;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, narrow ? 1.5 : 2);
      const total = doc.numPages;
      target.replaceChildren();

      try {
        for (let i = 1; i <= total; i += 1) {
          if (cancelled) break;
          const page = await doc.getPage(i);
          const unscaled = page.getViewport({ scale: 1 });
          let scale = (cssWidth / unscaled.width) * pixelRatio;
          const longest = Math.max(unscaled.width, unscaled.height) * scale;
          if (longest > 1600) scale *= 1600 / longest;
          const viewport = page.getViewport({ scale });
          const figure = document.createElement('figure');
          figure.style.margin = '0 auto 12px';
          figure.style.width = '100%';
          figure.style.maxWidth = '100%';
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          canvas.style.width = '100%';
          canvas.style.height = 'auto';
          canvas.style.display = 'block';
          canvas.style.maxWidth = '100%';
          canvas.style.background = '#fff';
          canvas.style.boxShadow = '0 1px 2px rgba(15, 23, 42, 0.08)';
          const caption = document.createElement('figcaption');
          caption.textContent = `Page ${i} of ${total}`;
          caption.style.margin = '4px 0 0';
          caption.style.textAlign = 'center';
          caption.style.fontSize = '11px';
          caption.style.color = '#64748b';
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          figure.append(canvas, caption);
          target.appendChild(figure);
          await page.render({ canvasContext: ctx, viewport, canvas } as never).promise;
          if (!cancelled) {
            setProgress(Math.round((i / total) * 100));
            setDetail(`Page ${i} of ${total}`);
            if (i === 1) setStatus('ready');
          }
        }
        if (!cancelled) {
          setProgress(100);
          setStatus('ready');
        }
      } finally {
        painting = false;
        if (paintAgain && !cancelled) {
          paintAgain = false;
          void paint(doc);
        }
      }
    };

    (async () => {
      try {
        setStatus('loading');
        setError(null);
        setProgress(12);
        setDetail('Opening the lease');
        const doc = await task.promise;
        if (cancelled) {
          await doc.destroy().catch(() => undefined);
          return;
        }
        await paint(doc);

        const onResize = () => {
          window.clearTimeout(resizeTimer);
          resizeTimer = window.setTimeout(() => {
            void paint(doc);
          }, 180);
        };
        const observer = new ResizeObserver(onResize);
        if (hostRef.current) observer.observe(hostRef.current);
        window.addEventListener('orientationchange', onResize);

        const stop = () => {
          observer.disconnect();
          window.removeEventListener('orientationchange', onResize);
          window.clearTimeout(resizeTimer);
          void doc.destroy().catch(() => undefined);
        };
        if (cancelled) stop();
        else cleanup = stop;
      } catch (e) {
        if (cancelled) return;
        const reason = e instanceof Error ? e.message : 'Could not show the lease';
        setStatus('error');
        setError(reason);
        onUnavailableRef.current?.(reason);
      }
    })();

    let cleanup: (() => void) | null = null;
    return () => {
      cancelled = true;
      task.destroy();
      cleanup?.();
      host.replaceChildren();
    };
  }, [pdfUrl]);

  return (
    <div className={`relative w-full max-w-full overflow-x-hidden bg-slate-100 ${className}`}>
      {status === 'loading' && (
        <LoadingProgressPanel
          compact
          label="Loading lease…"
          detail={detail}
          progress={progress}
        />
      )}
      {status === 'error' && (
        <div className="w-full min-h-[30vh] flex items-center justify-center bg-slate-100 px-4 py-8 text-center">
          <p className="max-w-sm text-sm text-slate-600">{error || 'Could not show the lease.'}</p>
        </div>
      )}
      <div
        ref={hostRef}
        className={`w-full max-w-full px-2 sm:px-3 py-3 ${status === 'error' ? 'hidden' : ''}`}
      />
    </div>
  );
};

export default LeasePdfEmbed;
