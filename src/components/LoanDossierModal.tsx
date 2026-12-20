import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CalendarDays,
  CheckCircle2,
  Edit3,
  History,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext.tsx';
import { Modal, inputCls, labelCls, primaryBtnCls, secondaryBtnCls } from './UI.tsx';
import { formatDisplayDate, formatMoney } from '../utils/format.ts';

type DossierTab = 'schedule' | 'payments' | 'edit' | 'history';

const STATUS_BADGE: Record<string, string> = {
  paid: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  overdue: 'bg-red-500/15 text-red-400 border-red-500/30',
  partially_paid: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  due_today: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
  rescheduled: 'bg-violet-500/15 text-violet-400 border-violet-500/30',
  cancelled: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  upcoming: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
};

export const LoanDossierModal: React.FC<{
  loanId: number | null;
  onClose: () => void;
  onChanged: () => void;
  onRecordPayment?: (loan: any, scheduleId?: number, suggestedAmount?: number) => void;
}> = ({ loanId, onClose, onChanged, onRecordPayment }) => {
  const { apiGet, apiPost, apiPut, apiPatch, showToast, prefs } = useApp();
  const sym = prefs.currencySymbol;
  const [dossier, setDossier] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<DossierTab>('schedule');
  const [saving, setSaving] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState<{ status: string; isActive: boolean } | null>(null);
  const [statusReason, setStatusReason] = useState('');

  // Editable pending schedule drafts
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [schedDrafts, setSchedDrafts] = useState<Record<number, { scheduledDate: string; scheduledAmount: string; status: string }>>({});

  // Edit terms draft
  const [editForm, setEditForm] = useState({
    totalExpectedRepayment: '',
    notes: '',
    reason: '',
    recomputeUnpaidSchedule: true,
  });

  const loadDossier = async () => {
    if (!loanId) return;
    setLoading(true);
    try {
      const data = await apiGet<any>(`/api/v1/lending/${loanId}`);
      setDossier(data);
      setEditForm({
        totalExpectedRepayment: String(Number(data.loan.totalRepaymentTarget || 0)),
        notes: data.loan.notes || '',
        reason: '',
        recomputeUnpaidSchedule: true,
      });
      const drafts: Record<number, { scheduledDate: string; scheduledAmount: string; status: string }> = {};
      for (const s of data.schedules ?? []) {
        drafts[s.id] = {
          scheduledDate: s.scheduledDate,
          scheduledAmount: String(Number(s.scheduledAmount)),
          status: s.status,
        };
      }
      setSchedDrafts(drafts);
      setEditingSchedule(false);
    } catch (err: any) {
      showToast(err.message || 'Failed to load loan details', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (loanId) {
      setTab('schedule');
      setConfirmStatus(null);
      setStatusReason('');
      void loadDossier();
    } else {
      setDossier(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loanId]);

  if (!loanId) return null;

  const loan = dossier?.loan;
  const schedules: any[] = dossier?.schedules ?? [];
  const payments: any[] = dossier?.payments ?? [];
  const versions: any[] = dossier?.recordVersions ?? [];
  const logs: any[] = dossier?.auditLogs ?? [];
  const hasPayments = loan ? Number(loan.totalReceived) > 0 : false;

  const applyStatusChange = async (nextStatus: string, nextIsActive: boolean, confirmed = false) => {
    if (!loan) return;
    const isDeactivating = ['inactive', 'cancelled', 'archived'].includes(nextStatus);
    if (hasPayments && isDeactivating && !confirmed) {
      setConfirmStatus({ status: nextStatus, isActive: nextIsActive });
      return;
    }
    setSaving(true);
    try {
      await apiPatch(`/api/v1/lending/${loan.id}/status`, {
        status: nextStatus,
        isActive: nextIsActive,
        reason: statusReason.trim() || `Status changed to ${nextStatus}`,
        confirmWithPayments: confirmed,
      });
      showToast(`Loan status updated to ${nextStatus.replace(/_/g, ' ')}`);
      setConfirmStatus(null);
      setStatusReason('');
      await loadDossier();
      onChanged();
    } catch (err: any) {
      if (err?.code === 'CONFIRM_REQUIRED') {
        setConfirmStatus({ status: nextStatus, isActive: nextIsActive });
      } else {
        showToast(err.message || 'Status update failed', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const restoreArchived = async () => {
    if (!loan) return;
    setSaving(true);
    try {
      await apiPost(`/api/v1/lending/${loan.id}/restore`);
      showToast('Archived loan restored');
      await loadDossier();
      onChanged();
    } catch (err: any) {
      showToast(err.message || 'Restore failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const draftSumPaise = schedules.reduce((acc, s) => {
    const draft = schedDrafts[s.id];
    const effStatus = draft?.status ?? s.status;
    if (effStatus === 'cancelled') return acc;
    const amt = draft ? Number(draft.scheduledAmount) : Number(s.scheduledAmount);
    return acc + Math.round((Number.isFinite(amt) ? amt : 0) * 100);
  }, 0);
  const targetPaise = loan ? Math.round(Number(loan.totalRepaymentTarget) * 100) : 0;
  const draftDiffPaise = draftSumPaise - targetPaise;

  const saveScheduleEdits = async () => {
    if (!loan) return;
    const editableRows = schedules
      .filter((s) => !(s.status === 'paid' || Number(s.actualPaidAmount) > 0))
      .map((s) => ({
        id: s.id,
        scheduledDate: schedDrafts[s.id]?.scheduledDate || s.scheduledDate,
        scheduledAmount: Number(schedDrafts[s.id]?.scheduledAmount ?? s.scheduledAmount),
        status:
          ['pending', 'rescheduled', 'cancelled', 'skipped', 'waived'].includes(schedDrafts[s.id]?.status)
            ? schedDrafts[s.id].status
            : undefined,
      }));
    if (editableRows.length === 0) return;
    setSaving(true);
    try {
      await apiPut(`/api/v1/lending/${loan.id}/schedule`, {
        reason: 'Updated pending repayment schedule',
        rows: editableRows,
      });
      showToast('Repayment schedule updated and reconciled');
      await loadDossier();
      onChanged();
    } catch (err: any) {
      showToast(err.message || 'Schedule update failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveTermEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loan) return;
    setSaving(true);
    try {
      const res = await apiPut<any>(`/api/v1/lending/${loan.id}`, {
        expectedVersion: loan.recordVersion,
        totalExpectedRepayment: Number(editForm.totalExpectedRepayment) || undefined,
        notes: editForm.notes,
        reason: editForm.reason.trim() || 'Updated loan terms',
        recomputeUnpaidSchedule: editForm.recomputeUnpaidSchedule,
      });
      if (res?.historyWarning) {
        showToast(res.historyWarning, 'info');
      } else {
        showToast('Loan updated with version history');
      }
      await loadDossier();
      onChanged();
    } catch (err: any) {
      showToast(err.message || 'Update failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const reversePayment = async (paymentId: number) => {
    setSaving(true);
    try {
      await apiPost(`/api/v1/payments/${paymentId}/reverse`, {
        reason: 'Reversed from loan dossier',
      });
      showToast('Payment reversed (audit preserved)', 'info');
      await loadDossier();
      onChanged();
    } catch (err: any) {
      showToast(err.message || 'Reversal failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={!!loanId}
      onClose={onClose}
      title={loan ? `${dossier?.customer?.name || 'Borrower'} · ${loan.accountCode}` : 'Loading loan details…'}
      maxWidth="max-w-4xl"
    >
      {loading && !loan ? (
        <div className="py-12 text-center text-sm text-[var(--text-muted)]">Loading loan dossier…</div>
      ) : loan ? (
        <div className="space-y-5">
          {/* Top Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-num">
            <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
              <p className="text-[var(--text-muted)]">Actual Given</p>
              <p className="font-bold text-[var(--text-primary)] mt-0.5">{formatMoney(loan.principalAmount, sym)}</p>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
              <p className="text-[var(--text-muted)]">Expected Return</p>
              <p className="font-bold text-[var(--text-primary)] mt-0.5">{formatMoney(loan.totalRepaymentTarget, sym)}</p>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
              <p className="text-[var(--text-muted)]">Expected Profit</p>
              <p className="font-bold text-[var(--color-primary)] mt-0.5">{formatMoney(loan.totalInterestTarget, sym)}</p>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
              <p className="text-[var(--text-muted)]">Received Profit</p>
              <p className="font-bold text-[var(--color-in)] mt-0.5">{formatMoney(loan.interestCollected, sym)}</p>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
              <p className="text-[var(--text-muted)]">Remaining</p>
              <p className="font-bold text-[var(--color-out)] mt-0.5">{formatMoney(loan.remainingTotal, sym)}</p>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
              <p className="text-[var(--text-muted)]">Advance Credit</p>
              <p className="font-bold text-cyan-400 mt-0.5">{formatMoney(loan.advanceCredit || 0, sym)}</p>
            </div>
          </div>

          {/* Editable Status Toggle Bar */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs font-semibold text-[var(--text-primary)]">Lending Active</span>
              <button
                type="button"
                disabled={saving || loan.isArchived}
                onClick={() => void applyStatusChange(loan.isActive ? 'inactive' : 'active', !loan.isActive)}
                aria-pressed={loan.isActive}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                  loan.isActive ? 'bg-emerald-500' : 'bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    loan.isActive ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
              <span className="text-xs text-[var(--text-muted)]">
                Status: <strong className="capitalize text-[var(--text-primary)]">{String(loan.status).replace(/_/g, ' ')}</strong> · v{loan.recordVersion}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {loan.isArchived ? (
                <button type="button" disabled={saving} onClick={() => void restoreArchived()} className={primaryBtnCls}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Loan
                </button>
              ) : (
                <select
                  aria-label="Loan status"
                  disabled={saving}
                  value={loan.rawStatus || loan.status}
                  onChange={(e) => {
                    const st = e.target.value;
                    void applyStatusChange(st, st === 'active' || st === 'partially_repaid');
                  }}
                  className={`${inputCls} w-auto py-1.5 text-xs`}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="partially_repaid">Partially Repaid</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="archived">Archived</option>
                </select>
              )}
            </div>
          </div>

          {/* Confirmation warning if deactivating/cancelling/archiving a loan with payments */}
          {confirmStatus && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-amber-300">
                    This loan already has {formatMoney(loan.totalReceived, sym)} in recorded payments.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    Switching it to <strong className="capitalize">{confirmStatus.status.replace(/_/g, ' ')}</strong> will preserve all schedules, payments, and audit history. Nothing will be deleted.
                  </p>
                </div>
              </div>
              <input
                placeholder="Reason (optional)"
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                className={`${inputCls} text-xs`}
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setConfirmStatus(null)} className={secondaryBtnCls}>Cancel</button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void applyStatusChange(confirmStatus.status, confirmStatus.isActive, true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                  Confirm Status Change
                </button>
              </div>
            </div>
          )}

          {/* Dossier Sub-Tabs */}
          <div className="flex flex-wrap gap-1 border-b border-[var(--border-subtle)] pb-2">
            {[
              { id: 'schedule', label: `Schedule (${schedules.length})`, icon: CalendarDays },
              { id: 'payments', label: `Payments (${payments.length})`, icon: CheckCircle2 },
              { id: 'edit', label: 'Edit Terms', icon: Edit3 },
              { id: 'history', label: `History (${versions.length})`, icon: History },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id as DossierTab)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    tab === item.id
                      ? 'bg-[var(--color-primary)] text-white'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-alt)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Schedule Tab */}
          {tab === 'schedule' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[var(--text-muted)]">
                  Paid and partially paid installments are locked to protect history. Pending rows can be edited and reconciled exactly.
                </p>
                {!loan.isArchived && schedules.some((s) => !(s.status === 'paid' || Number(s.actualPaidAmount) > 0)) && (
                  editingSchedule ? (
                    <div className="flex items-center gap-2">
                      <span className={`text-[11px] font-num font-semibold ${draftDiffPaise === 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        Sum: {formatMoney(draftSumPaise / 100, sym)} / {formatMoney(targetPaise / 100, sym)}
                        {draftDiffPaise !== 0 ? ` (diff ${formatMoney(draftDiffPaise / 100, sym)})` : ' ✓'}
                      </span>
                      <button type="button" onClick={() => setEditingSchedule(false)} className={secondaryBtnCls}>Cancel</button>
                      <button
                        type="button"
                        disabled={saving || draftDiffPaise !== 0}
                        onClick={() => void saveScheduleEdits()}
                        className={primaryBtnCls}
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save Schedule
                      </button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setEditingSchedule(true)} className={secondaryBtnCls}>
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit Pending Rows
                    </button>
                  )
                )}
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-[var(--bg-surface-alt)] text-[var(--text-muted)]">
                    <tr>
                      <th className="py-2 px-3 text-left">#</th>
                      <th className="py-2 px-3 text-left">Due Date</th>
                      <th className="py-2 px-3 text-right">Scheduled</th>
                      <th className="py-2 px-3 text-right">Paid</th>
                      <th className="py-2 px-3 text-right">Remaining</th>
                      <th className="py-2 px-3 text-left">Status</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] font-num">
                    {schedules.map((s) => {
                      const locked = s.status === 'paid' || Number(s.actualPaidAmount) > 0;
                      const cs = String(s.calendarStatus || s.status);
                      return (
                        <tr key={s.id}>
                          <td className="py-2 px-3 text-[var(--text-muted)]">{s.installmentNumber}</td>
                          <td className="py-2 px-3">
                            {editingSchedule && !locked ? (
                              <input
                                type="date"
                                value={schedDrafts[s.id]?.scheduledDate || s.scheduledDate}
                                onChange={(e) =>
                                  setSchedDrafts((prev) => ({
                                    ...prev,
                                    [s.id]: { ...prev[s.id], scheduledDate: e.target.value },
                                  }))
                                }
                                className={`${inputCls} py-1 px-2 text-xs w-36`}
                              />
                            ) : (
                              formatDisplayDate(s.scheduledDate, prefs.dateFormat, 'en')
                            )}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {editingSchedule && !locked ? (
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={schedDrafts[s.id]?.scheduledAmount ?? s.scheduledAmount}
                                onChange={(e) =>
                                  setSchedDrafts((prev) => ({
                                    ...prev,
                                    [s.id]: { ...prev[s.id], scheduledAmount: e.target.value },
                                  }))
                                }
                                className={`${inputCls} py-1 px-2 text-xs text-right w-24 ml-auto`}
                              />
                            ) : (
                              formatMoney(s.scheduledAmount, sym)
                            )}
                          </td>
                          <td className="py-2 px-3 text-right text-[var(--color-in)]">{formatMoney(s.actualPaidAmount, sym)}</td>
                          <td className="py-2 px-3 text-right text-[var(--color-out)]">{formatMoney(s.remainingAmount, sym)}</td>
                          <td className="py-2 px-3">
                            <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold capitalize ${STATUS_BADGE[cs] || STATUS_BADGE.upcoming}`}>
                              {cs.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right">
                            {!editingSchedule && !loan.isArchived && s.remainingAmount > 0 && cs !== 'cancelled' && onRecordPayment && (
                              <button
                                type="button"
                                onClick={() => onRecordPayment(loan, s.id, s.remainingAmount)}
                                className="text-[11px] font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
                              >
                                Collect
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Payments Tab */}
          {tab === 'payments' && (
            <div className="space-y-3">
              {payments.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--text-muted)]">No payments recorded yet.</p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)]">
                  {payments.map((p) => (
                    <div key={p.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-num font-bold text-[var(--text-primary)]">
                          {formatMoney(p.amount, sym)}
                          <span className="font-normal text-[var(--text-muted)] ml-2 uppercase">{p.paymentMethod}</span>
                          {p.isReversed && <span className="ml-2 text-[var(--color-out)]">(Reversed)</span>}
                          {Number(p.advanceAllocation) > 0 && (
                            <span className="ml-2 text-cyan-400">+{formatMoney(p.advanceAllocation, sym)} Advance</span>
                          )}
                        </p>
                        <p className="font-num text-[var(--text-muted)] mt-0.5">
                          {formatDisplayDate(p.paymentDate, prefs.dateFormat, 'en')} · Principal: {formatMoney(p.principalAllocation, sym)} · Profit/Int.: {formatMoney(p.interestAllocation, sym)}
                          {p.notes ? ` · ${p.notes}` : ''}
                        </p>
                      </div>
                      {!p.isReversed && !p.reversalOfPaymentId && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void reversePayment(p.id)}
                          className="inline-flex items-center gap-1 text-[var(--color-out)] hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reverse
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Edit Terms Tab */}
          {tab === 'edit' && (
            <form onSubmit={saveTermEdits} className="space-y-4">
              {hasPayments && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300 flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                  Existing paid/partial installments and payment records are strictly protected and will not be overwritten.
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Total Expected Repayment ({sym})</label>
                  <input
                    type="number"
                    step="0.01"
                    min={Math.max(0.01, Number(loan.totalReceived))}
                    value={editForm.totalExpectedRepayment}
                    onChange={(e) => setEditForm({ ...editForm, totalExpectedRepayment: e.target.value })}
                    className={`${inputCls} font-num`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Audit Reason *</label>
                  <input
                    required
                    placeholder="e.g. Agreed extension or revised return"
                    value={editForm.reason}
                    onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })}
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Notes</label>
                <input
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  className={inputCls}
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editForm.recomputeUnpaidSchedule}
                  onChange={(e) => setEditForm({ ...editForm, recomputeUnpaidSchedule: e.target.checked })}
                />
                Rebalance remaining unpaid installments to match revised total (never touches paid rows)
              </label>
              <div className="flex justify-end gap-2">
                <button type="submit" disabled={saving} className={primaryBtnCls}>
                  <Save className="w-4 h-4" />
                  Save Versioned Update
                </button>
              </div>
            </form>
          )}

          {/* History & Audit Tab */}
          {tab === 'history' && (
            <div className="space-y-4 max-h-80 overflow-y-auto">
              <div>
                <h4 className="text-xs font-semibold text-[var(--text-primary)] mb-2">Version Snapshots ({versions.length})</h4>
                <div className="space-y-2">
                  {versions.map((v) => (
                    <div key={v.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          v{v.versionNumber} · {v.actionType}
                        </span>
                        <span className="font-num text-[var(--text-muted)]">
                          {new Date(v.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-[var(--text-secondary)] mt-1">
                        {v.reason || 'Snapshot saved'}{v.actorEmail ? ` · by ${v.actorEmail}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="text-xs font-semibold text-[var(--text-primary)] mb-2">Audit Trail ({logs.length})</h4>
                <div className="space-y-1.5">
                  {logs.map((l) => (
                    <div key={l.id} className="rounded-lg bg-[var(--bg-canvas)] px-3 py-2 text-xs flex justify-between gap-3">
                      <span className="text-[var(--text-secondary)]">{l.summary}</span>
                      <span className="font-num text-[var(--text-muted)] shrink-0">{new Date(l.createdAt).toLocaleDateString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="py-8 text-center text-xs text-[var(--text-muted)]">Loan not found.</p>
      )}
    </Modal>
  );
};
