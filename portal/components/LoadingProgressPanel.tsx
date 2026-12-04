import React from 'react';

export interface LoadingProgressPanelProps {
  /** Primary status line */
  label?: string;
  /** Optional secondary hint */
  detail?: string;
  /** 0–100 for determinate; omit for indeterminate bar */
  progress?: number | null;
  /** Extra classes on the outer shell */
  className?: string;
  /** Shorter vertical footprint (inline card rows) */
  compact?: boolean;
  /** Overlay on top of an existing viewer instead of filling the flow */
  overlay?: boolean;
}

/**
 * Responsive loading panel with progress bar — used for lease PDF / Adobe preview waits.
 */
const LoadingProgressPanel: React.FC<LoadingProgressPanelProps> = ({
  label = 'Loading…',
  detail,
  progress = null,
  className = '',
  compact = false,
  overlay = false,
}) => {
  const determinate = typeof progress === 'number' && Number.isFinite(progress);
  const clamped = determinate ? Math.max(0, Math.min(100, progress as number)) : 0;

  const shell = overlay
    ? 'absolute inset-0 z-10 flex items-center justify-center bg-slate-100/95 backdrop-blur-[1px]'
    : `w-full flex items-center justify-center bg-slate-100 ${
        compact ? 'min-h-[28vh] sm:min-h-[32vh] py-8' : 'min-h-[40vh] sm:min-h-[50vh] md:min-h-[55vh] py-10 sm:py-14'
      }`;

  return (
    <div
      className={`${shell} px-4 sm:px-6 ${className}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="w-full max-w-[16.5rem] sm:max-w-sm mx-auto text-center">
        <p className="text-sm sm:text-base font-semibold text-slate-800 leading-snug">{label}</p>
        {detail ? (
          <p className="mt-1.5 text-xs sm:text-sm text-slate-500 leading-relaxed">{detail}</p>
        ) : null}

        <div
          className="mt-4 sm:mt-5 h-1.5 sm:h-2 w-full rounded-full bg-slate-200 overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={determinate ? Math.round(clamped) : undefined}
          aria-valuetext={determinate ? `${Math.round(clamped)}%` : label}
          aria-label={label}
        >
          {determinate ? (
            <div
              className="h-full rounded-full bg-indigo-600 transition-[width] duration-500 ease-out"
              style={{ width: `${clamped}%` }}
            />
          ) : (
            <div className="h-full w-1/3 rounded-full bg-indigo-600 loading-bar-indeterminate" />
          )}
        </div>

        {determinate ? (
          <p className="mt-2 text-[11px] sm:text-xs font-medium tabular-nums text-slate-400">
            {Math.round(clamped)}%
          </p>
        ) : null}
      </div>
    </div>
  );
};

export default LoadingProgressPanel;
