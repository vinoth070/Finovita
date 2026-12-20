import React, { useState } from 'react';
import { Download, WifiOff, RefreshCw, X, CheckCircle2, Share, MoreVertical } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePWAInstall, useOnlineStatus } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC<{ fullWidth?: boolean; compact?: boolean; showInstalledBadge?: boolean }> = ({
  fullWidth = false,
  compact = false,
  showInstalledBadge = false,
}) => {
  const { t, i18n } = useTranslation('common');
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [guideMode, setGuideMode] = useState<'ios' | 'android' | null>(null);

  if (isInstalled) {
    if (!showInstalledBadge) return null;
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{i18n.language === 'ta' ? 'நிறுவப்பட்டது' : 'App Installed'}</span>
      </span>
    );
  }

  const label = compact ? (i18n.language === 'ta' ? 'நிறுவு' : 'Install') : t('installApp');

  const btnCls = `inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
    compact ? 'px-2.5 py-1.5 text-xs min-h-[34px]' : 'px-4 py-2.5 text-sm min-h-[42px]'
  } ${fullWidth ? 'w-full' : ''}`;

  // 1. Native Chromium / Android beforeinstallprompt flow
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`${btnCls} text-white`}
        style={{ backgroundColor: 'var(--color-primary)' }}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{label}</span>
      </button>
    );
  }

  // 2. iOS Safari or Android browser-menu honest fallback guide (never fakes a native prompt)
  if (isIOS || isAndroid) {
    return (
      <>
        <button
          type="button"
          onClick={() => setGuideMode(isIOS ? 'ios' : 'android')}
          className={`${btnCls} border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)]`}
        >
          <Download className="w-4 h-4 shrink-0 text-[var(--color-primary)]" />
          <span>{label}</span>
        </button>

        {guideMode && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4" onClick={() => setGuideMode(null)}>
            <div
              className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  {guideMode === 'ios'
                    ? t('iosInstallTitle')
                    : i18n.language === 'ta'
                      ? 'Android-இல் FINOVITA நிறுவ'
                      : 'Install FINOVITA on Android'}
                </h3>
                <button
                  type="button"
                  onClick={() => setGuideMode(null)}
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-alt)] cursor-pointer"
                  aria-label={t('close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {guideMode === 'ios' ? (
                <ol className="space-y-3 text-sm text-[var(--text-secondary)]">
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">1</span>
                    <span className="inline-flex items-center gap-1 flex-wrap">
                      Tap the <Share className="w-4 h-4 inline text-[var(--color-primary)]" /> <strong>Share</strong> icon in Safari.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">2</span>
                    <span>Scroll down and select <strong>Add to Home Screen</strong>.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">3</span>
                    <span>Tap <strong>Add</strong> to confirm installing <strong>FINOVITA</strong>.</span>
                  </li>
                </ol>
              ) : (
                <ol className="space-y-3 text-sm text-[var(--text-secondary)]">
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">1</span>
                    <span className="inline-flex items-center gap-1 flex-wrap">
                      Tap the <MoreVertical className="w-4 h-4 inline text-[var(--color-primary)]" /> browser menu in Chrome.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">2</span>
                    <span>Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">3</span>
                    <span>Confirm to launch <strong>FINOVITA</strong> as a standalone app.</span>
                  </li>
                </ol>
              )}

              <button
                type="button"
                onClick={() => setGuideMode(null)}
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
