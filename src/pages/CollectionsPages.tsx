import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { EmptyState, PageHeader, inputCls, primaryBtnCls } from '../components/UI.tsx';
import { formatDisplayDate, formatMoney } from '../utils/format.ts';

interface ScheduleItem {
  id: number;
  kind: 'collection' | 'payable';
  lendingAccountId: number | null;
  borrowingAccountId: number | null;
  accountCode: string;
  counterpartyName: string;
  installmentNumber: number;
  scheduledDate: string;
  scheduledAmount: string;
  actualPaidAmount: string;
  remainingAmount: number;
  frequency: string;
  status: string;
  daysDiff: number;
}

interface Carryover {
  lendingAccountId: number;
  accountCode: string;
  customerName: string;
  previousMissedAmount: number;
  currentInstallmentAmount: number;
  combinedRecoveryAmount: number;
  missedCount: number;
  overdueDays: number;
}

export const CollectionsPage: React.FC = () => {
  const { t, i18n } = useTranslation(['lending', 'common']);
  const { apiGet, apiPost, apiPut, showToast, triggerRefresh, prefs, refreshKey } = useApp();
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [carryovers, setCarryovers] = useState<Carryover[]>([]);
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterKind, setFilterKind] = useState<'all' | 'collection' | 'payable'>('all');
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = async () => {
    try {
      const data = await apiGet<{ items: ScheduleItem[]; carryovers: Carryover[] }>('/api/v1/collections');
      setItems(data?.items ?? []);
      setCarryovers(data?.carryovers ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);

  const quickCollect = async (s: ScheduleItem) => {
    if (busyId !== null) return;
    setBusyId(s.id);
    const idemKey = `sched-${s.id}-${s.scheduledDate}-${s.remainingAmount.toFixed(2)}`;
    try {
      await apiPost('/api/v1/payments', {
        direction: s.kind === 'collection' ? 'received' : 'paid',
        lendingAccountId: s.lendingAccountId ?? undefined,
        borrowingAccountId: s.borrowingAccountId ?? undefined,
        amount: s.remainingAmount,
        paymentDate: s.scheduledDate,
        paymentMethod: 'cash',
        idempotencyKey: idemKey,
      }, { 'Idempotency-Key': idemKey });
      showToast(i18n.language === 'ta' ? 'கட்டணம் பதிவு செய்யப்பட்டது' : 'Payment recorded');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const updateStatus = async (id: number, status: 'skipped' | 'waived') => {
    if (busyId !== null) return;
    setBusyId(id);
    try {
      await apiPut(`/api/v1/collections/${id}/status`, { status });
      showToast(i18n.language === 'ta' ? 'அட்டவணை புதுப்பிக்கப்பட்டது' : `Schedule marked ${status}`, 'info');
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const sym = prefs.currencySymbol;
  const filtered = items.filter((i) => {
    if (filterKind !== 'all' && i.kind !== filterKind) return false;
    if (filterStatus !== 'all' && i.status !== filterStatus) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <PageHeader title={t('lending:collectionsTitle')} />

      {carryovers.length > 0 && (
        <section className="rounded-xl border border-red-500/35 bg-[var(--bg-surface)] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[var(--color-out)] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            {t('lending:missedRecovery')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {carryovers.map((co) => (
              <div key={co.lendingAccountId} className="rounded-lg bg-[var(--bg-surface-alt)] p-3.5 text-xs space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">{co.customerName} · {co.accountCode}</p>
                <p className="text-[var(--text-secondary)] font-num">
                  {t('lending:previousMissed')}: {formatMoney(co.previousMissedAmount, sym)} · {t('lending:currentInstallment')}: {formatMoney(co.currentInstallmentAmount, sym)}
                </p>
                <p className="font-semibold font-num text-[var(--color-out)]">
                  {t('lending:combinedRecovery')}: {formatMoney(co.combinedRecoveryAmount, sym)} ({co.overdueDays} {t('lending:daysOverdue')})
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-wrap gap-3">
        <select value={filterKind} onChange={(e) => setFilterKind(e.target.value as any)} className={`${inputCls} max-w-[180px]`}>
          <option value="all">{t('common:all')}</option>
          <option value="collection">{t('lending:receivablesTitle')}</option>
          <option value="payable">{t('lending:payablesTitle')}</option>
        </select>
        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className={`${inputCls} max-w-[180px]`}>
          <option value="all">{t('common:all')}</option>
          {['pending', 'overdue', 'partial', 'paid', 'skipped', 'waived'].map((st) => (
            <option key={st} value={st}>{t(`lending:statuses.${st}`)}</option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title={t('common:noRecords')} />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)] text-left">
                <th className="py-3 px-4 font-medium">{t('common:date')}</th>
                <th className="py-3 px-4 font-medium">{t('lending:customerName')}</th>
                <th className="py-3 px-4 font-medium">#</th>
                <th className="py-3 px-4 font-medium">{t('common:status')}</th>
                <th className="py-3 px-4 font-medium text-right">{t('common:amount')}</th>
                <th className="py-3 px-4 text-right">{t('common:actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-[var(--bg-surface-alt)]/40">
                  <td className="py-3 px-4 font-num text-xs text-[var(--text-secondary)] whitespace-nowrap">
                    {formatDisplayDate(s.scheduledDate, prefs.dateFormat, i18n.language)}
                  </td>
                  <td className="py-3 px-4">
                    <p className="font-medium text-[var(--text-primary)]">{s.counterpartyName}</p>
                    <p className="text-[11px] text-[var(--text-muted)] font-num">{s.accountCode} · {s.frequency}</p>
                  </td>
                  <td className="py-3 px-4 font-num text-xs text-[var(--text-secondary)]">#{s.installmentNumber}</td>
                  <td className="py-3 px-4 text-xs font-semibold">
                    <span className={s.status === 'overdue' ? 'text-[var(--color-out)]' : s.status === 'paid' ? 'text-[var(--color-in)]' : 'text-[var(--text-secondary)]'}>
                      {t(`lending:statuses.${s.status}`)}
                    </span>
                  </td>
                  <td className="py-3 px-4 font-num font-semibold text-right text-[var(--text-primary)] whitespace-nowrap">
                    {formatMoney(s.remainingAmount > 0 ? s.remainingAmount : s.scheduledAmount, sym)}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                    {!['paid', 'skipped', 'waived'].includes(s.status) && s.remainingAmount > 0 && (
                      <>
                        <button disabled={busyId === s.id} onClick={() => void quickCollect(s)} className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-primary)] hover:underline cursor-pointer disabled:opacity-50">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {t('lending:statuses.paid')}
                        </button>
                        <button disabled={busyId === s.id} onClick={() => void updateStatus(s.id, 'skipped')} className="text-xs text-[var(--text-muted)] hover:underline cursor-pointer disabled:opacity-50">{t('lending:skip')}</button>
                        <button disabled={busyId === s.id} onClick={() => void updateStatus(s.id, 'waived')} className="text-xs text-[var(--text-muted)] hover:underline cursor-pointer disabled:opacity-50">{t('lending:waive')}</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const ReceivablesPayablesPage: React.FC = () => {
  const { t, i18n } = useTranslation(['lending', 'common']);
  const { apiGet, navigate, prefs, refreshKey } = useApp();
  const [data, setData] = useState<{ receivables: any[]; payables: any[]; totalReceivable: number; totalPayable: number } | null>(null);
  const [sortBy, setSortBy] = useState<'highest' | 'nearest' | 'overdue' | 'name'>('highest');

  useEffect(() => {
    void apiGet('/api/v1/receivables-payables').then(setData).catch(() => {});
  }, [apiGet, refreshKey]);

  const sortList = (list: any[]) => {
    const copy = [...list];
    if (sortBy === 'highest') return copy.sort((a, b) => b.remainingAmount - a.remainingAmount);
    if (sortBy === 'nearest') return copy.sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    if (sortBy === 'overdue') return copy.sort((a, b) => (a.daysRemaining ?? 9999) - (b.daysRemaining ?? 9999));
    return copy.sort((a, b) => a.name.localeCompare(b.name));
  };

  const sym = prefs.currencySymbol;
  const recs = sortList(data?.receivables ?? []);
  const pays = sortList(data?.payables ?? []);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('lending:rpTitle')}
        actions={
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as any)} className={`${inputCls} max-w-[210px]`}>
            <option value="highest">{t('lending:sort.highest')}</option>
            <option value="nearest">{t('lending:sort.nearest')}</option>
            <option value="overdue">{t('lending:sort.overdue')}</option>
            <option value="name">{t('lending:sort.name')}</option>
          </select>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Money To Receive */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[var(--text-primary)]">{t('lending:receivablesTitle')}</h2>
            <span className="font-num font-bold text-[var(--color-in)]">{formatMoney(data?.totalReceivable ?? 0, sym)}</span>
          </div>
          {recs.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-8 text-center">{t('common:noRecords')}</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {recs.map((r) => (
                <button
                  key={r.id}
                  onClick={() => navigate('customers', { customerId: r.customerId })}
                  className="w-full py-3.5 text-left flex items-start justify-between gap-3 hover:bg-[var(--bg-surface-alt)]/40 rounded-lg px-2 cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">{r.name}</p>
                    <p className="text-xs text-[var(--text-muted)] font-num mt-0.5">
                      {r.dueDate ? formatDisplayDate(r.dueDate, prefs.dateFormat, i18n.language) : '—'}
                      {r.daysRemaining !== null && (
                        <span className={r.daysRemaining < 0 ? ' text-[var(--color-out)]' : ''}>
                          {' · '}
                          {r.daysRemaining < 0
                            ? `${Math.abs(r.daysRemaining)} ${t('lending:daysOverdue')}`
                            : r.daysRemaining === 0
                              ? t('lending:dueToday')
                              : `${r.daysRemaining} ${t('lending:daysRemaining')}`}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="text-right font-num shrink-0">
                    <p className="text-sm font-bold text-[var(--color-in)]">{formatMoney(r.remainingAmount, sym)}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{formatMoney(r.settledAmount, sym)} / {formatMoney(r.targetAmount, sym)}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Money To Pay */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[var(--text-primary)]">{t('lending:payablesTitle')}</h2>
            <span className="font-num font-bold text-[var(--color-out)]">{formatMoney(data?.totalPayable ?? 0, sym)}</span>
          </div>
          {pays.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-8 text-center">{t('common:noRecords')}</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {pays.map((p) => (
                <button
                  key={p.id}
                  onClick={() => navigate('borrowing')}
                  className="w-full py-3.5 text-left flex items-start justify-between gap-3 hover:bg-[var(--bg-surface-alt)]/40 rounded-lg px-2 cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">{p.name}</p>
                    <p className="text-xs text-[var(--text-muted)] font-num mt-0.5">
                      {p.dueDate ? formatDisplayDate(p.dueDate, prefs.dateFormat, i18n.language) : '—'}
                      {p.daysRemaining !== null && (
                        <span className={p.daysRemaining < 0 ? ' text-[var(--color-out)]' : ''}>
                          {' · '}
                          {p.daysRemaining < 0
                            ? `${Math.abs(p.daysRemaining)} ${t('lending:daysOverdue')}`
                            : `${p.daysRemaining} ${t('lending:daysRemaining')}`}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="text-right font-num shrink-0">
                    <p className="text-sm font-bold text-[var(--color-out)]">{formatMoney(p.remainingAmount, sym)}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{formatMoney(p.settledAmount, sym)} / {formatMoney(p.targetAmount, sym)}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
