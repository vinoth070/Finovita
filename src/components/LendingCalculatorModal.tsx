import React, { useEffect, useState } from 'react';
import { Calculator, ArrowRight, AlertCircle } from 'lucide-react';
import { useApp } from '../contexts/AppContext.tsx';
import { Modal, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from './UI.tsx';
import { formatDisplayDate, formatMoney, getTodayIST } from '../utils/format.ts';

export interface CalculatorTransferPayload {
  principalAmount: string;
  hasInterest: boolean;
  interestMethod: string;
  interestRate: string;
  interestRatePeriod: string;
  fixedInterestAmount: string;
  totalExpectedRepayment: string;
  durationPeriods: string;
  durationUnit: string;
  collectionFrequency: string;
  customIntervalDays: string;
  installmentCount: string;
  repaymentStartDate: string;
}

const INTEREST_METHODS = [
  { value: 'fixed_total_return', label: 'Fixed Total Return / Fixed Profit' },
  { value: 'fixed', label: 'Fixed Interest Amount' },
  { value: 'percentage', label: 'Percentage-Based' },
  { value: 'simple', label: 'Simple Interest' },
  { value: 'compound', label: 'Compound Interest' },
  { value: 'flat', label: 'Flat Rate' },
  { value: 'reducing_balance', label: 'Reducing Balance (EMI)' },
];

export const LendingCalculatorModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onCreateLoan: (payload: CalculatorTransferPayload) => void;
}> = ({ open, onClose, onCreateLoan }) => {
  const { apiPost, prefs } = useApp();
  const sym = prefs.currencySymbol;
  const [form, setForm] = useState<CalculatorTransferPayload>({
    principalAmount: '10000',
    hasInterest: true,
    interestMethod: 'fixed_total_return',
    interestRate: '2',
    interestRatePeriod: 'monthly',
    fixedInterestAmount: '1500',
    totalExpectedRepayment: '11500',
    durationPeriods: '12',
    durationUnit: 'weeks',
    collectionFrequency: 'weekly',
    customIntervalDays: '15',
    installmentCount: '12',
    repaymentStartDate: getTodayIST(),
  });
  const [preview, setPreview] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const P = Number(form.principalAmount);
    if (!Number.isFinite(P) || P <= 0) {
      setPreview(null);
      setError('Enter a valid amount given (> 0).');
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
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
            installmentCount: Math.max(1, Number(form.installmentCount) || Number(form.durationPeriods) || 1),
            startDate: form.repaymentStartDate,
          },
          undefined,
          { trackSaveStatus: false }
        );
        setPreview(res);
      } catch (err: any) {
        setError(err.message || 'Unable to compute schedule preview.');
        setPreview(null);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [open, form, apiPost]);

  const setField = (patch: Partial<CalculatorTransferPayload>) =>
    setForm((prev) => ({ ...prev, ...patch }));

  const handleUseCalculation = () => {
    onCreateLoan(form);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="Lending & Repayment Calculator" maxWidth="max-w-4xl">
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
          <div>
            <p className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[var(--color-primary)]" />
              Is Interest / Profit Applicable?
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Select No for simple total expected repayment, or Yes to configure any of the 7 calculation methods.
            </p>
          </div>
          <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setField({ hasInterest: true })}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                form.hasInterest
                  ? 'bg-[var(--color-primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Yes
            </button>
            <button
              type="button"
              onClick={() => setField({ hasInterest: false })}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                !form.hasInterest
                  ? 'bg-[var(--color-primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              No
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className={labelCls}>Actual Amount Given ({sym})</label>
            <input
              type="number"
              step="0.01"
              min="1"
              value={form.principalAmount}
              onChange={(e) => setField({ principalAmount: e.target.value })}
              className={`${inputCls} font-num`}
            />
          </div>

          {!form.hasInterest ? (
            <div>
              <label className={labelCls}>Total Expected Repayment ({sym})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.totalExpectedRepayment}
                onChange={(e) => setField({ totalExpectedRepayment: e.target.value })}
                className={`${inputCls} font-num`}
              />
            </div>
          ) : (
            <>
              <div>
                <label className={labelCls}>Calculation Method</label>
                <select
                  value={form.interestMethod}
                  onChange={(e) => setField({ interestMethod: e.target.value })}
                  className={inputCls}
                >
                  {INTEREST_METHODS.map((m) => (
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
                    value={form.totalExpectedRepayment}
                    onChange={(e) => setField({ totalExpectedRepayment: e.target.value })}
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
                    onChange={(e) => setField({ fixedInterestAmount: e.target.value })}
                    className={`${inputCls} font-num`}
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label className={labelCls}>Interest Rate (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.interestRate}
                      onChange={(e) => setField({ interestRate: e.target.value })}
                      className={`${inputCls} font-num`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Rate Unit</label>
                    <select
                      value={form.interestRatePeriod}
                      onChange={(e) => setField({ interestRatePeriod: e.target.value })}
                      className={inputCls}
                    >
                      <option value="total">Total % (Flat on Principal)</option>
                      <option value="daily">Per Day</option>
                      <option value="weekly">Per Week</option>
                      <option value="monthly">Per Month</option>
                      <option value="annual">Per Year (Annual)</option>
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
                onChange={(e) => setField({ durationPeriods: e.target.value, installmentCount: e.target.value })}
                className={`${inputCls} font-num`}
              />
              <select
                value={form.durationUnit}
                onChange={(e) => setField({ durationUnit: e.target.value })}
                className={`${inputCls} w-28`}
              >
                <option value="days">Days</option>
                <option value="weeks">Weeks</option>
                <option value="months">Months</option>
                <option value="years">Years</option>
              </select>
            </div>
          </div>

          <div>
            <label className={labelCls}>Repayment Frequency</label>
            <select
              value={form.collectionFrequency}
              onChange={(e) => setField({ collectionFrequency: e.target.value })}
              className={inputCls}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
              <option value="custom">Custom Interval (Days)</option>
            </select>
          </div>

          {form.collectionFrequency === 'custom' && (
            <div>
              <label className={labelCls}>Every N Days</label>
              <input
                type="number"
                min="1"
                max="3650"
                value={form.customIntervalDays}
                onChange={(e) => setField({ customIntervalDays: e.target.value })}
                className={`${inputCls} font-num`}
              />
            </div>
          )}

          <div>
            <label className={labelCls}>Installments Count</label>
            <input
              type="number"
              min="1"
              max="600"
              value={form.installmentCount}
              onChange={(e) => setField({ installmentCount: e.target.value })}
              className={`${inputCls} font-num`}
            />
          </div>

          <div>
            <label className={labelCls}>First Repayment Date</label>
            <input
              type="date"
              value={form.repaymentStartDate}
              onChange={(e) => setField({ repaymentStartDate: e.target.value })}
              className={`${inputCls} font-num`}
            />
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {preview && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)]/40 p-4 space-y-3">
              <p className="text-xs font-medium text-[var(--text-secondary)]">{preview.formulaDescription}</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-num">
                <div>
                  <p className="text-[var(--text-muted)]">Actual Given</p>
                  <p className="font-bold text-[var(--text-primary)] mt-0.5">{formatMoney(preview.actualGiven, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">Expected Profit</p>
                  <p className="font-bold text-[var(--color-in)] mt-0.5">{formatMoney(preview.fixedProfit, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">Total Expected</p>
                  <p className="font-bold text-[var(--text-primary)] mt-0.5">{formatMoney(preview.totalRepayment, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">Per Installment</p>
                  <p className="font-bold text-[var(--color-primary)] mt-0.5">{formatMoney(preview.installmentAmount, sym)}</p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">First Due</p>
                  <p className="font-bold text-[var(--text-primary)] mt-0.5">
                    {preview.firstDueDate ? formatDisplayDate(preview.firstDueDate, prefs.dateFormat, 'en') : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[var(--text-muted)]">Final Due</p>
                  <p className="font-bold text-[var(--text-primary)] mt-0.5">
                    {preview.finalDueDate ? formatDisplayDate(preview.finalDueDate, prefs.dateFormat, 'en') : '—'}
                  </p>
                </div>
              </div>
              {preview.finalInstallmentAdjusted && (
                <p className="text-[11px] text-amber-400 font-medium">
                  Final installment adjusted to {formatMoney(preview.finalInstallmentAmount, sym)} for exact total reconciliation ({formatMoney(preview.totalRepayment, sym)}).
                </p>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Repayment Schedule Preview ({preview.scheduleBreakdown.length} Installments)
                </span>
                {loading && <span className="text-[11px] text-[var(--text-muted)]">Updating…</span>}
              </div>
              <div className="max-h-56 overflow-y-auto overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-[var(--bg-surface-alt)] text-[var(--text-muted)]">
                    <tr>
                      <th className="py-2 px-3 text-left font-medium">#</th>
                      <th className="py-2 px-3 text-left font-medium">Due Date</th>
                      <th className="py-2 px-3 text-right font-medium">Principal</th>
                      <th className="py-2 px-3 text-right font-medium">Profit / Int.</th>
                      <th className="py-2 px-3 text-right font-medium">Installment</th>
                      <th className="py-2 px-3 text-right font-medium">Remaining P.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] font-num">
                    {preview.scheduleBreakdown.map((row: any) => (
                      <tr key={row.installmentNumber}>
                        <td className="py-2 px-3 text-[var(--text-muted)]">{row.installmentNumber}</td>
                        <td className="py-2 px-3 text-[var(--text-primary)]">
                          {row.scheduledDate ? formatDisplayDate(row.scheduledDate, prefs.dateFormat, 'en') : '—'}
                        </td>
                        <td className="py-2 px-3 text-right text-[var(--text-secondary)]">{formatMoney(row.scheduledPrincipal, sym)}</td>
                        <td className="py-2 px-3 text-right text-[var(--color-in)]">{formatMoney(row.scheduledInterest, sym)}</td>
                        <td className="py-2 px-3 text-right font-semibold text-[var(--text-primary)]">{formatMoney(row.scheduledAmount, sym)}</td>
                        <td className="py-2 px-3 text-right text-[var(--text-muted)]">{formatMoney(row.remainingPrincipalAfter, sym)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <button type="button" onClick={onClose} className={secondaryBtnCls}>Close</button>
          <button
            type="button"
            disabled={!preview || loading}
            onClick={handleUseCalculation}
            className={primaryBtnCls}
          >
            Create Lending Record from Calculation
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </Modal>
  );
};
