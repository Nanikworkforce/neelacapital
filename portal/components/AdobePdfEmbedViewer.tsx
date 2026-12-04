import React, { useEffect, useId, useRef, useState } from 'react';

declare global {
  interface Window {
    AdobeDC?: {
      View: new (config: { clientId: string; divId: string }) => {
        previewFile: (
          file: {
            content: { location?: { url: string }; promise?: Promise<ArrayBuffer> };
            metaData: { fileName: string; hasReadOnlyAccess?: boolean };
          },
          options?: Record<string, unknown>,
        ) => Promise<unknown>;
      };
    };
  }
}

const VIEW_SDK_SRC = 'https://acrobatservices.adobe.com/view-sdk/viewer.js';

function getEmbedClientId(): string {
  return String(import.meta.env.VITE_ADOBE_PDF_EMBED_CLIENT_ID || '').trim();
}

function loadAdobeViewSdk(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.AdobeDC?.View) return Promise.resolve();

  const existing = document.querySelector<HTMLScriptElement>(`script[src="${VIEW_SDK_SRC}"]`);
  if (existing) {
    return new Promise((resolve, reject) => {
      if (window.AdobeDC?.View) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Adobe View SDK failed to load')), { once: true });
    });
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = VIEW_SDK_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Adobe View SDK failed to load'));
    document.head.appendChild(script);
  });
}

function waitForAdobeReady(timeoutMs = 12000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.AdobeDC?.View) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      window.removeEventListener('adobe_dc_view_sdk.ready', onReady);
      reject(new Error('Adobe View SDK timed out'));
    }, timeoutMs);
    const onReady = () => {
      window.clearTimeout(timer);
      resolve();
    };
    window.addEventListener('adobe_dc_view_sdk.ready', onReady, { once: true });
  });
}

export interface AdobePdfEmbedViewerProps {
  /** Same-origin blob URL or absolute PDF URL */
  pdfUrl: string;
  fileName?: string;
  className?: string;
  /** Called when Adobe cannot preview — parent can fall back to iframe */
  onUnavailable?: (reason: string) => void;
}

/**
 * Adobe PDF Embed (Paalark / Acrobat Services) — mobile-friendly in-page preview.
 * Uses ArrayBuffer so private lease PDFs do not need to be world-readable by Adobe's CDN fetch.
 */
const AdobePdfEmbedViewer: React.FC<AdobePdfEmbedViewerProps> = ({
  pdfUrl,
  fileName = 'Lease agreement.pdf',
  className = '',
  onUnavailable,
}) => {
  const reactId = useId();
  const divId = `adobe-dc-view-${reactId.replace(/:/g, '')}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const clientId = getEmbedClientId();
    if (!clientId) {
      const reason = 'Adobe PDF Embed client ID is not configured';
      setStatus('error');
      setError(reason);
      onUnavailable?.(reason);
      return;
    }
    if (!pdfUrl) {
      const reason = 'No PDF URL';
      setStatus('error');
      setError(reason);
      onUnavailable?.(reason);
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        setStatus('loading');
        setError(null);
        await loadAdobeViewSdk();
        if (!window.AdobeDC?.View) await waitForAdobeReady();
        if (cancelled || !window.AdobeDC?.View) {
          throw new Error('Adobe View SDK unavailable');
        }

        // Ensure the div exists before constructing the viewer
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        if (cancelled || !containerRef.current) return;

        const adobeDCView = new window.AdobeDC.View({ clientId, divId });
        const bufferPromise = fetch(pdfUrl, { method: 'GET', credentials: 'omit' }).then(async (res) => {
          if (!res.ok) throw new Error(`Could not load lease PDF (${res.status})`);
          return res.arrayBuffer();
        });

        await adobeDCView.previewFile(
          {
            content: { promise: bufferPromise },
            metaData: { fileName, hasReadOnlyAccess: true },
          },
          {
            embedMode: 'SIZED_CONTAINER',
            showDownloadPDF: true,
            showPrintPDF: true,
            showAnnotationTools: false,
            defaultViewMode: 'FIT_WIDTH',
          },
        );

        if (!cancelled) setStatus('ready');
      } catch (e) {
        if (cancelled) return;
        const reason = e instanceof Error ? e.message : 'Adobe preview failed';
        setStatus('error');
        setError(reason);
        onUnavailable?.(reason);
      }
    })();

    return () => {
      cancelled = true;
      // Clear embed DOM so remounts start clean
      if (containerRef.current) containerRef.current.innerHTML = '';
    };
  }, [pdfUrl, fileName, divId, onUnavailable]);

  return (
    <div className={`relative w-full ${className}`}>
      {status === 'loading' && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-100 text-sm text-slate-600">
          Loading lease preview…
        </div>
      )}
      {status === 'error' && (
        <div className="w-full min-h-[30vh] flex items-center justify-center bg-slate-100 px-4 text-center text-sm text-slate-600">
          {error || 'Could not load Adobe preview.'}
        </div>
      )}
      <div
        id={divId}
        ref={containerRef}
        className="w-full min-h-[70vh] sm:min-h-[75vh] bg-slate-100"
        style={{ height: 'min(75vh, 900px)' }}
      />
    </div>
  );
};

export function adobePdfEmbedConfigured(): boolean {
  return Boolean(getEmbedClientId());
}

export default AdobePdfEmbedViewer;
