import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enCommon from '../locales/en/common.json';
import enDashboard from '../locales/en/dashboard.json';
import enFinance from '../locales/en/finance.json';
import enLending from '../locales/en/lending.json';
import enAnalytics from '../locales/en/analytics.json';
import enSettings from '../locales/en/settings.json';
import enReports from '../locales/en/reports.json';

import taCommon from '../locales/ta/common.json';
import taDashboard from '../locales/ta/dashboard.json';
import taFinance from '../locales/ta/finance.json';
import taLending from '../locales/ta/lending.json';
import taAnalytics from '../locales/ta/analytics.json';
import taSettings from '../locales/ta/settings.json';
import taReports from '../locales/ta/reports.json';

const savedLang = typeof window !== 'undefined' ? localStorage.getItem('finora_lang') : null;
const initialLang = savedLang === 'ta' ? 'ta' : 'en';

i18n.use(initReactI18next).init({
  lng: initialLang,
  fallbackLng: 'en',
  defaultNS: 'common',
  resources: {
    en: {
      common: enCommon,
      dashboard: enDashboard,
      finance: enFinance,
      lending: enLending,
      analytics: enAnalytics,
      settings: enSettings,
      reports: enReports,
    },
    ta: {
      common: taCommon,
      dashboard: taDashboard,
      finance: taFinance,
      lending: taLending,
      analytics: taAnalytics,
      settings: taSettings,
      reports: taReports,
    },
  },
  interpolation: {
    escapeValue: false,
  },
});

if (typeof document !== 'undefined') {
  document.documentElement.lang = initialLang;
}

i18n.on('languageChanged', (lng) => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lng;
  }
  try {
    localStorage.setItem('finora_lang', lng);
  } catch {
    // ignore storage errors
  }
});

export default i18n;
