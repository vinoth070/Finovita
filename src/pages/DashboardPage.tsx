import React, { useEffect, useState } from 'react';
import {
  Wallet,
  TrendingUp,
  TrendingDown,
  HandCoins,
  Landmark,
  AlertTriangle,
  ArrowUpRight,
  ChevronRight,
  Percent,
  CalendarCheck,
  Receipt,
  Briefcase,
} from 'lucide-react';
import { AreaChart, Area, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import { useTranslation } from 'react-i18next';
import { useApp, type NavPage } from '../contexts/AppContext.tsx';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { ClockWidget } from '../components/ClockWidget.tsx';
import { FinovitaHeroVisual } from '../components/FinovitaHeroVisual.tsx';
import { ProgressRing, secondaryBtnCls } from '../components/UI.tsx';
import { formatDisplayDate, formatMoney, formatMoneyCompact } from '../utils/format.ts';

interface DashboardData {
  today: string;
  summary: {
    totalAvailableCash: number;
    totalIncome: number;
    totalRevenue: number;
    totalExpenses: number;
    totalSalaryPaid: number;
    totalLent: number;
    totalBorrowed: number;
    totalCollected: number;
    totalMoneyPaid: number;
    outstandingReceivables: number;
    outstandingPayables: number;
    interestEarned: number;
    interestPayable: number;
    netCashFlow: number;
    monthlyExpense: number;
    prevMonthlyExpense: number;
    monthlyRevenue: number;
    prevMonthlyRevenue: number;
    collectionPerformance: number;
  };
  upcomingCollections: Array<{ id: number; customerName: string; scheduledDate: string; remaining: number }>;
  upcomingPayments: Array<{ id: number; lenderName: string; scheduledDate: string; remaining: number }>;
  overdueItems: Array<{ id: number; kind: string; name: string; scheduledDate: string; remaining: number }>;
  overdueTotal: number;
  recentTransactions: Array<{ id: number; txnCode: string; txnDate: string; description: string; category: string; direction: string; amount: string; status: string }>;
  topOutstanding: Array<{ id: number; customerId: number; customerName: string; accountCode: string; remaining: number; completionPercent: number }>;
  miniSeries: Array<{ month: string; income: number; expense: number }>;
}

export const DashboardPage: React.FC = () => {
  const { t, i18n } = useTranslation(['dashboard', 'common']);
  const { apiGet, navigate, prefs, refreshKey } = useApp();
  const { palette } = useTheme();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiGet<DashboardData>('/api/v1/dashboard');
        if (active) setData(res);
      } catch (err: any) {
        if (active) setError(err?.message || 'Failed to load dashboard');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [apiGet, refreshKey]);

  const sym = prefs.currencySymbol;

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-20 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-[var(--bg-surface)] p-6 text-center">
        <p className="text-sm font-semibold text-[var(--color-out)]">{error}</p>
        <button onClick={() => navigate('dashboard')} className={`${secondaryBtnCls} mt-4`}>
          {t('common:retry')}
        </button>
      </div>
    );
  }

  const s = data?.summary;
  const expTrend = s && s.prevMonthlyExpense > 0 ? Math.round(((s.monthlyExpense - s.prevMonthlyExpense) / s.prevMonthlyExpense) * 100) : null;
  const revTrend = s && s.prevMonthlyRevenue > 0 ? Math.round(((s.monthlyRevenue - s.prevMonthlyRevenue) / s.prevMonthlyRevenue) * 100) : null;

  const cards: Array<{ label: string; value: number; icon: React.ComponentType<{ className?: string }>; target: NavPage; tone?: 'in' | 'out' | 'primary'; trend?: number | null }> = [
    { label: t('dashboard:availableCash'), value: s?.totalAvailableCash ?? 0, icon: Wallet, target: 'finance', tone: 'primary' },
    { label: t('dashboard:totalIncome'), value: s?.totalIncome ?? 0, icon: TrendingUp, target: 'income', tone: 'in', trend: revTrend },
    { label: t('dashboard:totalRevenue'), value: s?.totalRevenue ?? 0, icon: ArrowUpRight, target: 'income', tone: 'in' },
    { label: t('dashboard:totalExpenses'), value: s?.totalExpenses ?? 0, icon: Receipt, target: 'expenses', tone: 'out', trend: expTrend },
    { label: t('dashboard:totalLent'), value: s?.totalLent ?? 0, icon: HandCoins, target: 'lending' },
    { label: t('dashboard:totalBorrowed'), value: s?.totalBorrowed ?? 0, icon: Landmark, target: 'borrowing' },
    { label: t('dashboard:totalCollected'), value: s?.totalCollected ?? 0, icon: CalendarCheck, target: 'collections', tone: 'in' },
    { label: t('dashboard:totalPaid'), value: s?.totalMoneyPaid ?? 0, icon: TrendingDown, target: 'borrowing' },
    { label: t('dashboard:outstandingReceivables'), value: s?.outstandingReceivables ?? 0, icon: HandCoins, target: 'receivables', tone: 'primary' },
    { label: t('dashboard:outstandingPayables'), value: s?.outstandingPayables ?? 0, icon: Landmark, target: 'receivables', tone: 'out' },
    { label: t('dashboard:interestEarned'), value: s?.interestEarned ?? 0, icon: Percent, target: 'analytics', tone: 'in' },
    { label: t('dashboard:interestPayable'), value: s?.interestPayable ?? 0, icon: Percent, target: 'borrowing', tone: 'out' },
  ];

  return (
    <div className="space-y-6">
      {/* Top Header with Live IST Clock Widget */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t('dashboard:title')}</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{t('dashboard:subtitle')}</p>
        </div>
        <ClockWidget onClick={() => navigate('calendar')} />
      </div>

      {/* Hero Spotlight Row: Net Cash Flow + Compact 3D Financial Globe */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
        <div className="lg:col-span-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 flex flex-col justify-between gap-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[var(--text-muted)]">{t('dashboard:netCashFlow')}</p>
              <p className={`mt-1 text-3xl sm:text-4xl font-bold font-num tracking-tight ${(s?.netCashFlow ?? 0) >= 0 ? 'text-[var(--text-primary)]' : 'text-[var(--color-out)]'}`}>
                {formatMoney(s?.netCashFlow ?? 0, sym)}
              </p>
              <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                {t('dashboard:totalIncome')} / {t('dashboard:totalRevenue')}: <span className="font-num font-semibold text-[var(--color-in)]">{formatMoney(s?.monthlyRevenue ?? 0, sym)}</span>
                <span className="mx-2" aria-hidden="true">·</span>
                {t('dashboard:totalExpenses')}: <span className="font-num font-semibold text-[var(--color-out)]">{formatMoney(s?.monthlyExpense ?? 0, sym)}</span>
              </p>
            </div>
            <div className="flex items-center gap-3">
              <ProgressRing percent={s?.collectionPerformance ?? 0} size={74} strokeWidth={7} />
              <div className="text-xs">
                <p className="font-semibold text-[var(--text-primary)]">{t('dashboard:collectionPerformance')}</p>
                <p className="text-[var(--text-muted)] font-num mt-0.5">{formatMoneyCompact(s?.totalCollected ?? 0, sym)}</p>
              </div>
            </div>
          </div>

          <div className="h-[190px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.miniSeries ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="finIncGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={palette.primary} stopOpacity={0.32} />
                    <stop offset="95%" stopColor={palette.primary} stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="finExpGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#EF4444" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#EF4444" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="month" stroke="var(--text-muted)" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="var(--text-muted)" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => formatMoneyCompact(v, sym)} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: 'var(--text-primary)',
                  }}
                  formatter={(value: any) => formatMoney(Number(value), sym)}
                />
                <Area type="monotone" dataKey="income" name={t('dashboard:totalIncome')} stroke={palette.primary} strokeWidth={2} fill="url(#finIncGrad)" />
                <Area type="monotone" dataKey="expense" name={t('dashboard:totalExpenses')} stroke="#EF4444" strokeWidth={2} fill="url(#finExpGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Quick Actions Bar */}
          <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
            {(
              [
                { label: t('common:quickActions.addExpense'), target: 'expenses', icon: Receipt },
                { label: t('common:quickActions.addIncome'), target: 'income', icon: TrendingUp },
                { label: t('common:quickActions.giveMoney'), target: 'lending', icon: HandCoins },
                { label: t('common:quickActions.addSalary'), target: 'salary', icon: Briefcase },
                { label: t('common:quickActions.viewDailyRecords'), target: 'calendar', icon: CalendarCheck },
              ] as const
            ).map((btn) => {
              const Icon = btn.icon;
              return (
                <button
                  key={btn.label}
                  onClick={() => navigate(btn.target, btn.target !== 'calendar' ? { openNew: Date.now() } : {})}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors cursor-pointer min-h-[38px]"
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{btn.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Financial Health & Ledger Snapshot Card */}
        <div className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 overflow-hidden">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              {i18n.language === 'ta' ? 'நிதி சுருக்கம்' : 'FINOVITA Snapshot'}
            </span>
            <button
              onClick={() => navigate('analytics')}
              className="text-xs font-medium text-[var(--color-primary)] hover:underline cursor-pointer"
            >
              {t('common:nav.analytics')}
            </button>
          </div>
          <div className="flex-1">
            <FinovitaHeroVisual
              compact
              currencySymbol={sym}
              live={{
                netCashFlow: s?.netCashFlow,
                totalIncome: s?.totalIncome,
                totalExpenses: s?.totalExpenses,
                outstandingReceivables: s?.outstandingReceivables,
                outstandingPayables: s?.outstandingPayables,
                interestEarned: s?.interestEarned,
                collectionPerformance: s?.collectionPerformance,
              }}
              onOpenGoals={() => navigate('goals')}
              onOpenLedger={() => navigate('dateHistory')}
            />
          </div>
        </div>
      </div>

      {/* Summary Metric Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c) => {
          const Icon = c.icon;
          const valueColor =
            c.tone === 'in'
              ? 'text-[var(--color-in)]'
              : c.tone === 'out'
                ? 'text-[var(--color-out)]'
                : 'text-[var(--text-primary)]';
          return (
            <button
              key={c.label}
              onClick={() => navigate(c.target)}
              className="text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 hover:border-[var(--color-primary)] transition-colors cursor-pointer flex flex-col justify-between gap-3 min-h-[112px]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">{c.label}</span>
                <Icon className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              </div>
              <div>
                <p className={`text-xl font-bold font-num tracking-tight ${valueColor}`}>{formatMoney(c.value, sym)}</p>
                {c.trend !== null && c.trend !== undefined && (
                  <p className="mt-1 text-[11px] text-[var(--text-muted)] font-num">
                    {c.trend >= 0 ? `+${c.trend}%` : `${c.trend}%`} {t('dashboard:vsLastMonth')}
                  </p>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Overdue Alert Strip (only if real overdue records exist) */}
      {data && data.overdueItems.length > 0 && (
        <div className="rounded-xl border border-red-500/35 bg-[var(--bg-surface)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-[var(--color-out)] shrink-0" />
            <div>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {t('dashboard:overdueAmounts')}: <span className="font-num text-[var(--color-out)]">{formatMoney(data.overdueTotal, sym)}</span>
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {data.overdueItems.length} {i18n.language === 'ta' ? 'தவணைகள் தாமதமாக உள்ளன' : 'scheduled item(s) past due date'}
              </p>
            </div>
          </div>
          <button onClick={() => navigate('collections')} className={secondaryBtnCls}>
            <span>{t('dashboard:viewAll')}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Lower Detail Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Upcoming Collections */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('dashboard:upcomingCollections')}</h2>
            <button onClick={() => navigate('collections')} className="text-xs font-medium text-[var(--color-primary)] hover:underline cursor-pointer">
              {t('dashboard:viewAll')}
            </button>
          </div>
          {!data || data.upcomingCollections.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-6 text-center">{t('dashboard:noUpcoming')}</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {data.upcomingCollections.map((u) => (
                <div key={u.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">{u.customerName}</p>
                    <p className="text-xs text-[var(--text-muted)] font-num">{formatDisplayDate(u.scheduledDate, prefs.dateFormat, i18n.language)}</p>
                  </div>
                  <span className="text-sm font-semibold font-num text-[var(--color-in)] shrink-0">{formatMoney(u.remaining, sym)}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Top Outstanding Customers */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('dashboard:topOutstanding')}</h2>
            <button onClick={() => navigate('customers')} className="text-xs font-medium text-[var(--color-primary)] hover:underline cursor-pointer">
              {t('dashboard:viewAll')}
            </button>
          </div>
          {!data || data.topOutstanding.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-6 text-center">{t('common:noRecords')}</p>
          ) : (
            <div className="space-y-3">
              {data.topOutstanding.map((c) => (
                <button
                  key={c.id}
                  onClick={() => navigate('customers', { customerId: c.customerId })}
                  className="w-full text-left py-2 border-b last:border-b-0 border-[var(--border-subtle)] hover:opacity-85 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium text-[var(--text-primary)] truncate">{c.customerName}</span>
                    <span className="font-num font-semibold text-[var(--text-primary)] shrink-0">{formatMoney(c.remaining, sym)}</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${c.completionPercent}%`, backgroundColor: 'var(--color-primary)' }} />
                    </div>
                    <span className="text-[11px] text-[var(--text-muted)] font-num w-9 text-right">{c.completionPercent}%</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Recent Transactions */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('dashboard:recentTransactions')}</h2>
            <button onClick={() => navigate('transactions')} className="text-xs font-medium text-[var(--color-primary)] hover:underline cursor-pointer">
              {t('dashboard:viewAll')}
            </button>
          </div>
          {!data || data.recentTransactions.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-6 text-center">{t('common:noRecords')}</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {data.recentTransactions.map((tx) => (
                <button
                  key={tx.id}
                  onClick={() => navigate('calendar', { date: tx.txnDate })}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-surface-alt)]/50 rounded-md px-1 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">{tx.description}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {tx.category} · {formatDisplayDate(tx.txnDate, prefs.dateFormat, i18n.language)}
                    </p>
                  </div>
                  <span className={`text-sm font-semibold font-num shrink-0 ${tx.direction === 'in' ? 'text-[var(--color-in)]' : 'text-[var(--color-out)]'}`}>
                    {tx.direction === 'in' ? '+' : '-'}{formatMoney(tx.amount, sym)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Upcoming Payments (Borrowing) */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('dashboard:upcomingPayments')}</h2>
            <button onClick={() => navigate('borrowing')} className="text-xs font-medium text-[var(--color-primary)] hover:underline cursor-pointer">
              {t('dashboard:viewAll')}
            </button>
          </div>
          {!data || data.upcomingPayments.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-6 text-center">{t('dashboard:noUpcoming')}</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {data.upcomingPayments.map((u) => (
                <div key={u.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">{u.lenderName}</p>
                    <p className="text-xs text-[var(--text-muted)] font-num">{formatDisplayDate(u.scheduledDate, prefs.dateFormat, i18n.language)}</p>
                  </div>
                  <span className="text-sm font-semibold font-num text-[var(--color-out)] shrink-0">{formatMoney(u.remaining, sym)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
