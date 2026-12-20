import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  AreaChart,
  Area,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { PageHeader } from '../components/UI.tsx';
import { formatMoney, formatMoneyCompact } from '../utils/format.ts';

type TabKey = 'overall' | 'cashflow' | 'expense' | 'income' | 'lending' | 'borrowing' | 'interest' | 'forecast';

export const AnalyticsPage: React.FC = () => {
  const { t, i18n } = useTranslation(['analytics', 'common']);
  const { apiGet, prefs, refreshKey } = useApp();
  const { palette } = useTheme();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<TabKey>('overall');

  useEffect(() => {
    void apiGet('/api/v1/analytics').then(setData).catch(() => {});
  }, [apiGet, refreshKey]);

  const sym = prefs.currencySymbol;
  const chartColors = [palette.primary, palette.secondary, '#10B981', '#F59E0B', '#EC4899', '#6366F1', '#14B8A6', '#EF4444'];
  const tooltipStyle = {
    backgroundColor: 'var(--bg-surface)',
    borderColor: 'var(--border-strong)',
    borderRadius: '10px',
    fontSize: '12px',
    color: 'var(--text-primary)',
  };

  const tabs: TabKey[] = ['overall', 'cashflow', 'expense', 'income', 'lending', 'borrowing', 'interest', 'forecast'];

  return (
    <div className="space-y-6">
      <PageHeader title={t('analytics:title')} subtitle={t('analytics:subtitle')} />

      {/* Plain-Language Insights */}
      {data?.insights && (
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('analytics:insightsTitle')}</h2>
          <div className="space-y-1.5">
            {data.insights.map((ins: { en: string; ta: string; tone: string }, idx: number) => (
              <p key={idx} className="text-sm text-[var(--text-secondary)]">
                • {i18n.language === 'ta' ? ins.ta : ins.en}
              </p>
            ))}
          </div>
        </section>
      )}

      {/* Segmented Tabs */}
      <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-[var(--bg-surface-alt)] w-fit max-w-full overflow-x-auto">
        {tabs.map((k) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors cursor-pointer ${
              tab === k ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t(`analytics:tabs.${k}`)}
          </button>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {(tab === 'overall' || tab === 'income' || tab === 'expense') && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-4">{t('analytics:incomeVsExpense')}</h3>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.monthlySeries ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="month" fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => String(v).slice(5)} />
                  <YAxis fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => formatMoneyCompact(v, sym)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => formatMoney(Number(v), sym)} />
                  <Legend />
                  <Bar dataKey="income" name="Income" fill={palette.primary} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expense" name="Expense" fill="#EF4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {(tab === 'overall' || tab === 'cashflow') && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-4">{t('analytics:cashFlowTrend')}</h3>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data?.monthlySeries ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="month" fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => String(v).slice(5)} />
                  <YAxis fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => formatMoneyCompact(v, sym)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => formatMoney(Number(v), sym)} />
                  <Area type="monotone" dataKey="cashFlow" name="Cash Flow" stroke={palette.secondary} fill={palette.secondary} fillOpacity={0.2} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {(tab === 'overall' || tab === 'expense') && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-4">{t('analytics:expenseDonut')}</h3>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={data?.expenseByCategory ?? []} dataKey="value" nameKey="name" innerRadius={58} outerRadius={92} paddingAngle={2}>
                    {(data?.expenseByCategory ?? []).map((_: any, i: number) => (
                      <Cell key={i} fill={chartColors[i % chartColors.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => formatMoney(Number(v), sym)} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {(tab === 'income' || tab === 'overall') && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-4">{t('analytics:incomeSources')}</h3>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.incomeBySource ?? []} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" horizontal={false} />
                  <XAxis type="number" fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => formatMoneyCompact(v, sym)} />
                  <YAxis type="category" dataKey="name" width={110} fontSize={11} stroke="var(--text-muted)" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => formatMoney(Number(v), sym)} />
                  <Bar dataKey="value" fill={palette.primary} radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {(tab === 'lending' || tab === 'overall') && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-4">{t('analytics:customerOutstanding')}</h3>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.customerOutstanding ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="name" fontSize={11} stroke="var(--text-muted)" />
                  <YAxis fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => formatMoneyCompact(v, sym)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => formatMoney(Number(v), sym)} />
                  <Legend />
                  <Bar dataKey="collected" name="Collected" fill="#10B981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="outstanding" name="Outstanding" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {(tab === 'interest' || tab === 'lending' || tab === 'overall') && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-4">{t('analytics:collectionAndInterest')}</h3>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data?.monthlySeries ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="month" fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => String(v).slice(5)} />
                  <YAxis fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => formatMoneyCompact(v, sym)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => formatMoney(Number(v), sym)} />
                  <Legend />
                  <Line type="monotone" dataKey="collected" name="Collected" stroke={palette.primary} strokeWidth={2} />
                  <Line type="monotone" dataKey="interestCollected" name="Interest" stroke={palette.secondary} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {(tab === 'borrowing' || tab === 'cashflow') && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-4">{t('analytics:savingsGrowth')}</h3>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data?.monthlySeries ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="month" fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => String(v).slice(5)} />
                  <YAxis fontSize={11} stroke="var(--text-muted)" tickFormatter={(v) => formatMoneyCompact(v, sym)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => formatMoney(Number(v), sym)} />
                  <Area type="monotone" dataKey="savingsGrowth" name="Cumulative Savings" stroke={palette.primary} fill={palette.primary} fillOpacity={0.18} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {/* 3-Month Financial Forecasting */}
      {(tab === 'forecast' || tab === 'overall') && (
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">{t('analytics:forecastTitle')}</h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">{t('analytics:forecastNote')}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(data?.forecastMonths ?? []).map((fm: any) => (
              <div key={fm.month} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-2 text-xs font-num">
                <p className="text-sm font-bold text-[var(--text-primary)]">{fm.month} · <span className="font-normal text-[var(--text-muted)]">{t('analytics:estimated')}</span></p>
                <div className="flex justify-between"><span>{t('analytics:estimated')} Income</span><span className="text-[var(--color-in)]">{formatMoney(fm.estimatedIncome, sym)}</span></div>
                <div className="flex justify-between"><span>{t('analytics:estimated')} Expense</span><span className="text-[var(--color-out)]">{formatMoney(fm.estimatedExpense, sym)}</span></div>
                <div className="flex justify-between"><span>{t('analytics:scheduled')} Collections</span><span className="text-[var(--color-in)]">{formatMoney(fm.scheduledCollections, sym)}</span></div>
                <div className="flex justify-between"><span>{t('analytics:scheduled')} Payables</span><span className="text-[var(--color-out)]">{formatMoney(fm.scheduledPayables, sym)}</span></div>
                <div className="flex justify-between pt-2 border-t border-[var(--border-subtle)] font-bold text-[var(--text-primary)]">
                  <span>Expected Net</span>
                  <span>{formatMoney(fm.expectedCashFlow, sym)}</span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">{t('analytics:forecastRange')}: {formatMoneyCompact(fm.rangeLow, sym)} – {formatMoneyCompact(fm.rangeHigh, sym)}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
