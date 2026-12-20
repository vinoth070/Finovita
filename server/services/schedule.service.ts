import { addPeriod, calendarDaysDiff, todayInTimezone } from '../utils/dates.ts';
import { addMoney, moneyStr, num, subMoney } from '../utils/money.ts';
import type { CollectionFrequency, InterestBreakdownItem } from './interest.service.ts';

export interface GeneratedScheduleRow {
  installmentNumber: number;
  scheduledDate: string;
  scheduledPrincipal: string;
  scheduledInterest: string;
  scheduledAmount: string;
  status: string;
}

export function generateScheduleRows(
  startDate: string,
  frequency: CollectionFrequency,
  breakdown: InterestBreakdownItem[],
  customIntervalDays?: number | null,
  tz = 'Asia/Kolkata'
): GeneratedScheduleRow[] {
  const today = todayInTimezone(tz);
  return breakdown.map((item, idx) => {
    const scheduledDate = idx === 0 ? startDate : addPeriod(startDate, frequency, idx, customIntervalDays);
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
    if (['paid', 'waived', 'skipped'].includes(s.status)) continue;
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
