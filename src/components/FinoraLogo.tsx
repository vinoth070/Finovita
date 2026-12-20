import React from 'react';
import { useTheme } from '../theme/ThemeProvider.tsx';

interface FinoraLogoProps {
  compact?: boolean;
  size?: number;
  className?: string;
}

export const FinoraLogo: React.FC<FinoraLogoProps> = ({ compact = false, size = 34, className = '' }) => {
  const { palette } = useTheme();
  const gradId = `finora-logo-grad-${compact ? 'c' : 'f'}`;

  return (
    <div className={`inline-flex items-center gap-2.5 shrink-0 select-none ${className}`}>
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={palette.accent} />
            <stop offset="50%" stopColor={palette.primary} />
            <stop offset="100%" stopColor={palette.secondary} />
          </linearGradient>
        </defs>
        <rect
          x="2"
          y="2"
          width="60"
          height="60"
          rx="16"
          fill="var(--bg-surface-alt)"
          stroke="var(--border-strong)"
          strokeWidth="1.5"
        />
        <path d="M18 15H46L41 24H27V31H39L34 40H27V50L18 46V15Z" fill={`url(#${gradId})`} />
        <circle cx="43.5" cy="43.5" r="5" stroke={palette.secondary} strokeWidth="2.5" />
        <circle cx="43.5" cy="43.5" r="1.8" fill={palette.accent} />
      </svg>
      {!compact && (
        <span className="text-[19px] font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
          FINOVITA
        </span>
      )}
    </div>
  );
};
