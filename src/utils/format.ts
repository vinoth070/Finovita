import { format, parseISO, isValid } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';

export type DateFormatOption = 'DD/MM/YYYY' | 'DD MMM YYYY' | 'YYYY-MM-DD';

const TAMIL_MONTHS = [
  'ஜனவரி',
  'பிப்ரவரி',
  'மார்ச்',
  'ஏப்ரல்',
  'மே',
  'ஜூன்',
  'ஜூலை',
  'ஆகஸ்ட்',
  'செப்டம்பர்',
  'அக்டோபர்',
  'நவம்பர்',
  'டிசம்பர்',
];

const TAMIL_MONTHS_SHORT = [
  'ஜன',
  'பிப்',
  'மார்',
  'ஏப்',
  'மே',
  'ஜூன்',
  'ஜூலை',
  'ஆக',
  'செப்',
  'அக்',
  'நவ',
  'டிச',
];

const TAMIL_DAYS = [
  'ஞாயிறு',
  'திங்கள்',
  'செவ்வாய்',
  'புதன்',
  'வியாழன்',
  'வெள்ளி',
  'சனி',
];

export function formatMoney(amount: number | string | null | undefined, symbol = '₹'): string {
  const n = Number(amount ?? 0);
  if (!Number.isFinite(n)) return `${symbol}0.00`;
  const abs = Math.abs(n);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function formatMoneyCompact(amount: number | string | null | undefined, symbol = '₹'): string {
  const n = Number(amount ?? 0);
  if (!Number.isFinite(n)) return `${symbol}0`;
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}${symbol}${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}${symbol}${(abs / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${sign}${symbol}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${symbol}${abs.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export function getTodayIST(): string {
  return format(toZonedTime(new Date(), 'Asia/Kolkata'), 'yyyy-MM-dd');
}

export function formatDisplayDate(
  dateStr: string | null | undefined,
  dateFormat: DateFormatOption = 'DD MMM YYYY',
  lang = 'en'
): string {
  if (!dateStr) return '—';
  const clean = String(dateStr).slice(0, 10);
  const parsed = parseISO(clean);
  if (!isValid(parsed)) return clean;

  if (dateFormat === 'DD/MM/YYYY') return format(parsed, 'dd/MM/yyyy');
  if (dateFormat === 'YYYY-MM-DD') return format(parsed, 'yyyy-MM-dd');
  if (lang === 'ta') {
    return `${parsed.getDate()} ${TAMIL_MONTHS_SHORT[parsed.getMonth()]} ${parsed.getFullYear()}`;
  }
  return format(parsed, 'dd MMM yyyy');
}

export function formatFullDate(dateStr: string, lang = 'en'): string {
  const parsed = parseISO(dateStr.slice(0, 10));
  if (!isValid(parsed)) return dateStr;
  if (lang === 'ta') {
    return `${TAMIL_DAYS[parsed.getDay()]}, ${parsed.getDate()} ${TAMIL_MONTHS[parsed.getMonth()]} ${parsed.getFullYear()}`;
  }
  return format(parsed, 'EEEE, dd MMMM yyyy');
}

export function formatMonthYear(yearMonth: string, lang = 'en'): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  if (lang === 'ta') return `${TAMIL_MONTHS[m] ?? ''} ${y}`;
  return format(new Date(y, m, 1), 'MMMM yyyy');
}

export function getIndianFY(dateStr: string): string {
  const [yStr, mStr] = dateStr.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (m >= 4) return `FY ${y}–${String((y + 1) % 100).padStart(2, '0')}`;
  return `FY ${y - 1}–${String(y % 100).padStart(2, '0')}`;
}

export function downloadCSV(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const escapeCell = (val: string | number | null | undefined) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  // Add UTF-8 BOM for proper Tamil Excel rendering
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
