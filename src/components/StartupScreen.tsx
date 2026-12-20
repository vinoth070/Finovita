import React, { useEffect, useState, useCallback, useRef } from 'react';
import { AlertTriangle, RefreshCw, ArrowRight, WifiOff } from 'lucide-react';
import { FinoraLogo } from './FinoraLogo.tsx';

export interface DbStartupStatus {
  state: 'checking' | 'connected' | 'unavailable';
  errorCode?: string;
  message?: string;
  hint?: string;
  requestId?: string | null;
  latencyMs?: number | null;
  isApiRoutingError?: boolean;
}

interface StartupScreenProps {
  authLoading: boolean;
  onComplete: () => void;
}

const MIN_INTRO_MS = 1050;
const EXIT_DURATION_MS = 380;

export const StartupScreen: React.FC<StartupScreenProps> = ({ authLoading, onComplete }) => {
  const [dbStatus, setDbStatus] = useState<DbStartupStatus>({ state: 'checking' });
  const [introDone, setIntroDone] = useState(false);
  const [dismissedError, setDismissedError] = useState(false);
  const [exiting, setExiting] = useState(false);
  const finishedRef = useRef(false);

  const runDbCheck = useCallback(async () => {
    setDbStatus({ state: 'checking' });
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 9000);

    try {
      const res = await fetch('/api/health/database', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();

      if (!ct.includes('application/json')) {
        setDbStatus({
          state: 'unavailable',
          isApiRoutingError: true,
          errorCode: res.status === 404 ? 'API_ROUTE_404' : 'API_NON_JSON_RESPONSE',
          message:
            res.status === 404
              ? 'Backend API health route returned 404. Serverless API routing may be misconfigured.'
              : 'Backend API returned an unexpected non-JSON response instead of database status.',
          hint: 'Verify Vercel rewrites route /api/* to the serverless function entrypoint.',
          requestId: res.headers.get('x-request-id'),
        });
        return;
      }

      const body = await res.json().catch(() => null);
      if (res.ok && body?.database === 'connected') {
        setDbStatus({
          state: 'connected',
          latencyMs: typeof body?.latencyMs === 'number' ? body.latencyMs : null,
          requestId: body?.requestId ?? res.headers.get('x-request-id'),
        });
        return;
      }

      setDbStatus({
        state: 'unavailable',
        errorCode: body?.errorCode || body?.error?.code || 'DB_UNAVAILABLE',
        message:
          body?.message ||
          body?.error?.message ||
          'PostgreSQL database is currently unavailable. Financial records cannot be loaded or confirmed as saved.',
        hint:
          body?.hint ||
          body?.error?.hint ||
          'Check database environment variables and connectivity on the server.',
        requestId: body?.requestId || body?.error?.requestId || res.headers.get('x-request-id'),
      });
    } catch (err: any) {
      const aborted = err?.name === 'AbortError';
      setDbStatus({
        state: 'unavailable',
        isApiRoutingError: !aborted,
        errorCode: aborted ? 'DB_CHECK_TIMEOUT' : 'NETWORK_UNREACHABLE',
        message: aborted
          ? 'Database connectivity check timed out. The server or database may be waking up or unreachable.'
          : 'Could not reach the FINOVITA backend API. Check your internet connection or deployment status.',
        hint: 'Retry in a few seconds. If this persists on production, check serverless runtime logs.',
      });
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const introTimer = window.setTimeout(() => setIntroDone(true), reducedMotion ? 220 : MIN_INTRO_MS);
    void runDbCheck();
    return () => window.clearTimeout(introTimer);
  }, [runDbCheck]);

  const canExit =
    introDone &&
    !authLoading &&
    (dbStatus.state === 'connected' || (dbStatus.state === 'unavailable' && dismissedError));

  useEffect(() => {
    if (!canExit || finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    const t = window.setTimeout(() => onComplete(), EXIT_DURATION_MS);
    return () => window.clearTimeout(t);
  }, [canExit, onComplete]);

  const showDbError = introDone && dbStatus.state === 'unavailable' && !dismissedError;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Starting FINOVITA"
      className={`finovita-startup-backdrop fixed inset-0 z-[100] flex flex-col items-center justify-center px-6 bg-[var(--bg-canvas)] text-[var(--text-primary)] ${
        exiting ? 'finovita-startup-exit' : ''
      }`}
    >
      {/* Ambient theme-aware glow */}
      <div className="finovita-startup-aura pointer-events-none" aria-hidden="true" />

      <div className="relative z-10 flex flex-col items-center text-center max-w-md w-full">
        {/* Stage 1: Brand logo mark reveal */}
        <div className="finovita-startup-logo relative mb-5">
          <span className="finovita-startup-ring" aria-hidden="true" />
          <FinoraLogo compact size={74} />
        </div>

        {/* Stage 2: Wordmark & tagline */}
        <h1 className="finovita-startup-wordmark text-[28px] sm:text-[32px] font-extrabold tracking-[0.14em] text-[var(--text-primary)]">
          FINOVITA
        </h1>
        <p className="finovita-startup-tagline mt-1.5 text-sm font-medium tracking-wide text-[var(--text-secondary)]">
          Smarter Money. Better Living.
        </p>

        {/* Stage 3: Minimal indeterminate animated loader (no fake percentage) */}
        {!showDbError && (
          <div className="finovita-startup-loader-wrap mt-8 flex flex-col items-center gap-3 w-48">
            <div className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
              <div className="finovita-startup-loader-bar h-full w-2/5 rounded-full" />
            </div>
            <span className="text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
              {authLoading
                ? 'Verifying session…'
                : dbStatus.state === 'checking'
                  ? 'Connecting to database…'
                  : 'Ready'}
            </span>
          </div>
        )}

        {/* Honest Database Connectivity Error State */}
        {showDbError && (
          <div className="finovita-startup-error mt-7 w-full rounded-2xl border border-red-500/35 bg-[var(--bg-surface)] p-5 text-left shadow-lg">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-500/12 text-[var(--color-out)]">
                {dbStatus.isApiRoutingError ? (
                  <WifiOff className="h-4.5 w-4.5" />
                ) : (
                  <AlertTriangle className="h-4.5 w-4.5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  {dbStatus.isApiRoutingError
                    ? 'API Service Unreachable'
                    : 'PostgreSQL Database Unavailable'}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {dbStatus.message}
                </p>
                {dbStatus.hint && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {dbStatus.hint}
                  </p>
                )}
                <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-num text-[var(--text-muted)]">
                  {dbStatus.errorCode && <span>Code: {dbStatus.errorCode}</span>}
                  {dbStatus.requestId && <span>Req: {dbStatus.requestId}</span>}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void runDbCheck()}
                className="inline-flex flex-1 min-w-[140px] items-center justify-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Connection
              </button>
              <button
                type="button"
                onClick={() => setDismissedError(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] cursor-pointer"
              >
                Continue
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
