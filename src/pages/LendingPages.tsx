import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Search,
  HandCoins,
  Landmark,
  Users,
  Trash2,
  RotateCcw,
  ArrowLeft,
  Calculator,
  Eye,
  Archive,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { EmptyState, Modal, PageHeader, ProgressRing, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from '../components/UI.tsx';
import { LendingCalculatorModal, type CalculatorTransferPayload } from '../components/LendingCalculatorModal.tsx';
import { LoanDossierModal } from '../components/LoanDossierModal.tsx';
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
  advanceCredit?: number;
  fixedProfit?: number;
  receivedProfit?: number;
  hasInterest?: boolean;
  isActive?: boolean;
  isArchived?: boolean;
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
  interestConfig?: { method: string; rate: string; ratePeriod: string; hasInterest?: boolean } | null;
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

const INTEREST_METHOD_OPTIONS = [
  { value: 'fixed_total_return', label: 'Fixed Total Return / Fixed Profit' },
  { value: 'fixed', label: 'Fixed Interest Amount' },
  { value: 'percentage', label: 'Percentage-Based' },
  { value: 'simple', label: 'Simple Interest' },
  { value: 'compound', label: 'Compound Interest' },
  { value: 'flat', label: 'Flat Rate' },
  { value: 'reducing_balance', label: 'Reducing Balance (EMI)' },
];

const STATUS_COLORS: Record<string, string> = {
  overdue: 'text-red-400',
  completed: 'text-emerald-400',
  inactive: 'text-slate-400',
  cancelled: 'text-slate-400',
  archived: 'text-amber-400',
  partially_repaid: 'text-cyan-400',
  active: 'text-[var(--color-primary)]',
};

export const LendingPage: React.FC = () => {
  const { t, i18n } = useTranslation(['lending', 'common']);
  const { apiGet, apiPost, showToast, triggerRefresh, prefs, pageParams, refreshKey, navigate, newIdempotencyKey } = useApp();
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [statusTab, setStatusTab] = useState<'all' | 'active' | 'inactive' | 'completed' | 'archived'>('all');
  const [newModal, setNewModal] = useState(false);
  const [calcModal, setCalcModal] = useState(false);
  const [dossierLoanId, setDossierLoanId] = useState<number | null>(null);
  const [payModal, setPayModal] = useState<{ loan: LoanRow; scheduleId?: number } | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [useCustomRows, setUseCustomRows] = useState(false);
  const [customRows, setCustomRows] = useState<Array<{ dueDate: string; amount: string }>>([]);
  const loanIdemRef = useRef<string>('');
  const payIdemRef = useRef<string>('');
  const [payForm, setPayForm] = useState({
    amount: '',
    paymentDate: getTodayIST(),
    paymentMethod: 'cash',
    reference: '',
    notes: '',
    allowAdvance: true,
  });

  const [form, setForm] = useState({
    customerId: '',
    newCustomerName: '',
    newCustomerPhone: '',
    requestedAmount: '',
    principalAmount: '',
    hasInterest: true,
    totalExpectedRepayment: '',
    lendingDate: getTodayIST(),
    interestMethod: 'fixed_total_return',
    interestRate: '2',
    interestRatePeriod: 'monthly',
    fixedInterestAmount: '',
    durationPeriods: '12',
    durationUnit: 'months',
    repaymentMethod: 'installment',
    collectionFrequency: 'monthly',
    customIntervalDays: '15',
    installmentCount: '12',
    repaymentStartDate: getTodayIST(),
    paymentMethod: 'cash',
    notes: '',
  });

  const load = async () => {
    try {
      const [l, c, sum] = await Promise.all([
        apiGet<LoanRow[]>('/api/v1/lending?includeArchived=true'),
        apiGet<Customer[]>('/api/v1/customers'),
        apiGet<any>('/api/v1/lending/analytics/summary'),
      ]);
      setLoans(l ?? []);
      setCustomers(c ?? []);
      setAnalytics(sum ?? null);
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

  // Live interest & schedule preview from authoritative server engine
  useEffect(() => {
    const P = Number(form.principalAmount);
    if (!newModal || !Number.isFinite(P) || P <= 0) {
      setPreview(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiPost(
          '/api/v1/interest/preview',
          {
            principal: P,
            hasInterest: form.hasInterest,
            method: form.hasInterest ? form.interestMethod : 'none',
            rate: form.hasInterest ? Number(form.interestRate) || 0 : 0,
            ratePeriod: form.interestRatePeriod,
            fixedInterestAmount:
              form.hasInterest && form.interestMethod === 'fixed'
                ? Number(form.fixedInterestAmount) || 0
                : undefined,
            totalExpectedRepayment:
              !form.hasInterest || form.interestMethod === 'fixed_total_return'
                ? Number(form.totalExpectedRepayment) || P
                : undefined,
            durationPeriods: Math.max(1, Number(form.durationPeriods) || 1),
            durationUnit: form.durationUnit,
            collectionFrequency: form.collectionFrequency,
            customIntervalDays:
              form.collectionFrequency === 'custom'
                ? Math.max(1, Number(form.customIntervalDays) || 15)
                : null,
            installmentCount:
              form.repaymentMethod === 'lump_sum'
                ? 1
                : Math.max(1, Number(form.installmentCount) || Number(form.durationPeriods) || 1),
            startDate: form.repaymentStartDate,
          },
          undefined,
          { trackSaveStatus: false }
        );
        setPreview(res);
      } catch {
        setPreview(null);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [
    newModal,
    form.principalAmount,
    form.hasInterest,
    form.totalExpectedRepayment,
    form.interestMethod,
    form.interestRate,
    form.interestRatePeriod,
    form.fixedInterestAmount,
    form.durationPeriods,
    form.durationUnit,
    form.collectionFrequency,
    form.customIntervalDays,
    form.installmentCount,
    form.repaymentMethod,
    form.repaymentStartDate,
    apiPost,
  ]);

  const applyCalculatorToForm = (payload: CalculatorTransferPayload) => {
    setForm((prev) => ({
      ...prev,
      principalAmount: payload.principalAmount,
      hasInterest: payload.hasInterest,
      interestMethod: payload.interestMethod,
      interestRate: payload.interestRate,
      interestRatePeriod: payload.interestRatePeriod,
      fixedInterestAmount: payload.fixedInterestAmount,
      totalExpectedRepayment: payload.totalExpectedRepayment,
      durationPeriods: payload.durationPeriods,
      durationUnit: payload.durationUnit,
      collectionFrequency: payload.collectionFrequency,
      customIntervalDays: payload.customIntervalDays,
      installmentCount: payload.installmentCount,
      repaymentStartDate: payload.repaymentStartDate,
    }));
    setUseCustomRows(false);
    loanIdemRef.current = newIdempotencyKey('loan');
    setNewModal(true);
  };

  const toggleCustomEditor = () => {
    if (!useCustomRows && preview?.scheduleBreakdown) {
      setCustomRows(
        preview.scheduleBreakdown.map((r: any) => ({
          dueDate: r.scheduledDate || form.repaymentStartDate,
          amount: String(r.scheduledAmount),
        }))
      );
      setUseCustomRows(true);
    } else {
      setUseCustomRows(false);
    }
  };

  const customSumPaise = customRows.reduce((acc, r) => acc + Math.round((Number(r.amount) || 0) * 100), 0);
  const targetPaise = preview ? Math.round(Number(preview.totalRepayment) * 100) : 0;

  const submitLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const P = Number(form.principalAmount);
    if (!Number.isFinite(P) || P <= 0) return showToast('Enter valid actual amount given', 'error');
    if (!form.customerId && !form.newCustomerName.trim()) return showToast('Select or add a borrower', 'error');
    if (useCustomRows && customSumPaise !== targetPaise) {
      return showToast('Custom schedule rows must sum exactly to total expected repayment.', 'error');
    }
    if (!loanIdemRef.current) loanIdemRef.current = newIdempotencyKey('loan');
    setSubmitting(true);
    try {
      await apiPost(
        '/api/v1/lending',
        {
          customerId: form.customerId ? Number(form.customerId) : undefined,
          newCustomerName: !form.customerId ? form.newCustomerName.trim() : undefined,
          newCustomerPhone: !form.customerId ? form.newCustomerPhone.trim() || null : undefined,
          requestedAmount: form.requestedAmount ? Number(form.requestedAmount) : null,
          principalAmount: P,
          hasInterest: form.hasInterest,
          totalExpectedRepayment:
            !form.hasInterest || form.interestMethod === 'fixed_total_return'
              ? Number(form.totalExpectedRepayment) || P
              : undefined,
          lendingDate: form.lendingDate,
          interestMethod: form.hasInterest ? form.interestMethod : 'none',
          interestRate: form.hasInterest ? Number(form.interestRate) || 0 : 0,
          interestRatePeriod: form.interestRatePeriod,
          fixedInterestAmount:
            form.hasInterest && form.interestMethod === 'fixed'
              ? Number(form.fixedInterestAmount) || 0
              : undefined,
          durationPeriods: Math.max(1, Number(form.durationPeriods) || 1),
          durationUnit: form.durationUnit,
          repaymentMethod: form.repaymentMethod,
          collectionFrequency: form.collectionFrequency,
          customIntervalDays:
            form.collectionFrequency === 'custom'
              ? Math.max(1, Number(form.customIntervalDays) || 15)
              : null,
          installmentCount:
            form.repaymentMethod === 'lump_sum'
              ? 1
              : Math.max(1, Number(form.installmentCount) || Number(form.durationPeriods) || 1),
          repaymentStartDate: form.repaymentStartDate,
          customSchedule: useCustomRows
            ? customRows.map((r) => ({ dueDate: r.dueDate, amount: Number(r.amount) || 0 }))
            : undefined,
          paymentMethod: form.paymentMethod,
          notes: form.notes || null,
        },
        { 'Idempotency-Key': loanIdemRef.current }
      );
      loanIdemRef.current = '';
      setNewModal(false);
      setUseCustomRows(false);
      setForm({ ...form, customerId: '', newCustomerName: '', newCustomerPhone: '', requestedAmount: '', principalAmount: '', totalExpectedRepayment: '', notes: '' });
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
      const res = await apiPost<any>(
        '/api/v1/payments',
        {
          direction: 'received',
          lendingAccountId: payModal.loan.id,
          scheduleId: payModal.scheduleId ?? null,
          amount: amt,
          allowAdvance: payForm.allowAdvance,
          paymentDate: payForm.paymentDate,
          paymentMethod: payForm.paymentMethod,
          reference: payForm.reference || null,
          notes: payForm.notes || null,
          idempotencyKey: idemKey,
        },
        { 'Idempotency-Key': idemKey }
      );
      payIdemRef.current = '';
      setPayModal(null);
      setPayForm({ amount: '', paymentDate: getTodayIST(), paymentMethod: 'cash', reference: '', notes: '', allowAdvance: true });
      const adv = Number(res?.advanceCredited || 0);
      showToast(
        adv > 0
          ? `Payment recorded! Excess ${formatMoney(adv, sym)} saved as advance credit.`
          : i18n.language === 'ta'
            ? 'வசூல் பதிவு செய்யப்பட்டது'
            : 'Payment collected'
      );
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const restoreLoanQuick = async (id: number) => {
    try {
      await apiPost(`/api/v1/lending/${id}/restore`);
      showToast('Loan restored');
      triggerRefresh();
      await load();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const sym = prefs.currencySymbol;
  const visibleLoans = loans.filter((l) => {
    if (statusTab === 'archived') return Boolean(l.isArchived || l.status === 'archived');
    if (l.isArchived || l.status === 'archived') return false;
    if (statusTab === 'all') return true;
    if (statusTab === 'active') return ['active', 'partially_repaid', 'overdue'].includes(l.status);
    return l.status === statusTab;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('lending:lendingTitle')}
        subtitle={
          analytics
            ? `Disbursed ${formatMoney(analytics.totalActualDisbursed, sym)} · ${t('lending:remainingTotal')}: ${formatMoney(analytics.totalOutstanding, sym)}`
            : ''
        }
        actions={
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setCalcModal(true)} className={secondaryBtnCls}>
              <Calculator className="w-4 h-4" />
              Calculator
            </button>
            <button
              onClick={() => {
                loanIdemRef.current = newIdempotencyKey('loan');
                setNewModal(true);
              }}
              className={primaryBtnCls}
            >
              <Plus className="w-4 h-4" />
              {t('lending:giveMoney')}
            </button>
          </div>
        }
      />

      {/* Authoritative Lending Analytics Summary Strip */}
      {analytics && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
            {[
              { label: 'Actual Disbursed', value: formatMoney(analytics.totalActualDisbursed, sym), cls: 'text-[var(--text-primary)]' },
              { label: 'Expected Return', value: formatMoney(analytics.totalExpectedRepayment, sym), cls: 'text-[var(--text-primary)]' },
              { label: 'Expected Profit', value: formatMoney(analytics.totalExpectedProfit, sym), cls: 'text-[var(--color-primary)]' },
              { label: 'Received Profit', value: formatMoney(analytics.actualReceivedProfit, sym), cls: 'text-emerald-400' },
              { label: 'Total Received', value: formatMoney(analytics.totalReceived, sym), cls: 'text-emerald-400' },
              { label: 'Outstanding', value: formatMoney(analytics.totalOutstanding, sym), cls: 'text-[var(--color-out)]' },
              { label: 'Advance Credit', value: formatMoney(analytics.totalAdvanceCredit || 0, sym), cls: 'text-cyan-400' },
            ].map((m) => (
              <div key={m.label} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                <p className="text-[11px] text-[var(--text-muted)]">{m.label}</p>
                <p className={`text-sm font-bold font-num mt-1 ${m.cls}`}>{m.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-num">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Today / Week</span>
              <span className="font-semibold text-[var(--text-primary)]">
                {formatMoney(analytics.collections?.daily || 0, sym)} / {formatMoney(analytics.collections?.weekly || 0, sym)}
              </span>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Month / Year</span>
              <span className="font-semibold text-[var(--text-primary)]">
                {formatMoney(analytics.collections?.monthly || 0, sym)} / {formatMoney(analytics.collections?.yearly || 0, sym)}
              </span>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Active / Inactive / Done</span>
              <span className="font-semibold text-[var(--text-primary)]">
                {analytics.activeCount} / {analytics.inactiveCount} / {analytics.completedCount}
              </span>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Overdue Loans / EMI</span>
              <span className={`font-semibold ${analytics.overdueLoansCount > 0 ? 'text-red-400' : 'text-[var(--text-primary)]'}`}>
                {analytics.overdueLoansCount} / {analytics.overdueInstallmentsCount}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] pb-2">
        {[
          { id: 'all', label: 'All' },
          { id: 'active', label: `Active (${analytics?.activeCount ?? 0})` },
          { id: 'inactive', label: `Inactive (${analytics?.inactiveCount ?? 0})` },
          { id: 'completed', label: `Completed (${analytics?.completedCount ?? 0})` },
          { id: 'archived', label: `Archived (${analytics?.archivedCount ?? 0})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusTab(tab.id as any)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              statusTab === tab.id
                ? 'bg-[var(--color-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-alt)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {visibleLoans.length === 0 ? (
        <EmptyState
          title={t('common:noRecords')}
          action={
            statusTab !== 'archived' ? (
              <button
                onClick={() => {
                  loanIdemRef.current = newIdempotencyKey('loan');
                  setNewModal(true);
                }}
                className={primaryBtnCls}
              >
                {t('lending:giveMoney')}
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleLoans.map((l) => (
            <div key={l.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    onClick={() => setDossierLoanId(l.id)}
                    className="text-base font-bold text-[var(--text-primary)] hover:text-[var(--color-primary)] cursor-pointer text-left truncate"
                  >
                    {l.customerName}
                  </button>
                  <p className="text-xs text-[var(--text-muted)] font-num mt-0.5">
                    {l.accountCode} ·{' '}
                    {l.hasInterest === false
                      ? 'No Interest / Agreed Return'
                      : l.interestConfig
                        ? `${l.interestConfig.method.replace(/_/g, ' ')}${Number(l.interestConfig.rate) > 0 ? ` · ${l.interestConfig.rate}% ${l.interestConfig.ratePeriod}` : ''}`
                        : ''}
                  </p>
                </div>
                <span className={`text-xs font-semibold capitalize ${STATUS_COLORS[l.status] || 'text-[var(--color-primary)]'}`}>
                  {String(l.status).replace(/_/g, ' ')}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <p className="text-[var(--text-muted)]">Given</p>
                  <p className="font-num font-semibold text-[var(--text-primary)] mt-0.5">{formatMoney(l.principalAmount, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">Expected</p>
                  <p className="font-num font-semibold text-[var(--text-primary)] mt-0.5">{formatMoney(l.totalRepaymentTarget, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">Received</p>
                  <p className="font-num font-semibold text-[var(--color-in)] mt-0.5">{formatMoney(l.totalReceived, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">Remaining</p>
                  <p className="font-num font-semibold text-[var(--color-out)] mt-0.5">{formatMoney(l.remainingTotal, sym)}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-3 text-[11px] font-num text-[var(--text-muted)]">
                <span>Profit: <strong className="text-[var(--text-primary)]">{formatMoney(l.totalInterestTarget, sym)}</strong> (Received: <strong className="text-emerald-400">{formatMoney(l.interestCollected, sym)}</strong>)</span>
                {(l.advanceCredit ?? 0) > 0 && (
                  <span className="text-cyan-400">Advance: <strong>{formatMoney(l.advanceCredit || 0, sym)}</strong></span>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="h-2 rounded-full bg-[var(--bg-surface-alt)] overflow-hidden">
                  <div className="h-full rounded-full transition-all" style={{ width: `${l.completionPercent}%`, backgroundColor: 'var(--color-primary)' }} />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] font-num">
                  <span>{l.completionPercent}% {t('lending:completion')}</span>
                  <span>
                    {t('lending:nextDueDate')}: {l.nextDueDate ? formatDisplayDate(l.nextDueDate, prefs.dateFormat, i18n.language) : '—'}
                  </span>
                </div>
              </div>

              {l.carryover && l.carryover.missedCount > 0 && !l.isArchived && (
                <div className="rounded-lg bg-[var(--bg-surface-alt)] px-3 py-2 text-xs">
                  <span className="font-semibold text-[var(--color-out)]">{t('lending:missedRecovery')}: </span>
                  <span className="font-num text-[var(--text-primary)]">{formatMoney(l.carryover.combinedRecoveryAmount, sym)} ({l.carryover.missedCount} missed)</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <button
                  onClick={() => setDossierLoanId(l.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Schedule & Details
                </button>
                {l.isArchived ? (
                  <button
                    onClick={() => void restoreLoanQuick(l.id)}
                    className={secondaryBtnCls}
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Restore
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      payIdemRef.current = newIdempotencyKey('lpay');
                      setPayModal({ loan: l });
                      setPayForm((p) => ({
                        ...p,
                        amount: l.remainingTotal > 0 ? String(Math.min(l.remainingTotal, Number(l.installmentAmount))) : '',
                      }));
                    }}
                    className={primaryBtnCls}
                  >
                    <HandCoins className="w-4 h-4" />
                    {l.remainingTotal > 0 ? t('lending:recordPayment') : 'Record Advance'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* New Advanced Lending Modal */}
      <Modal open={newModal} onClose={() => setNewModal(false)} title="Create Lending Record" maxWidth="max-w-3xl">
        <form onSubmit={submitLoan} className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
            <div>
              <p className="text-xs font-semibold text-[var(--text-primary)]">Interest / Profit Calculation Enabled?</p>
              <p className="text-[11px] text-[var(--text-muted)]">Choose No for simple total expected repayment, or Yes for all 7 interest methods.</p>
            </div>
            <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setForm({ ...form, hasInterest: true })}
                className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${form.hasInterest ? 'bg-[var(--color-primary)] text-white' : 'text-[var(--text-secondary)]'}`}
              >
                Yes
              </button>
              <button
                type="button"
                onClick={() => setForm({ ...form, hasInterest: false })}
                className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${!form.hasInterest ? 'bg-[var(--color-primary)] text-white' : 'text-[var(--text-secondary)]'}`}
              >
                No
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>Borrower *</label>
              <select value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} className={inputCls}>
                <option value="">+ Add New Borrower</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            {!form.customerId && (
              <>
                <div>
                  <label className={labelCls}>Borrower Full Name *</label>
                  <input required value={form.newCustomerName} onChange={(e) => setForm({ ...form, newCustomerName: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Phone (Optional)</label>
                  <input value={form.newCustomerPhone} onChange={(e) => setForm({ ...form, newCustomerPhone: e.target.value })} className={inputCls} />
                </div>
              </>
            )}
            <div>
              <label className={labelCls}>Actual Amount Given ({sym}) *</label>
              <input
                required
                type="number"
                step="0.01"
                min="1"
                placeholder="e.g. 8500"
                value={form.principalAmount}
                onChange={(e) => setForm({ ...form, principalAmount: e.target.value })}
                className={`${inputCls} font-num`}
              />
            </div>
            <div>
              <label className={labelCls}>Requested Amount (Optional)</label>
              <input
                type="number"
                step="0.01"
                min="1"
                placeholder="e.g. 10000"
                value={form.requestedAmount}
                onChange={(e) => setForm({ ...form, requestedAmount: e.target.value })}
                className={`${inputCls} font-num`}
              />
            </div>
            <div>
              <label className={labelCls}>Lending Date</label>
              <input type="date" value={form.lendingDate} onChange={(e) => setForm({ ...form, lendingDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>

            {!form.hasInterest ? (
              <div>
                <label className={labelCls}>Total Expected Repayment ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Defaults to amount given"
                  value={form.totalExpectedRepayment}
                  onChange={(e) => setForm({ ...form, totalExpectedRepayment: e.target.value })}
                  className={`${inputCls} font-num`}
                />
              </div>
            ) : (
              <>
                <div>
                  <label className={labelCls}>Interest Method</label>
                  <select value={form.interestMethod} onChange={(e) => setForm({ ...form, interestMethod: e.target.value })} className={inputCls}>
                    {INTEREST_METHOD_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>{m.label}</option>
                    ))}
                  </select>
                </div>
                {form.interestMethod === 'fixed_total_return' ? (
                  <div>
                    <label className={labelCls}>Total Expected Repayment ({sym})</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="e.g. 10000"
                      value={form.totalExpectedRepayment}
                      onChange={(e) => setForm({ ...form, totalExpectedRepayment: e.target.value })}
                      className={`${inputCls} font-num`}
                    />
                  </div>
                ) : form.interestMethod === 'fixed' ? (
                  <div>
                    <label className={labelCls}>Fixed Interest / Profit ({sym})</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.fixedInterestAmount}
                      onChange={(e) => setForm({ ...form, fixedInterestAmount: e.target.value })}
                      className={`${inputCls} font-num`}
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className={labelCls}>Interest Rate (%)</label>
                      <input type="number" step="0.01" min="0" value={form.interestRate} onChange={(e) => setForm({ ...form, interestRate: e.target.value })} className={`${inputCls} font-num`} />
                    </div>
                    <div>
                      <label className={labelCls}>Rate Unit</label>
                      <select value={form.interestRatePeriod} onChange={(e) => setForm({ ...form, interestRatePeriod: e.target.value })} className={inputCls}>
                        <option value="total">Total % (Flat on Principal)</option>
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                        <option value="annual">Yearly (Annual)</option>
                      </select>
                    </div>
                  </>
                )}
              </>
            )}

            <div>
              <label className={labelCls}>Duration</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="1"
                  max="600"
                  value={form.durationPeriods}
                  onChange={(e) => setForm({ ...form, durationPeriods: e.target.value, installmentCount: e.target.value })}
                  className={`${inputCls} font-num`}
                />
                <select value={form.durationUnit} onChange={(e) => setForm({ ...form, durationUnit: e.target.value })} className={`${inputCls} w-28`}>
                  <option value="days">Days</option>
                  <option value="weeks">Weeks</option>
                  <option value="months">Months</option>
                  <option value="years">Years</option>
                </select>
              </div>
            </div>
            <div>
              <label className={labelCls}>Repayment Frequency</label>
              <select value={form.collectionFrequency} onChange={(e) => setForm({ ...form, collectionFrequency: e.target.value })} className={inputCls}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
                <option value="custom">Custom Interval (Days)</option>
              </select>
            </div>
            {form.collectionFrequency === 'custom' && (
              <div>
                <label className={labelCls}>Custom Interval (Days)</label>
                <input type="number" min="1" max="3650" value={form.customIntervalDays} onChange={(e) => setForm({ ...form, customIntervalDays: e.target.value })} className={`${inputCls} font-num`} />
              </div>
            )}
            <div>
              <label className={labelCls}>Installments</label>
              <input type="number" min="1" max="600" value={form.installmentCount} onChange={(e) => setForm({ ...form, installmentCount: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>First Repayment Date</label>
              <input type="date" value={form.repaymentStartDate} onChange={(e) => setForm({ ...form, repaymentStartDate: e.target.value })} className={`${inputCls} font-num`} />
            </div>
            <div>
              <label className={labelCls}>Payment Method</label>
              <select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })} className={inputCls}>
                {['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other'].map((m) => (
                  <option key={m} value={m}>{t(`common:methods.${m}`)}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={labelCls}>Notes / Description</label>
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} placeholder="Optional loan notes" />
          </div>

          {preview && (
            <div className="rounded-xl border border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)]/40 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[var(--text-primary)]">{preview.formulaDescription}</p>
                <button type="button" onClick={toggleCustomEditor} className="text-[11px] font-semibold text-[var(--color-primary)] hover:underline cursor-pointer">
                  {useCustomRows ? 'Use Auto Schedule' : 'Customize Schedule Rows'}
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-num">
                <div><span className="text-[var(--text-muted)]">Expected Profit: </span><strong className="text-[var(--color-in)]">{formatMoney(preview.fixedProfit, sym)}</strong></div>
                <div><span className="text-[var(--text-muted)]">Total Expected: </span><strong className="text-[var(--text-primary)]">{formatMoney(preview.totalRepayment, sym)}</strong></div>
                <div><span className="text-[var(--text-muted)]">Installment: </span><strong className="text-[var(--text-primary)]">{formatMoney(preview.installmentAmount, sym)}</strong></div>
                <div><span className="text-[var(--text-muted)]">Final Due: </span><strong className="text-[var(--text-primary)]">{preview.finalDueDate ? formatDisplayDate(preview.finalDueDate, prefs.dateFormat, 'en') : '—'}</strong></div>
              </div>
              {preview.finalInstallmentAdjusted && !useCustomRows && (
                <p className="text-[11px] text-amber-400">
                  Final installment adjusted to {formatMoney(preview.finalInstallmentAmount, sym)} for exact total reconciliation.
                </p>
              )}

              {useCustomRows ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-num">
                    <span className="text-[var(--text-muted)]">Edit dates & amounts below (must match target exactly)</span>
                    <span className={customSumPaise === targetPaise ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                      Sum: {formatMoney(customSumPaise / 100, sym)} / {formatMoney(targetPaise / 100, sym)}
                    </span>
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {customRows.map((row, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="w-6 text-[var(--text-muted)] font-num">#{idx + 1}</span>
                        <input
                          type="date"
                          value={row.dueDate}
                          onChange={(e) => {
                            const next = [...customRows];
                            next[idx] = { ...next[idx], dueDate: e.target.value };
                            setCustomRows(next);
                          }}
                          className={`${inputCls} py-1 px-2 text-xs`}
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={row.amount}
                          onChange={(e) => {
                            const next = [...customRows];
                            next[idx] = { ...next[idx], amount: e.target.value };
                            setCustomRows(next);
                          }}
                          className={`${inputCls} py-1 px-2 text-xs font-num w-32`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="max-h-36 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  <table className="w-full text-[11px] font-num">
                    <thead className="sticky top-0 bg-[var(--bg-surface-alt)] text-[var(--text-muted)]">
                      <tr>
                        <th className="py-1.5 px-2 text-left">#</th>
                        <th className="py-1.5 px-2 text-left">Due Date</th>
                        <th className="py-1.5 px-2 text-right">Principal</th>
                        <th className="py-1.5 px-2 text-right">Profit/Int.</th>
                        <th className="py-1.5 px-2 text-right">Total Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {preview.scheduleBreakdown.map((r: any) => (
                        <tr key={r.installmentNumber}>
                          <td className="py-1 px-2 text-[var(--text-muted)]">{r.installmentNumber}</td>
                          <td className="py-1 px-2">{r.scheduledDate ? formatDisplayDate(r.scheduledDate, prefs.dateFormat, 'en') : '—'}</td>
                          <td className="py-1 px-2 text-right">{formatMoney(r.scheduledPrincipal, sym)}</td>
                          <td className="py-1 px-2 text-right text-[var(--color-in)]">{formatMoney(r.scheduledInterest, sym)}</td>
                          <td className="py-1 px-2 text-right font-semibold">{formatMoney(r.scheduledAmount, sym)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setNewModal(false)} className={secondaryBtnCls}>{t('common:cancel')}</button>
            <button
              type="submit"
              disabled={submitting || (useCustomRows && customSumPaise !== targetPaise)}
              className={primaryBtnCls}
            >
              {submitting ? t('common:loading') : 'Save Lending Record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Collection / Partial / Advance Payment Modal */}
      <Modal
        open={!!payModal}
        onClose={() => setPayModal(null)}
        title={`${t('lending:recordPayment')} · ${payModal?.loan.customerName || ''}`}
        maxWidth="max-w-md"
      >
        {payModal && (
          <form onSubmit={submitPayment} className="space-y-4">
            <div className="rounded-lg bg-[var(--bg-surface-alt)] p-3 text-xs space-y-1 font-num">
              <div className="flex justify-between">
                <span>Remaining Balance</span>
                <strong>{formatMoney(payModal.loan.remainingTotal, sym)}</strong>
              </div>
              {(payModal.loan.advanceCredit ?? 0) > 0 && (
                <div className="flex justify-between text-cyan-400">
                  <span>Existing Advance Credit</span>
                  <strong>{formatMoney(payModal.loan.advanceCredit || 0, sym)}</strong>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {Number(payModal.loan.installmentAmount) > 0 && (
                <button
                  type="button"
                  onClick={() => setPayForm((p) => ({ ...p, amount: String(Math.min(payModal.loan.remainingTotal || Number(payModal.loan.installmentAmount), Number(payModal.loan.installmentAmount))) }))}
                  className="px-2.5 py-1 rounded-md border border-[var(--border-subtle)] text-[11px] font-semibold hover:bg-[var(--bg-surface-alt)] cursor-pointer"
                >
                  Installment
                </button>
              )}
              {payModal.loan.remainingTotal > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setPayForm((p) => ({ ...p, amount: String(Math.round(payModal.loan.remainingTotal * 50) / 100) }))}
                    className="px-2.5 py-1 rounded-md border border-[var(--border-subtle)] text-[11px] font-semibold hover:bg-[var(--bg-surface-alt)] cursor-pointer"
                  >
                    Half
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayForm((p) => ({ ...p, amount: String(payModal.loan.remainingTotal) }))}
                    className="px-2.5 py-1 rounded-md border border-[var(--border-subtle)] text-[11px] font-semibold hover:bg-[var(--bg-surface-alt)] cursor-pointer"
                  >
                    Full Settlement
                  </button>
                </>
              )}
            </div>

            <div>
              <label className={labelCls}>{t('common:amount')} ({sym})</label>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                className={`${inputCls} font-num`}
              />
              {Number(payForm.amount) > payModal.loan.remainingTotal && (
                <p className="text-[11px] text-cyan-400 mt-1 font-num">
                  Excess {formatMoney(Number(payForm.amount) - payModal.loan.remainingTotal, sym)} will be saved safely as Advance Credit (never discarded).
                </p>
              )}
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
              <label className={labelCls}>Reference (Optional)</label>
              <input value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} className={inputCls} />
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

      <LendingCalculatorModal
        open={calcModal}
        onClose={() => setCalcModal(false)}
        onCreateLoan={applyCalculatorToForm}
      />

      <LoanDossierModal
        loanId={dossierLoanId}
        onClose={() => setDossierLoanId(null)}
        onChanged={() => {
          triggerRefresh();
          void load();
        }}
        onRecordPayment={(loan, scheduleId, suggestedAmount) => {
          payIdemRef.current = newIdempotencyKey('lpay');
          setDossierLoanId(null);
          setPayModal({ loan, scheduleId });
          setPayForm((p) => ({ ...p, amount: suggestedAmount ? String(suggestedAmount) : '' }));
        }}
      />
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
