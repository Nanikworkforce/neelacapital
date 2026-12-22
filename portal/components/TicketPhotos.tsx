import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { api } from '../services/api';
import ViewportPortal from './ViewportPortal';

/** Photos the resident attached. Ticket lists leave them out, so they load when a ticket is shown. */
const TicketPhotos: React.FC<{ ticketId: string; count: number }> = ({ ticketId, count }) => {
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!count) return;
    let current = true;
    setPhotos(null);
    setFailed(false);
    api.getMaintenancePhotos(ticketId)
      .then((list) => { if (current) setPhotos(list); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [ticketId, count, attempt]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!count) return null;
  return (
    <div>
      <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">Photos ({count})</h4>
      {failed ? (
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-[44px] text-sm font-semibold text-indigo-600 hover:underline">
          Photos did not load. Try again
        </button>
      ) : !photos ? (
        <Loader2 className="w-5 h-5 animate-spin text-slate-400" aria-label="Loading photos" />
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {photos.map((src, i) => (
            <button key={i} type="button" onClick={() => setOpen(src)} className="rounded-lg overflow-hidden border border-slate-200" aria-label={`Open photo ${i + 1}`}>
              <img src={src} alt={`Maintenance photo ${i + 1}`} className="w-full h-24 object-cover" />
            </button>
          ))}
        </div>
      )}
      {open && (
        <ViewportPortal>
          <div role="dialog" aria-modal="true" aria-label="Photo" onClick={() => setOpen(null)} className="fixed inset-0 z-[300] bg-black/85 flex items-center justify-center p-4">
            <img src={open} alt="Maintenance photo, full size" className="max-w-full max-h-full object-contain" />
            <button type="button" aria-label="Close photo" onClick={() => setOpen(null)} className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 w-11 h-11 rounded-full bg-white/90 flex items-center justify-center">
              <X className="w-5 h-5" />
            </button>
          </div>
        </ViewportPortal>
      )}
    </div>
  );
};

export default TicketPhotos;
