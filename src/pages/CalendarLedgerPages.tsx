import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { EmptyState, Modal, PageHeader, inputCls, secondaryBtnCls } from '../components/UI.tsx';
import { downloadCSV, formatDisplayDate, formatFullDate, formatMoney, formatMonthYear, getTodayIST } from '../utils/format.ts';

interface TxnRow {
  id: number;
  txnCode: string;
  txnDate: string;
  txnTime: string;
  txnType: string;
  direction: 'in' | 'out';
  amount: string;
  category: string;
  counterparty?: string | null;
  description: string;
  paymentMethod: string;
  reference?: string | null;
  status: string;
}

export const FinancialCalendarPage: React.FC = () => {
  const { t, i18n } = useTranslation(['reports', 'common']);
  const { apiGet, prefs, pageParams, refreshKey } = useApp();
  const today = getTodayIST();
  const [selectedDate, setSelectedDate] = useState(pageParams?.date || today);
  const [month, setMonth] = useState((pageParams?.date || today).slice(0, 7));
  const [data, setData] = useState<any>(null);
  const [activeTxn, setActiveTxn] = useState<TxnRow | null>(null);

  useEffect(() => {
    if (pageParams?.date && /^\d{4}-\d{2}-\d{2}$/.test(pageParams.date)) {
      setSelectedDate(pageParams.date);
      setMonth(pageParams.date.slice(0, 7));
    }
  }, [pageParams?.date]);

  useEffect(() => {
    void apiGet(`/api/v1/calendar?month=${month}&date=${selectedDate}`).then(setData).catch(() => {});
  }, [apiGet, month, selectedDate, refreshKey]);

  const shiftMonth = (delta: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const [y, m] = month.split('-').map(Number);
  const firstDow = new Date(y, m - 1, 1).getDay();
  const daysInMonth = new Date(y, m, 0).getDate();
  const cells: Array<number | null> = [...Array.from({ length: firstDow }, () => null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  const sym = prefs.currencySymbol;
  const indicators = data?.indicators ?? {};
  const daySummary = data?.daySummary ?? { totalMoneyIn: 0, totalMoneyOut: 0, netCashFlow: 0, totalTransactions: 0 };
  const dayTxns: TxnRow[] = data?.dayTransactions ?? [];
  const dayScheds: any[] = data?.daySchedules ?? [];

  const shiftDay = (offset: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + offset);
    const iso = d.toISOString().slice(0, 10);
    setSelectedDate(iso);
    setMonth(iso.slice(0, 7));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('reports:calendarTitle')}
        subtitle={t('reports:calendarSubtitle')}
        actions={
          <>
            <button onClick={() => shiftDay(0)} className={secondaryBtnCls}>{i18n.language === 'ta' ? 'இன்று' : 'Today'}</button>
            <button onClick={() => shiftDay(-1)} className={secondaryBtnCls}>{i18n.language === 'ta' ? 'நேற்று' : 'Yesterday'}</button>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) {
                  setSelectedDate(e.target.value);
                  setMonth(e.target.value.slice(0, 7));
                }
              }}
              className={`${inputCls} w-auto font-num`}
            />
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Interactive Month Grid */}
        <div className="lg:col-span-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5">
          <div className="flex items-center justify-between mb-4">
            <button onClick={() => shiftMonth(-1)} className="p-2 rounded-lg hover:bg-[var(--bg-surface-alt)] cursor-pointer"><ChevronLeft className="w-4 h-4" /></button>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">{formatMonthYear(month, i18n.language)}</h2>
            <button onClick={() => shiftMonth(1)} className="p-2 rounded-lg hover:bg-[var(--bg-surface-alt)] cursor-pointer"><ChevronRight className="w-4 h-4" /></button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[var(--text-muted)] mb-2">
            {(i18n.language === 'ta' ? ['ஞா', 'தி', 'செ', 'பு', 'வி', 'வெ', 'ச'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']).map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {cells.map((day, idx) => {
              if (day === null) return <div key={`e-${idx}`} />;
              const iso = `${month}-${String(day).padStart(2, '0')}`;
              const ind = indicators[iso];
              const isSelected = iso === selectedDate;
              const isToday = iso === today;
              return (
                <button
                  key={iso}
                  onClick={() => setSelectedDate(iso)}
                  className={`h-11 rounded-lg flex flex-col items-center justify-center gap-0.5 text-xs font-num transition-colors cursor-pointer ${
                    isSelected
                      ? 'text-white font-bold'
                      : isToday
                        ? 'border border-[var(--color-primary)] text-[var(--color-primary)] font-semibold'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)]'
                  }`}
                  style={isSelected ? { backgroundColor: 'var(--color-primary)' } : undefined}
                >
                  <span>{day}</span>
                  {ind && (
                    <span className="flex items-center gap-0.5">
                      {ind.income && <span className="w-1 h-1 rounded-full bg-emerald-400" />}
                      {ind.expense && <span className="w-1 h-1 rounded-full bg-red-400" />}
                      {ind.lending && <span className="w-1 h-1 rounded-full bg-blue-400" />}
                      {ind.collection && <span className="w-1 h-1 rounded-full bg-cyan-400" />}
                      {ind.overdue ? (
                        <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                      ) : ind.due ? (
                        <span className="w-1 h-1 rounded-full bg-amber-400" />
                      ) : null}
                      {ind.paid && <span className="w-1 h-1 rounded-full bg-emerald-500" />}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex flex-wrap gap-3 text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />{t('common:moneyIn')} / Paid</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" />{t('common:moneyOut')} / Overdue</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500" />{t('common:nav.lending')}</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" />Upcoming Due</span>
          </div>
        </div>

        {/* Selected Date Full Financial Activity */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div>
              <p className="text-xs text-[var(--text-muted)]">{t('reports:selectedDate')}</p>
              <h2 className="text-lg font-bold text-[var(--text-primary)]">{formatFullDate(selectedDate, i18n.language)}</h2>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-[var(--text-muted)]">{t('common:moneyIn')}</p>
                <p className="font-num font-bold text-[var(--color-in)] mt-0.5">{formatMoney(daySummary.totalMoneyIn, sym)}</p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-[var(--text-muted)]">{t('common:moneyOut')}</p>
                <p className="font-num font-bold text-[var(--color-out)] mt-0.5">{formatMoney(daySummary.totalMoneyOut, sym)}</p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-[var(--text-muted)]">{t('common:netCashFlow')}</p>
                <p className="font-num font-bold text-[var(--text-primary)] mt-0.5">{formatMoney(daySummary.netCashFlow, sym)}</p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-[var(--text-muted)]">{t('reports:totalTxns')}</p>
                <p className="font-num font-bold text-[var(--text-primary)] mt-0.5">{daySummary.totalTransactions}</p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            {dayTxns.length === 0 ? (
              <div className="p-8 text-center text-sm text-[var(--text-muted)]">{t('common:noRecords')}</div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {dayTxns.map((tx) => (
                  <button
                    key={tx.id}
                    onClick={() => setActiveTxn(tx)}
                    className="w-full px-5 py-3.5 text-left flex items-center justify-between gap-3 hover:bg-[var(--bg-surface-alt)]/50 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--text-primary)] truncate">{tx.description}</p>
                      <p className="text-xs text-[var(--text-muted)] font-num">
                        {tx.txnCode} · {tx.txnTime} · {tx.category}
                        {tx.counterparty ? ` · ${tx.counterparty}` : ''}
                      </p>
                    </div>
                    <span className={`font-num text-sm font-semibold shrink-0 ${tx.direction === 'in' ? 'text-[var(--color-in)]' : 'text-[var(--color-out)]'}`}>
                      {tx.direction === 'in' ? '+' : '-'}{formatMoney(tx.amount, sym)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {dayScheds.length > 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t('reports:daySchedules')}</h3>
              <div className="divide-y divide-[var(--border-subtle)]">
                {dayScheds.map((s) => {
                  const cs = String(s.calendarStatus || s.status || 'upcoming');
                  const statusStyle =
                    cs === 'paid'
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      : cs === 'overdue'
                        ? 'bg-red-500/15 text-red-400 border-red-500/30'
                        : cs === 'partially_paid'
                          ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                          : cs === 'due_today'
                            ? 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30'
                            : cs === 'rescheduled'
                              ? 'bg-violet-500/15 text-violet-400 border-violet-500/30'
                              : cs === 'cancelled'
                                ? 'bg-slate-500/15 text-slate-400 border-slate-500/30'
                                : 'bg-blue-500/15 text-blue-400 border-blue-500/30';
                  const statusLabel = cs.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
                  return (
                    <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-xs py-2.5">
                      <div className="min-w-0">
                        <p className="font-semibold text-[var(--text-primary)]">
                          {s.counterpartyName}
                          <span className="font-num font-normal text-[var(--text-muted)] ml-2">
                            {s.accountCode ? `${s.accountCode} · ` : ''}#{s.installmentNumber} · {s.kind === 'collection' ? 'Receivable' : 'Payable'}
                          </span>
                        </p>
                        <p className="text-[11px] font-num text-[var(--text-muted)] mt-0.5">
                          Scheduled: {formatMoney(s.scheduledAmount, sym)} · Paid: {formatMoney(s.actualPaidAmount || 0, sym)} · Remaining: {formatMoney(s.remainingAmount ?? 0, sym)}
                        </p>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${statusStyle}`}>
                        {statusLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <Modal open={!!activeTxn} onClose={() => setActiveTxn(null)} title={activeTxn?.txnCode || ''} maxWidth="max-w-md">
        {activeTxn && (
          <div className="space-y-3 text-sm">
            <div className="flex justify-between"><span className="text-[var(--text-muted)]">{t('common:date')}</span><span className="font-num">{formatDisplayDate(activeTxn.txnDate, prefs.dateFormat, i18n.language)} {activeTxn.txnTime}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-muted)]">{t('common:category')}</span><span>{activeTxn.category}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-muted)]">{t('common:paymentMethod')}</span><span>{t(`common:methods.${activeTxn.paymentMethod}`)}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-muted)]">{t('common:status')}</span><span className="capitalize">{activeTxn.status}</span></div>
            <div className="flex justify-between border-t border-[var(--border-subtle)] pt-3">
              <span className="text-[var(--text-muted)]">{t('common:amount')}</span>
              <span className={`font-num font-bold ${activeTxn.direction === 'in' ? 'text-[var(--color-in)]' : 'text-[var(--color-out)]'}`}>
                {activeTxn.direction === 'in' ? '+' : '-'}{formatMoney(activeTxn.amount, sym)}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] pt-2">{activeTxn.description}</p>
          </div>
        )}
      </Modal>
    </div>
  );
};

export const TransactionsPage: React.FC = () => {
  const { t, i18n } = useTranslation(['common']);
  const { apiGet, prefs, refreshKey, navigate } = useApp();
  const [data, setData] = useState<{ items: TxnRow[]; total: number; moneyIn: number; moneyOut: number; netCashFlow: number } | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  useEffect(() => {
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    if (typeFilter !== 'all') qs.set('type', typeFilter);
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    void apiGet(`/api/v1/transactions?${qs.toString()}`).then(setData).catch(() => {});
  }, [apiGet, search, typeFilter, from, to, refreshKey]);

  const sym = prefs.currencySymbol;
  const rows = data?.items ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.transactions')}
        subtitle={`${t('moneyIn')}: ${formatMoney(data?.moneyIn ?? 0, sym)} · ${t('moneyOut')}: ${formatMoney(data?.moneyOut ?? 0, sym)} · ${t('netCashFlow')}: ${formatMoney(data?.netCashFlow ?? 0, sym)}`}
        actions={
          <button
            onClick={() => downloadCSV(`finovita-ledger-${getTodayIST()}.csv`, ['ID', 'Date', 'Time', 'Type', 'Category', 'Description', 'Direction', 'Amount', 'Method', 'Status'], rows.map((r) => [r.txnCode, r.txnDate, r.txnTime, r.txnType, r.category, r.description, r.direction, r.amount, r.paymentMethod, r.status]))}
            className={secondaryBtnCls}
          >
            <Download className="w-4 h-4" />
            {t('exportCsv')}
          </button>
        }
      />

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-3" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('searchPlaceholder')} className={`${inputCls} pl-9`} />
        </div>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`${inputCls} w-auto`}>
          <option value="all">{t('all')}</option>
          {['income', 'revenue', 'expense', 'salary', 'lending_disbursement', 'loan_repayment', 'borrowing_received', 'borrowing_repayment', 'interest_received', 'interest_paid', 'reversal'].map((ty) => (
            <option key={ty} value={ty}>{ty.replace(/_/g, ' ')}</option>
          ))}
        </select>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`${inputCls} w-auto font-num`} />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${inputCls} w-auto font-num`} />
      </div>

      {rows.length === 0 ? (
        <EmptyState title={t('noRecords')} />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)] text-left">
                <th className="py-3 px-4 font-medium">ID</th>
                <th className="py-3 px-4 font-medium">{t('date')}</th>
                <th className="py-3 px-4 font-medium">{t('category')}</th>
                <th className="py-3 px-4 font-medium">{t('description')}</th>
                <th className="py-3 px-4 font-medium">{t('status')}</th>
                <th className="py-3 px-4 font-medium text-right">{t('amount')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.map((r) => (
                <tr key={r.id} onClick={() => navigate('calendar', { date: r.txnDate })} className="hover:bg-[var(--bg-surface-alt)]/40 cursor-pointer">
                  <td className="py-3 px-4 font-num text-xs text-[var(--text-muted)] whitespace-nowrap">{r.txnCode}</td>
                  <td className="py-3 px-4 font-num text-xs text-[var(--text-secondary)] whitespace-nowrap">{formatDisplayDate(r.txnDate, prefs.dateFormat, i18n.language)}</td>
                  <td className="py-3 px-4 text-xs text-[var(--text-secondary)]">{r.category}</td>
                  <td className="py-3 px-4 font-medium text-[var(--text-primary)] max-w-xs truncate">{r.description}</td>
                  <td className="py-3 px-4 text-xs text-[var(--text-muted)] capitalize">{r.status}</td>
                  <td className={`py-3 px-4 font-num font-semibold text-right whitespace-nowrap ${r.direction === 'in' ? 'text-[var(--color-in)]' : 'text-[var(--color-out)]'}`}>
                    {r.direction === 'in' ? '+' : '-'}{formatMoney(r.amount, sym)}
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
