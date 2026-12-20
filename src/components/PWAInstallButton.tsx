import React, { useState } from 'react';
import { Download, WifiOff, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePWAInstall, useOnlineStatus } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC<{ fullWidth?: boolean }> = ({ fullWidth = false }) => {
  const { t } = useTranslation('common');
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${fullWidth ? 'w-full' : ''}`}
        style={{ backgroundColor: 'var(--color-primary)' }}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{t('installApp')}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)] transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${fullWidth ? 'w-full' : ''}`}
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{t('installApp')}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowIOSGuide(false)}>
            <div
              className="w-full max-w-sm rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('iosInstallTitle')}</h3>
                <button
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-alt)]"
                  aria-label={t('close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-2 text-sm text-[var(--text-secondary)] list-decimal pl-5">
                <li>{t('iosInstallStep1')}</li>
                <li>{t('iosInstallStep2')}</li>
              </ol>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-lg py-2.5 text-sm font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--color-primary)' }}
              >
                {t('close')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const { t } = useTranslation('common');
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-4 left-4 right-4 md:right-auto z-50 flex items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span className="flex-1">{t('offlineNotice')}</span>
      <button
        onClick={() => window.location.reload()}
        className="inline-flex items-center gap-1 rounded-md bg-white/20 px-2.5 py-1 text-xs font-semibold hover:bg-white/30 cursor-pointer shrink-0"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        {t('retry')}
      </button>
    </div>
  );
};
