import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { formatDisplayDate } from '../utils/format.ts';

interface NotificationRow {
  id: number;
  type: string;
  title: string;
  message: string;
  titleTa?: string | null;
  messageTa?: string | null;
  isRead: boolean;
  relatedDate?: string | null;
  createdAt: string;
}

export const NotificationsDrawer: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { t, i18n } = useTranslation('common');
  const { apiGet, apiPut, refreshNotifications, prefs } = useApp();
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const rows = await apiGet<NotificationRow[]>('/api/v1/notifications');
      setItems(rows ?? []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const markAllRead = async () => {
    await apiPut('/api/v1/notifications/read-all');
    setItems((prev) => prev.map((x) => ({ ...x, isRead: true })));
    void refreshNotifications();
  };

  const markOne = async (id: number) => {
    await apiPut(`/api/v1/notifications/${id}/read`);
    setItems((prev) => prev.map((x) => (x.id === id ? { ...x, isRead: true } : x)));
    void refreshNotifications();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={onClose}>
      <aside
        className="w-full max-w-md h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[var(--color-primary)]" />
            <h2 className="text-base font-semibold text-[var(--text-primary)]">{t('notifications')}</h2>
          </div>
          <div className="flex items-center gap-1">
            {items.some((x) => !x.isRead) && (
              <button
                onClick={() => void markAllRead()}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                {t('markAllRead')}
              </button>
            )}
            <button onClick={onClose} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-alt)] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {loading && <p className="p-6 text-sm text-[var(--text-muted)] text-center">{t('loading')}</p>}
          {!loading && items.length === 0 && (
            <p className="p-8 text-sm text-[var(--text-muted)] text-center">{t('noNotifications')}</p>
          )}
          {!loading &&
            items.map((n) => (
              <button
                key={n.id}
                onClick={() => void markOne(n.id)}
                className={`w-full text-left px-5 py-4 hover:bg-[var(--bg-surface-alt)] transition-colors cursor-pointer ${
                  !n.isRead ? 'bg-[var(--color-primary-soft)]/50' : ''
                }`}
              >
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {i18n.language === 'ta' && n.titleTa ? n.titleTa : n.title}
                </p>
                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                  {i18n.language === 'ta' && n.messageTa ? n.messageTa : n.message}
                </p>
                <p className="text-[11px] text-[var(--text-muted)] mt-1.5 font-num">
                  {n.relatedDate ? formatDisplayDate(n.relatedDate, prefs.dateFormat, i18n.language) : ''}
                  {!n.isRead ? (i18n.language === 'ta' ? ' · புதியது' : ' · Unread') : ''}
                </p>
              </button>
            ))}
        </div>
      </aside>
    </div>
  );
};
