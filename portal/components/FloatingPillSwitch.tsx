import React from 'react';
import { Building2, Sparkles } from 'lucide-react';

export type ListingMode = 'rentals' | 'short-stay';

interface FloatingPillSwitchProps {
  mode: ListingMode;
  onSelectRentals: () => void;
  onSelectShortStay: () => void;
  className?: string;
}

export const FloatingPillSwitch: React.FC<FloatingPillSwitchProps> = ({
  mode,
  onSelectRentals,
  onSelectShortStay,
  className = '',
}) => (
  <div className={`flex justify-center px-2 ${className}`}>
    <div
      className="inline-flex max-w-full items-center gap-0.5 rounded-full border border-slate-200/80 bg-white/95 p-1 shadow-lg shadow-slate-900/10 backdrop-blur-md sm:gap-1 sm:p-1.5"
      role="tablist"
      aria-label="Listing type"
    >
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'rentals'}
        onClick={onSelectRentals}
        className={`flex min-w-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition-colors sm:gap-2 sm:px-5 sm:py-2.5 sm:text-sm ${
          mode === 'rentals'
            ? 'bg-slate-900 text-white shadow-md'
            : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
        }`}
      >
        <Building2 className="h-4 w-4 shrink-0" />
        <span className="sm:hidden">Rentals</span>
        <span className="hidden sm:inline">Browse Listings</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'short-stay'}
        onClick={onSelectShortStay}
        className={`flex min-w-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition-colors sm:gap-2 sm:px-5 sm:py-2.5 sm:text-sm ${
          mode === 'short-stay'
            ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md shadow-amber-500/25'
            : 'text-slate-600 hover:bg-amber-50 hover:text-amber-700'
        }`}
      >
        <Sparkles className="h-4 w-4 shrink-0" />
        <span>Short Stays</span>
      </button>
    </div>
  </div>
);
