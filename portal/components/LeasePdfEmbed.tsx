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

/**
 * Draws the lease pages on the signing page so the reader scrolls with the page.
 * The file stays in the browser. Nothing is sent to Adobe.
 */
const LeasePdfEmbed: React.FC<LeasePdfEmbedProps> = ({
  pdfUrl,
  className = '',
  onUnavailable,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(8);
  const [detail, setDetail] = useState('Opening the lease');

  useEffect(() => {
    const host = hostRef.current;
    if (!pdfUrl || !host) return;

    let cancelled = false;
    const task = pdfjsLib.getDocument({ url: pdfUrl, disableStream: true, disableRange: true });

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

        host.replaceChildren();
        const width = Math.max(280, host.clientWidth || host.parentElement?.clientWidth || 640);
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const total = doc.numPages;

        for (let i = 1; i <= total; i += 1) {
          if (cancelled) break;
          const page = await doc.getPage(i);
          const unscaled = page.getViewport({ scale: 1 });
          const fit = Math.max(0.4, (width - 16) / unscaled.width);
          const viewport = page.getViewport({ scale: fit * pixelRatio });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = '100%';
          canvas.style.height = 'auto';
          canvas.style.display = 'block';
          canvas.style.margin = '0 auto 12px';
          canvas.style.background = '#fff';
          canvas.style.boxShadow = '0 1px 2px rgba(15, 23, 42, 0.08)';
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          host.appendChild(canvas);
          await page.render({ canvasContext: ctx, viewport, canvas } as never).promise;
          if (!cancelled) {
            setProgress(Math.round((i / total) * 100));
            setDetail(`Page ${i} of ${total}`);
            if (i === 1) setStatus('ready');
          }
        }

        await doc.destroy().catch(() => undefined);
        if (!cancelled) {
          setProgress(100);
          setStatus('ready');
        }
      } catch (e) {
        if (cancelled) return;
        const reason = e instanceof Error ? e.message : 'Could not show the lease';
        setStatus('error');
        setError(reason);
        onUnavailable?.(reason);
      }
    })();

    return () => {
      cancelled = true;
      task.destroy();
      host.replaceChildren();
    };
  }, [pdfUrl, onUnavailable]);

  return (
    <div className={`relative w-full bg-slate-100 ${className}`}>
      {status === 'loading' && (
        <LoadingProgressPanel
          label="Loading lease…"
          detail={detail}
          progress={progress}
        />
      )}
      {status === 'error' && (
        <div className="w-full min-h-[30vh] sm:min-h-[36vh] flex items-center justify-center bg-slate-100 px-4 sm:px-6 py-10 text-center">
          <p className="max-w-sm text-sm sm:text-base text-slate-600">{error || 'Could not show the lease.'}</p>
        </div>
      )}
      <div
        ref={hostRef}
        className={`w-full px-2 sm:px-3 py-3 ${status === 'error' ? 'hidden' : ''}`}
      />
    </div>
  );
};

export default LeasePdfEmbed;
