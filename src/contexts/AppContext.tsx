import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { useTranslation } from 'react-i18next';
import { auth, authFetch } from '../lib/firebase.ts';
import { useTheme } from '../theme/ThemeProvider.tsx';
import type { AppearanceMode, ThemeKey } from '../theme/theme.config.ts';
import type { DateFormatOption } from '../utils/format.ts';

export type NavPage =
  | 'dashboard'
  | 'finance'
  | 'accounts'
  | 'expenses'
  | 'income'
  | 'salary'
  | 'goals'
  | 'lending'
  | 'borrowing'
  | 'receivables'
  | 'customers'
  | 'collections'
  | 'transactions'
  | 'calendar'
  | 'dateHistory'
  | 'analytics'
  | 'reports'
  | 'data'
  | 'systemHealth'
  | 'settings';

export type SaveStatus =
  | 'idle'
  | 'unsaved'
  | 'saving'
  | 'saved'
  | 'failed'
  | 'offline'
  | 'syncing'
  | 'conflict';

export class ApiConflictError extends Error {
  latestRecord: any;
  requestId?: string | null;
  constructor(message: string, latestRecord: any, requestId?: string | null) {
    super(message);
    this.name = 'ApiConflictError';
    this.latestRecord = latestRecord;
    this.requestId = requestId;
  }
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'error' | 'info';
}

interface PreferencesData {
  theme: ThemeKey;
  appearance: AppearanceMode;
  language: 'en' | 'ta';
  dateFormat: DateFormatOption;
  timezone: string;
  currency: string;
  currencySymbol: string;
}

interface AppContextValue {
  user: User | null;
  authLoading: boolean;
  page: NavPage;
  pageParams: Record<string, any>;
  navigate: (nextPage: NavPage, params?: Record<string, any>) => void;
  prefs: PreferencesData;
  updatePrefs: (patch: Partial<PreferencesData>) => Promise<void>;
  refreshKey: number;
  triggerRefresh: () => void;
  toast: ToastMessage | null;
  showToast: (text: string, tone?: 'success' | 'error' | 'info') => void;
  saveStatus: SaveStatus;
  setSaveStatus: (s: SaveStatus) => void;
  lastSavedAt: string | null;
  lastSaveError: string | null;
  lastRequestId: string | null;
  apiGet: <T = any>(path: string) => Promise<T>;
  apiPost: <T = any>(path: string, body?: any, headers?: Record<string, string>) => Promise<T>;
  apiPut: <T = any>(path: string, body?: any, headers?: Record<string, string>) => Promise<T>;
  apiDelete: <T = any>(path: string) => Promise<T>;
  newIdempotencyKey: (prefix?: string) => string;
  unreadCount: number;
  refreshNotifications: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { i18n } = useTranslation();
  const { setTheme, setAppearance } = useTheme();
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [page, setPage] = useState<NavPage>('dashboard');
  const [pageParams, setPageParams] = useState<Record<string, any>>({});
  const [refreshKey, setRefreshKey] = useState(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  // Authoritative save verification state (never shows Saved before backend confirms!)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle'
  );
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [lastSaveError, setLastSaveError] = useState<string | null>(null);
  const [lastRequestId, setLastRequestId] = useState<string | null>(null);

  const [prefs, setPrefs] = useState<PreferencesData>({
    theme: 'ocean',
    appearance: 'system',
    language: i18n.language === 'ta' ? 'ta' : 'en',
    dateFormat: 'DD/MM/YYYY',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    currencySymbol: '₹',
  });

  useEffect(() => {
    const goOffline = () => setSaveStatus('offline');
    const goOnline = () => setSaveStatus((prev) => (prev === 'offline' ? 'idle' : prev));
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  const showToast = useCallback((text: string, tone: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now();
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3600);
  }, []);

  const triggerRefresh = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  const navigate = useCallback((nextPage: NavPage, params: Record<string, any> = {}) => {
    setPage(nextPage);
    setPageParams(params);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const newIdempotencyKey = useCallback((prefix = 'op') => {
    const rand = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return `${prefix}_${rand}`;
  }, []);

  const parseResponse = useCallback(async (res: Response, isWrite: boolean) => {
    const json = await res.json().catch(() => null);
    const reqId = json?.requestId || json?.error?.requestId || res.headers.get('X-Request-Id');
    if (reqId) setLastRequestId(reqId);

    if (res.status === 409 && json?.error?.code === 'VERSION_CONFLICT') {
      if (isWrite) {
        setSaveStatus('conflict');
        setLastSaveError(json.error.message || 'Version conflict detected.');
      }
      throw new ApiConflictError(json.error.message || 'Version conflict detected', json.error.latestRecord, reqId);
    }

    if (!res.ok || (json && json.success === false)) {
      const msg = json?.error?.message || `Request failed (${res.status})`;
      if (isWrite) {
        setSaveStatus(!navigator.onLine ? 'offline' : 'failed');
        setLastSaveError(msg);
      }
      throw new Error(msg);
    }

    if (isWrite) {
      setSaveStatus('saved');
      setLastSavedAt(json?.savedAt || new Date().toISOString());
      setLastSaveError(null);
    }

    return json?.data;
  }, []);

  const apiGet = useCallback(async <T = any>(path: string): Promise<T> => {
    const res = await authFetch(path);
    return (await parseResponse(res, false)) as T;
  }, [parseResponse]);

  const apiPost = useCallback(async <T = any>(path: string, body?: any, headers?: Record<string, string>): Promise<T> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSaveStatus('offline');
      throw new Error('Offline — cannot confirm save until connection is restored.');
    }
    setSaveStatus('saving');
    setLastSaveError(null);
    try {
      const res = await authFetch(path, {
        method: 'POST',
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return (await parseResponse(res, true)) as T;
    } catch (err: any) {
      if (!(err instanceof ApiConflictError)) {
        setSaveStatus(!navigator.onLine ? 'offline' : 'failed');
        setLastSaveError(err?.message || 'Save failed');
      }
      throw err;
    }
  }, [parseResponse]);

  const apiPut = useCallback(async <T = any>(path: string, body?: any, headers?: Record<string, string>): Promise<T> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSaveStatus('offline');
      throw new Error('Offline — cannot confirm save until connection is restored.');
    }
    setSaveStatus('saving');
    setLastSaveError(null);
    try {
      const res = await authFetch(path, {
        method: 'PUT',
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return (await parseResponse(res, true)) as T;
    } catch (err: any) {
      if (!(err instanceof ApiConflictError)) {
        setSaveStatus(!navigator.onLine ? 'offline' : 'failed');
        setLastSaveError(err?.message || 'Save failed');
      }
      throw err;
    }
  }, [parseResponse]);

  const apiDelete = useCallback(async <T = any>(path: string): Promise<T> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSaveStatus('offline');
      throw new Error('Offline — cannot confirm archive until connection is restored.');
    }
    setSaveStatus('saving');
    try {
      const res = await authFetch(path, { method: 'DELETE' });
      return (await parseResponse(res, true)) as T;
    } catch (err: any) {
      setSaveStatus(!navigator.onLine ? 'offline' : 'failed');
      setLastSaveError(err?.message || 'Action failed');
      throw err;
    }
  }, [parseResponse]);

  const refreshNotifications = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const rows = await apiGet<Array<{ isRead: boolean }>>('/api/v1/notifications');
      setUnreadCount((rows ?? []).filter((r) => !r.isRead).length);
    } catch {
      // ignore quietly on background poll
    }
  }, [apiGet]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthLoading(false);
      if (u) {
        try {
          const data = await apiGet<PreferencesData | null>('/api/v1/preferences');
          if (data) {
            setPrefs({
              theme: data.theme || 'ocean',
              appearance: data.appearance || 'system',
              language: data.language === 'ta' ? 'ta' : 'en',
              dateFormat: data.dateFormat || 'DD/MM/YYYY',
              timezone: data.timezone || 'Asia/Kolkata',
              currency: data.currency || 'INR',
              currencySymbol: data.currencySymbol || '₹',
            });
            if (data.theme) setTheme(data.theme);
            if (data.appearance) setAppearance(data.appearance);
            if (data.language && data.language !== i18n.language) {
              void i18n.changeLanguage(data.language);
            }
          }
          void refreshNotifications();
        } catch (err) {
          console.error('Failed to sync user preferences:', err);
        }
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updatePrefs = useCallback(
    async (patch: Partial<PreferencesData>) => {
      setPrefs((prev) => ({ ...prev, ...patch }));
      if (patch.theme) setTheme(patch.theme);
      if (patch.appearance) setAppearance(patch.appearance);
      if (patch.language) void i18n.changeLanguage(patch.language);
      if (auth.currentUser) {
        await apiPut('/api/v1/preferences', patch);
      }
    },
    [apiPut, i18n, setAppearance, setTheme]
  );

  return (
    <AppContext.Provider
      value={{
        user,
        authLoading,
        page,
        pageParams,
        navigate,
        prefs,
        updatePrefs,
        refreshKey,
        triggerRefresh,
        toast,
        showToast,
        saveStatus,
        setSaveStatus,
        lastSavedAt,
        lastSaveError,
        lastRequestId,
        apiGet,
        apiPost,
        apiPut,
        apiDelete,
        newIdempotencyKey,
        unreadCount,
        refreshNotifications,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
