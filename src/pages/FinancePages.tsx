import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Download, CheckCircle2, AlertTriangle, Receipt, TrendingUp, Briefcase, History, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiConflictError, useApp } from '../contexts/AppContext.tsx';
import { EmptyState, Modal, PageHeader, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from '../components/UI.tsx';
import { RecordHistoryModal } from '../components/RecordHistoryModal.tsx';
import { ConflictResolutionModal } from '../components/ConflictResolutionModal.tsx';
import { useDraftAutosave } from '../hooks/useDraftAutosave.ts';
import { downloadCSV, formatDisplayDate, formatMoney, getTodayIST } from '../utils/format.ts';

interface Category { id: number; name: string; nameTa?: string | null; type: string; color: string; }
interface FinAcct { id: number; name: string; currentBalance: string; }
interface Budget { id: number; label: string; period: string; limitAmount: string; usedAmount: number; remainingAmount: number; percentUsed: number; isWarning: boolean; isExceeded: boolean; }
interface Expense { id: number; title: string; categoryName: string; categoryId?: number | null; accountId?: number | null; amount: string; expenseDate: string; expenseTime?: string | null; paymentMethod: string; description?: string | null; notes?: string | null; receiptDataUrl?: string | null; recordVersion?: number; }
interface IncomeRec { id: number; recordKind: 'income' | 'revenue'; source: string; amount: string; incomeDate: string; paymentMethod: string; status: 'received' | 'expected'; description?: string | null; recordVersion?: number; }
interface SalaryRec { id: number; employeeName: string; salaryAmount: string; bonus: string; deduction: string; netSalary: string; salaryPeriod: string; paymentDate: string; paymentMethod: string; status: 'paid' | 'pending'; notes?: string | null; recordVersion?: number; }

export const ExpensesPage: React.FC = () => {
  const { t, i18n } = useTranslation(['finance', 'common']);
  const { apiGet, apiPost, apiPut, apiDelete, showToast, triggerRefresh, prefs, pageParams, refreshKey, newIdempotencyKey } = useApp();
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
    const amt = Number(form.amount);
    if (!form.title.trim() || !Number.isFinite(amt) || amt <= 0) return showToast('Enter a valid title and amount', 'error');
    setSaving(true);
    const payload = {
      title: form.title.trim(),
      amount: amt,
      categoryName: form.categoryName,
      categoryId: form.categoryId ? Number(form.categoryId) : null,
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
        await apiPost('/api/v1/expenses', payload, { 'Idempotency-Key': newIdempotencyKey('exp') });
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
    if (!newCat.name.trim()) return;
    await apiPost('/api/v1/categories', { name: newCat.name.trim(), nameTa: newCat.nameTa.trim() || null, type: 'expense', color: newCat.color });
    setCatModalOpen(false);
    setNewCat({ name: '', nameTa: '', color: '#3B82F6' });
    await load();
  };

  const submitBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const lim = Number(newBudget.limitAmount);
    if (!newBudget.label.trim() || lim <= 0) return;
    await apiPost('/api/v1/budgets', {
      label: newBudget.label.trim(),
      period: newBudget.period,
      limitAmount: lim,
      warningPercent: Number(newBudget.warningPercent) || 80,
      categoryId: newBudget.categoryId ? Number(newBudget.categoryId) : null,
    });
    setBudgetModalOpen(false);
    setNewBudget({ label: '', period: 'monthly', limitAmount: '', warningPercent: '80', categoryId: '' });
    await load();
  };

  const archiveExpense = async (id: number) => {
    await apiDelete(`/api/v1/expenses/${id}`);
    showToast(i18n.language === 'ta' ? 'செலவு காப்பகப்படுத்தப்பட்டது' : 'Expense archived', 'info');
    triggerRefresh();
    await load();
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
            <button onClick={() => setBudgetModalOpen(true)} className={secondaryBtnCls}>{t('finance:addBudget')}</button>
            <button
              onClick={() => downloadCSV(`finovita-expenses-${getTodayIST()}.csv`, ['Date', 'Title', 'Category', 'Amount', 'Method', 'Version', 'Notes'], filtered.map((e) => [e.expenseDate, e.title, e.categoryName, e.amount, e.paymentMethod, `v${e.recordVersion ?? 1}`, e.notes]))}
              className={secondaryBtnCls}
            >
              <Download className="w-4 h-4" />
              {t('common:exportCsv')}
            </button>
            <button onClick={() => { setEditingExpense(null); setForm(defaultForm); setModalOpen(true); }} className={primaryBtnCls}>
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
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('finance:budgetsTitle')}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {budgets.map((b) => (
              <div key={b.id} className="rounded-lg border border-[var(--border-subtle)] p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">{b.label}</p>
                    <p className="text-xs text-[var(--text-muted)] capitalize">{b.period}</p>
                  </div>
                  <button onClick={() => void apiDelete(`/api/v1/budgets/${b.id}`).then(load)} className="text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer p-1">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="h-2 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, b.percentUsed)}%`,
                      backgroundColor: b.isExceeded ? '#DC2626' : b.isWarning ? '#F59E0B' : 'var(--color-primary)',
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs font-num">
                  <span className="text-[var(--text-secondary)]">{t('finance:used')}: {formatMoney(b.usedAmount, sym)}</span>
                  <span className="text-[var(--text-muted)]">{formatMoney(b.limitAmount, sym)}</span>
                </div>
                {(b.isExceeded || b.isWarning) && (
                  <p className={`text-xs font-medium flex items-center gap-1 ${b.isExceeded ? 'text-[var(--color-out)]' : 'text-[var(--color-warn)]'}`}>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {b.isExceeded ? t('finance:exceeded') : t('finance:warning')} ({b.percentUsed.toFixed(0)}%)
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
            <button type="submit" className={primaryBtnCls}>{t('common:save')}</button>
          </div>
        </form>
      </Modal>

      {/* Add Budget Modal */}
      <Modal open={budgetModalOpen} onClose={() => setBudgetModalOpen(false)} title={t('finance:addBudget')} maxWidth="max-w-md">
        <form onSubmit={submitBudget} className="space-y-4">
          <div>
            <label className={labelCls}>{t('finance:budgetLabel')}</label>
            <input required value={newBudget.label} onChange={(e) => setNewBudget({ ...newBudget, label: e.target.value })} className={inputCls} placeholder="e.g. Monthly Household" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>{t('finance:period')}</label>
              <select value={newBudget.period} onChange={(e) => setNewBudget({ ...newBudget, period: e.target.value })} className={inputCls}>
                <option value="daily">{t('finance:daily')}</option>
                <option value="weekly">{t('finance:weekly')}</option>
                <option value="monthly">{t('finance:monthly')}</option>
                <option value="category">{t('common:category')}</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('finance:budgetLimit')}</label>
              <input required type="number" min="1" step="0.01" value={newBudget.limitAmount} onChange={(e) => setNewBudget({ ...newBudget, limitAmount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBudgetModalOpen(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" className={primaryBtnCls}>{t('common:save')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const IncomePage: React.FC = () => {
  const { t, i18n } = useTranslation(['finance', 'common']);
  const { apiGet, apiPost, apiDelete, showToast, triggerRefresh, prefs, pageParams, refreshKey } = useApp();
  const [rows, setRows] = useState<IncomeRec[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    recordKind: 'income' as 'income' | 'revenue',
    source: 'Business Revenue',
    amount: '',
    incomeDate: getTodayIST(),
    paymentMethod: 'bank_transfer',
    status: 'received' as 'received' | 'expected',
    description: '',
  });

  const load = async () => {
    try {
      const data = await apiGet<IncomeRec[]>('/api/v1/income');
      setRows(data ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);
  useEffect(() => { if (pageParams?.openNew) setModalOpen(true); }, [pageParams?.openNew]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(form.amount);
    if (!form.source.trim() || amt <= 0) return showToast('Enter valid source and amount', 'error');
    try {
      await apiPost('/api/v1/income', { ...form, amount: amt });
      setModalOpen(false);
      setForm({ recordKind: 'income', source: 'Business Revenue', amount: '', incomeDate: getTodayIST(), paymentMethod: 'bank_transfer', status: 'received', description: '' });
      showToast(i18n.language === 'ta' ? 'வருமானம் சேமிக்கப்பட்டது' : 'Income recorded');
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
          <button onClick={() => setModalOpen(true)} className={primaryBtnCls}>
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
        <EmptyState title={t('common:noRecords')} action={<button onClick={() => setModalOpen(true)} className={primaryBtnCls}>{t('finance:addIncome')}</button>} />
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
                  <td className="py-3 px-4 text-right">
                    <button onClick={() => void apiDelete(`/api/v1/income/${r.id}`).then(() => { triggerRefresh(); return load(); })} className="p-2 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t('finance:addIncome')}>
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
          <div>
            <label className={labelCls}>{t('common:description')}</label>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" className={primaryBtnCls}>{t('common:save')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const SalaryPage: React.FC = () => {
  const { t, i18n } = useTranslation(['finance', 'common']);
  const { apiGet, apiPost, apiPut, apiDelete, showToast, triggerRefresh, prefs, pageParams, refreshKey } = useApp();
  const [rows, setRows] = useState<SalaryRec[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    employeeName: '',
    salaryAmount: '',
    bonus: '0',
    deduction: '0',
    salaryPeriod: getTodayIST().slice(0, 7),
    paymentDate: getTodayIST(),
    paymentMethod: 'bank_transfer',
    status: 'paid' as 'paid' | 'pending',
    notes: '',
  });

  const load = async () => {
    try {
      const data = await apiGet<SalaryRec[]>('/api/v1/salary');
      setRows(data ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);
  useEffect(() => { if (pageParams?.openNew) setModalOpen(true); }, [pageParams?.openNew]);

  const netPreview = Math.max(0, (Number(form.salaryAmount) || 0) + (Number(form.bonus) || 0) - (Number(form.deduction) || 0));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/v1/salary', {
        ...form,
        salaryAmount: Number(form.salaryAmount),
        bonus: Number(form.bonus) || 0,
        deduction: Number(form.deduction) || 0,
      });
      setModalOpen(false);
      setForm({ employeeName: '', salaryAmount: '', bonus: '0', deduction: '0', salaryPeriod: getTodayIST().slice(0, 7), paymentDate: getTodayIST(), paymentMethod: 'bank_transfer', status: 'paid', notes: '' });
      showToast(i18n.language === 'ta' ? 'சம்பளப் பதிவு சேமிக்கப்பட்டது' : 'Salary recorded');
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
          <button onClick={() => setModalOpen(true)} className={primaryBtnCls}>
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
        <EmptyState title={t('common:noRecords')} action={<button onClick={() => setModalOpen(true)} className={primaryBtnCls}>{t('finance:addSalary')}</button>} />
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
                        onClick={() => void apiPut(`/api/v1/salary/${r.id}/mark-paid`).then(() => { triggerRefresh(); return load(); })}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-primary)] hover:underline mr-3 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {t('finance:markPaid')}
                      </button>
                    )}
                    <button onClick={() => void apiDelete(`/api/v1/salary/${r.id}`).then(() => { triggerRefresh(); return load(); })} className="p-2 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t('finance:addSalary')}>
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
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" className={primaryBtnCls}>{t('common:save')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const MyFinancePage: React.FC = () => {
  const { t } = useTranslation(['finance', 'dashboard']);
  const { apiGet, navigate, prefs, refreshKey } = useApp();
  const [summary, setSummary] = useState<any>(null);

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
    </div>
  );
};
