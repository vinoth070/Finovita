import { addDays, addMonths, addWeeks, addYears, differenceInCalendarDays, format, parseISO, isValid } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export function todayInTimezone(tz = DEFAULT_TIMEZONE): string {
  const zoned = toZonedTime(new Date(), tz);
  return format(zoned, 'yyyy-MM-dd');
}

export function timeNowInTimezone(tz = DEFAULT_TIMEZONE): string {
  const zoned = toZonedTime(new Date(), tz);
  return format(zoned, 'HH:mm');
}

export function parseDateOnly(dateStr: string): Date {
  const clean = String(dateStr).slice(0, 10);
  const parsed = parseISO(clean);
  if (!isValid(parsed)) {
    throw new Error(`Invalid date format: ${dateStr}`);
  }
  return parsed;
}

export function formatDateOnly(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

export function addPeriod(
  startDate: string,
  period: 'daily' | 'weekly' | 'monthly' | 'annual' | 'yearly' | 'custom',
  count: number,
  customIntervalDays?: number | null
): string {
  const d = parseDateOnly(startDate);
  if (period === 'daily') return formatDateOnly(addDays(d, count));
  if (period === 'weekly') return formatDateOnly(addWeeks(d, count));
  if (period === 'monthly') return formatDateOnly(addMonths(d, count));
  if (period === 'annual' || period === 'yearly') return formatDateOnly(addYears(d, count));
  const step = customIntervalDays && customIntervalDays > 0 ? customIntervalDays : 30;
  return formatDateOnly(addDays(d, count * step));
}

export function calendarDaysDiff(fromDate: string, toDate: string): number {
  return differenceInCalendarDays(parseDateOnly(toDate), parseDateOnly(fromDate));
}

export function getMonthRange(yearMonth: string): { start: string; end: string } {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(y, m, 0).getDate();
  const padM = String(m).padStart(2, '0');
  return {
    start: `${y}-${padM}-01`,
    end: `${y}-${padM}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function getFinancialYear(dateStr: string): string {
  const [yStr, mStr] = dateStr.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  // Indian Financial Year: April 1 to March 31
  if (m >= 4) return `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;
  return `FY ${y - 1}-${String(y % 100).padStart(2, '0')}`;
}
