import React, { useEffect, useState } from 'react';
import { History, ArrowRight, Clock, Calendar, FileEdit, RotateCcw, PlusCircle, Archive } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { Modal } from './UI.tsx';

interface VersionRecord {
  id: number;
  entityType: string;
  entityId: number;
  versionNumber: number;
  actionType: string;
  previousValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  changedFields: string[] | null;
  transactionDate: string | null;
  requestId: string | null;
  reason: string | null;
  actorEmail: string | null;
  createdAt: string;
}

interface RecordHistoryModalProps {
  open: boolean;
  onClose: () => void;
  entityType: string;
  entityId: number | null;
  title?: string;
}

const ACTION_META: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  CREATE: { label: 'Created', icon: PlusCircle, tone: 'text-emerald-600 dark:text-emerald-400' },
  UPDATE: { label: 'Modified', icon: FileEdit, tone: 'text-[var(--color-primary)]' },
  REVERSE: { label: 'Reversed', icon: RotateCcw, tone: 'text-amber-600 dark:text-amber-400' },
  ARCHIVE: { label: 'Archived', icon: Archive, tone: 'text-[var(--color-out)]' },
  TRANSFER: { label: 'Transfer', icon: ArrowRight, tone: 'text-blue-600 dark:text-blue-400' },
};

function formatVal(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export const RecordHistoryModal: React.FC<RecordHistoryModalProps> = ({ open, onClose, entityType, entityId, title }) => {
  const { i18n } = useTranslation();
  const { apiGet } = useApp();
  const [rows, setRows] = useState<VersionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !entityId) return;
    setLoading(true);
    setError(null);
    void apiGet<VersionRecord[]>(`/api/v1/history/${entityType}/${entityId}`)
      .then((data) => setRows(data ?? []))
      .catch((err) => setError(err?.message || 'Failed to load history'))
      .finally(() => setLoading(false));
  }, [open, entityType, entityId, apiGet]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title || (i18n.language === 'ta' ? 'பதிவு மாற்ற வரலாறு' : 'Record Version History')}
      maxWidth="max-w-2xl"
    >
      {loading ? (
        <p className="py-8 text-center text-sm text-[var(--text-muted)]">
          {i18n.language === 'ta' ? 'வரலாறு ஏற்றப்படுகிறது...' : 'Loading immutable history...'}
        </p>
      ) : error ? (
        <p className="py-6 text-sm text-[var(--color-out)]">{error}</p>
      ) : rows.length === 0 ? (
        <div className="py-8 text-center space-y-2">
          <History className="w-8 h-8 mx-auto text-[var(--text-muted)]" />
          <p className="text-sm text-[var(--text-secondary)]">
            {i18n.language === 'ta'
              ? 'இந்தப் பதிவு பதிப்பு கண்காணிப்புக்கு முன்பு உருவாக்கப்பட்டது.'
              : 'No version events recorded yet for this item (records created before versioning began remain intact).'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {rows.map((v) => {
            const meta = ACTION_META[v.actionType] || ACTION_META.UPDATE;
            const Icon = meta.icon;
            const fields = Array.isArray(v.changedFields) ? v.changedFields : [];
            const ts = new Date(v.createdAt).toLocaleString(i18n.language === 'ta' ? 'ta-IN' : 'en-IN', {
              timeZone: 'Asia/Kolkata',
              dateStyle: 'medium',
              timeStyle: 'short',
            });

            return (
              <div key={v.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon className={`w-4 h-4 ${meta.tone}`} />
                    <span className={`text-xs font-semibold uppercase tracking-wide ${meta.tone}`}>
                      {meta.label} · v{v.versionNumber}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)] font-num">
                    {v.transactionDate && (
                      <span className="inline-flex items-center gap-1" title="Original transaction date">
                        <Calendar className="w-3.5 h-3.5" />
                        {v.transactionDate}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1" title="Change timestamp (IST)">
                      <Clock className="w-3.5 h-3.5" />
                      {ts} IST
                    </span>
                  </div>
                </div>

                {v.reason && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    <strong>Reason:</strong> {v.reason}
                  </p>
                )}

                {v.actionType === 'UPDATE' && v.previousValues && v.newValues && fields.length > 0 ? (
                  <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                    {fields.map((f) => (
                      <div key={f} className="px-3 py-2 text-xs grid grid-cols-1 sm:grid-cols-3 gap-1.5 items-center">
                        <span className="font-semibold text-[var(--text-primary)] capitalize">{f.replace(/([A-Z])/g, ' $1')}</span>
                        <span className="font-num text-[var(--color-out)] line-through truncate">{formatVal(v.previousValues?.[f])}</span>
                        <span className="font-num text-[var(--color-in)] flex items-center gap-1 truncate">
                          <ArrowRight className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
                          {formatVal(v.newValues?.[f])}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  v.newValues && (
                    <div className="text-xs text-[var(--text-secondary)] grid grid-cols-2 gap-x-4 gap-y-1 bg-[var(--bg-surface)] rounded-lg p-3 border border-[var(--border-subtle)]">
                      {Object.entries(v.newValues)
                        .filter(([k]) => !['userId', 'id', 'recordVersion'].includes(k))
                        .slice(0, 10)
                        .map(([k, val]) => (
                          <div key={k} className="truncate">
                            <span className="text-[var(--text-muted)] capitalize">{k.replace(/([A-Z])/g, ' $1')}: </span>
                            <span className="font-num text-[var(--text-primary)]">{formatVal(val)}</span>
                          </div>
                        ))}
                    </div>
                  )
                )}

                <div className="flex flex-wrap items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>{v.actorEmail || 'Account owner'}</span>
                  {v.requestId && <span className="font-num">{v.requestId}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
};
