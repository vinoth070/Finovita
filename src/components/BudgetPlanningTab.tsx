import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  OctagonAlert,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiConflictError, useApp } from '../contexts/AppContext.tsx';
import { EmptyState, Modal, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from './UI.tsx';
import { formatMoney, getTodayIST } from '../utils/format.ts';

interface Category {
  id: number;
  name: string;
  nameTa?: string | null;
  type: string;
  color: string;
}

interface BudgetRow {
  id: number;
  label: string;
  period: 'daily' | 'weekly' | 'monthly' | 'category';
  categoryId?: number | null;
  categoryName?: string | null;
  categoryNameTa?: string | null;
  categoryColor?: string | null;
  limitAmount: string;
  warningPercent: number;
  usedAmount: number;
  remainingAmount: number;
  percentUsed: number;
  matchedExpenseCount?: number;
  isWarning: boolean;
  isExceeded: boolean;
  alertStatus?: 'exceeded' | 'warning' | 'on_track';
  recordVersion?: number;
}

export const BudgetPlanningTab: React.FC = () => {
  const { t, i18n } = useTranslation(['finance', 'common']);
  const { apiGet, apiPost, apiPut, apiDelete, showToast, triggerRefresh, prefs, refreshKey, newIdempotencyKey } = useApp();

  const [month, setMonth] = useState<string>(() => getTodayIST().slice(0, 7));
  const [budgets, setBudgets] = useState<BudgetRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const idemRef = useRef<string>('');

  const [form, setForm] = useState({
    label: '',
    period: 'category' as 'daily' | 'weekly' | 'monthly' | 'category',
    categoryId: '',
    limitAmount: '',
    warningPercent: '80',
  });

  const load = async (targetMonth = month) => {
    setLoading(true);
    try {
      const [bdg, cat] = await Promise.all([
        apiGet<BudgetRow[]>(`/api/v1/budgets?month=${encodeURIComponent(targetMonth)}`),
        apiGet<Category[]>('/api/v1/categories'),
      ]);
      setBudgets(bdg ?? []);
      setCategories((cat ?? []).filter((c) => c.type === 'expense' || !c.type));
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(month);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, refreshKey]);

  const openCreate = (preset?: { period: 'category' | 'monthly'; category?: Category }) => {
    setEditing(null);
    idemRef.current = newIdempotencyKey('bdg');
    if (preset?.category) {
      setForm({
        label: preset.category.name,
        period: 'category',
        categoryId: String(preset.category.id),
        limitAmount: '',
        warningPercent: '80',
      });
    } else {
      setForm({
        label: '',
        period: preset?.period ?? 'category',
        categoryId: '',
        limitAmount: '',
        warningPercent: '80',
      });
    }
    setModalOpen(true);
  };

  const openEdit = (b: BudgetRow) => {
    setEditing(b);
    idemRef.current = '';
    setForm({
      label: b.label,
      period: b.period,
      categoryId: b.categoryId ? String(b.categoryId) : '',
      limitAmount: String(b.limitAmount),
      warningPercent: String(b.warningPercent ?? 80),
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const lim = Number(form.limitAmount);
    const warn = Math.min(100, Math.max(10, Number(form.warningPercent) || 80));
    if (!form.label.trim()) {
      return showToast(i18n.language === 'ta' ? 'பட்ஜெட் பெயரை உள்ளிடவும்' : 'Enter a budget name', 'error');
    }
    if (!Number.isFinite(lim) || lim <= 0) {
      return showToast(i18n.language === 'ta' ? 'சரியான வரம்புத் தொகையை உள்ளிடவும்' : 'Enter a valid limit amount greater than 0', 'error');
    }
    if (form.period === 'category' && !form.categoryId) {
      return showToast(i18n.language === 'ta' ? 'ஒரு செலவு வகையைத் தேர்ந்தெடுக்கவும்' : 'Please select an expense category', 'error');
    }

    setSaving(true);
    const payload = {
      label: form.label.trim(),
      period: form.period,
      categoryId: form.period === 'category' && form.categoryId ? Number(form.categoryId) : null,
      limitAmount: lim,
      warningPercent: warn,
    };

    try {
      if (editing) {
        await apiPut(`/api/v1/budgets/${editing.id}`, {
          ...payload,
          expectedVersion: editing.recordVersion ?? 1,
        });
        showToast(i18n.language === 'ta' ? 'பட்ஜெட் புதுப்பிக்கப்பட்டது' : 'Budget updated and verified');
      } else {
        if (!idemRef.current) idemRef.current = newIdempotencyKey('bdg');
        await apiPost('/api/v1/budgets', payload, { 'Idempotency-Key': idemRef.current });
        idemRef.current = '';
        showToast(i18n.language === 'ta' ? 'பட்ஜெட் சேமிக்கப்பட்டது' : 'Budget saved and verified');
      }
      setModalOpen(false);
      setEditing(null);
      triggerRefresh();
      await load(month);
    } catch (err: any) {
      if (err instanceof ApiConflictError) {
        showToast(err.message || 'This budget was updated elsewhere. Reloading latest values.', 'error');
        await load(month);
      } else {
        showToast(err.message, 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const archiveBudget = async (id: number) => {
    if (busyId !== null) return;
    setBusyId(id);
    try {
      await apiDelete(`/api/v1/budgets/${id}`);
      showToast(i18n.language === 'ta' ? 'பட்ஜெட் காப்பகப்படுத்தப்பட்டது' : 'Budget archived', 'info');
      triggerRefresh();
      await load(month);
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const sym = prefs.currencySymbol;

  const summary = useMemo(() => {
    const monthlyBudgets = budgets.filter((b) => b.period === 'monthly');
    const categoryBudgets = budgets.filter((b) => b.period === 'category');
    // Avoid double-counting overall monthly cap + category caps in the top KPI limit
    const basis = categoryBudgets.length > 0 ? categoryBudgets : monthlyBudgets.length > 0 ? monthlyBudgets : budgets;
    const totalLimit = basis.reduce((a, b) => a + Number(b.limitAmount), 0);
    const totalSpent = basis.reduce((a, b) => a + Number(b.usedAmount), 0);
    const exceededCount = budgets.filter((b) => b.isExceeded).length;
    const highUtilCount = budgets.filter((b) => !b.isExceeded && (b.percentUsed > 85 || b.isWarning)).length;
    const onTrackCount = budgets.length - exceededCount - highUtilCount;
    const highUtilBudgets = budgets.filter((b) => b.percentUsed > 85 || b.isExceeded);
    return {
      totalLimit,
      totalSpent,
      remaining: totalLimit - totalSpent,
      exceededCount,
      warningCount: highUtilCount,
      onTrackCount,
      highUtilBudgets,
    };
  }, [budgets]);

  const unbudgetedCategories = useMemo(() => {
    const usedIds = new Set(budgets.filter((b) => b.period === 'category' && b.categoryId).map((b) => b.categoryId!));
    const usedLabels = new Set(budgets.filter((b) => b.period === 'category').map((b) => b.label.toLowerCase()));
    return categories.filter((c) => !usedIds.has(c.id) && !usedLabels.has(c.name.toLowerCase()));
  }, [budgets, categories]);

  const alertBadge = (b: BudgetRow) => {
    const isHigh85 = !b.isExceeded && b.percentUsed > 85;
    if (b.isExceeded) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/14 text-[#DC2626] dark:text-red-400 px-2.5 py-0.5 text-[11px] font-semibold">
          <span className="w-2 h-2 rounded-full bg-[#DC2626] budget-alert-dot-danger" />
          <OctagonAlert className="w-3.5 h-3.5" />
          {t('finance:exceeded')} ({b.percentUsed.toFixed(0)}%)
        </span>
      );
    }
    if (isHigh85 || b.isWarning) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/16 text-amber-700 dark:text-amber-300 px-2.5 py-0.5 text-[11px] font-semibold">
          <span className="w-2 h-2 rounded-full bg-amber-500 budget-alert-dot-warn" />
          <AlertTriangle className="w-3.5 h-3.5" />
          {isHigh85 ? 'High Utilization >85%' : t('finance:warning')} ({b.percentUsed.toFixed(0)}%)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 px-2.5 py-0.5 text-[11px] font-semibold">
        <CheckCircle2 className="w-3.5 h-3.5" />
        {t('finance:onTrack')} ({b.percentUsed.toFixed(0)}%)
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[var(--text-primary)]">{t('finance:budgetPlannerTab')}</h2>
          <p className="text-xs text-[var(--text-muted)]">{t('finance:budgetPlannerSub')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">{t('finance:budgetMonth')}</label>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value || getTodayIST().slice(0, 7))}
              className={`${inputCls} font-num !py-2 !w-auto`}
            />
          </div>
          <button onClick={() => openCreate({ period: 'category' })} className={primaryBtnCls}>
            <Plus className="w-4 h-4" />
            {t('finance:addBudget')}
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:totalPlannedBudget')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--text-primary)]">{formatMoney(summary.totalLimit, sym)}</p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:totalBudgetSpent')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--color-out)]">{formatMoney(summary.totalSpent, sym)}</p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:totalBudgetRemaining')}</p>
          <p className={`mt-1 text-2xl font-bold font-num ${summary.remaining < 0 ? 'text-[var(--color-out)]' : 'text-[var(--color-in)]'}`}>
            {formatMoney(summary.remaining, sym)}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:budgetAlertsSummary')}</p>
          <div className="flex flex-wrap items-center gap-2 text-xs font-num font-semibold">
            <span className="inline-flex items-center gap-1 text-[#DC2626] dark:text-red-400">
              <OctagonAlert className="w-3.5 h-3.5" /> {summary.exceededCount}
            </span>
            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-3.5 h-3.5" /> {summary.warningCount}
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" /> {summary.onTrackCount}
            </span>
          </div>
        </div>
      </div>

      {/* Real-Time >85% Utilization Alert Banner */}
      {summary.highUtilBudgets.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/45 bg-gradient-to-r from-amber-500/10 via-orange-500/8 to-red-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
        >
          <div className="flex items-start sm:items-center gap-2.5 text-xs">
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1 sm:mt-0 ${summary.exceededCount > 0 ? 'bg-red-500 budget-alert-dot-danger' : 'bg-amber-500 budget-alert-dot-warn'}`} />
            <div>
              <p className="font-bold text-[var(--text-primary)]">
                {summary.exceededCount > 0
                  ? `${summary.exceededCount} limit(s) exceeded · ${summary.highUtilBudgets.length} category limit(s) above 85% utilization`
                  : `${summary.highUtilBudgets.length} category limit(s) exceeded 85% utilization`}
              </p>
              <p className="text-[var(--text-secondary)]">
                {summary.highUtilBudgets
                  .map((b) => `${b.label} (${b.percentUsed.toFixed(0)}%)`)
                  .join(' · ')}
              </p>
            </div>
          </div>
          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
            Real-time alert · {month}
          </span>
        </div>
      )}

      {/* Quick-add chips for unbudgeted expense categories */}
      {unbudgetedCategories.length > 0 && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5">
          <p className="text-xs font-semibold text-[var(--text-secondary)]">{t('finance:quickAddCategories')}</p>
          <div className="flex flex-wrap gap-2">
            {unbudgetedCategories.slice(0, 12).map((cat) => (
              <button
                key={cat.id}
                onClick={() => openCreate({ period: 'category', category: cat })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-alt)]/60 hover:border-[var(--color-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: cat.color || '#3B82F6' }} />
                <span>{i18n.language === 'ta' && cat.nameTa ? cat.nameTa : cat.name}</span>
                <Plus className="w-3 h-3 text-[var(--text-muted)]" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Budget Cards Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-36 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] animate-pulse" />
          ))}
        </div>
      ) : budgets.length === 0 ? (
        <EmptyState
          title={i18n.language === 'ta' ? 'இன்னும் பட்ஜெட் வரம்புகள் இல்லை' : 'No budget limits configured yet'}
          description={
            i18n.language === 'ta'
              ? 'உங்கள் மாதாந்திர மற்றும் வகை வாரியான செலவு வரம்புகளைச் சேர்த்து எச்சரிக்கைகளைப் பெறுங்கள்.'
              : 'Create monthly or category-level spending caps to track utilization and receive automatic alerts.'
          }
          action={
            <button onClick={() => openCreate({ period: 'category' })} className={primaryBtnCls}>
              <Plus className="w-4 h-4" />
              {t('finance:addBudget')}
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {budgets.map((b, idx) => {
            const isHigh85 = !b.isExceeded && b.percentUsed > 85;
            const glowClass = b.isExceeded
              ? 'budget-bar-track-glow-danger'
              : isHigh85 || b.isWarning
                ? 'budget-bar-track-glow-warn'
                : 'budget-bar-track-glow-ok';
            const displayCat = i18n.language === 'ta' && b.categoryNameTa ? b.categoryNameTa : b.categoryName;
            return (
              <div
                key={`${b.id}-${month}`}
                className={`rounded-xl border bg-[var(--bg-surface)] p-5 space-y-3 transition-all duration-300 ${
                  b.isExceeded
                    ? 'border-[#DC2626]/55 shadow-[0_0_24px_-12px_rgba(220,38,38,0.65)]'
                    : isHigh85 || b.isWarning
                      ? 'border-amber-500/55 shadow-[0_0_22px_-12px_rgba(245,158,11,0.65)]'
                      : 'border-[var(--border-subtle)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: b.categoryColor || '#3B82F6' }}
                      />
                      <p className="text-sm font-bold text-[var(--text-primary)] truncate">{b.label}</p>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] capitalize">
                      {b.period === 'category' && displayCat ? `${t('common:category')}: ${displayCat}` : t(`finance:${b.period}`, b.period)}
                      {typeof b.matchedExpenseCount === 'number' ? ` · ${b.matchedExpenseCount} ${t('finance:matchedExpenses')}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => openEdit(b)}
                      className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      title={t('finance:editBudget')}
                      aria-label={t('finance:editBudget')}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      disabled={busyId === b.id}
                      onClick={() => void archiveBudget(b.id)}
                      className="p-1.5 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer disabled:opacity-50"
                      title={t('common:delete')}
                      aria-label={t('common:delete')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  {alertBadge(b)}
                  <span className="text-[11px] font-num text-[var(--text-muted)]">
                    Alert ≥ {b.warningPercent}%
                  </span>
                </div>

                <div className="h-3 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden p-[1px]">
                  <div
                    className={`h-full rounded-full budget-bar-fill transition-[width] duration-700 ${glowClass}`}
                    style={{
                      width: `${Math.min(100, Math.max(0, b.percentUsed))}%`,
                      animationDelay: `${Math.min(idx * 70, 420)}ms`,
                    }}
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1 text-xs font-num">
                  <div>
                    <p className="text-[var(--text-muted)]">{t('finance:used')}</p>
                    <p className="font-semibold text-[var(--text-primary)]">{formatMoney(b.usedAmount, sym)}</p>
                  </div>
                  <div>
                    <p className="text-[var(--text-muted)]">{t('finance:budgetLimit')}</p>
                    <p className="font-semibold text-[var(--text-primary)]">{formatMoney(b.limitAmount, sym)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[var(--text-muted)]">{t('finance:remaining')}</p>
                    <p className={`font-semibold ${b.remainingAmount < 0 ? 'text-[var(--color-out)]' : 'text-[var(--color-in)]'}`}>
                      {formatMoney(b.remainingAmount, sym)}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Budget Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          if (!saving) {
            setModalOpen(false);
            setEditing(null);
          }
        }}
        title={editing ? t('finance:editBudget') : t('finance:addBudget')}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className={labelCls}>{t('finance:period')}</label>
            <select
              value={form.period}
              onChange={(e) => {
                const nextPeriod = e.target.value as 'daily' | 'weekly' | 'monthly' | 'category';
                setForm((f) => ({
                  ...f,
                  period: nextPeriod,
                  categoryId: nextPeriod === 'category' ? f.categoryId : '',
                }));
              }}
              className={inputCls}
            >
              <option value="category">{t('common:category')}</option>
              <option value="monthly">{t('finance:monthly')}</option>
              <option value="weekly">{t('finance:weekly')}</option>
              <option value="daily">{t('finance:daily')}</option>
            </select>
          </div>

          {form.period === 'category' && (
            <div>
              <label className={labelCls}>{t('finance:selectCategory')}</label>
              <select
                required
                value={form.categoryId}
                onChange={(e) => {
                  const cat = categories.find((c) => String(c.id) === e.target.value);
                  setForm((f) => ({
                    ...f,
                    categoryId: e.target.value,
                    label: !editing && (!f.label.trim() || categories.some((c) => c.name === f.label)) && cat ? cat.name : f.label,
                  }));
                }}
                className={inputCls}
              >
                <option value="">Select category...</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {i18n.language === 'ta' && c.nameTa ? c.nameTa : c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className={labelCls}>{t('finance:budgetLabel')}</label>
            <input
              required
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              className={inputCls}
              placeholder="e.g. Food & Dining, Monthly Total"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>{t('finance:budgetLimit')} ({sym})</label>
              <input
                required
                type="number"
                min="1"
                step="0.01"
                value={form.limitAmount}
                onChange={(e) => setForm({ ...form, limitAmount: e.target.value })}
                className={`${inputCls} font-num`}
              />
            </div>
            <div>
              <label className={labelCls}>{t('finance:warningThreshold')}</label>
              <input
                required
                type="number"
                min="10"
                max="100"
                step="1"
                value={form.warningPercent}
                onChange={(e) => setForm({ ...form, warningPercent: e.target.value })}
                className={`${inputCls} font-num`}
              />
            </div>
          </div>

          <div className="space-y-1">
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              value={Math.min(100, Math.max(10, Number(form.warningPercent) || 80))}
              onChange={(e) => setForm({ ...form, warningPercent: e.target.value })}
              className="w-full accent-[var(--color-primary)] cursor-pointer"
            />
            <p className="text-[11px] text-[var(--text-muted)]">
              Warning indicator appears at {form.warningPercent}% spent; exceeded alert triggers above 100%.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalOpen(false);
                setEditing(null);
              }}
              className={secondaryBtnCls}
            >
              {t('common:cancel')}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>
              {saving ? t('common:loading') : t('common:save')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
