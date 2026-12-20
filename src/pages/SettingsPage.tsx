import React from 'react';
import { Sun, Moon, Monitor, Globe, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { THEME_LIST, type AppearanceMode, type ThemeKey } from '../theme/theme.config.ts';
import { PageHeader, inputCls, labelCls } from '../components/UI.tsx';
import { PWAInstallButton } from '../components/PWAInstallButton.tsx';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { formatMoney, type DateFormatOption } from '../utils/format.ts';

export const SettingsPage: React.FC = () => {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const { prefs, updatePrefs, showToast } = useApp();
  const { theme, appearance, palette } = useTheme();
  const { isInstalled } = usePWAInstall();

  const saveTheme = async (key: ThemeKey) => {
    await updatePrefs({ theme: key });
    showToast(t('settings:saved'));
  };

  const saveAppearance = async (mode: AppearanceMode) => {
    await updatePrefs({ appearance: mode });
    showToast(t('settings:saved'));
  };

  const saveLang = async (lang: 'en' | 'ta') => {
    await updatePrefs({ language: lang });
    showToast(lang === 'ta' ? 'அமைப்புகள் சேமிக்கப்பட்டன' : 'Preferences saved to database.');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader title={t('settings:title')} subtitle={t('settings:subtitle')} />

      {/* Accent Color Themes */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('settings:colorTheme')}</h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {THEME_LIST.map((p) => {
            const active = theme === p.key;
            return (
              <button
                key={p.key}
                onClick={() => void saveTheme(p.key)}
                className={`rounded-xl border p-4 text-left transition-all cursor-pointer space-y-3 ${
                  active ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)]' : 'border-[var(--border-subtle)] hover:bg-[var(--bg-surface-alt)]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center -space-x-1.5">
                    <span className="w-6 h-6 rounded-full border-2 border-[var(--bg-surface)]" style={{ backgroundColor: p.primary }} />
                    <span className="w-6 h-6 rounded-full border-2 border-[var(--bg-surface)]" style={{ backgroundColor: p.secondary }} />
                    <span className="w-6 h-6 rounded-full border-2 border-[var(--bg-surface)]" style={{ backgroundColor: p.accent }} />
                  </div>
                  {active && <Check className="w-4 h-4 text-[var(--color-primary)]" />}
                </div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {i18n.language === 'ta' ? p.labelTa : p.labelEn}
                </p>
              </button>
            );
          })}
        </div>

        {/* Live Theme Preview */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs text-[var(--text-muted)]">{t('settings:livePreview')} · {t('settings:sampleBalance')}</p>
            <p className="text-2xl font-bold font-num mt-0.5" style={{ color: palette.primary }}>
              {formatMoney(145000, prefs.currencySymbol)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-4 py-2 rounded-lg text-xs font-semibold text-white" style={{ backgroundColor: palette.primary }}>
              {t('common:save')}
            </span>
            <span className="px-4 py-2 rounded-lg text-xs font-semibold" style={{ backgroundColor: 'var(--color-primary-soft)', color: palette.primary }}>
              {i18n.language === 'ta' ? palette.labelTa : palette.labelEn}
            </span>
          </div>
        </div>
      </section>

      {/* Appearance Mode */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('settings:appearance')}</h2>
        <div className="grid grid-cols-3 gap-3">
          {(
            [
              { key: 'light', label: t('settings:light'), icon: Sun },
              { key: 'dark', label: t('settings:dark'), icon: Moon },
              { key: 'system', label: t('settings:system'), icon: Monitor },
            ] as const
          ).map((mode) => {
            const Icon = mode.icon;
            const active = appearance === mode.key;
            return (
              <button
                key={mode.key}
                onClick={() => void saveAppearance(mode.key)}
                className={`rounded-xl border p-4 flex flex-col items-center gap-2 cursor-pointer transition-colors ${
                  active ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-alt)]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-xs font-semibold">{mode.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Language & Regional */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('settings:language')}</h2>
        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => void saveLang('en')}
            className={`rounded-xl border p-4 flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer ${
              i18n.language === 'en' ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            <Globe className="w-4 h-4" />
            English
          </button>
          <button
            onClick={() => void saveLang('ta')}
            className={`rounded-xl border p-4 flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer ${
              i18n.language === 'ta' ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            <Globe className="w-4 h-4" />
            தமிழ்
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <div>
            <label className={labelCls}>{t('settings:dateFormat')}</label>
            <select
              value={prefs.dateFormat}
              onChange={(e) => void updatePrefs({ dateFormat: e.target.value as DateFormatOption }).then(() => showToast(t('settings:saved')))}
              className={inputCls}
            >
              <option value="DD/MM/YYYY">DD/MM/YYYY</option>
              <option value="DD MMM YYYY">DD MMM YYYY</option>
              <option value="YYYY-MM-DD">YYYY-MM-DD</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>{t('settings:currency')}</label>
            <select
              value={prefs.currency}
              onChange={(e) => {
                const sym = e.target.value === 'USD' ? '$' : e.target.value === 'EUR' ? '€' : e.target.value === 'SGD' ? 'S$' : '₹';
                void updatePrefs({ currency: e.target.value, currencySymbol: sym }).then(() => showToast(t('settings:saved')));
              }}
              className={inputCls}
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="SGD">SGD (S$)</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>{t('settings:timezone')}</label>
            <input readOnly value={prefs.timezone} className={`${inputCls} font-num opacity-80`} />
          </div>
        </div>
      </section>

      {/* PWA Installation Card */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('settings:pwaTitle')}</h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            {isInstalled ? t('settings:alreadyInstalled') : t('settings:pwaDesc')}
          </p>
        </div>
        <PWAInstallButton showInstalledBadge />
      </section>
    </div>
  );
};
