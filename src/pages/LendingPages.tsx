import React, { useEffect, useRef, useState } from 'react';
import { Plus, Search, HandCoins, Landmark, Users, Trash2, RotateCcw, ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { EmptyState, Modal, PageHeader, ProgressRing, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from '../components/UI.tsx';
import { formatDisplayDate, formatMoney, getTodayIST } from '../utils/format.ts';

interface Customer {
  id: number;
  name: string;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  loanCount: number;
  principalGiven: number;
  totalRepaymentTarget: number;
  totalReceived: number;
  outstandingPrincipal: number;
  outstandingInterest: number;
  remainingTotal: number;
  nextDueDate?: string | null;
  isOverdue: boolean;
  completionPercent: number;
  paymentFrequency?: string | null;
}

interface LoanRow {
  id: number;
  customerId: number;
  customerName: string;
  accountCode: string;
  principalAmount: string;
  totalInterestTarget: string;
  totalRepaymentTarget: string;
  principalRepaid: string;
  interestCollected: string;
  totalReceived: string;
  outstandingPrincipal: string;
  outstandingInterest: string;
  remainingTotal: number;
  lendingDate: string;
  collectionFrequency: string;
  repaymentStartDate: string;
  expectedCompletionDate?: string | null;
  installmentAmount: string;
  installmentCount: number;
  status: string;
  completionPercent: number;
  nextDueDate?: string | null;
  daysRemaining: number | null;
  remainingInstallments: number;
  interestConfig?: { method: string; rate: string; ratePeriod: string } | null;
  carryover?: { missedCount: number; previousMissedAmount: number; currentInstallmentAmount: number; combinedRecoveryAmount: number };
}

interface BorrowRow {
  id: number;
  accountCode: string;
  lenderName: string;
  lenderPhone?: string | null;
  borrowedAmount: string;
  totalInterestPayable: string;
  totalPayableTarget: string;
  principalRepaid: string;
  interestPaid: string;
  totalRepaid: string;
  outstandingPrincipal: string;
  outstandingInterest: string;
  totalRemaining: number;
  borrowingDate: string;
  paymentFrequency: string;
  nextDueDate?: string | null;
  expectedCompletionDate?: string | null;
  installmentAmount: string;
  status: string;
  completionPercent: number;
  daysRemaining: number | null;
  interestConfig?: { method: string; rate: string; ratePeriod: string } | null;
}

export const LendingPage: React.FC = () => {
  const { t, i18n } = useTranslation(['lending', 'common']);
  const { apiGet, apiPost, showToast, triggerRefresh, prefs, pageParams, refreshKey, navigate, newIdempotencyKey } = useApp();
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [newModal, setNewModal] = useState(false);
  const [payModal, setPayModal] = useState<LoanRow | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const loanIdemRef = useRef<string>('');
  const payIdemRef = useRef<string>('');
  const [payForm, setPayForm] = useState({ amount: '', paymentDate: getTodayIST(), paymentMethod: 'cash', reference: '', notes: '' });

  const [form, setForm] = useState({
    customerId: '',
    newCustomerName: '',
    newCustomerPhone: '',
    principalAmount: '',
    lendingDate: getTodayIST(),
    interestMethod: 'simple',
    interestRate: '2',
    interestRatePeriod: 'monthly',
    fixedInterestAmount: '',
    durationPeriods: '12',
    durationUnit: 'months',
    repaymentMethod: 'installment',
    collectionFrequency: 'monthly',
    repaymentStartDate: getTodayIST(),
    paymentMethod: 'cash',
    notes: '',
  });

  const load = async () => {
    try {
      const [l, c] = await Promise.all([apiGet<LoanRow[]>('/api/v1/lending'), apiGet<Customer[]>('/api/v1/customers')]);
      setLoans(l ?? []);
      setCustomers(c ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);
  useEffect(() => {
    if (pageParams?.openNew) {
      loanIdemRef.current = newIdempotencyKey('loan');
      setNewModal(true);
    }
  }, [pageParams?.openNew, newIdempotencyKey]);

  // Live interest calculation preview from server engine
  useEffect(() => {
    const P = Number(form.principalAmount);
    if (!newModal || !Number.isFinite(P) || P <= 0) {
      setPreview(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiPost('/api/v1/interest/preview', {
          principal: P,
          method: form.interestMethod,
          rate: Number(form.interestRate) || 0,
          ratePeriod: form.interestRatePeriod,
          fixedInterestAmount: form.interestMethod === 'fixed' ? Number(form.fixedInterestAmount) || 0 : undefined,
          durationPeriods: Math.max(1, Number(form.durationPeriods) || 1),
          durationUnit: form.durationUnit,
          collectionFrequency: form.collectionFrequency,
          installmentCount: form.repaymentMethod === 'lump_sum' ? 1 : Math.max(1, Number(form.durationPeriods) || 1),
        }, undefined, { trackSaveStatus: false });
        setPreview(res);
      } catch {
        setPreview(null);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [newModal, form.principalAmount, form.interestMethod, form.interestRate, form.interestRatePeriod, form.fixedInterestAmount, form.durationPeriods, form.durationUnit, form.collectionFrequency, form.repaymentMethod, apiPost]);

  const submitLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const P = Number(form.principalAmount);
    if (P <= 0) return showToast('Enter valid principal amount', 'error');
    if (!form.customerId && !form.newCustomerName.trim()) return showToast('Select or add a customer', 'error');
    if (!loanIdemRef.current) loanIdemRef.current = newIdempotencyKey('loan');
    setSubmitting(true);
    try {
      await apiPost('/api/v1/lending', {
        customerId: form.customerId ? Number(form.customerId) : undefined,
        newCustomerName: !form.customerId ? form.newCustomerName.trim() : undefined,
        newCustomerPhone: !form.customerId ? form.newCustomerPhone.trim() || null : undefined,
        principalAmount: P,
        lendingDate: form.lendingDate,
        interestMethod: form.interestMethod,
        interestRate: Number(form.interestRate) || 0,
        interestRatePeriod: form.interestRatePeriod,
        fixedInterestAmount: form.interestMethod === 'fixed' ? Number(form.fixedInterestAmount) || 0 : undefined,
        durationPeriods: Math.max(1, Number(form.durationPeriods) || 1),
        durationUnit: form.durationUnit,
        repaymentMethod: form.repaymentMethod,
        collectionFrequency: form.collectionFrequency,
        repaymentStartDate: form.repaymentStartDate,
        paymentMethod: form.paymentMethod,
        notes: form.notes || null,
      }, { 'Idempotency-Key': loanIdemRef.current });
      loanIdemRef.current = '';
      setNewModal(false);
      setForm({ ...form, customerId: '', newCustomerName: '', newCustomerPhone: '', principalAmount: '', notes: '' });
      showToast(i18n.language === 'ta' ? 'கடன் கணக்கு உருவாக்கப்பட்டது' : 'Lending account created');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal || submitting) return;
    const amt = Number(payForm.amount);
    if (!Number.isFinite(amt) || amt <= 0) return showToast('Enter valid payment amount', 'error');
    if (!payIdemRef.current) payIdemRef.current = newIdempotencyKey('lpay');
    const idemKey = payIdemRef.current;
    setSubmitting(true);
    try {
      await apiPost('/api/v1/payments', {
        direction: 'received',
        lendingAccountId: payModal.id,
        amount: amt,
        paymentDate: payForm.paymentDate,
        paymentMethod: payForm.paymentMethod,
        reference: payForm.reference || null,
        notes: payForm.notes || null,
        idempotencyKey: idemKey,
      }, { 'Idempotency-Key': idemKey });
      payIdemRef.current = '';
      setPayModal(null);
      setPayForm({ amount: '', paymentDate: getTodayIST(), paymentMethod: 'cash', reference: '', notes: '' });
      showToast(i18n.language === 'ta' ? 'வசூல் பதிவு செய்யப்பட்டது' : 'Payment collected');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const sym = prefs.currencySymbol;
  const totalLent = loans.reduce((a, l) => a + Number(l.principalAmount), 0);
  const totalRemaining = loans.reduce((a, l) => a + l.remainingTotal, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('lending:lendingTitle')}
        subtitle={`${formatMoney(totalLent, sym)} · ${t('lending:remainingTotal')}: ${formatMoney(totalRemaining, sym)}`}
        actions={
          <button onClick={() => { loanIdemRef.current = newIdempotencyKey('loan'); setNewModal(true); }} className={primaryBtnCls}>
            <Plus className="w-4 h-4" />
            {t('lending:giveMoney')}
          </button>
        }
      />

      {loans.length === 0 ? (
        <EmptyState
          title={t('common:noRecords')}
          action={<button onClick={() => { loanIdemRef.current = newIdempotencyKey('loan'); setNewModal(true); }} className={primaryBtnCls}>{t('lending:giveMoney')}</button>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {loans.map((l) => (
            <div key={l.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    onClick={() => navigate('customers', { customerId: l.customerId })}
                    className="text-base font-bold text-[var(--text-primary)] hover:text-[var(--color-primary)] cursor-pointer text-left truncate"
                  >
                    {l.customerName}
                  </button>
                  <p className="text-xs text-[var(--text-muted)] font-num mt-0.5">
                    {l.accountCode} · {l.interestConfig ? `${l.interestConfig.rate}% ${t(`lending:periods.${l.interestConfig.ratePeriod}`)}` : ''}
                  </p>
                </div>
                <span className={`text-xs font-semibold ${l.status === 'overdue' ? 'text-[var(--color-out)]' : l.status === 'completed' ? 'text-[var(--color-in)]' : 'text-[var(--color-primary)]'}`}>
                  {t(`lending:statuses.${l.status}`)}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <p className="text-[var(--text-muted)]">{t('lending:principal')}</p>
                  <p className="font-num font-semibold text-[var(--text-primary)] mt-0.5">{formatMoney(l.principalAmount, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">{t('lending:totalReceived')}</p>
                  <p className="font-num font-semibold text-[var(--color-in)] mt-0.5">{formatMoney(l.totalReceived, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">{t('lending:remainingTotal')}</p>
                  <p className="font-num font-semibold text-[var(--color-out)] mt-0.5">{formatMoney(l.remainingTotal, sym)}</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="h-2 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${l.completionPercent}%`, backgroundColor: 'var(--color-primary)' }} />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] font-num">
                  <span>{l.completionPercent}% {t('lending:completion')}</span>
                  <span>
                    {t('lending:nextDueDate')}: {l.nextDueDate ? formatDisplayDate(l.nextDueDate, prefs.dateFormat, i18n.language) : '—'}
                  </span>
                </div>
              </div>

              {l.carryover && l.carryover.missedCount > 0 && (
                <div className="rounded-lg bg-[var(--bg-surface-alt)] px-3 py-2 text-xs">
                  <span className="font-semibold text-[var(--color-out)]">{t('lending:missedRecovery')}: </span>
                  <span className="font-num text-[var(--text-primary)]">{formatMoney(l.carryover.combinedRecoveryAmount, sym)}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <button
                  onClick={() => navigate('customers', { customerId: l.customerId })}
                  className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {t('common:view')}
                </button>
                {l.remainingTotal > 0 && (
                  <button
                    onClick={() => {
                      payIdemRef.current = newIdempotencyKey('lpay');
                      setPayModal(l);
                      setPayForm((p) => ({ ...p, amount: String(Math.min(l.remainingTotal, Number(l.installmentAmount))) }));
                    }}
                    className={primaryBtnCls}
                  >
                    <HandCoins className="w-4 h-4" />
                    {t('lending:recordPayment')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* New Lending Modal with Live Interest Engine */}
      <Modal open={newModal} onClose={() => setNewModal(false)} title={t('lending:giveMoney')} maxWidth="max-w-2xl">
        <form onSubmit={submitLoan} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('lending:customerName')}</label>
              <select value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} className={inputCls}>
                <option value="">+ {t('lending:addCustomer')}</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            {!form.customerId && (
              <div>
                <label className={labelCls}>{t('lending:addCustomer')} *</label>
                <input required value={form.newCustomerName} onChange={(e) => setForm({ ...form, newCustomerName: e.target.value })} className={inputCls} />
              </div>
            )}
            {!form.customerId && (
              <div>
                <label className={labelCls}>{t('lending:phone')}</label>
                <input value={form.newCustomerPhone} onChange={(e) => setForm({ ...form, newCustomerPhone: e.target.value })} className={inputCls} />
              </div>
            )}
            <div>
              <label className={labelCls}>{t('lending:principal')} ({sym})</label>
              <input required type="number" step="0.01" min="1" value={form.principalAmount} onChange={(e) => setForm({ ...form, principalAmount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('lending:interestMethod')}</label>
              <select value={form.interestMethod} onChange={(e) => setForm({ ...form, interestMethod: e.target.value })} className={inputCls}>
                {['simple', 'compound', 'flat', 'reducing_balance', 'fixed'].map((m) => (
                  <option key={m} value={m}>{t(`lending:methods.${m}`)}</option>
                ))}
              </select>
            </div>
            {form.interestMethod === 'fixed' ? (
              <div>
                <label className={labelCls}>{t('lending:fixedInterest')} ({sym})</label>
                <input type="number" step="0.01" min="0" value={form.fixedInterestAmount} onChange={(e) => setForm({ ...form, fixedInterestAmount: e.target.value })} className={`${inputCls} font-num`} />
              </div>
            ) : (
              <>
                <div>
                  <label className={labelCls}>{t('lending:interestRate')}</label>
                  <input type="number" step="0.01" min="0" value={form.interestRate} onChange={(e) => setForm({ ...form, interestRate: e.target.value })} className={`${inputCls} font-num`} />
                </div>
                <div>
                  <label className={labelCls}>{t('lending:ratePeriod')}</label>
                  <select value={form.interestRatePeriod} onChange={(e) => setForm({ ...form, interestRatePeriod: e.target.value })} className={inputCls}>
                    {['daily', 'weekly', 'monthly', 'annual'].map((p) => (
                      <option key={p} value={p}>{t(`lending:periods.${p}`)}</option>
                    ))}
                  </select>
                </div>
              </>
            )}
            <div>
              <label className={labelCls}>{t('lending:duration')}</label>
              <input type="number" min="1" max="600" value={form.durationPeriods} onChange={(e) => setForm({ ...form, durationPeriods: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('lending:durationUnit')}</label>
              <select value={form.durationUnit} onChange={(e) => setForm({ ...form, durationUnit: e.target.value })} className={inputCls}>
                <option value="days">Days</option>
                <option value="weeks">Weeks</option>
                <option value="months">Months</option>
                <option value="years">Years</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('lending:collectionFrequency')}</label>
              <select value={form.collectionFrequency} onChange={(e) => setForm({ ...form, collectionFrequency: e.target.value })} className={inputCls}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('lending:repaymentStart')}</label>
              <input type="date" value={form.repaymentStartDate} onChange={(e) => setForm({ ...form, repaymentStartDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>

          {preview && (
            <div className="rounded-xl border border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)]/50 p-4 space-y-2 text-xs">
              <p className="font-semibold text-[var(--text-primary)]">{preview.formulaDescription}</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-num">
                <div><span className="text-[var(--text-muted)]">{t('lending:totalInterest')}: </span><strong className="text-[var(--text-primary)]">{formatMoney(preview.totalInterest, sym)}</strong></div>
                <div><span className="text-[var(--text-muted)]">{t('lending:totalTarget')}: </span><strong className="text-[var(--text-primary)]">{formatMoney(preview.totalRepayment, sym)}</strong></div>
                <div><span className="text-[var(--text-muted)]">{t('lending:installmentAmount')}: </span><strong className="text-[var(--text-primary)]">{formatMoney(preview.installmentAmount, sym)}</strong></div>
                <div><span className="text-[var(--text-muted)]">{t('lending:dailyInterest')}: </span><strong className="text-[var(--text-primary)]">{formatMoney(preview.dailyInterest, sym)}</strong></div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setNewModal(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" disabled={submitting} className={primaryBtnCls}>{submitting ? t('common:loading') : t('common:save')}</button>
          </div>
        </form>
      </Modal>

      {/* Record Collection Payment Modal */}
      <Modal open={!!payModal} onClose={() => setPayModal(null)} title={`${t('lending:recordPayment')} · ${payModal?.customerName || ''}`} maxWidth="max-w-md">
        {payModal && (
          <form onSubmit={submitPayment} className="space-y-4">
            <div className="rounded-lg bg-[var(--bg-surface-alt)] p-3 text-xs flex justify-between font-num">
              <span>{t('lending:remainingTotal')}</span>
              <strong>{formatMoney(payModal.remainingTotal, sym)}</strong>
            </div>
            <div>
              <label className={labelCls}>{t('common:amount')} ({sym})</label>
              <input required type="number" step="0.01" min="0.01" max={payModal.remainingTotal + 0.01} value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>{t('common:date')}</label>
                <input required type="date" value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} className={`${inputCls} font-num`} />
              </div>
              <div>
                <label className={labelCls}>{t('common:paymentMethod')}</label>
                <select value={payForm.paymentMethod} onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })} className={inputCls}>
                  {['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other'].map((m) => (
                    <option key={m} value={m}>{t(`common:methods.${m}`)}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className={labelCls}>{t('common:notes')}</label>
              <input value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} className={inputCls} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayModal(null)} className={secondaryBtnCls}>{t('common:cancel')}</button>
              <button type="submit" disabled={submitting} className={primaryBtnCls}>{submitting ? t('common:loading') : t('common:confirm')}</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export const BorrowingPage: React.FC = () => {
  const { t, i18n } = useTranslation(['lending', 'common']);
  const { apiGet, apiPost, showToast, triggerRefresh, prefs, pageParams, refreshKey, newIdempotencyKey } = useApp();
  const [rows, setRows] = useState<BorrowRow[]>([]);
  const [newModal, setNewModal] = useState(false);
  const [payModal, setPayModal] = useState<BorrowRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const borrowIdemRef = useRef<string>('');
  const repayIdemRef = useRef<string>('');
  const [payForm, setPayForm] = useState({ amount: '', paymentDate: getTodayIST(), paymentMethod: 'bank_transfer', notes: '' });
  const [form, setForm] = useState({
    lenderName: '',
    lenderPhone: '',
    borrowedAmount: '',
    borrowingDate: getTodayIST(),
    interestMethod: 'simple',
    interestRate: '1',
    interestRatePeriod: 'monthly',
    durationPeriods: '12',
    durationUnit: 'months',
    paymentFrequency: 'monthly',
    repaymentStartDate: getTodayIST(),
    notes: '',
  });

  const load = async () => {
    try {
      const data = await apiGet<BorrowRow[]>('/api/v1/borrowing');
      setRows(data ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);
  useEffect(() => {
    if (pageParams?.openNew) {
      borrowIdemRef.current = newIdempotencyKey('borrow');
      setNewModal(true);
    }
  }, [pageParams?.openNew, newIdempotencyKey]);

  const submitBorrow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!borrowIdemRef.current) borrowIdemRef.current = newIdempotencyKey('borrow');
    setSubmitting(true);
    try {
      await apiPost('/api/v1/borrowing', {
        ...form,
        borrowedAmount: Number(form.borrowedAmount),
        interestRate: Number(form.interestRate) || 0,
        durationPeriods: Math.max(1, Number(form.durationPeriods) || 1),
      }, { 'Idempotency-Key': borrowIdemRef.current });
      borrowIdemRef.current = '';
      setNewModal(false);
      setForm({ ...form, lenderName: '', lenderPhone: '', borrowedAmount: '', notes: '' });
      showToast(i18n.language === 'ta' ? 'கடன் பதிவு சேமிக்கப்பட்டது' : 'Borrowing account created');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const submitRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal || submitting) return;
    if (!repayIdemRef.current) repayIdemRef.current = newIdempotencyKey('bpay');
    const idemKey = repayIdemRef.current;
    setSubmitting(true);
    try {
      await apiPost('/api/v1/payments', {
        direction: 'paid',
        borrowingAccountId: payModal.id,
        amount: Number(payForm.amount),
        paymentDate: payForm.paymentDate,
        paymentMethod: payForm.paymentMethod,
        notes: payForm.notes || null,
        idempotencyKey: idemKey,
      }, { 'Idempotency-Key': idemKey });
      repayIdemRef.current = '';
      setPayModal(null);
      showToast(i18n.language === 'ta' ? 'திருப்பிச் செலுத்தியது பதிவு செய்யப்பட்டது' : 'Repayment recorded');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const sym = prefs.currencySymbol;
  const totalPayable = rows.reduce((a, b) => a + b.totalRemaining, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('lending:borrowingTitle')}
        subtitle={`${t('lending:remainingTotal')}: ${formatMoney(totalPayable, sym)}`}
        actions={
          <button onClick={() => setNewModal(true)} className={primaryBtnCls}>
            <Plus className="w-4 h-4" />
            {t('lending:borrowMoney')}
          </button>
        }
      />

      {rows.length === 0 ? (
        <EmptyState title={t('common:noRecords')} action={<button onClick={() => setNewModal(true)} className={primaryBtnCls}>{t('lending:borrowMoney')}</button>} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {rows.map((b) => (
            <div key={b.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-[var(--text-primary)]">{b.lenderName}</h3>
                  <p className="text-xs text-[var(--text-muted)] font-num">{b.accountCode}</p>
                </div>
                <span className={`text-xs font-semibold ${b.status === 'overdue' ? 'text-[var(--color-out)]' : b.status === 'completed' ? 'text-[var(--color-in)]' : 'text-[var(--color-primary)]'}`}>
                  {t(`lending:statuses.${b.status}`)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <p className="text-[var(--text-muted)]">{t('lending:borrowedAmount')}</p>
                  <p className="font-num font-semibold text-[var(--text-primary)] mt-0.5">{formatMoney(b.borrowedAmount, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">{t('lending:totalRepaid')}</p>
                  <p className="font-num font-semibold text-[var(--color-in)] mt-0.5">{formatMoney(b.totalRepaid, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">{t('lending:remainingTotal')}</p>
                  <p className="font-num font-semibold text-[var(--color-out)] mt-0.5">{formatMoney(b.totalRemaining, sym)}</p>
                </div>
              </div>
              <div className="h-2 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden">
                <div className="h-full rounded-full bg-[var(--color-secondary)]" style={{ width: `${b.completionPercent}%` }} />
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[var(--border-subtle)]">
                <span className="text-xs text-[var(--text-muted)] font-num">
                  {t('lending:nextDueDate')}: {b.nextDueDate ? formatDisplayDate(b.nextDueDate, prefs.dateFormat, i18n.language) : '—'}
                </span>
                {b.totalRemaining > 0 && (
                  <button
                    onClick={() => {
                      repayIdemRef.current = newIdempotencyKey('bpay');
                      setPayModal(b);
                      setPayForm((p) => ({ ...p, amount: String(Math.min(b.totalRemaining, Number(b.installmentAmount))) }));
                    }}
                    className={primaryBtnCls}
                  >
                    <Landmark className="w-4 h-4" />
                    {t('lending:makeRepayment')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={newModal} onClose={() => setNewModal(false)} title={t('lending:borrowMoney')}>
        <form onSubmit={submitBorrow} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('lending:lenderName')}</label>
              <input required value={form.lenderName} onChange={(e) => setForm({ ...form, lenderName: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>{t('lending:borrowedAmount')} ({sym})</label>
              <input required type="number" step="0.01" min="1" value={form.borrowedAmount} onChange={(e) => setForm({ ...form, borrowedAmount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('lending:interestMethod')}</label>
              <select value={form.interestMethod} onChange={(e) => setForm({ ...form, interestMethod: e.target.value })} className={inputCls}>
                {['simple', 'compound', 'flat', 'reducing_balance', 'fixed'].map((m) => <option key={m} value={m}>{t(`lending:methods.${m}`)}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('lending:interestRate')}</label>
              <input type="number" step="0.01" min="0" value={form.interestRate} onChange={(e) => setForm({ ...form, interestRate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('lending:duration')} (Months)</label>
              <input type="number" min="1" value={form.durationPeriods} onChange={(e) => setForm({ ...form, durationPeriods: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('lending:repaymentStart')}</label>
              <input type="date" value={form.repaymentStartDate} onChange={(e) => setForm({ ...form, repaymentStartDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setNewModal(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" disabled={submitting} className={primaryBtnCls}>{t('common:save')}</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!payModal} onClose={() => setPayModal(null)} title={`${t('lending:makeRepayment')} · ${payModal?.lenderName || ''}`} maxWidth="max-w-md">
        {payModal && (
          <form onSubmit={submitRepay} className="space-y-4">
            <div className="rounded-lg bg-[var(--bg-surface-alt)] p-3 text-xs flex justify-between font-num">
              <span>{t('lending:remainingTotal')}</span>
              <strong>{formatMoney(payModal.totalRemaining, sym)}</strong>
            </div>
            <div>
              <label className={labelCls}>{t('common:amount')} ({sym})</label>
              <input required type="number" step="0.01" min="0.01" max={payModal.totalRemaining + 0.01} value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>{t('common:date')}</label>
              <input required type="date" value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayModal(null)} className={secondaryBtnCls}>{t('common:cancel')}</button>
              <button type="submit" disabled={submitting} className={primaryBtnCls}>{t('common:confirm')}</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export const CustomersPage: React.FC = () => {
  const { t, i18n } = useTranslation(['lending', 'common']);
  const { apiGet, apiPost, apiDelete, showToast, triggerRefresh, prefs, pageParams, refreshKey, newIdempotencyKey } = useApp();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [profile, setProfile] = useState<any>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const custIdemRef = useRef<string>('');
  const [form, setForm] = useState({ name: '', phone: '', address: '', notes: '' });

  const load = async () => {
    try {
      const data = await apiGet<Customer[]>('/api/v1/customers');
      setCustomers(data ?? []);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [refreshKey]);
  useEffect(() => {
    if (pageParams?.customerId) setSelectedId(Number(pageParams.customerId));
    if (pageParams?.openNew) {
      custIdemRef.current = newIdempotencyKey('cust');
      setModalOpen(true);
    }
  }, [pageParams, newIdempotencyKey]);

  useEffect(() => {
    if (!selectedId) {
      setProfile(null);
      return;
    }
    void apiGet(`/api/v1/customers/${selectedId}`).then(setProfile).catch(() => setProfile(null));
  }, [selectedId, apiGet, refreshKey]);

  const submitCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !form.name.trim()) return;
    if (!custIdemRef.current) custIdemRef.current = newIdempotencyKey('cust');
    setSaving(true);
    try {
      await apiPost('/api/v1/customers', form, { 'Idempotency-Key': custIdemRef.current });
      custIdemRef.current = '';
      setModalOpen(false);
      setForm({ name: '', phone: '', address: '', notes: '' });
      showToast(i18n.language === 'ta' ? 'வாடிக்கையாளர் சேர்க்கப்பட்டார்' : 'Customer added');
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const reversePayment = async (paymentId: number) => {
    if (saving) return;
    setSaving(true);
    try {
      await apiPost(`/api/v1/payments/${paymentId}/reverse`, { reason: 'User initiated reversal' });
      showToast(i18n.language === 'ta' ? 'கட்டணம் திரும்பப் பெறப்பட்டது' : 'Payment reversed (audit preserved)', 'info');
      triggerRefresh();
      if (selectedId) setProfile(await apiGet(`/api/v1/customers/${selectedId}`));
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const archiveCustomer = async (id: number) => {
    try {
      await apiDelete(`/api/v1/customers/${id}`);
      showToast(i18n.language === 'ta' ? 'வாடிக்கையாளர் காப்பகப்படுத்தப்பட்டார்' : 'Customer archived', 'info');
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const sym = prefs.currencySymbol;
  const filtered = customers.filter((c) => `${c.name} ${c.phone || ''}`.toLowerCase().includes(search.toLowerCase()));

  if (selectedId && profile) {
    const cust = profile.customer;
    const loans = profile.loans ?? [];
    const totalTarget = loans.reduce((a: number, l: any) => a + Number(l.totalRepaymentTarget), 0);
    const totalRecv = loans.reduce((a: number, l: any) => a + Number(l.totalReceived), 0);
    const pct = totalTarget > 0 ? Math.round((totalRecv / totalTarget) * 100) : 0;

    return (
      <div className="space-y-6">
        <button onClick={() => setSelectedId(null)} className={secondaryBtnCls}>
          <ArrowLeft className="w-4 h-4" />
          {t('lending:customersTitle')}
        </button>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-[var(--text-primary)]">{cust.name}</h1>
            <p className="text-sm text-[var(--text-secondary)] font-num">{cust.phone || '—'} · {cust.address || '—'}</p>
            <div className="flex flex-wrap gap-4 pt-3 text-xs font-num">
              <span>{t('lending:totalTarget')}: <strong>{formatMoney(totalTarget, sym)}</strong></span>
              <span className="text-[var(--color-in)]">{t('lending:totalReceived')}: <strong>{formatMoney(totalRecv, sym)}</strong></span>
              <span className="text-[var(--color-out)]">{t('lending:remainingTotal')}: <strong>{formatMoney(totalTarget - totalRecv, sym)}</strong></span>
            </div>
          </div>
          <ProgressRing percent={pct} size={96} strokeWidth={9} />
        </div>

        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-3">Payment History</h2>
          {(profile.payments ?? []).length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-6 text-center">{t('common:noRecords')}</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {(profile.payments ?? []).map((p: any) => (
                <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <p className="font-num font-semibold text-[var(--text-primary)]">
                      {formatMoney(p.amount, sym)} {p.isReversed && <span className="text-xs text-[var(--color-out)]">(Reversed)</span>}
                    </p>
                    <p className="text-xs text-[var(--text-muted)] font-num">
                      {formatDisplayDate(p.paymentDate, prefs.dateFormat, i18n.language)} · P: {formatMoney(p.principalAllocation, sym)} · I: {formatMoney(p.interestAllocation, sym)}
                    </p>
                  </div>
                  {!p.isReversed && !p.reversalOfPaymentId && (
                    <button onClick={() => void reversePayment(p.id)} className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-out)] hover:underline cursor-pointer">
                      <RotateCcw className="w-3.5 h-3.5" />
                      {t('lending:reversePayment')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('lending:customersTitle')}
        actions={
          <button onClick={() => setModalOpen(true)} className={primaryBtnCls}>
            <Plus className="w-4 h-4" />
            {t('lending:addCustomer')}
          </button>
        }
      />

      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-3" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('common:search') + '...'} className={`${inputCls} pl-9`} />
      </div>

      {filtered.length === 0 ? (
        <EmptyState title={t('common:noRecords')} action={<button onClick={() => setModalOpen(true)} className={primaryBtnCls}>{t('lending:addCustomer')}</button>} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((c) => (
            <div key={c.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <button onClick={() => setSelectedId(c.id)} className="text-left cursor-pointer min-w-0">
                  <p className="text-base font-bold text-[var(--text-primary)] hover:text-[var(--color-primary)] truncate">{c.name}</p>
                  <p className="text-xs text-[var(--text-muted)] font-num">{c.phone || '—'}</p>
                </button>
                <button onClick={() => void archiveCustomer(c.id)} className="p-1.5 text-[var(--text-muted)] hover:text-[var(--color-out)] cursor-pointer" title={t('common:delete')}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs font-num">
                <div><p className="text-[var(--text-muted)]">{t('lending:principal')}</p><p className="font-semibold text-[var(--text-primary)]">{formatMoney(c.principalGiven, sym)}</p></div>
                <div><p className="text-[var(--text-muted)]">{t('lending:remainingTotal')}</p><p className="font-semibold text-[var(--color-out)]">{formatMoney(c.remainingTotal, sym)}</p></div>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${c.completionPercent}%`, backgroundColor: 'var(--color-primary)' }} />
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-muted)] font-num">{c.completionPercent}% · {c.nextDueDate ? formatDisplayDate(c.nextDueDate, prefs.dateFormat, i18n.language) : '—'}</span>
                <button onClick={() => setSelectedId(c.id)} className="inline-flex items-center gap-1 font-medium text-[var(--color-primary)] hover:underline cursor-pointer">
                  <Users className="w-3.5 h-3.5" />
                  {t('common:view')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t('lending:addCustomer')} maxWidth="max-w-md">
        <form onSubmit={submitCustomer} className="space-y-4">
          <div>
            <label className={labelCls}>{t('lending:customerName')}</label>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>{t('lending:phone')}</label>
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>{t('lending:address')}</label>
            <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? t('common:loading') : t('common:save')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
