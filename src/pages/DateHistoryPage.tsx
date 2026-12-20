import React, { useEffect, useState } from 'react';
import {
  Calendar,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowLeftRight,
  RefreshCw,
  History,
  FileEdit,
  PlusCircle,
  RotateCcw,
  HandCoins,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { PageHeader, inputCls, secondaryBtnCls } from '../components/UI.tsx';
import { RecordHistoryModal } from '../components/RecordHistoryModal.tsx';
import { formatDisplayDate, formatMoney, getTodayIST } from '../utils/format.ts';

interface DateHistoryPayload {
  date: string;
  summary: {
    date: string;
    income: number;
    expenses: number;
    lendingActivity: number;
    transfers: number;
    totalIn: number;
    totalOut: number;
    netMovement: number;
    openingBalance: number;
    closingBalance: number;
    txnCount: number;
    createdOnThisDate: number;
    modifiedOnThisDate: number;
    reversedOrArchivedOnThisDate: number;
  };
  snapshot: { verifiedAt: string; closingBalance: string; openingBalance: string };
  transactions: Array<{
    id: number;
    txnCode: string;
    txnDate: string;
    txnTime: string;
    txnType: string;
    direction: string;
    amount: string;
    category: string;
    description: string;
    status: string;
    createdAt: string;
    updatedAt: string;
  }>;
  versionEvents: Array<{
    id: number;
    entityType: string;
    entityId: number;
    versionNumber: number;
    actionType: string;
    changedFields: string[] | null;
    previousValues: Record<string, unknown> | null;
    newValues: Record<string, unknown> | null;
    transactionDate: string | null;
    actorEmail: string | null;
    createdAt: string;
  }>;
}

export const DateHistoryPage: React.FC = () => {
  const { i18n } = useTranslation(['common']);
  const { apiGet, apiPost, showToast, prefs, refreshKey } = useApp();
  const [selectedDate, setSelectedDate] = useState(getTodayIST());
  const [data, setData] = useState<DateHistoryPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<{ type: string; id: number; title: string } | null>(null);

  const load = async (d: string) => {
    setLoading(true);
    try {
      const payload = await apiGet<DateHistoryPayload>(`/api/v1/date-history/${d}`);
      setData(payload);
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(selectedDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, refreshKey]);

  const reconcile = async () => {
    try {
      await apiPost('/api/v1/snapshots/reconcile', { date: selectedDate });
      showToast(`Balance snapshot verified for ${selectedDate}`);
      await load(selectedDate);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const shiftDay = (delta: number) => {
    const dt = new Date(`${selectedDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + delta);
    setSelectedDate(dt.toISOString().slice(0, 10));
  };

  const sym = prefs.currencySymbol;
  const s = data?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title={i18n.language === 'ta' ? 'தேதி வாரியான நிதி வரலாறு' : 'Historical Date Activity'}
        subtitle={
          i18n.language === 'ta'
            ? 'எந்தத் தேதியிலும் அசல் பதிவுகள், திருத்தப்பட்டவை, மற்றும் இருப்பு நிலைகளை சரிபார்க்கவும்'
            : 'Inspect transactions belonging to any date separately from records created or modified on that day'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => shiftDay(-1)} className={secondaryBtnCls}>← Prev Day</button>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className={`${inputCls} w-auto font-num`}
            />
            <button onClick={() => shiftDay(1)} className={secondaryBtnCls}>Next Day →</button>
            <button onClick={() => void reconcile()} className={secondaryBtnCls}>
              <RefreshCw className="w-4 h-4" /> Verify Snapshot
            </button>
          </div>
        }
      />

      {loading && !data ? (
        <p className="py-12 text-center text-sm text-[var(--text-muted)]">Loading authoritative date history...</p>
      ) : s ? (
        <>
          {/* Daily Snapshot Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" /> Opening Balance</p>
              <p className="mt-1 text-xl font-bold font-num text-[var(--text-primary)]">{formatMoney(s.openingBalance, sym)}</p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5"><ArrowDownLeft className="w-3.5 h-3.5 text-emerald-500" /> Income / Money In</p>
              <p className="mt-1 text-xl font-bold font-num text-[var(--color-in)]">{formatMoney(s.totalIn, sym)}</p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5"><ArrowUpRight className="w-3.5 h-3.5 text-red-500" /> Expenses / Money Out</p>
              <p className="mt-1 text-xl font-bold font-num text-[var(--color-out)]">{formatMoney(s.totalOut, sym)}</p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 text-[var(--color-primary)]" /> Verified Closing Balance</p>
              <p className="mt-1 text-xl font-bold font-num text-[var(--text-primary)]">{formatMoney(s.closingBalance, sym)}</p>
            </div>
          </div>

          {/* Activity Indicators (Icons + Text, never color-only!) */}
          <div className="flex flex-wrap gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium">
              <PlusCircle className="w-3.5 h-3.5 text-emerald-500" /> Created on {formatDisplayDate(selectedDate, prefs.dateFormat, i18n.language)}: <strong className="font-num">{s.createdOnThisDate}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium">
              <FileEdit className="w-3.5 h-3.5 text-[var(--color-primary)]" /> Modified on this date: <strong className="font-num">{s.modifiedOnThisDate}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium">
              <RotateCcw className="w-3.5 h-3.5 text-amber-500" /> Reversed / Archived: <strong className="font-num">{s.reversedOrArchivedOnThisDate}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium">
              <HandCoins className="w-3.5 h-3.5 text-orange-500" /> Lending / Borrowing: <strong className="font-num">{formatMoney(s.lendingActivity, sym)}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium">
              <ArrowLeftRight className="w-3.5 h-3.5 text-blue-500" /> Transfers: <strong className="font-num">{formatMoney(s.transfers, sym)}</strong>
            </span>
          </div>

          {/* 1. Transactions belonging to this transaction_date */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Transactions Dated {formatDisplayDate(selectedDate, prefs.dateFormat, i18n.language)}
              </h2>
              <span className="text-xs text-[var(--text-muted)] font-num">{data?.transactions.length ?? 0} rows</span>
            </div>
            {(data?.transactions.length ?? 0) === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-[var(--text-muted)]">No transactions belong to this transaction date.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)] text-left">
                      <th className="py-3 px-4 font-medium">Code / Time</th>
                      <th className="py-3 px-4 font-medium">Type</th>
                      <th className="py-3 px-4 font-medium">Description</th>
                      <th className="py-3 px-4 font-medium">Status</th>
                      <th className="py-3 px-4 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {data!.transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-3 px-4 font-num text-xs text-[var(--text-secondary)] whitespace-nowrap">
                          {tx.txnCode} · {tx.txnTime}
                        </td>
                        <td className="py-3 px-4 text-xs capitalize text-[var(--text-secondary)]">{tx.txnType.replace(/_/g, ' ')}</td>
                        <td className="py-3 px-4 text-[var(--text-primary)]">{tx.description}</td>
                        <td className="py-3 px-4 text-xs capitalize">{tx.status}</td>
                        <td className={`py-3 px-4 font-num font-semibold text-right whitespace-nowrap ${tx.txnType === 'transfer' ? 'text-[var(--text-primary)]' : tx.direction === 'in' ? 'text-[var(--color-in)]' : 'text-[var(--color-out)]'}`}>
                          {tx.direction === 'in' ? '+' : '-'}{formatMoney(tx.amount, sym)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 2. Changes made ON this calendar day (even if editing an older transaction_date!) */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Audit &amp; Version Changes Recorded On {formatDisplayDate(selectedDate, prefs.dateFormat, i18n.language)}
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Includes edits made today to records originally dated earlier — original transaction dates remain preserved.
              </p>
            </div>
            {(data?.versionEvents.length ?? 0) === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-[var(--text-muted)]">No version events recorded on this calendar date.</p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {data!.versionEvents.map((v) => (
                  <div key={v.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <div className="space-y-0.5">
                      <p className="font-medium text-[var(--text-primary)]">
                        <span className="uppercase text-xs font-semibold text-[var(--color-primary)] mr-2">{v.actionType}</span>
                        {v.entityType} #{v.entityId} (v{v.versionNumber})
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        Original Record Date: <span className="font-num text-[var(--text-secondary)]">{v.transactionDate || '—'}</span>
                        {v.changedFields && v.changedFields.length > 0 && v.actionType === 'UPDATE' ? ` · Changed: ${v.changedFields.join(', ')}` : ''}
                      </p>
                    </div>
                    <button
                      onClick={() => setHistoryTarget({ type: v.entityType, id: v.entityId, title: `History: ${v.entityType} #${v.entityId}` })}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" /> View Diff
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}

      <RecordHistoryModal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        entityType={historyTarget?.type ?? ''}
        entityId={historyTarget?.id ?? null}
        title={historyTarget?.title}
      />
    </div>
  );
};
