import { addPeriod, calendarDaysDiff, todayInTimezone } from '../utils/dates.ts';
import { addMoney, fromPaise, moneyStr, num, subMoney, toPaise } from '../utils/money.ts';
import type { CollectionFrequency, InterestBreakdownItem } from './interest.service.ts';

export type CalendarScheduleStatus =
  | 'paid'
  | 'partially_paid'
  | 'due_today'
  | 'overdue'
  | 'upcoming'
  | 'rescheduled'
  | 'cancelled';

export interface GeneratedScheduleRow {
  installmentNumber: number;
  scheduledDate: string;
  scheduledPrincipal: string;
  scheduledInterest: string;
  scheduledAmount: string;
  status: string;
}

export interface CustomScheduleInputRow {
  installmentNumber?: number;
  dueDate: string;
  amount: number;
  principal?: number;
  interest?: number;
  notes?: string;
}

export function generateScheduleRows(
  startDate: string,
  frequency: CollectionFrequency,
  breakdown: InterestBreakdownItem[],
  customIntervalDays?: number | null,
  tz = 'Asia/Kolkata'
): GeneratedScheduleRow[] {
  const today = todayInTimezone(tz);
  const normalizedFreq = frequency === 'yearly' ? 'annual' : frequency;
  return breakdown.map((item, idx) => {
    const scheduledDate =
      item.scheduledDate && /^\d{4}-\d{2}-\d{2}/.test(item.scheduledDate)
        ? item.scheduledDate.slice(0, 10)
        : idx === 0
          ? startDate.slice(0, 10)
          : addPeriod(startDate.slice(0, 10), normalizedFreq, idx, customIntervalDays);
    const status = scheduledDate < today ? 'overdue' : 'pending';
    return {
      installmentNumber: item.installmentNumber,
      scheduledDate,
      scheduledPrincipal: moneyStr(item.scheduledPrincipal),
      scheduledInterest: moneyStr(item.scheduledInterest),
      scheduledAmount: moneyStr(item.scheduledAmount),
      status,
    };
  });
}

export function validateCustomSchedule(
  totalExpected: number,
  principalAmount: number,
  rows: CustomScheduleInputRow[],
  tz = 'Asia/Kolkata'
): { ok: true; rows: GeneratedScheduleRow[] } | { ok: false; error: string } {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, error: 'Custom schedule must contain at least one installment row.' };
  }

  const targetPaise = toPaise(totalExpected);
  const principalPaise = toPaise(principalAmount);
  const totalInterestPaise = Math.max(0, targetPaise - principalPaise);
  let sumPaise = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate.slice(0, 10))) {
      return { ok: false, error: `Row ${i + 1} has an invalid due date (expected YYYY-MM-DD).` };
    }
    const amtPaise = toPaise(row.amount);
    if (amtPaise < 0) {
      return { ok: false, error: `Row ${i + 1} amount cannot be negative.` };
    }
    sumPaise += amtPaise;
  }

  if (sumPaise !== targetPaise) {
    return {
      ok: false,
      error: `Custom schedule sum (${fromPaise(sumPaise).toFixed(2)}) must exactly equal total expected repayment (${fromPaise(targetPaise).toFixed(2)}).`,
    };
  }

  const today = todayInTimezone(tz);
  let remP = principalPaise;
  let remI = totalInterestPaise;

  const sorted = [...rows]
    .map((r, idx) => ({ ...r, dueDate: r.dueDate.slice(0, 10), idx }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.idx - b.idx);

  const generated: GeneratedScheduleRow[] = sorted.map((r, idx) => {
    const amtPaise = toPaise(r.amount);
    let pPart: number;
    let iPart: number;
    if (idx === sorted.length - 1) {
      pPart = Math.min(remP, amtPaise);
      iPart = Math.max(0, amtPaise - pPart);
      remP = Math.max(0, remP - pPart);
      remI = Math.max(0, remI - iPart);
    } else if (r.principal !== undefined && r.interest !== undefined && toPaise(r.principal) + toPaise(r.interest) === amtPaise) {
      pPart = Math.min(remP, toPaise(r.principal));
      iPart = amtPaise - pPart;
      remP -= pPart;
      remI = Math.max(0, remI - iPart);
    } else {
      const ratio = targetPaise > 0 ? amtPaise / targetPaise : 1;
      pPart = Math.min(remP, Math.round(principalPaise * ratio));
      iPart = Math.max(0, amtPaise - pPart);
      remP -= pPart;
      remI = Math.max(0, remI - iPart);
    }
    return {
      installmentNumber: idx + 1,
      scheduledDate: r.dueDate,
      scheduledPrincipal: moneyStr(fromPaise(pPart)),
      scheduledInterest: moneyStr(fromPaise(iPart)),
      scheduledAmount: moneyStr(fromPaise(amtPaise)),
      status: r.dueDate < today ? 'overdue' : 'pending',
    };
  });

  return { ok: true, rows: generated };
}

export function computeCalendarStatus(
  sched: {
    scheduledDate: string;
    scheduledAmount: string | number;
    actualPaidAmount: string | number;
    status: string;
  },
  today: string
): CalendarScheduleStatus {
  const st = String(sched.status || '').toLowerCase();
  if (st === 'cancelled' || st === 'waived' || st === 'skipped') return 'cancelled';
  const scheduledPaise = toPaise(sched.scheduledAmount);
  const paidPaise = toPaise(sched.actualPaidAmount);
  if (st === 'paid' || (scheduledPaise > 0 && paidPaise >= scheduledPaise)) return 'paid';
  if (st === 'partial' || st === 'partially_paid' || paidPaise > 0) return 'partially_paid';
  if (st === 'rescheduled') {
    return sched.scheduledDate < today ? 'overdue' : 'rescheduled';
  }
  if (sched.scheduledDate === today) return 'due_today';
  if (sched.scheduledDate < today) return 'overdue';
  return 'upcoming';
}

export interface CarryoverSummary {
  previousMissedAmount: number;
  currentInstallmentAmount: number;
  combinedRecoveryAmount: number;
  missedCount: number;
  overdueDays: number;
}

export function computeMissedCarryover(
  schedules: Array<{
    scheduledDate: string;
    scheduledAmount: string | number;
    actualPaidAmount: string | number;
    status: string;
  }>,
  tz = 'Asia/Kolkata'
): CarryoverSummary {
  const today = todayInTimezone(tz);
  let previousMissedAmount = 0;
  let missedCount = 0;
  let maxOverdueDays = 0;
  let currentInstallmentAmount = 0;

  const sorted = [...schedules].sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
  for (const s of sorted) {
    if (['paid', 'waived', 'skipped', 'cancelled'].includes(s.status)) continue;
    const rem = Math.max(0, subMoney(num(s.scheduledAmount), num(s.actualPaidAmount)));
    if (rem <= 0) continue;

    if (s.scheduledDate < today) {
      previousMissedAmount = addMoney(previousMissedAmount, rem);
      missedCount += 1;
      const d = calendarDaysDiff(s.scheduledDate, today);
      if (d > maxOverdueDays) maxOverdueDays = d;
    } else if (currentInstallmentAmount === 0) {
      currentInstallmentAmount = rem;
    }
  }

  return {
    previousMissedAmount,
    currentInstallmentAmount,
    combinedRecoveryAmount: addMoney(previousMissedAmount, currentInstallmentAmount),
    missedCount,
    overdueDays: maxOverdueDays,
  };
}
