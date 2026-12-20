import React, { useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { toZonedTime } from 'date-fns-tz';
import { format } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { formatFullDate, getIndianFY } from '../utils/format.ts';

export const ClockWidget: React.FC<{ onClick?: () => void }> = ({ onClick }) => {
  const { t, i18n } = useTranslation('dashboard');
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const zoned = toZonedTime(now, 'Asia/Kolkata');
  const isoDate = format(zoned, 'yyyy-MM-dd');
  const timeStr = format(zoned, 'HH:mm:ss');
  const weekNum = format(zoned, 'I');
  const fy = getIndianFY(isoDate);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group w-full sm:w-auto flex items-center gap-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-left hover:border-[var(--color-primary)] transition-colors cursor-pointer"
    >
      <div className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--color-primary-soft)', color: 'var(--color-primary)' }}>
        <CalendarDays className="w-5 h-5" />
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-num text-base font-bold text-[var(--text-primary)] tracking-tight">{timeStr}</span>
          <span className="text-[11px] font-medium text-[var(--text-muted)]">IST</span>
        </div>
        <div className="text-xs text-[var(--text-secondary)] truncate">
          {formatFullDate(isoDate, i18n.language)}
        </div>
        <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 mt-0.5">
          <span>W{weekNum}</span>
          <span aria-hidden="true">·</span>
          <span>{t('financialYear')} {fy}</span>
        </div>
      </div>
    </button>
  );
};
