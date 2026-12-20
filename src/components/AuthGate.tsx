import React, { useState } from 'react';
import { ShieldCheck, Globe, Palette, Sun, Moon, ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { signInWithGoogle } from '../lib/firebase.ts';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { THEME_LIST } from '../theme/theme.config.ts';
import { FinoraLogo } from './FinoraLogo.tsx';
import { FinovitaHeroVisual } from './FinovitaHeroVisual.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export const AuthGate: React.FC = () => {
  const { t, i18n } = useTranslation('common');
  const { theme, setTheme, resolvedAppearance, setAppearance } = useTheme();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      console.error('Sign in failed:', err);
      setError(
        i18n.language === 'ta'
          ? 'உள்நுழைவு தோல்வியடைந்தது. மீண்டும் முயற்சிக்கவும்.'
          : 'Sign-in could not be completed. Please allow popups and try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      {/* Compact top controls */}
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-4">
        <FinoraLogo size={36} />
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => void i18n.changeLanguage(i18n.language === 'ta' ? 'en' : 'ta')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)] transition-colors cursor-pointer min-h-[38px]"
            aria-label="Toggle language"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{i18n.language === 'ta' ? 'English' : 'தமிழ்'}</span>
          </button>
          <button
            onClick={() => setAppearance(resolvedAppearance === 'dark' ? 'light' : 'dark')}
            className="inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)] transition-colors cursor-pointer min-h-[38px] min-w-[38px]"
            aria-label="Toggle light/dark mode"
          >
            {resolvedAppearance === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main split hero */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
        <div className="space-y-6">
          <p className="text-xs font-medium text-[var(--color-primary)]">
            {i18n.language === 'ta' ? 'தனிப்பட்ட நிதி · கடன் · கணக்கியல்' : 'Personal Finance · Lending · Accounting'}
          </p>
          <h1
            className="text-4xl sm:text-5xl font-bold tracking-tight text-[var(--text-primary)] leading-[1.12]"
            style={{ textWrap: 'balance' }}
          >
            {t('tagline')}
          </h1>
          <p className="text-base text-[var(--text-secondary)] max-w-xl leading-relaxed">
            {i18n.language === 'ta'
              ? 'உங்கள் செலவுகள், வருமானம், சம்பளம், கடன் கொடுத்தவை, கடன் வாங்கியவை, வட்டி கணக்கீடுகள் மற்றும் தேதி வாரியான வரலாறு ஆகியவற்றை நிரந்தர PostgreSQL தரவுத்தளத்துடன் பாதுகாப்பாக நிர்வகிக்கவும்.'
              : 'Manage expenses, income, revenue, salaries, lending, borrowing, interest schedules, and exact date-wise history with permanent PostgreSQL persistence and real-time analytics.'}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={() => void handleSignIn()}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2.5 rounded-lg px-6 py-3.5 text-sm font-semibold text-white bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] disabled:opacity-60 transition-colors cursor-pointer min-h-[48px]"
            >
              <span>{loading ? t('signingIn') : t('signIn')}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <PWAInstallButton />
          </div>

          {error && (
            <p className="text-sm text-[var(--color-out)] font-medium">{error}</p>
          )}

          {/* Theme quick picker */}
          <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <Palette className="w-3.5 h-3.5" />
              {i18n.language === 'ta' ? 'வண்ணத் தீம்:' : 'Theme:'}
            </span>
            {THEME_LIST.map((p) => (
              <button
                key={p.key}
                onClick={() => setTheme(p.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  theme === p.key
                    ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-alt)]'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: p.primary }} />
                <span>{i18n.language === 'ta' ? p.labelTa : p.labelEn}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <ShieldCheck className="w-4 h-4 text-[var(--color-primary)] shrink-0" />
            <span>
              {i18n.language === 'ta'
                ? 'பாதுகாக்கப்பட்ட Google அங்கீகாரம் · PostgreSQL நிரந்தர சேமிப்பு · IST நேர மண்டலம்'
                : 'Secured Google sign-in · Permanent PostgreSQL storage · Asia/Kolkata (IST)'}
            </span>
          </div>
        </div>

        {/* Theme-adaptive Financial Ledger Visual */}
        <div className="relative min-h-[360px] sm:min-h-[430px] lg:min-h-[480px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden flex items-center justify-center">
          <FinovitaHeroVisual />
        </div>
      </main>
    </div>
  );
};
