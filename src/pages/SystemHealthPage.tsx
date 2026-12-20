import React, { useEffect, useState } from 'react';
import { Activity, Database, ShieldCheck, AlertTriangle, RefreshCw, CheckCircle2, Clock } from 'lucide-react';
import { useApp } from '../contexts/AppContext.tsx';
import { PageHeader, secondaryBtnCls } from '../components/UI.tsx';

interface HealthData {
  backendStatus: string;
  databaseStatus: string;
  databaseLatencyMs?: number;
  schemaTableCount?: number;
  schemaVersion?: string;
  appVersion?: string;
  errorCode?: string;
  hint?: string;
  lastSuccessfulSaveAt?: string | null;
  lastAuditEventAt?: string | null;
  totalTransactions?: number;
  totalVersionRecords?: number;
  totalAuditRecords?: number;
  backupState?: 'missing' | 'untested_restore' | 'verified';
  backupMessage?: string;
  lastBackup?: { backupCode: string; status: string; recordCount: number; createdAt: string } | null;
}

export const SystemHealthPage: React.FC = () => {
  const { apiGet, navigate, lastSavedAt, lastRequestId, saveStatus } = useApp();
  const [health, setHealth] = useState<HealthData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    setError(null);
    try {
      const data = await apiGet<HealthData>('/api/v1/system-health');
      setHealth(data);
    } catch (err: any) {
      let errorCode: string | undefined;
      let hint: string | undefined;
      let msg = err?.message || 'Database connection unavailable. New financial changes cannot currently be confirmed as saved.';
      try {
        const dbRes = await fetch('/api/health/database', { cache: 'no-store' });
        const dbJson = await dbRes.json().catch(() => null);
        if (dbJson?.errorCode) errorCode = dbJson.errorCode;
        if (dbJson?.hint) hint = dbJson.hint;
        if (dbJson?.message) msg = dbJson.message;
      } catch {
        // Keep primary error message
      }
      setError(hint ? `${msg} ${hint}` : msg);
      setHealth({ backendStatus: 'online', databaseStatus: 'unavailable', errorCode, hint });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fmtTime = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST' : 'None yet';

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Health & Data Integrity"
        subtitle="Real-time PostgreSQL connectivity, schema verification, save confirmation, and honest backup status"
        actions={
          <button onClick={() => void check()} disabled={checking} className={secondaryBtnCls}>
            <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Checking...' : 'Re-check Now'}
          </button>
        }
      />

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 flex items-start gap-3 text-sm text-[var(--color-out)]">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <p>{error}</p>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-1">
          <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5"><Activity className="w-3.5 h-3.5" /> Backend API</p>
          <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">Online</p>
          <p className="text-xs text-[var(--text-muted)] font-num">App v{health?.appVersion || '3.3.0'}</p>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-1">
          <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5"><Database className="w-3.5 h-3.5" /> PostgreSQL Database</p>
          <p className={`text-lg font-bold ${health?.databaseStatus === 'connected' ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--color-out)]'}`}>
            {health?.databaseStatus === 'connected' ? 'Connected' : 'Unavailable'}
          </p>
          <p className="text-xs text-[var(--text-muted)] font-num">
            {health?.databaseLatencyMs !== undefined
              ? `${health.databaseLatencyMs} ms latency${health.schemaTableCount ? ` · ${health.schemaTableCount} tables` : ''}`
              : health?.errorCode
                ? `Unavailable (${health.errorCode})`
                : 'Ping failed'}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-1">
          <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> Last Confirmed Save</p>
          <p className="text-sm font-semibold font-num text-[var(--text-primary)]">{fmtTime(lastSavedAt || health?.lastSuccessfulSaveAt)}</p>
          <p className="text-xs text-[var(--text-muted)]">Session status: {saveStatus}</p>
        </div>
      </div>

      {/* Backup Honest Status */}
      <div className={`rounded-xl border p-5 space-y-2 ${health?.backupState === 'verified' ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-amber-500/30 bg-amber-500/5'}`}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 font-semibold text-sm text-[var(--text-primary)]">
            {health?.backupState === 'verified' ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <AlertTriangle className="w-4 h-4 text-amber-500" />}
            <span>Backup Verification Status</span>
          </div>
          <button onClick={() => navigate('data')} className="text-xs font-semibold text-[var(--color-primary)] hover:underline cursor-pointer">
            Open Data &amp; Backup →
          </button>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">
          {health?.backupMessage || 'Checking backup state...'}
        </p>
        {health?.lastBackup && (
          <p className="text-xs font-num text-[var(--text-muted)]">
            Latest Snapshot: {health.lastBackup.backupCode} · {health.lastBackup.recordCount} records · {fmtTime(health.lastBackup.createdAt)}
          </p>
        )}
      </div>

      {/* Ledger & Audit Counts */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-4 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[var(--color-primary)]" /> Schema &amp; Audit Counters
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
          <div>
            <p className="text-xs text-[var(--text-muted)]">Schema Version</p>
            <p className="font-num font-semibold text-[var(--text-primary)] mt-0.5">{health?.schemaVersion || '—'}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Ledger Transactions</p>
            <p className="font-num font-semibold text-[var(--text-primary)] mt-0.5">{health?.totalTransactions ?? 0}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Version History Rows</p>
            <p className="font-num font-semibold text-[var(--text-primary)] mt-0.5">{health?.totalVersionRecords ?? 0}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Audit Log Entries</p>
            <p className="font-num font-semibold text-[var(--text-primary)] mt-0.5">{health?.totalAuditRecords ?? 0}</p>
          </div>
        </div>
        {lastRequestId && (
          <p className="text-[11px] font-num text-[var(--text-muted)] mt-4 pt-3 border-t border-[var(--border-subtle)]">
            Last Request ID: {lastRequestId}
          </p>
        )}
      </div>
    </div>
  );
};
