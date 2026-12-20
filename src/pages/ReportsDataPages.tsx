import React, { useEffect, useState } from 'react';
import { Download, Printer, ShieldCheck, Database, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { authFetch } from '../lib/firebase.ts';
import { PageHeader, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from '../components/UI.tsx';
import { downloadCSV, formatDisplayDate, formatMoney, getTodayIST } from '../utils/format.ts';

const REPORT_TYPES = [
  'daily',
  'weekly',
  'monthly',
  'annual',
  'expense',
  'revenue',
  'salary',
  'lending',
  'borrowing',
  'receivables',
  'payables',
  'collection',
  'interest',
  'transaction',
];

export const ReportsPage: React.FC = () => {
  const { t, i18n } = useTranslation(['reports', 'common']);
  const { apiGet, prefs } = useApp();
  const today = getTodayIST();
  const [reportType, setReportType] = useState('monthly');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [report, setReport] = useState<any>(null);

  const generate = async () => {
    const res = await apiGet(`/api/v1/reports?type=${reportType}&from=${from}&to=${to}`);
    setReport(res);
  };

  useEffect(() => {
    void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportType]);

  const exportCsv = () => {
    if (!report?.rows?.length) return;
    const keys = Object.keys(report.rows[0]).slice(0, 10);
    downloadCSV(
      `finovita-${reportType}-${from}-to-${to}.csv`,
      keys,
      report.rows.map((r: any) => keys.map((k) => r[k]))
    );
  };

  const sym = prefs.currencySymbol;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('reports:title')}
        subtitle={t('reports:subtitle')}
        actions={
          <>
            <button onClick={exportCsv} className={`${secondaryBtnCls} no-print`}>
              <Download className="w-4 h-4" />
              {t('common:exportCsv')}
            </button>
            <button onClick={() => window.print()} className={`${primaryBtnCls} no-print`}>
              <Printer className="w-4 h-4" />
              {t('common:print')}
            </button>
          </>
        }
      />

      <div className="no-print rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
        <div>
          <label className={labelCls}>{t('reports:reportType')}</label>
          <select value={reportType} onChange={(e) => setReportType(e.target.value)} className={inputCls}>
            {REPORT_TYPES.map((rt) => (
              <option key={rt} value={rt}>{t(`reports:types.${rt}`)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>{t('reports:fromDate')}</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`${inputCls} font-num`} />
        </div>
        <div>
          <label className={labelCls}>{t('reports:toDate')}</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${inputCls} font-num`} />
        </div>
        <button onClick={() => void generate()} className={primaryBtnCls}>{t('reports:generate')}</button>
      </div>

      {report && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">{t(`reports:types.${reportType}`)}</h2>
              <p className="text-xs text-[var(--text-muted)] font-num">
                {formatDisplayDate(from, prefs.dateFormat, i18n.language)} → {formatDisplayDate(to, prefs.dateFormat, i18n.language)} · {t('reports:generatedOn')}: {formatDisplayDate(today, prefs.dateFormat, i18n.language)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-[var(--text-muted)]">{t('reports:totalSummary')}</p>
              <p className="text-xl font-bold font-num text-[var(--text-primary)]">{formatMoney(report.total ?? 0, sym)}</p>
            </div>
          </div>

          {(report.rows ?? []).length === 0 ? (
            <p className="text-sm text-[var(--text-muted)] py-8 text-center">{t('common:noRecords')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                    {Object.keys(report.rows[0]).slice(0, 6).map((k) => (
                      <th key={k} className="py-2.5 px-3 font-medium capitalize">{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {report.rows.slice(0, 100).map((row: any, i: number) => (
                    <tr key={i}>
                      {Object.keys(report.rows[0]).slice(0, 6).map((k) => (
                        <td key={k} className="py-2.5 px-3 text-[var(--text-primary)] font-num truncate max-w-[220px]">
                          {String(row[k] ?? '—')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const DataBackupPage: React.FC = () => {
  const { t, i18n } = useTranslation(['reports', 'common']);
  const { apiGet, apiPost, showToast, refreshKey } = useApp();
  const [status, setStatus] = useState<any>(null);
  const [creating, setCreating] = useState(false);

  const load = async () => {
    try {
      const data = await apiGet('/api/v1/data/status');
      setStatus(data);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const createBackup = async () => {
    setCreating(true);
    try {
      await apiPost('/api/v1/data/backup');
      showToast(i18n.language === 'ta' ? 'காப்புப்பிரதி உறுதிசெய்யப்பட்டது' : 'Verified backup created');
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setCreating(false);
    }
  };

  const downloadWithAuth = async (url: string, filename: string) => {
    const res = await authFetch(url);
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const verifyBackup = async (id: number) => {
    const res = await apiPost<{ valid: boolean; backupCode: string }>(`/api/v1/data/backup/${id}/verify`);
    showToast(res.valid ? `${res.backupCode}: Checksum verified` : `${res.backupCode}: Verification mismatch`, res.valid ? 'success' : 'error');
    await load();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('reports:dataTitle')}
        subtitle={t('reports:dataSubtitle')}
        actions={
          <>
            <button onClick={() => void downloadWithAuth('/api/v1/data/export', `finovita-export-${getTodayIST()}.json`)} className={secondaryBtnCls}>
              <Download className="w-4 h-4" />
              {t('reports:exportAll')}
            </button>
            <button onClick={() => void createBackup()} disabled={creating} className={primaryBtnCls}>
              <Database className="w-4 h-4" />
              {creating ? t('common:loading') : t('reports:createBackup')}
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <p className="text-xs text-[var(--text-muted)]">{t('reports:totalRecords')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--text-primary)]">{status?.totalRecords ?? 0}</p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <p className="text-xs text-[var(--text-muted)]">{t('reports:totalTransactions')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--text-primary)]">{status?.totalTransactions ?? 0}</p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <p className="text-xs text-[var(--text-muted)]">{t('reports:lastBackup')}</p>
          <p className="mt-1 text-sm font-bold font-num text-[var(--color-in)]">
            {status?.lastBackup ? status.lastBackup.backupCode : '—'}
          </p>
        </div>
      </div>

      {/* Backups List */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('reports:backupHistory')}</h2>
          <button onClick={() => void load()} className="text-xs text-[var(--color-primary)] inline-flex items-center gap-1 cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
        {(status?.backups ?? []).length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] py-6 text-center">{t('common:noRecords')}</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {(status?.backups ?? []).map((b: any) => (
              <div key={b.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-num font-semibold text-[var(--text-primary)]">{b.backupCode}</p>
                  <p className="text-[var(--text-muted)] font-num">
                    {b.recordCount} records · {(b.sizeBytes / 1024).toFixed(1)} KB · SHA256: {String(b.checksum).slice(0, 12)}…
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <button onClick={() => void verifyBackup(b.id)} className="inline-flex items-center gap-1 font-medium text-[var(--color-primary)] hover:underline cursor-pointer">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {t('reports:verifyChecksum')}
                  </button>
                  <button onClick={() => void downloadWithAuth(`/api/v1/data/backup/${b.id}/download`, `${b.backupCode}.json`)} className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)] hover:underline cursor-pointer">
                    <Download className="w-3.5 h-3.5" />
                    {t('reports:downloadBackup')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Immutable Audit Log */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('reports:auditLogs')}</h2>
        {(status?.auditLogs ?? []).length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] py-6 text-center">{t('common:noRecords')}</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] max-h-[340px] overflow-y-auto">
            {(status?.auditLogs ?? []).map((log: any) => (
              <div key={log.id} className="py-2.5 flex items-start justify-between gap-4 text-xs">
                <div>
                  <p className="font-medium text-[var(--text-primary)]">{log.summary}</p>
                  <p className="text-[var(--text-muted)]">{log.action} · {log.entityType}</p>
                </div>
                <span className="font-num text-[var(--text-muted)] shrink-0">
                  {new Date(log.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
