import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Download, CheckCircle2, AlertTriangle, Receipt, TrendingUp, Briefcase, History, Pencil, PiggyBank } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiConflictError, useApp } from '../contexts/AppContext.tsx';
import { EmptyState, Modal, PageHeader, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from '../components/UI.tsx';
import { RecordHistoryModal } from '../components/RecordHistoryModal.tsx';
import { ConflictResolutionModal } from '../components/ConflictResolutionModal.tsx';
import { BudgetPlanningTab } from '../components/BudgetPlanningTab.tsx';
import { useDraftAutosave } from '../hooks/useDraftAutosave.ts';
import { downloadCSV, formatDisplayDate, formatMoney, getTodayIST } from '../utils/format.ts';

interface Category { id: number; name: string; nameTa?: string | null; type: string; color: string; }
interface FinAcct { id: number; name: string; currentBalance: string; }
interface Budget { id: number; label: string; period: string; limitAmount: string; warningPercent?: number; categoryId?: number | null; categoryName?: string | null; usedAmount: number; remainingAmount: number; percentUsed: number; isWarning: boolean; isExceeded: boolean; }
interface Expense { id: number; title: string; categoryName: string; categoryId?: number | null; accountId?: number | null; amount: string; expenseDate: string; expenseTime?: string | null; paymentMethod: string; description?: string | null; notes?: string | null; receiptDataUrl?: string | null; recordVersion?: number; }
interface IncomeRec { id: number; recordKind: 'income' | 'revenue'; source: string; amount: string; incomeDate: string; paymentMethod: string; status: 'received' | 'expected'; accountId?: number | null; description?: string | null; recordVersion?: number; }
interface SalaryRec { id: number; employeeName: string; salaryAmount: string; bonus: string; deduction: string; netSalary: string; salaryPeriod: string; paymentDate: string; paymentMethod: string; status: 'paid' | 'pending'; accountId?: number | null; notes?: string | null; recordVersion?: number; }

export const ExpensesPage: React.FC = () => {
  const { t, i18n } = useTranslation(['finance', 'common']);
  const { apiGet, apiPost, apiPut, apiDelete, showToast, triggerRefresh, prefs, pageParams, refreshKey, newIdempotencyKey, navigate } = useApp();
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<FinAcct[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [filterCat, setFilterCat] = useState('all');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ id: number; title: string } | null>(null);
  const [conflictState, setConflictState] = useState<{ open: boolean; latest: any; local: any }>({ open: false, latest: null, local: null });
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const expenseIdemRef = useRef<string>('');

  const defaultForm = {
    title: '',
    amount: '',
    categoryName: 'Food',
    categoryId: '' as string,
    accountId: '' as string,
    expenseDate: getTodayIST(),
    paymentMethod: 'upi',
    description: '',
    notes: '',
    receiptName: '',
    receiptDataUrl: '',
    reason: '',
  };
  const [form, setForm] = useState(defaultForm);
  const [newCat, setNewCat] = useState({ name: '', nameTa: '', color: '#3B82F6' });
  const [newBudget, setNewBudget] = useState({ label: '', period: 'monthly', limitAmount: '', warningPercent: '80', categoryId: '' });

  // Local temporary draft recovery (never treated as primary database)
  const draft = useDraftAutosave('expense_new', form, modalOpen && !editingExpense);

  const load = async () => {
    try {
      const [exp, cat, bdg, accts] = await Promise.all([
        apiGet<Expense[]>('/api/v1/expenses'),
        apiGet<Category[]>('/api/v1/categories'),
        apiGet<Budget[]>('/api/v1/budgets'),
        apiGet<FinAcct[]>('/api/v1/accounts').catch(() => [] as FinAcct[]),
      ]);
      setExpenses(exp ?? []);
      setCategories(cat ?? []);
      setBudgets(bdg ?? []);
      setAccounts(accts ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  useEffect(() => {
    if (pageParams?.openNew) setModalOpen(true);
  }, [pageParams?.openNew]);

  const handleReceipt = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_200_000) {
      showToast('Receipt image must be under 1.2MB', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((f) => ({ ...f, receiptName: file.name, receiptDataUrl: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  };

  const openEdit = (ex: Expense) => {
    setEditingExpense(ex);
    setForm({
      title: ex.title,
      amount: String(ex.amount),
      categoryName: ex.categoryName,
      categoryId: ex.categoryId ? String(ex.categoryId) : '',
      accountId: ex.accountId ? String(ex.accountId) : '',
      expenseDate: ex.expenseDate,
      paymentMethod: ex.paymentMethod,
      description: ex.description || '',
      notes: ex.notes || '',
      receiptName: '',
      receiptDataUrl: '',
      reason: '',
    });
    setModalOpen(true);
  };

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const amt = Number(form.amount);
    if (!form.title.trim() || !Number.isFinite(amt) || amt <= 0) return showToast('Enter a valid title and amount', 'error');
    const matchedCategory = categories.find(
      (c) => (form.categoryId && String(c.id) === form.categoryId) || c.name.toLowerCase() === form.categoryName.toLowerCase()
    );
    setSaving(true);
    const payload = {
      title: form.title.trim(),
      amount: amt,
      categoryName: matchedCategory?.name || form.categoryName,
      categoryId: form.categoryId ? Number(form.categoryId) : matchedCategory?.id ?? null,
      accountId: form.accountId ? Number(form.accountId) : null,
      expenseDate: form.expenseDate,
      paymentMethod: form.paymentMethod,
      description: form.description || null,
      notes: form.notes || null,
      receiptName: form.receiptName || null,
      receiptDataUrl: form.receiptDataUrl || null,
      reason: form.reason.trim() || undefined,
    };
    try {
      if (editingExpense) {
        await apiPut(`/api/v1/expenses/${editingExpense.id}`, {
          ...payload,
          expectedVersion: editingExpense.recordVersion ?? 1,
        });
        showToast(i18n.language === 'ta' ? 'செலவு பதிப்பு சேமிக்கப்பட்டது' : 'Expense updated — version saved to history');
      } else {
        if (!expenseIdemRef.current) expenseIdemRef.current = newIdempotencyKey('exp');
        await apiPost('/api/v1/expenses', payload, { 'Idempotency-Key': expenseIdemRef.current });
        expenseIdemRef.current = '';
        draft.clearDraft();
        showToast(i18n.language === 'ta' ? 'செலவு சேமிக்கப்பட்டது' : 'Expense saved and verified');
      }
      setModalOpen(false);
      setEditingExpense(null);
      setForm(defaultForm);
      triggerRefresh();
      await load();
    } catch (err: any) {
      if (err instanceof ApiConflictError) {
        setConflictState({ open: true, latest: err.latestRecord, local: payload });
      } else {
        showToast(err.message, 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const submitCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !newCat.name.trim()) return;
    setSaving(true);
    try {
      await apiPost(
        '/api/v1/categories',
        { name: newCat.name.trim(), nameTa: newCat.nameTa.trim() || null, type: 'expense', color: newCat.color },
        { 'Idempotency-Key': newIdempotencyKey('cat') }
      );
      setCatModalOpen(false);
      setNewCat({ name: '', nameTa: '', color: '#3B82F6' });
      showToast(i18n.language === 'ta' ? 'வகை சேர்க்கப்பட்டது' : 'Category saved');
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const submitBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const lim = Number(newBudget.limitAmount);
    if (!newBudget.label.trim() || !Number.isFinite(lim) || lim <= 0) {
      return showToast('Enter a valid budget name and limit amount', 'error');
    }
    if (newBudget.period === 'category' && !newBudget.categoryId) {
      return showToast('Please select a category for a category budget', 'error');
    }
    setSaving(true);
    try {
      await apiPost(
        '/api/v1/budgets',
        {
          label: newBudget.label.trim(),
          period: newBudget.period,
          limitAmount: lim,
          warningPercent: Math.min(100, Math.max(10, Number(newBudget.warningPercent) || 80)),
          categoryId: newBudget.period === 'category' && newBudget.categoryId ? Number(newBudget.categoryId) : null,
        },
        { 'Idempotency-Key': newIdempotencyKey('bdg') }
      );
      setBudgetModalOpen(false);
      setNewBudget({ label: '', period: 'monthly', limitAmount: '', warningPercent: '80', categoryId: '' });
      showToast(i18n.language === 'ta' ? 'பட்ஜெட் சேமிக்கப்பட்டது' : 'Budget saved and verified');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const archiveExpense = async (id: number) => {
    try {
      await apiDelete(`/api/v1/expenses/${id}`);
      showToast(i18n.language === 'ta' ? 'செலவு காப்பகப்படுத்தப்பட்டது' : 'Expense archived', 'info');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const archiveBudget = async (id: number) => {
    try {
      await apiDelete(`/api/v1/budgets/${id}`);
      showToast(i18n.language === 'ta' ? 'பட்ஜெட் காப்பகப்படுத்தப்பட்டது' : 'Budget archived', 'info');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const filtered = expenses.filter((x) => {
    if (filterCat !== 'all' && x.categoryName !== filterCat) return false;
    if (search.trim() && !`${x.title} ${x.categoryName} ${x.expenseDate}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const total = filtered.reduce((a, b) => a + Number(b.amount), 0);
  const highest = filtered.reduce((m, b) => Math.max(m, Number(b.amount)), 0);
  const avg = filtered.length ? total / filtered.length : 0;
  const sym = prefs.currencySymbol;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('finance:expensesTitle')}
        subtitle={`${formatMoney(total, sym)} · ${filtered.length} ${t('common:nav.expenses').toLowerCase()}`}
        actions={
          <>
            <button onClick={() => setCatModalOpen(true)} className={secondaryBtnCls}>{t('finance:newCategory')}</button>
            <button onClick={() => navigate('finance', { tab: 'budgets' })} className={secondaryBtnCls}>
              <PiggyBank className="w-4 h-4" />
              {t('finance:openBudgetPlanner')}
            </button>
            <button
              onClick={() => downloadCSV(`finovita-expenses-${getTodayIST()}.csv`, ['Date', 'Title', 'Category', 'Amount', 'Method', 'Version', 'Notes'], filtered.map((e) => [e.expenseDate, e.title, e.categoryName, e.amount, e.paymentMethod, `v${e.recordVersion ?? 1}`, e.notes]))}
              className={secondaryBtnCls}
            >
              <Download className="w-4 h-4" />
              {t('common:exportCsv')}
            </button>
            <button onClick={() => { expenseIdemRef.current = newIdempotencyKey('exp'); setEditingExpense(null); setForm(defaultForm); setModalOpen(true); }} className={primaryBtnCls}>
              <Plus className="w-4 h-4" />
              {t('finance:addExpense')}
            </button>
          </>
        }
      />

      {/* Expense Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs text-[var(--text-muted)]">{t('dashboard:totalExpenses')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--color-out)]">{formatMoney(total, sym)}</p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:highestExpense')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--text-primary)]">{formatMoney(highest, sym)}</p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:averageExpense')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--text-primary)]">{formatMoney(avg, sym)}</p>
        </div>
      </div>

      {/* Budgets Section */}
      {budgets.length > 0 && (
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('finance:budgetsTitle')}</h2>
            <button
              onClick={() => navigate('finance', { tab: 'budgets' })}
              className="text-xs font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
            >
              {t('finance:openBudgetPlanner')} →
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {budgets.map((b) => (
              <div key={b.id} className="rounded-lg border border-[var(--border-subtle)] p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">{b.label}</p>
                    <p className="text-xs text-[var(--text-muted)] capitalize">{b.period}</p>
                  </div>
                  <button onClick={() => void archiveBudget(b.id)} className="text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer p-1">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="h-2.5 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden p-[1px]">
                  <div
                    className={`h-full rounded-full budget-bar-fill transition-[width] duration-700 ${
                      b.isExceeded
                        ? 'budget-bar-track-glow-danger'
                        : b.percentUsed > 85 || b.isWarning
                          ? 'budget-bar-track-glow-warn'
                          : 'budget-bar-track-glow-ok'
                    }`}
                    style={{
                      width: `${Math.min(100, Math.max(0, b.percentUsed))}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs font-num">
                  <span className="text-[var(--text-secondary)]">{t('finance:used')}: {formatMoney(b.usedAmount, sym)}</span>
                  <span className="text-[var(--text-muted)]">{formatMoney(b.limitAmount, sym)}</span>
                </div>
                {(b.isExceeded || b.percentUsed > 85 || b.isWarning) && (
                  <p className={`text-xs font-medium flex items-center gap-1.5 ${b.isExceeded ? 'text-[var(--color-out)]' : 'text-amber-600 dark:text-amber-400'}`}>
                    <span className={`w-2 h-2 rounded-full ${b.isExceeded ? 'bg-red-500 budget-alert-dot-danger' : 'bg-amber-500 budget-alert-dot-warn'}`} />
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {b.isExceeded ? t('finance:exceeded') : b.percentUsed > 85 ? 'High utilization >85%' : t('finance:warning')} ({b.percentUsed.toFixed(0)}%)
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('common:search') + '...'} className={`${inputCls} sm:max-w-xs`} />
        <select value={filterCat} onChange={(e) => setFilterCat(e.target.value)} className={`${inputCls} sm:max-w-[200px]`}>
          <option value="all">{t('common:all')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.name}>{i18n.language === 'ta' && c.nameTa ? c.nameTa : c.name}</option>
          ))}
        </select>
      </div>

      {/* Expense List */}
      {filtered.length === 0 ? (
        <EmptyState title={t('common:noRecords')} action={<button onClick={() => setModalOpen(true)} className={primaryBtnCls}>{t('finance:addExpense')}</button>} />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)] text-left">
                  <th className="py-3 px-4 font-medium">{t('common:date')}</th>
                  <th className="py-3 px-4 font-medium">{t('finance:expenseTitle')}</th>
                  <th className="py-3 px-4 font-medium">{t('common:category')}</th>
                  <th className="py-3 px-4 font-medium">{t('common:paymentMethod')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('common:amount')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('common:actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filtered.map((e) => (
                  <tr key={e.id} className="hover:bg-[var(--bg-surface-alt)]/40">
                    <td className="py-3 px-4 font-num text-xs text-[var(--text-secondary)] whitespace-nowrap">{formatDisplayDate(e.expenseDate, prefs.dateFormat, i18n.language)}</td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-[var(--text-primary)]">{e.title}</p>
                      {e.description && <p className="text-xs text-[var(--text-muted)] truncate max-w-xs">{e.description}</p>}
                    </td>
                    <td className="py-3 px-4 text-xs text-[var(--text-secondary)]">{e.categoryName}</td>
                    <td className="py-3 px-4 text-xs text-[var(--text-secondary)]">{t(`common:methods.${e.paymentMethod}`)}</td>
                    <td className="py-3 px-4 font-num font-semibold text-right text-[var(--color-out)] whitespace-nowrap">{formatMoney(e.amount, sym)}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        onClick={() => setHistoryTarget({ id: e.id, title: `History: ${e.title}` })}
                        className="p-2 text-[var(--text-muted)] hover:text-[var(--color-primary)] cursor-pointer"
                        title="View History"
                      >
                        <History className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => openEdit(e)}
                        className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        title="Edit (version tracked)"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button onClick={() => void archiveExpense(e.id)} className="p-2 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer" aria-label={t('common:delete')}>
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Expense Modal */}
      <Modal open={modalOpen} onClose={() => { setModalOpen(false); setEditingExpense(null); }} title={editingExpense ? `Edit Expense (v${editingExpense.recordVersion ?? 1})` : t('finance:addExpense')}>
        <form onSubmit={submitExpense} className="space-y-4">
          {!editingExpense && draft.hasSavedDraft && (
            <div className="rounded-lg border border-[var(--color-primary)]/30 bg-[var(--color-primary-soft)] px-3 py-2 flex items-center justify-between text-xs">
              <span className="text-[var(--text-primary)]">Unconfirmed local draft detected.</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => { const d = draft.readDraft(); if (d) setForm(d); }} className="font-semibold text-[var(--color-primary)] hover:underline cursor-pointer">Restore</button>
                <button type="button" onClick={() => draft.clearDraft()} className="text-[var(--text-muted)] hover:underline cursor-pointer">Discard</button>
              </div>
            </div>
          )}
          <div>
            <label className={labelCls}>{t('finance:expenseTitle')}</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputCls} placeholder="e.g. Groceries, Electricity Bill" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('common:amount')} ({sym})</label>
              <input required type="number" step="0.01" min="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('common:date')}</label>
              <input required type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('common:category')}</label>
              <select
                value={form.categoryName}
                onChange={(e) => {
                  const found = categories.find((c) => c.name === e.target.value);
                  setForm({ ...form, categoryName: e.target.value, categoryId: found ? String(found.id) : '' });
                }}
                className={inputCls}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>{i18n.language === 'ta' && c.nameTa ? c.nameTa : c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('common:paymentMethod')}</label>
              <select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })} className={inputCls}>
                {['upi', 'cash', 'bank_transfer', 'card', 'cheque', 'other'].map((m) => (
                  <option key={m} value={m}>{t(`common:methods.${m}`)}</option>
                ))}
              </select>
            </div>
          </div>
          {accounts.length > 0 && (
            <div>
              <label className={labelCls}>Account (optional)</label>
              <select value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} className={inputCls}>
                <option value="">Not linked to a specific account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({formatMoney(a.currentBalance, sym)})</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls}>{t('common:description')}</label>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputCls} />
          </div>
          {editingExpense && (
            <div>
              <label className={labelCls}>Reason for Edit (recorded in audit history)</label>
              <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={inputCls} placeholder="e.g. Corrected receipt total" />
            </div>
          )}
          {!editingExpense && (
            <div>
              <label className={labelCls}>{t('finance:receipt')}</label>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleReceipt} className="text-xs text-[var(--text-secondary)]" />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => { setModalOpen(false); setEditingExpense(null); }} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? t('common:loading') : t('common:save')}</button>
          </div>
        </form>
      </Modal>

      <RecordHistoryModal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        entityType="expense"
        entityId={historyTarget?.id ?? null}
        title={historyTarget?.title}
      />

      <ConflictResolutionModal
        open={conflictState.open}
        onClose={() => setConflictState({ open: false, latest: null, local: null })}
        localChanges={conflictState.local}
        serverRecord={conflictState.latest}
        onReloadLatest={() => {
          if (conflictState.latest) openEdit(conflictState.latest);
          setConflictState({ open: false, latest: null, local: null });
          void load();
        }}
      />

      {/* Custom Category Modal */}
      <Modal open={catModalOpen} onClose={() => setCatModalOpen(false)} title={t('finance:newCategory')} maxWidth="max-w-md">
        <form onSubmit={submitCategory} className="space-y-4">
          <div>
            <label className={labelCls}>{t('finance:categoryName')} (EN)</label>
            <input required value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>{t('finance:categoryName')} (தமிழ்)</label>
            <input value={newCat.nameTa} onChange={(e) => setNewCat({ ...newCat, nameTa: e.target.value })} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCatModalOpen(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? t('common:loading') : t('common:save')}</button>
          </div>
        </form>
      </Modal>

      {/* Add Budget Modal */}
      <Modal open={budgetModalOpen} onClose={() => setBudgetModalOpen(false)} title={t('finance:addBudget')} maxWidth="max-w-md">
        <form onSubmit={submitBudget} className="space-y-4">
          <div>
            <label className={labelCls}>{t('finance:period')}</label>
            <select value={newBudget.period} onChange={(e) => setNewBudget({ ...newBudget, period: e.target.value, categoryId: e.target.value === 'category' ? newBudget.categoryId : '' })} className={inputCls}>
              <option value="category">{t('common:category')}</option>
              <option value="monthly">{t('finance:monthly')}</option>
              <option value="weekly">{t('finance:weekly')}</option>
              <option value="daily">{t('finance:daily')}</option>
            </select>
          </div>
          {newBudget.period === 'category' && (
            <div>
              <label className={labelCls}>{t('finance:selectCategory')}</label>
              <select
                required
                value={newBudget.categoryId}
                onChange={(e) => {
                  const found = categories.find((c) => String(c.id) === e.target.value);
                  setNewBudget((nb) => ({ ...nb, categoryId: e.target.value, label: !nb.label.trim() && found ? found.name : nb.label }));
                }}
                className={inputCls}
              >
                <option value="">Select category...</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{i18n.language === 'ta' && c.nameTa ? c.nameTa : c.name}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls}>{t('finance:budgetLabel')}</label>
            <input required value={newBudget.label} onChange={(e) => setNewBudget({ ...newBudget, label: e.target.value })} className={inputCls} placeholder="e.g. Monthly Household" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>{t('finance:budgetLimit')}</label>
              <input required type="number" min="1" step="0.01" value={newBudget.limitAmount} onChange={(e) => setNewBudget({ ...newBudget, limitAmount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('finance:warningThreshold')}</label>
              <input required type="number" min="10" max="100" step="1" value={newBudget.warningPercent} onChange={(e) => setNewBudget({ ...newBudget, warningPercent: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBudgetModalOpen(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? t('common:loading') : t('common:save')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const IncomePage: React.FC = () => {
  const { t, i18n } = useTranslation(['finance', 'common']);
  const { apiGet, apiPost, apiPut, apiDelete, showToast, triggerRefresh, prefs, pageParams, refreshKey, newIdempotencyKey } = useApp();
  const [rows, setRows] = useState<IncomeRec[]>([]);
  const [accounts, setAccounts] = useState<FinAcct[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<IncomeRec | null>(null);
  const [saving, setSaving] = useState(false);
  const idemRef = useRef<string>('');
  const defaultForm = {
    recordKind: 'income' as 'income' | 'revenue',
    source: 'Business Revenue',
    amount: '',
    incomeDate: getTodayIST(),
    paymentMethod: 'bank_transfer',
    status: 'received' as 'received' | 'expected',
    accountId: '',
    description: '',
  };
  const [form, setForm] = useState(defaultForm);

  const load = async () => {
    try {
      const [data, accts] = await Promise.all([
        apiGet<IncomeRec[]>('/api/v1/income'),
        apiGet<FinAcct[]>('/api/v1/accounts').catch(() => [] as FinAcct[]),
      ]);
      setRows(data ?? []);
      setAccounts(accts ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);
  useEffect(() => {
    if (pageParams?.openNew) {
      idemRef.current = newIdempotencyKey('inc');
      setEditing(null);
      setForm(defaultForm);
      setModalOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageParams?.openNew]);

  const openEdit = (r: IncomeRec) => {
    setEditing(r);
    setForm({
      recordKind: r.recordKind,
      source: r.source,
      amount: String(r.amount),
      incomeDate: r.incomeDate,
      paymentMethod: r.paymentMethod,
      status: r.status,
      accountId: r.accountId ? String(r.accountId) : '',
      description: r.description || '',
    });
    setModalOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const amt = Number(form.amount);
    if (!form.source.trim() || !Number.isFinite(amt) || amt <= 0) return showToast('Enter valid source and amount', 'error');
    setSaving(true);
    const payload = {
      recordKind: form.recordKind,
      source: form.source.trim(),
      amount: amt,
      incomeDate: form.incomeDate,
      paymentMethod: form.paymentMethod,
      status: form.status,
      accountId: form.accountId ? Number(form.accountId) : null,
      description: form.description || null,
    };
    try {
      if (editing) {
        await apiPut(`/api/v1/income/${editing.id}`, { ...payload, expectedVersion: editing.recordVersion ?? 1 });
        showToast(i18n.language === 'ta' ? 'வருமானம் புதுப்பிக்கப்பட்டது' : 'Income updated and verified');
      } else {
        if (!idemRef.current) idemRef.current = newIdempotencyKey('inc');
        await apiPost('/api/v1/income', payload, { 'Idempotency-Key': idemRef.current });
        idemRef.current = '';
        showToast(i18n.language === 'ta' ? 'வருமானம் சேமிக்கப்பட்டது' : 'Income recorded and verified');
      }
      setModalOpen(false);
      setEditing(null);
      setForm(defaultForm);
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const archiveIncome = async (id: number) => {
    try {
      await apiDelete(`/api/v1/income/${id}`);
      showToast(i18n.language === 'ta' ? 'வருமானம் காப்பகப்படுத்தப்பட்டது' : 'Income archived', 'info');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const receivedTotal = rows.filter((r) => r.status === 'received').reduce((a, b) => a + Number(b.amount), 0);
  const expectedTotal = rows.filter((r) => r.status === 'expected').reduce((a, b) => a + Number(b.amount), 0);
  const sym = prefs.currencySymbol;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('finance:incomeTitle')}
        actions={
          <button onClick={() => { idemRef.current = newIdempotencyKey('inc'); setEditing(null); setForm(defaultForm); setModalOpen(true); }} className={primaryBtnCls}>
            <Plus className="w-4 h-4" />
            {t('finance:addIncome')}
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:receivedTotal')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--color-in)]">{formatMoney(receivedTotal, sym)}</p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:expectedTotal')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--text-primary)]">{formatMoney(expectedTotal, sym)}</p>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState title={t('common:noRecords')} action={<button onClick={() => { idemRef.current = newIdempotencyKey('inc'); setEditing(null); setForm(defaultForm); setModalOpen(true); }} className={primaryBtnCls}>{t('finance:addIncome')}</button>} />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)] text-left">
                <th className="py-3 px-4 font-medium">{t('common:date')}</th>
                <th className="py-3 px-4 font-medium">{t('finance:source')}</th>
                <th className="py-3 px-4 font-medium">{t('finance:recordKind')}</th>
                <th className="py-3 px-4 font-medium">{t('common:status')}</th>
                <th className="py-3 px-4 font-medium text-right">{t('common:amount')}</th>
                <th className="py-3 px-4 text-right"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-[var(--bg-surface-alt)]/40">
                  <td className="py-3 px-4 font-num text-xs text-[var(--text-secondary)] whitespace-nowrap">{formatDisplayDate(r.incomeDate, prefs.dateFormat, i18n.language)}</td>
                  <td className="py-3 px-4 font-medium text-[var(--text-primary)]">{r.source}</td>
                  <td className="py-3 px-4 text-xs text-[var(--text-secondary)]">{t(`finance:${r.recordKind}`)}</td>
                  <td className="py-3 px-4 text-xs text-[var(--text-secondary)]">{t(`finance:${r.status}`)}</td>
                  <td className="py-3 px-4 font-num font-semibold text-right text-[var(--color-in)]">{formatMoney(r.amount, sym)}</td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <button onClick={() => openEdit(r)} className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer" title="Edit">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button onClick={() => void archiveIncome(r.id)} className="p-2 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer" title="Archive">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => { if (!saving) { setModalOpen(false); setEditing(null); } }} title={editing ? `Edit Income (v${editing.recordVersion ?? 1})` : t('finance:addIncome')}>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('finance:recordKind')}</label>
              <select value={form.recordKind} onChange={(e) => setForm({ ...form, recordKind: e.target.value as 'income' | 'revenue' })} className={inputCls}>
                <option value="income">{t('finance:income')}</option>
                <option value="revenue">{t('finance:revenue')}</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('common:status')}</label>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'received' | 'expected' })} className={inputCls}>
                <option value="received">{t('finance:received')}</option>
                <option value="expected">{t('finance:expected')}</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>{t('finance:source')}</label>
            <input required value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} className={inputCls} list="income-sources" />
            <datalist id="income-sources">
              <option value="Business Revenue" />
              <option value="Freelancing" />
              <option value="Salary Income" />
              <option value="Service Income" />
              <option value="Other Earnings" />
            </datalist>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('common:amount')} ({sym})</label>
              <input required type="number" step="0.01" min="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('common:date')}</label>
              <input required type="date" value={form.incomeDate} onChange={(e) => setForm({ ...form, incomeDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          {accounts.length > 0 && (
            <div>
              <label className={labelCls}>Account (optional)</label>
              <select value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} className={inputCls}>
                <option value="">Not linked to a specific account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({formatMoney(a.currentBalance, sym)})</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls}>{t('common:description')}</label>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => { setModalOpen(false); setEditing(null); }} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? t('common:loading') : t('common:save')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const SalaryPage: React.FC = () => {
  const { t, i18n } = useTranslation(['finance', 'common']);
  const { apiGet, apiPost, apiPut, apiDelete, showToast, triggerRefresh, prefs, pageParams, refreshKey, newIdempotencyKey } = useApp();
  const [rows, setRows] = useState<SalaryRec[]>([]);
  const [accounts, setAccounts] = useState<FinAcct[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const idemRef = useRef<string>('');
  const [form, setForm] = useState({
    employeeName: '',
    salaryAmount: '',
    bonus: '0',
    deduction: '0',
    salaryPeriod: getTodayIST().slice(0, 7),
    paymentDate: getTodayIST(),
    paymentMethod: 'bank_transfer',
    status: 'paid' as 'paid' | 'pending',
    accountId: '',
    notes: '',
  });

  const load = async () => {
    try {
      const [data, accts] = await Promise.all([
        apiGet<SalaryRec[]>('/api/v1/salary'),
        apiGet<FinAcct[]>('/api/v1/accounts').catch(() => [] as FinAcct[]),
      ]);
      setRows(data ?? []);
      setAccounts(accts ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);
  useEffect(() => {
    if (pageParams?.openNew) {
      idemRef.current = newIdempotencyKey('sal');
      setModalOpen(true);
    }
  }, [pageParams?.openNew, newIdempotencyKey]);

  const netPreview = Math.max(0, (Number(form.salaryAmount) || 0) + (Number(form.bonus) || 0) - (Number(form.deduction) || 0));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    if (!idemRef.current) idemRef.current = newIdempotencyKey('sal');
    try {
      await apiPost(
        '/api/v1/salary',
        {
          employeeName: form.employeeName.trim(),
          salaryAmount: Number(form.salaryAmount),
          bonus: Number(form.bonus) || 0,
          deduction: Number(form.deduction) || 0,
          salaryPeriod: form.salaryPeriod,
          paymentDate: form.paymentDate,
          paymentMethod: form.paymentMethod,
          status: form.status,
          accountId: form.accountId ? Number(form.accountId) : null,
          notes: form.notes || null,
        },
        { 'Idempotency-Key': idemRef.current }
      );
      idemRef.current = '';
      setModalOpen(false);
      setForm({ employeeName: '', salaryAmount: '', bonus: '0', deduction: '0', salaryPeriod: getTodayIST().slice(0, 7), paymentDate: getTodayIST(), paymentMethod: 'bank_transfer', status: 'paid', accountId: '', notes: '' });
      showToast(i18n.language === 'ta' ? 'சம்பளப் பதிவு சேமிக்கப்பட்டது' : 'Salary recorded and verified');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const markPaid = async (id: number) => {
    try {
      await apiPut(`/api/v1/salary/${id}/mark-paid`);
      showToast(i18n.language === 'ta' ? 'சம்பளம் செலுத்தியதாகக் குறிக்கப்பட்டது' : 'Salary marked as paid');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const archiveSalary = async (id: number) => {
    try {
      await apiDelete(`/api/v1/salary/${id}`);
      showToast(i18n.language === 'ta' ? 'சம்பளப் பதிவு காப்பகப்படுத்தப்பட்டது' : 'Salary record archived', 'info');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const paidTotal = rows.filter((r) => r.status === 'paid').reduce((a, b) => a + Number(b.netSalary), 0);
  const pendingTotal = rows.filter((r) => r.status === 'pending').reduce((a, b) => a + Number(b.netSalary), 0);
  const sym = prefs.currencySymbol;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('finance:salaryTitle')}
        actions={
          <button onClick={() => { idemRef.current = newIdempotencyKey('sal'); setModalOpen(true); }} className={primaryBtnCls}>
            <Plus className="w-4 h-4" />
            {t('finance:addSalary')}
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:totalSalaryPaid')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--text-primary)]">{formatMoney(paidTotal, sym)}</p>
        </div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <p className="text-xs text-[var(--text-muted)]">{t('finance:totalSalaryPending')}</p>
          <p className="mt-1 text-2xl font-bold font-num text-[var(--color-warn)]">{formatMoney(pendingTotal, sym)}</p>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState title={t('common:noRecords')} action={<button onClick={() => { idemRef.current = newIdempotencyKey('sal'); setModalOpen(true); }} className={primaryBtnCls}>{t('finance:addSalary')}</button>} />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)] text-left">
                <th className="py-3 px-4 font-medium">{t('finance:employeeName')}</th>
                <th className="py-3 px-4 font-medium">{t('finance:salaryPeriod')}</th>
                <th className="py-3 px-4 font-medium text-right">{t('finance:netSalary')}</th>
                <th className="py-3 px-4 font-medium">{t('common:status')}</th>
                <th className="py-3 px-4 text-right">{t('common:actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-[var(--bg-surface-alt)]/40">
                  <td className="py-3 px-4 font-medium text-[var(--text-primary)]">{r.employeeName}</td>
                  <td className="py-3 px-4 font-num text-xs text-[var(--text-secondary)]">{r.salaryPeriod}</td>
                  <td className="py-3 px-4 font-num font-semibold text-right text-[var(--text-primary)]">{formatMoney(r.netSalary, sym)}</td>
                  <td className="py-3 px-4 text-xs text-[var(--text-secondary)]">{t(`finance:${r.status}`)}</td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {r.status === 'pending' && (
                      <button
                        onClick={() => void markPaid(r.id)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-primary)] hover:underline mr-3 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {t('finance:markPaid')}
                      </button>
                    )}
                    <button onClick={() => void archiveSalary(r.id)} className="p-2 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => { if (!saving) setModalOpen(false); }} title={t('finance:addSalary')}>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className={labelCls}>{t('finance:employeeName')}</label>
            <input required value={form.employeeName} onChange={(e) => setForm({ ...form, employeeName: e.target.value })} className={inputCls} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>{t('finance:salaryAmount')}</label>
              <input required type="number" step="0.01" min="0" value={form.salaryAmount} onChange={(e) => setForm({ ...form, salaryAmount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('finance:bonus')}</label>
              <input type="number" step="0.01" min="0" value={form.bonus} onChange={(e) => setForm({ ...form, bonus: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('finance:deduction')}</label>
              <input type="number" step="0.01" min="0" value={form.deduction} onChange={(e) => setForm({ ...form, deduction: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div className="rounded-lg bg-[var(--bg-surface-alt)] px-4 py-3 flex items-center justify-between text-sm">
            <span className="text-[var(--text-secondary)]">{t('finance:netSalary')}</span>
            <span className="font-num font-bold text-[var(--text-primary)]">{formatMoney(netPreview, sym)}</span>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>{t('finance:salaryPeriod')}</label>
              <input required type="month" value={form.salaryPeriod} onChange={(e) => setForm({ ...form, salaryPeriod: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('common:date')}</label>
              <input required type="date" value={form.paymentDate} onChange={(e) => setForm({ ...form, paymentDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('common:status')}</label>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'paid' | 'pending' })} className={inputCls}>
                <option value="paid">{t('finance:paid')}</option>
                <option value="pending">{t('finance:pending')}</option>
              </select>
            </div>
          </div>
          {accounts.length > 0 && (
            <div>
              <label className={labelCls}>Account (optional)</label>
              <select value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} className={inputCls}>
                <option value="">Not linked to a specific account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({formatMoney(a.currentBalance, sym)})</option>
                ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? t('common:loading') : t('common:save')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const MyFinancePage: React.FC = () => {
  const { t } = useTranslation(['finance', 'dashboard']);
  const { apiGet, navigate, prefs, refreshKey, pageParams } = useApp();
  const [summary, setSummary] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'budgets'>(
    pageParams?.tab === 'budgets' ? 'budgets' : 'overview'
  );

  useEffect(() => {
    if (pageParams?.tab === 'budgets') setActiveTab('budgets');
    else if (pageParams?.tab === 'overview') setActiveTab('overview');
  }, [pageParams?.tab]);

  useEffect(() => {
    void apiGet('/api/v1/dashboard').then((d) => setSummary(d?.summary)).catch(() => {});
  }, [apiGet, refreshKey]);

  const sym = prefs.currencySymbol;
  const sections = [
    { key: 'expenses' as const, title: t('finance:expensesTitle'), val: summary?.totalExpenses ?? 0, icon: Receipt, tone: 'text-[var(--color-out)]' },
    { key: 'income' as const, title: t('finance:incomeTitle'), val: (summary?.totalIncome ?? 0) + (summary?.totalRevenue ?? 0), icon: TrendingUp, tone: 'text-[var(--color-in)]' },
    { key: 'salary' as const, title: t('finance:salaryTitle'), val: summary?.totalSalaryPaid ?? 0, icon: Briefcase, tone: 'text-[var(--text-primary)]' },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t('finance:myFinance')} subtitle={t('finance:myFinanceSub')} />

      {/* Finance Tabs: Overview | Monthly Budget Planning */}
      <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 gap-1" role="tablist">
        <button
          role="tab"
          aria-selected={activeTab === 'overview'}
          onClick={() => setActiveTab('overview')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
            activeTab === 'overview'
              ? 'bg-[var(--color-primary)] text-white shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {t('finance:overviewTab')}
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'budgets'}
          onClick={() => setActiveTab('budgets')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
            activeTab === 'budgets'
              ? 'bg-[var(--color-primary)] text-white shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <PiggyBank className="w-4 h-4" />
          {t('finance:budgetPlannerTab')}
        </button>
      </div>

      {activeTab === 'budgets' ? (
        <BudgetPlanningTab />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {sections.map((s) => {
            const Icon = s.icon;
            return (
              <button
                key={s.key}
                onClick={() => navigate(s.key)}
                className="text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 hover:border-[var(--color-primary)] transition-colors cursor-pointer space-y-4"
              >
                <Icon className="w-6 h-6 text-[var(--color-primary)]" />
                <div>
                  <p className="text-sm font-medium text-[var(--text-secondary)]">{s.title}</p>
                  <p className={`mt-1 text-3xl font-bold font-num ${s.tone}`}>{formatMoney(s.val, sym)}</p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
