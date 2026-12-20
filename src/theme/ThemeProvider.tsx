import React, { createContext, useContext, useEffect, useState } from 'react';
import { colorThemes, type AppearanceMode, type ThemeKey, type ThemePalette } from './theme.config.ts';

interface ThemeContextValue {
  theme: ThemeKey;
  appearance: AppearanceMode;
  resolvedAppearance: 'light' | 'dark';
  palette: ThemePalette;
  setTheme: (theme: ThemeKey) => void;
  setAppearance: (mode: AppearanceMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const UI_THEME_KEY = 'finora_ui_theme';
const UI_APPEARANCE_KEY = 'finora_ui_appearance';

function getSystemAppearance(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeKey>(() => {
    const stored = typeof window !== 'undefined' ? localStorage.getItem(UI_THEME_KEY) : null;
    if (stored === 'ocean' || stored === 'emerald' || stored === 'violet' || stored === 'sunset') {
      return stored;
    }
    return 'ocean';
  });

  const [appearance, setAppearanceState] = useState<AppearanceMode>(() => {
    const stored = typeof window !== 'undefined' ? localStorage.getItem(UI_APPEARANCE_KEY) : null;
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      return stored;
    }
    return 'system';
  });

  const [systemPref, setSystemPref] = useState<'light' | 'dark'>(getSystemAppearance);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPref(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedAppearance: 'light' | 'dark' = appearance === 'system' ? systemPref : appearance;
  const palette = colorThemes[theme];

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    if (resolvedAppearance === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', resolvedAppearance === 'dark' ? '#0B1120' : '#FFFFFF');
    }
  }, [theme, resolvedAppearance]);

  const setTheme = (next: ThemeKey) => {
    setThemeState(next);
    try {
      localStorage.setItem(UI_THEME_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const setAppearance = (next: AppearanceMode) => {
    setAppearanceState(next);
    try {
      localStorage.setItem(UI_APPEARANCE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        appearance,
        resolvedAppearance,
        palette,
        setTheme,
        setAppearance,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
