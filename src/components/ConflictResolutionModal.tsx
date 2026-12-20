import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal, primaryBtnCls, secondaryBtnCls } from './UI.tsx';

interface ConflictResolutionModalProps {
  open: boolean;
  onClose: () => void;
  localChanges: Record<string, unknown> | null;
  serverRecord: Record<string, unknown> | null;
  onReloadLatest: () => void;
  onForceOverwrite?: () => void;
}

export const ConflictResolutionModal: React.FC<ConflictResolutionModalProps> = ({
  open,
  onClose,
  localChanges,
  serverRecord,
  onReloadLatest,
  onForceOverwrite,
}) => {
  const keys = Array.from(
    new Set([...Object.keys(localChanges ?? {}), ...Object.keys(serverRecord ?? {})])
  ).filter((k) => !['id', 'userId', 'createdAt', 'updatedAt', 'receiptDataUrl'].includes(k));

  return (
    <Modal open={open} onClose={onClose} title="Version Conflict Detected" maxWidth="max-w-xl">
      <div className="space-y-4">
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 flex items-start gap-2.5 text-sm text-[var(--text-primary)]">
          <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <p>
            This record was modified elsewhere before your save completed. To protect your financial history,
            FINOVITA did not overwrite the newer version automatically.
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[var(--bg-surface-alt)] text-left text-[var(--text-muted)]">
                <th className="py-2 px-3">Field</th>
                <th className="py-2 px-3">Latest Server Value</th>
                <th className="py-2 px-3">Your Unsaved Draft</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {keys.map((k) => {
                const sv = serverRecord?.[k];
                const lv = localChanges?.[k];
                const diff = String(sv ?? '') !== String(lv ?? '');
                return (
                  <tr key={k} className={diff ? 'bg-amber-500/5' : ''}>
                    <td className="py-2 px-3 font-medium text-[var(--text-primary)] capitalize">{k}</td>
                    <td className="py-2 px-3 font-num text-[var(--text-secondary)]">{sv === null || sv === undefined ? '—' : String(sv)}</td>
                    <td className={`py-2 px-3 font-num ${diff ? 'font-semibold text-[var(--color-primary)]' : 'text-[var(--text-muted)]'}`}>
                      {lv === null || lv === undefined ? '—' : String(lv)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <button type="button" onClick={onReloadLatest} className={primaryBtnCls}>
            Keep Latest Server Version
          </button>
          {onForceOverwrite && (
            <button type="button" onClick={onForceOverwrite} className={secondaryBtnCls}>
              Apply My Draft Over Latest
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};
