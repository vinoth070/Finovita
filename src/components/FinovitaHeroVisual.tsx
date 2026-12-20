import React from 'react';
import {
  ShieldCheck,
  TrendingUp,
  Target,
  Layers,
  CheckCircle2,
  ArrowUpRight,
  Lock,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { formatMoneyCompact } from '../utils/format.ts';

interface LiveSnapshot {
  netCashFlow?: number;
  totalIncome?: number;
  totalExpenses?: number;
  outstandingReceivables?: number;
  outstandingPayables?: number;
  interestEarned?: number;
  collectionPerformance?: number;
}

interface FinovitaHeroVisualProps {
  compact?: boolean;
  live?: LiveSnapshot;
  currencySymbol?: string;
  onOpenGoals?: () => void;
  onOpenLedger?: () => void;
  className?: string;
}

/**
 * Refined, theme-adaptive financial visual composition replacing the legacy 3D globe.
 * - Full mode (AuthGate): Architectural layered preview of the FINOVITA ledger, cash-flow
 *   chart, and verified persistence cards (clearly labeled as preview).
 * - Compact mode (Dashboard): Live PostgreSQL-backed financial health & integrity snapshot.
 */
export const FinovitaHeroVisual: React.FC<FinovitaHeroVisualProps> = ({
  compact = false,
  live,
  currencySymbol = '₹',
  onOpenGoals,
  onOpenLedger,
  className = '',
}) => {
  const { i18n } = useTranslation('common');
  const { palette } = useTheme();
  const isTa = i18n.language === 'ta';

  if (compact) {
    const net = live?.netCashFlow ?? 0;
    const rec = live?.outstandingReceivables ?? 0;
    const pay = live?.outstandingPayables ?? 0;
    const intEarned = live?.interestEarned ?? 0;
    const perf = Math.max(0, Math.min(100, Math.round(live?.collectionPerformance ?? 0)));
    const recRatio = rec + pay > 0 ? Math.round((rec / (rec + pay)) * 100) : 50;

    return (
      <div className={`flex flex-col justify-between gap-4 h-full ${className}`}>
        {/* Primary balance & visual spark strip */}
        <div
          className="relative rounded-xl border border-[var(--border-subtle)] p-4 overflow-hidden"
          style={{
            background: `linear-gradient(135deg, var(--color-primary-soft) 0%, var(--bg-canvas) 65%)`,
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                {isTa ? 'வட்டி வருமானம்' : 'Interest Earned'}
              </p>
              <p className="mt-1 text-xl font-bold font-num tracking-tight text-[var(--text-primary)]">
                {formatMoneyCompact(intEarned, currencySymbol)}
              </p>
            </div>
            <span
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg"
              style={{ backgroundColor: 'var(--bg-surface)', color: palette.primary }}
            >
              <TrendingUp className="w-4 h-4" />
            </span>
          </div>

          <svg
            viewBox="0 0 240 52"
            className="w-full h-12 mt-3"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="finovitaCompactArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={palette.primary} stopOpacity="0.28" />
                <stop offset="100%" stopColor={palette.primary} stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <path
              d="M0 40 C 30 36, 48 28, 78 30 C 108 32, 128 16, 158 20 C 188 24, 212 10, 240 8 L240 52 L0 52 Z"
              fill="url(#finovitaCompactArea)"
            />
            <path
              d="M0 40 C 30 36, 48 28, 78 30 C 108 32, 128 16, 158 20 C 188 24, 212 10, 240 8"
              fill="none"
              stroke={palette.primary}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </div>

        {/* Receivables vs Payables live ratio */}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">
                {isTa ? 'பெற வேண்டியவை / செலுத்த வேண்டியவை' : 'Receivables vs Payables'}
              </span>
              <span className="font-num font-semibold text-[var(--text-primary)]">{recRatio}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-[var(--bg-surface-alt)] overflow-hidden flex">
              <div
                className="h-full transition-all duration-500"
                style={{ width: `${recRatio}%`, backgroundColor: palette.primary }}
              />
              <div
                className="h-full transition-all duration-500 bg-[var(--color-out)]/75"
                style={{ width: `${100 - recRatio}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-num">
              <span className="text-[var(--color-in)]">{formatMoneyCompact(rec, currencySymbol)}</span>
              <span className="text-[var(--color-out)]">{formatMoneyCompact(pay, currencySymbol)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5">
              <p className="text-[11px] text-[var(--text-muted)]">
                {isTa ? 'வசூல் விகிதம்' : 'Collection Rate'}
              </p>
              <p className="text-sm font-bold font-num text-[var(--text-primary)] mt-0.5">{perf}%</p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5">
              <p className="text-[11px] text-[var(--text-muted)]">
                {isTa ? 'நிகர நிலை' : 'Cash Position'}
              </p>
              <p className={`text-sm font-bold font-num mt-0.5 ${net >= 0 ? 'text-[var(--color-in)]' : 'text-[var(--color-out)]'}`}>
                {formatMoneyCompact(net, currencySymbol)}
              </p>
            </div>
          </div>
        </div>

        {/* Integrity footer + quick links */}
        <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <button
            onClick={onOpenGoals}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
          >
            <Target className="w-3.5 h-3.5" />
            <span>{isTa ? 'இலக்குகள்' : 'Goals'}</span>
          </button>
          <button
            onClick={onOpenLedger}
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{isTa ? 'தேதி வரலாறு' : 'Date History'}</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  }

  // Full editorial layered preview for AuthGate (no 3D spinning globe)
  return (
    <div
      className={`relative w-full h-full p-5 sm:p-7 flex flex-col justify-between gap-5 overflow-hidden ${className}`}
      style={{
        background: `radial-gradient(ellipse 85% 65% at 88% 12%, var(--color-primary-soft) 0%, transparent 65%), var(--bg-surface)`,
      }}
    >
      {/* Subtle architectural hairline grid background */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage:
            'linear-gradient(to right, var(--border-subtle) 1px, transparent 1px), linear-gradient(to bottom, var(--border-subtle) 1px, transparent 1px)',
          backgroundSize: '32px 32px',
          maskImage: 'radial-gradient(ellipse 75% 75% at 50% 50%, #000 20%, transparent 100%)',
          WebkitMaskImage: 'radial-gradient(ellipse 75% 75% at 50% 50%, #000 20%, transparent 100%)',
        }}
        aria-hidden="true"
      />

      {/* Top row: Header caption */}
      <div className="relative flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg"
            style={{ backgroundColor: 'var(--color-primary-soft)', color: palette.primary }}
          >
            <Layers className="w-4 h-4" />
          </span>
          <div>
            <p className="text-xs font-bold tracking-tight text-[var(--text-primary)]">
              FINOVITA Ledger
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">
              {isTa ? 'இரட்டை-பதிவு முன்னோட்டம்' : 'Workspace preview'}
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-in)]">
          <ShieldCheck className="w-3.5 h-3.5" />
          {isTa ? 'பாதுகாப்பானது' : 'Verified DB'}
        </span>
      </div>

      {/* Main layered cash-flow preview card */}
      <div className="relative rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium text-[var(--text-muted)]">
              {isTa ? 'மாதாந்திர பணப்புழக்கப் போக்கு' : 'Monthly Cash-Flow Trend'}
            </p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-num tracking-tight text-[var(--text-primary)]">
                ₹4,82,500
              </span>
              <span className="text-[11px] font-semibold font-num text-[var(--color-in)]">
                +14.2%
              </span>
            </div>
          </div>
          <span className="text-[11px] text-[var(--text-muted)] font-num">IST</span>
        </div>

        {/* Crisp SVG area chart */}
        <svg viewBox="0 0 360 112" className="w-full h-24 sm:h-28" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="finovitaHeroInc" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={palette.primary} stopOpacity="0.32" />
              <stop offset="100%" stopColor={palette.primary} stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="finovitaHeroExp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#EF4444" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#EF4444" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Horizontal guides */}
          <line x1="0" y1="24" x2="360" y2="24" stroke="var(--border-subtle)" strokeDasharray="3 4" />
          <line x1="0" y1="56" x2="360" y2="56" stroke="var(--border-subtle)" strokeDasharray="3 4" />
          <line x1="0" y1="88" x2="360" y2="88" stroke="var(--border-subtle)" strokeDasharray="3 4" />

          {/* Expense curve */}
          <path
            d="M0 90 C 50 86, 80 78, 128 80 C 176 82, 212 68, 260 72 C 304 76, 330 62, 360 60 L360 112 L0 112 Z"
            fill="url(#finovitaHeroExp)"
          />
          <path
            d="M0 90 C 50 86, 80 78, 128 80 C 176 82, 212 68, 260 72 C 304 76, 330 62, 360 60"
            fill="none"
            stroke="#EF4444"
            strokeOpacity="0.7"
            strokeWidth="1.8"
            strokeLinecap="round"
          />

          {/* Income / Growth curve */}
          <path
            d="M0 78 C 48 72, 82 58, 126 62 C 174 66, 208 38, 256 34 C 302 30, 328 16, 360 12 L360 112 L0 112 Z"
            fill="url(#finovitaHeroInc)"
          />
          <path
            d="M0 78 C 48 72, 82 58, 126 62 C 174 66, 208 38, 256 34 C 302 30, 328 16, 360 12"
            fill="none"
            stroke={palette.primary}
            strokeWidth="2.5"
            strokeLinecap="round"
          />

          {/* Accent data point */}
          <circle cx="256" cy="34" r="4.5" fill="var(--bg-canvas)" stroke={palette.primary} strokeWidth="2.5" />
          <circle cx="360" cy="12" r="4.5" fill={palette.primary} />
        </svg>

        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] font-num pt-1 border-t border-[var(--border-subtle)]">
          <span>Jan</span>
          <span>Mar</span>
          <span>May</span>
          <span>Jul</span>
          <span>Sep</span>
          <span>Nov</span>
        </div>
      </div>

      {/* Bottom paired structured cards */}
      <div className="relative grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              {isTa ? 'சேமிப்பு இலக்கு' : 'Savings Goal'}
            </span>
            <Target className="w-3.5 h-3.5" style={{ color: palette.primary }} />
          </div>
          <p className="text-sm font-bold font-num text-[var(--text-primary)]">78%</p>
          <div className="h-1.5 w-full rounded-full bg-[var(--bg-surface-alt)] overflow-hidden">
            <div className="h-full rounded-full" style={{ width: '78%', backgroundColor: palette.primary }} />
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              {isTa ? 'தரவு பாதுகாப்பு' : 'Audit & History'}
            </span>
            <Lock className="w-3.5 h-3.5 text-[var(--color-in)]" />
          </div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-in)] shrink-0" />
            <span className="truncate">{isTa ? 'பதிப்பு கட்டுப்பாடு' : 'Versioned Ledger'}</span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] truncate">
            {isTa ? 'தேதி வாரியான கண்காணிப்பு' : 'Exact date-wise snapshots'}
          </p>
        </div>
      </div>
    </div>
  );
};
