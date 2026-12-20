import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  CreditCard,
  ArrowLeftRight,
  RefreshCw,
  RotateCcw,
  History,
  Target,
  Trash2,
  CheckCircle2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { EmptyState, Modal, PageHeader, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from '../components/UI.tsx';
import { RecordHistoryModal } from '../components/RecordHistoryModal.tsx';
import { formatDisplayDate, formatMoney, getTodayIST } from '../utils/format.ts';

interface FinAccount {
  id: number;
  name: string;
  accountType: string;
  institution?: string | null;
  accountMask?: string | null;
  openingBalance: string;
  currentBalance: string;
  currency: string;
  notes?: string | null;
  recordVersion: number;
}

interface TransferRec {
  id: number;
  fromAccountId: number;
  toAccountId: number;
  fromAccountName: string;
  toAccountName: string;
  amount: string;
  transferDate: string;
  reference?: string | null;
  notes?: string | null;
  isReversed: boolean;
}

interface GoalRec {
  id: number;
  title: string;
  category: string;
  targetAmount: string;
  currentAmount: string;
  targetDate?: string | null;
  status: string;
  progressPercent: number;
  remainingAmount: number;
  notes?: string | null;
  recordVersion: number;
  contributions: Array<{ id: number; amount: string; contributionDate: string; notes?: string | null }>;
}

export const AccountsPage: React.FC = () => {
  const { i18n } = useTranslation(['common']);
  const { apiGet, apiPost, apiDelete, showToast, triggerRefresh, prefs, refreshKey, newIdempotencyKey } = useApp();
  const [accounts, setAccounts] = useState<FinAccount[]>([]);
  const [transfers, setTransfers] = useState<TransferRec[]>([]);
  const [acctModal, setAcctModal] = useState(false);
  const [xferModal, setXferModal] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<{ type: string; id: number; title: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const [acctForm, setAcctForm] = useState({
    name: '',
    accountType: 'bank',
    institution: '',
    accountMask: '',
    openingBalance: '0',
    notes: '',
  });
  const [xferForm, setXferForm] = useState({
    fromAccountId: '',
    toAccountId: '',
    amount: '',
    transferDate: getTodayIST(),
    reference: '',
    notes: '',
  });

  const load = async () => {
    try {
      const [a, tr] = await Promise.all([
        apiGet<FinAccount[]>('/api/v1/accounts'),
        apiGet<TransferRec[]>('/api/v1/transfers'),
      ]);
      setAccounts(a ?? []);
      setTransfers(tr ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const submitAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acctForm.name.trim()) return;
    setSaving(true);
    try {
      await apiPost(
        '/api/v1/accounts',
        {
          name: acctForm.name.trim(),
          accountType: acctForm.accountType,
          institution: acctForm.institution.trim() || null,
          accountMask: acctForm.accountMask.trim() || null,
          openingBalance: Number(acctForm.openingBalance) || 0,
          notes: acctForm.notes.trim() || null,
        },
        { 'Idempotency-Key': newIdempotencyKey('acct') }
      );
      setAcctModal(false);
      setAcctForm({ name: '', accountType: 'bank', institution: '', accountMask: '', openingBalance: '0', notes: '' });
      showToast(i18n.language === 'ta' ? 'கணக்கு சேமிக்கப்பட்டது' : 'Account saved and verified');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(xferForm.amount);
    if (!xferForm.fromAccountId || !xferForm.toAccountId || amt <= 0) {
      return showToast('Select two accounts and a positive amount', 'error');
    }
    if (xferForm.fromAccountId === xferForm.toAccountId) {
      return showToast('Source and destination accounts must differ', 'error');
    }
    setSaving(true);
    try {
      await apiPost(
        '/api/v1/transfers',
        {
          fromAccountId: Number(xferForm.fromAccountId),
          toAccountId: Number(xferForm.toAccountId),
          amount: amt,
          transferDate: xferForm.transferDate,
          reference: xferForm.reference.trim() || null,
          notes: xferForm.notes.trim() || null,
        },
        { 'Idempotency-Key': newIdempotencyKey('xfer') }
      );
      setXferModal(false);
      setXferForm({ fromAccountId: '', toAccountId: '', amount: '', transferDate: getTodayIST(), reference: '', notes: '' });
      showToast('Transfer recorded (excluded from income & expenses)');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const reconcile = async (id: number) => {
    try {
      const res = await apiPost<any>(`/api/v1/accounts/${id}/reconcile`);
      showToast(`Reconciled balance: ${formatMoney(res.reconciliation.reconciledBalance, prefs.currencySymbol)}`);
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const reverseTransfer = async (id: number) => {
    try {
      await apiPost(`/api/v1/transfers/${id}/reverse`, { reason: 'User reversal from Accounts' });
      showToast('Transfer reversed with audit trail', 'info');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const totalBalance = accounts.reduce((acc, a) => acc + Number(a.currentBalance), 0);
  const sym = prefs.currencySymbol;

  return (
    <div className="space-y-6">
      <PageHeader
        title={i18n.language === 'ta' ? 'கணக்குகள் & பரிமாற்றம்' : 'Accounts & Internal Transfers'}
        subtitle={
          i18n.language === 'ta'
            ? `மொத்த இருப்பு: ${formatMoney(totalBalance, sym)} · உள் பரிமாற்றங்கள் வருமானம்/செலவாக கணக்கிடப்படாது`
            : `Total Account Balance: ${formatMoney(totalBalance, sym)} · Internal transfers never count as income or expense`
        }
        actions={
          <>
            <button onClick={() => setXferModal(true)} disabled={accounts.length < 2} className={secondaryBtnCls}>
              <ArrowLeftRight className="w-4 h-4" />
              {i18n.language === 'ta' ? 'பணம் மாற்று' : 'Transfer Between Accounts'}
            </button>
            <button onClick={() => setAcctModal(true)} className={primaryBtnCls}>
              <Plus className="w-4 h-4" />
              {i18n.language === 'ta' ? 'கணக்கு சேர்' : 'Add Account'}
            </button>
          </>
        }
      />

      {accounts.length === 0 ? (
        <EmptyState
          title={i18n.language === 'ta' ? 'இன்னும் கணக்குகள் சேர்க்கப்படவில்லை' : 'No accounts added yet'}
          description={
            i18n.language === 'ta'
              ? 'உங்கள் ரொக்கம், வங்கி, UPI கணக்குகளைச் சேர்த்து இருப்பு மற்றும் பரிமாற்றங்களைப் பாதுகாப்பாகக் கண்காணிக்கவும்.'
              : 'Add Cash, Bank, UPI, or Savings accounts to track balances and double-entry internal transfers.'
          }
          action={<button onClick={() => setAcctModal(true)} className={primaryBtnCls}>Add First Account</button>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {accounts.map((a) => (
            <div key={a.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-[var(--color-primary-soft)] text-[var(--color-primary)] flex items-center justify-center shrink-0">
                    <CreditCard className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--text-primary)] truncate">{a.name}</p>
                    <p className="text-xs text-[var(--text-muted)] capitalize">
                      {a.accountType}
                      {a.institution ? ` · ${a.institution}` : ''}
                      {a.accountMask ? ` · ••${a.accountMask}` : ''}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-num text-[var(--text-muted)]">v{a.recordVersion}</span>
              </div>
              <div>
                <p className="text-xs text-[var(--text-muted)]">Current Balance</p>
                <p className="text-2xl font-bold font-num text-[var(--text-primary)]">{formatMoney(a.currentBalance, sym)}</p>
                <p className="text-xs text-[var(--text-muted)] font-num mt-0.5">
                  Opening: {formatMoney(a.openingBalance, sym)}
                </p>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs">
                <button
                  onClick={() => void reconcile(a.id)}
                  className="inline-flex items-center gap-1 text-[var(--color-primary)] hover:underline font-medium cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Reconcile
                </button>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setHistoryTarget({ type: 'account', id: a.id, title: `History: ${a.name}` })}
                    className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" /> History
                  </button>
                  <button
                    onClick={() => {
                      void apiDelete(`/api/v1/accounts/${a.id}`)
                        .then(() => {
                          showToast('Account archived', 'info');
                          triggerRefresh();
                          return load();
                        })
                        .catch((err: any) => showToast(err.message, 'error'));
                    }}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer"
                    aria-label="Archive account"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Transfers Ledger */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {i18n.language === 'ta' ? 'உள் கணக்குப் பரிமாற்ற வரலாறு' : 'Internal Transfer History'}
          </h2>
          <span className="text-xs text-[var(--text-muted)]">{transfers.length} records</span>
        </div>
        {transfers.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-[var(--text-muted)]">No transfers recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)] text-left">
                  <th className="py-3 px-4 font-medium">Date</th>
                  <th className="py-3 px-4 font-medium">From → To</th>
                  <th className="py-3 px-4 font-medium">Reference / Notes</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {transfers.map((tr) => (
                  <tr key={tr.id} className={tr.isReversed ? 'opacity-60' : ''}>
                    <td className="py-3 px-4 font-num text-xs whitespace-nowrap">{formatDisplayDate(tr.transferDate, prefs.dateFormat, i18n.language)}</td>
                    <td className="py-3 px-4 font-medium text-[var(--text-primary)]">{tr.fromAccountName} → {tr.toAccountName}</td>
                    <td className="py-3 px-4 text-xs text-[var(--text-secondary)]">{tr.reference || tr.notes || '—'}</td>
                    <td className="py-3 px-4 text-xs">
                      {tr.isReversed ? <span className="text-amber-600 font-medium">Reversed</span> : <span className="text-emerald-600 font-medium">Completed</span>}
                    </td>
                    <td className="py-3 px-4 font-num font-semibold text-right text-[var(--text-primary)]">{formatMoney(tr.amount, sym)}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        onClick={() => setHistoryTarget({ type: 'transfer', id: tr.id, title: `Transfer #${tr.id} History` })}
                        className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        title="View History"
                      >
                        <History className="w-4 h-4" />
                      </button>
                      {!tr.isReversed && (
                        <button
                          onClick={() => void reverseTransfer(tr.id)}
                          className="p-1.5 text-[var(--text-muted)] hover:text-amber-500 cursor-pointer ml-1"
                          title="Reverse Transfer"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal open={acctModal} onClose={() => setAcctModal(false)} title="Add Financial Account">
        <form onSubmit={submitAccount} className="space-y-4">
          <div>
            <label className={labelCls}>Account Name</label>
            <input required value={acctForm.name} onChange={(e) => setAcctForm({ ...acctForm, name: e.target.value })} className={inputCls} placeholder="e.g. HDFC Savings, Petty Cash" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Type</label>
              <select value={acctForm.accountType} onChange={(e) => setAcctForm({ ...acctForm, accountType: e.target.value })} className={inputCls}>
                <option value="bank">Bank Account</option>
                <option value="cash">Cash in Hand</option>
                <option value="upi">UPI Wallet</option>
                <option value="savings">Savings</option>
                <option value="credit">Credit</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Opening Balance ({sym})</label>
              <input type="number" step="0.01" value={acctForm.openingBalance} onChange={(e) => setAcctForm({ ...acctForm, openingBalance: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Institution (optional)</label>
              <input value={acctForm.institution} onChange={(e) => setAcctForm({ ...acctForm, institution: e.target.value })} className={inputCls} placeholder="e.g. SBI, HDFC" />
            </div>
            <div>
              <label className={labelCls}>Last 4 Digits (optional)</label>
              <input maxLength={4} value={acctForm.accountMask} onChange={(e) => setAcctForm({ ...acctForm, accountMask: e.target.value })} className={`${inputCls} font-num`} placeholder="1234" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAcctModal(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? 'Saving...' : 'Save Account'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={xferModal} onClose={() => setXferModal(false)} title="Internal Account Transfer">
        <form onSubmit={submitTransfer} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>From Account</label>
              <select required value={xferForm.fromAccountId} onChange={(e) => setXferForm({ ...xferForm, fromAccountId: e.target.value })} className={inputCls}>
                <option value="">Select source...</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatMoney(a.currentBalance, sym)})</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>To Account</label>
              <select required value={xferForm.toAccountId} onChange={(e) => setXferForm({ ...xferForm, toAccountId: e.target.value })} className={inputCls}>
                <option value="">Select destination...</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatMoney(a.currentBalance, sym)})</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Amount ({sym})</label>
              <input required type="number" min="0.01" step="0.01" value={xferForm.amount} onChange={(e) => setXferForm({ ...xferForm, amount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>Transfer Date</label>
              <input required type="date" value={xferForm.transferDate} onChange={(e) => setXferForm({ ...xferForm, transferDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div>
            <label className={labelCls}>Notes / Reference</label>
            <input value={xferForm.notes} onChange={(e) => setXferForm({ ...xferForm, notes: e.target.value })} className={inputCls} placeholder="e.g. ATM withdrawal, bank sweep" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setXferModal(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? 'Saving...' : 'Confirm Transfer'}</button>
          </div>
        </form>
      </Modal>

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

export const GoalsPage: React.FC = () => {
  const { i18n } = useTranslation(['common']);
  const { apiGet, apiPost, apiDelete, showToast, triggerRefresh, prefs, refreshKey, pageParams, newIdempotencyKey } = useApp();
  const [goals, setGoals] = useState<GoalRec[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [contribGoal, setContribGoal] = useState<GoalRec | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ id: number; title: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const goalIdemRef = useRef<string>('');
  const contribIdemRef = useRef<string>('');
  const [form, setForm] = useState({ title: '', category: 'savings', targetAmount: '', currentAmount: '0', targetDate: '', notes: '' });
  const [contrib, setContrib] = useState({ amount: '', contributionDate: getTodayIST(), notes: '' });

  const load = async () => {
    try {
      const data = await apiGet<GoalRec[]>('/api/v1/goals');
      setGoals(data ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);
  useEffect(() => {
    if (pageParams?.openNew) {
      goalIdemRef.current = newIdempotencyKey('goal');
      setCreateOpen(true);
    }
  }, [pageParams?.openNew, newIdempotencyKey]);

  const submitGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!goalIdemRef.current) goalIdemRef.current = newIdempotencyKey('goal');
    setSaving(true);
    try {
      await apiPost('/api/v1/goals', {
        title: form.title.trim(),
        category: form.category,
        targetAmount: Number(form.targetAmount),
        currentAmount: Number(form.currentAmount) || 0,
        targetDate: form.targetDate || null,
        notes: form.notes || null,
      }, { 'Idempotency-Key': goalIdemRef.current });
      goalIdemRef.current = '';
      setCreateOpen(false);
      setForm({ title: '', category: 'savings', targetAmount: '', currentAmount: '0', targetDate: '', notes: '' });
      showToast('Financial goal saved');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const submitContrib = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contribGoal || saving) return;
    if (!contribIdemRef.current) contribIdemRef.current = newIdempotencyKey('gcon');
    setSaving(true);
    try {
      await apiPost(
        `/api/v1/goals/${contribGoal.id}/contribute`,
        {
          amount: Number(contrib.amount),
          contributionDate: contrib.contributionDate,
          notes: contrib.notes || null,
        },
        { 'Idempotency-Key': contribIdemRef.current }
      );
      contribIdemRef.current = '';
      setContribGoal(null);
      setContrib({ amount: '', contributionDate: getTodayIST(), notes: '' });
      showToast('Contribution recorded and verified');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const archiveGoal = async (id: number) => {
    try {
      await apiDelete(`/api/v1/goals/${id}`);
      showToast('Goal archived', 'info');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const sym = prefs.currencySymbol;

  return (
    <div className="space-y-6">
      <PageHeader
        title={i18n.language === 'ta' ? 'நிதி இலக்குகள்' : 'Financial Goals'}
        subtitle={i18n.language === 'ta' ? 'சேமிப்பு இலக்குகள் மற்றும் பங்களிப்பு வரலாறு' : 'Track savings targets with immutable contribution history'}
        actions={
          <button onClick={() => setCreateOpen(true)} className={primaryBtnCls}>
            <Plus className="w-4 h-4" />
            {i18n.language === 'ta' ? 'புதிய இலக்கு' : 'Add Goal'}
          </button>
        }
      />

      {goals.length === 0 ? (
        <EmptyState
          title="No financial goals yet"
          description="Create emergency fund, investment, education, or purchase savings goals."
          action={<button onClick={() => setCreateOpen(true)} className={primaryBtnCls}>Create First Goal</button>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {goals.map((g) => (
            <div key={g.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-[var(--color-primary-soft)] text-[var(--color-primary)] flex items-center justify-center shrink-0">
                    {g.status === 'completed' ? <CheckCircle2 className="w-5 h-5" /> : <Target className="w-5 h-5" />}
                  </div>
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">{g.title}</p>
                    <p className="text-xs text-[var(--text-muted)] capitalize">{g.category.replace('_', ' ')} {g.targetDate ? `· Due ${formatDisplayDate(g.targetDate, prefs.dateFormat, i18n.language)}` : ''}</p>
                  </div>
                </div>
                <span className="text-xs font-num font-semibold text-[var(--color-primary)]">{g.progressPercent}%</span>
              </div>

              <div className="h-2.5 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden">
                <div className="h-full rounded-full transition-all" style={{ width: `${g.progressPercent}%`, backgroundColor: g.status === 'completed' ? '#10B981' : 'var(--color-primary)' }} />
              </div>

              <div className="flex items-center justify-between text-sm font-num">
                <span className="font-semibold text-[var(--text-primary)]">{formatMoney(g.currentAmount, sym)}</span>
                <span className="text-[var(--text-muted)]">Target: {formatMoney(g.targetAmount, sym)}</span>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs">
                <button onClick={() => { contribIdemRef.current = newIdempotencyKey('gcon'); setContribGoal(g); }} className="text-[var(--color-primary)] font-semibold hover:underline cursor-pointer">
                  + Add Contribution
                </button>
                <div className="flex items-center gap-2">
                  <button onClick={() => setHistoryTarget({ id: g.id, title: `History: ${g.title}` })} className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer">
                    <History className="w-3.5 h-3.5" /> History
                  </button>
                  <button onClick={() => void archiveGoal(g.id)} className="p-1 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Financial Goal">
        <form onSubmit={submitGoal} className="space-y-4">
          <div>
            <label className={labelCls}>Goal Title</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputCls} placeholder="e.g. Emergency Fund" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Category</label>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputCls}>
                <option value="savings">Savings</option>
                <option value="emergency">Emergency Fund</option>
                <option value="investment">Investment</option>
                <option value="debt_payoff">Debt Payoff</option>
                <option value="purchase">Major Purchase</option>
                <option value="education">Education</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Target Date (optional)</label>
              <input type="date" value={form.targetDate} onChange={(e) => setForm({ ...form, targetDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Target Amount ({sym})</label>
              <input required type="number" min="1" step="0.01" value={form.targetAmount} onChange={(e) => setForm({ ...form, targetAmount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>Starting Amount ({sym})</label>
              <input type="number" min="0" step="0.01" value={form.currentAmount} onChange={(e) => setForm({ ...form, currentAmount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? 'Saving...' : 'Save Goal'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(contribGoal)} onClose={() => setContribGoal(null)} title={`Contribute to ${contribGoal?.title ?? ''}`} maxWidth="max-w-md">
        <form onSubmit={submitContrib} className="space-y-4">
          <div>
            <label className={labelCls}>Amount ({sym})</label>
            <input required type="number" min="0.01" step="0.01" value={contrib.amount} onChange={(e) => setContrib({ ...contrib, amount: e.target.value })} className={`${inputCls} font-num`} />
          </div>
          <div>
            <label className={labelCls}>Date</label>
            <input required type="date" value={contrib.contributionDate} onChange={(e) => setContrib({ ...contrib, contributionDate: e.target.value })} className={`${inputCls} font-num`} />
          </div>
          <div>
            <label className={labelCls}>Notes</label>
            <input value={contrib.notes} onChange={(e) => setContrib({ ...contrib, notes: e.target.value })} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setContribGoal(null)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? 'Saving...' : 'Save Contribution'}</button>
          </div>
        </form>
      </Modal>

      <RecordHistoryModal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        entityType="goal"
        entityId={historyTarget?.id ?? null}
        title={historyTarget?.title}
      />
    </div>
  );
};
