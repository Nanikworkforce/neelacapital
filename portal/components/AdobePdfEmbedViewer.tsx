import React, { useEffect, useId, useRef, useState } from 'react';
import LoadingProgressPanel from './LoadingProgressPanel';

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
 * Adobe PDF Embed (Paalark / Acrobat Services) — IN_LINE so lease pages scroll with the signing page.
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
  const [progress, setProgress] = useState(8);
  const [phaseLabel, setPhaseLabel] = useState('Loading lease preview…');
  const [phaseDetail, setPhaseDetail] = useState('Getting the viewer ready');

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
    let creepTimer: number | undefined;

    const setPhase = (nextProgress: number, label: string, detail: string) => {
      if (cancelled) return;
      setProgress(nextProgress);
      setPhaseLabel(label);
      setPhaseDetail(detail);
    };

    const startCreep = (ceiling: number) => {
      if (creepTimer) window.clearInterval(creepTimer);
      creepTimer = window.setInterval(() => {
        if (cancelled) return;
        setProgress((prev) => {
          if (prev >= ceiling) return prev;
          return Math.min(ceiling, prev + 1.5);
        });
      }, 280);
    };

    (async () => {
      try {
        setStatus('loading');
        setError(null);
        setPhase(10, 'Loading lease preview…', 'Starting Adobe viewer');
        startCreep(28);

        await loadAdobeViewSdk();
        if (!window.AdobeDC?.View) await waitForAdobeReady();
        if (cancelled || !window.AdobeDC?.View) {
          throw new Error('Adobe View SDK unavailable');
        }

        setPhase(35, 'Loading lease preview…', 'Viewer ready — fetching PDF');
        startCreep(58);

        // Ensure the div exists before constructing the viewer
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        if (cancelled || !containerRef.current) return;

        const adobeDCView = new window.AdobeDC.View({ clientId, divId });
        const bufferPromise = fetch(pdfUrl, { method: 'GET', credentials: 'omit' }).then(async (res) => {
          if (!res.ok) throw new Error(`Could not load lease PDF (${res.status})`);
          if (!cancelled) {
            setPhase(62, 'Loading lease preview…', 'PDF downloaded — preparing view');
            startCreep(88);
          }
          return res.arrayBuffer();
        });

        setPhase(48, 'Loading lease preview…', 'Downloading lease PDF');
        startCreep(60);

        // IN_LINE: pages flow in the page so phone users scroll the lease with normal page scroll
        // (SIZED_CONTAINER needs the expand control and fights nested scroll on mobile).
        await adobeDCView.previewFile(
          {
            content: { promise: bufferPromise },
            metaData: { fileName, hasReadOnlyAccess: true },
          },
          {
            embedMode: 'IN_LINE',
            showDownloadPDF: true,
            showPrintPDF: true,
            showAnnotationTools: false,
          },
        );

        if (!cancelled) {
          if (creepTimer) window.clearInterval(creepTimer);
          setProgress(100);
          setPhaseLabel('Almost ready…');
          setPhaseDetail('Opening preview');
          setStatus('ready');
        }
      } catch (e) {
        if (cancelled) return;
        if (creepTimer) window.clearInterval(creepTimer);
        const reason = e instanceof Error ? e.message : 'Adobe preview failed';
        setStatus('error');
        setError(reason);
        onUnavailable?.(reason);
      }
    })();

    return () => {
      cancelled = true;
      if (creepTimer) window.clearInterval(creepTimer);
      // Clear embed DOM so remounts start clean
      if (containerRef.current) containerRef.current.innerHTML = '';
    };
  }, [pdfUrl, fileName, divId, onUnavailable]);

  return (
    <div className={`relative w-full min-w-0 max-w-full ${className}`}>
      {status === 'loading' && (
        <LoadingProgressPanel
          overlay
          label={phaseLabel}
          detail={phaseDetail}
          progress={progress}
        />
      )}
      {status === 'error' && (
        <div className="w-full min-h-[30vh] sm:min-h-[36vh] flex items-center justify-center bg-slate-100 px-4 sm:px-6 text-center">
          <p className="max-w-sm text-sm sm:text-base text-slate-600">{error || 'Could not load Adobe preview.'}</p>
        </div>
      )}
      <div
        id={divId}
        ref={containerRef}
        className="w-full max-w-full min-h-[40vh] min-h-[40dvh] sm:min-h-[48dvh] bg-slate-100 overflow-visible"
      />
    </div>
  );
};

export function adobePdfEmbedConfigured(): boolean {
  return Boolean(getEmbedClientId());
}

export default AdobePdfEmbedViewer;
