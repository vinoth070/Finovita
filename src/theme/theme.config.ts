export type ThemeKey = 'ocean' | 'emerald' | 'violet' | 'sunset';
export type AppearanceMode = 'light' | 'dark' | 'system';

export interface ThemePalette {
  key: ThemeKey;
  labelEn: string;
  labelTa: string;
  primary: string;
  secondary: string;
  accent: string;
  primaryDark: string;
  softLight: string;
  softDark: string;
}

export const colorThemes: Record<ThemeKey, ThemePalette> = {
  ocean: {
    key: 'ocean',
    labelEn: 'Ocean Blue',
    labelTa: 'பெருங்கடல் நீலம்',
    primary: '#3B82F6',
    secondary: '#06B6D4',
    accent: '#60A5FA',
    primaryDark: '#2563EB',
    softLight: 'rgba(59, 130, 246, 0.10)',
    softDark: 'rgba(59, 130, 246, 0.18)',
  },
  emerald: {
    key: 'emerald',
    labelEn: 'Emerald Green',
    labelTa: 'மரகத பச்சை',
    primary: '#10B981',
    secondary: '#34D399',
    accent: '#6EE7B7',
    primaryDark: '#059669',
    softLight: 'rgba(16, 185, 129, 0.10)',
    softDark: 'rgba(16, 185, 129, 0.18)',
  },
  violet: {
    key: 'violet',
    labelEn: 'Royal Violet',
    labelTa: 'அரச ஊதா',
    primary: '#8B5CF6',
    secondary: '#A78BFA',
    accent: '#C4B5FD',
    primaryDark: '#7C3AED',
    softLight: 'rgba(139, 92, 246, 0.10)',
    softDark: 'rgba(139, 92, 246, 0.18)',
  },
  sunset: {
    key: 'sunset',
    labelEn: 'Sunset Amber',
    labelTa: 'மாலை அம்பர்',
    primary: '#F59E0B',
    secondary: '#F97316',
    accent: '#FDBA74',
    primaryDark: '#D97706',
    softLight: 'rgba(245, 158, 11, 0.12)',
    softDark: 'rgba(245, 158, 11, 0.18)',
  },
};

export const THEME_LIST: ThemePalette[] = [
  colorThemes.ocean,
  colorThemes.emerald,
  colorThemes.violet,
  colorThemes.sunset,
];
