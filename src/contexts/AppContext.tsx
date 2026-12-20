import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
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

const VALID_PAGES = new Set<NavPage>([
  'dashboard',
  'finance',
  'accounts',
  'expenses',
  'income',
  'salary',
  'goals',
  'lending',
  'borrowing',
  'receivables',
  'customers',
  'collections',
  'transactions',
  'calendar',
  'dateHistory',
  'analytics',
  'reports',
  'data',
  'systemHealth',
  'settings',
]);

function readInitialPageFromHash(): NavPage {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0] as NavPage;
  return VALID_PAGES.has(raw) ? raw : 'dashboard';
}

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
  goBack: () => void;
  registerBackHandler: (handler: () => boolean) => () => void;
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
  apiPost: <T = any>(path: string, body?: any, headers?: Record<string, string>, options?: { trackSaveStatus?: boolean }) => Promise<T>;
  apiPut: <T = any>(path: string, body?: any, headers?: Record<string, string>) => Promise<T>;
  apiPatch: <T = any>(path: string, body?: any, headers?: Record<string, string>) => Promise<T>;
  apiDelete: <T = any>(path: string) => Promise<T>;
  newIdempotencyKey: (prefix?: string) => string;
  unreadCount: number;
  refreshNotifications: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function classifyHttpError(status: number, path: string, method: string, serverCode?: string, serverMsg?: string): string {
  if (status === 400) return serverMsg || 'Invalid request. Please check your entered values.';
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return serverMsg || 'You do not have permission to perform this action.';
  if (status === 404) {
    if (serverCode === 'API_ENDPOINT_NOT_FOUND') {
      console.error(`Missing API endpoint: ${method} ${path}`);
      return `Service route unavailable (${method} ${path.split('?')[0]}). Please contact support or verify deployment.`;
    }
    if (serverCode === 'NOT_FOUND') {
      return serverMsg || 'The requested financial record could not be found.';
    }
    console.error(`HTTP 404 received for ${method} ${path} (likely missing backend route or rewrite).`);
    return `Backend endpoint unavailable (${method} ${path.split('?')[0]}). Please check server deployment.`;
  }
  if (status === 409) return serverMsg || 'A conflict occurred with a newer version of this record.';
  if (status === 422) return serverMsg || 'Validation failed. Please review the highlighted fields.';
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status === 502 || status === 503) return serverMsg || 'Backend database service is temporarily unavailable. Your changes were not confirmed as saved.';
  if (status >= 500) return serverMsg || 'A server error occurred. Your changes were not confirmed as saved.';
  return serverMsg || `Unexpected response (${status}) for ${method} ${path.split('?')[0]}.`;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { i18n } = useTranslation();
  const { setTheme, setAppearance } = useTheme();
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [page, setPage] = useState<NavPage>(() => readInitialPageFromHash());
  const [pageParams, setPageParams] = useState<Record<string, any>>({});
  const [refreshKey, setRefreshKey] = useState(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  // Stack of LIFO back-handlers (modals/drawers) so Android Back closes modals before navigating!
  const backHandlersRef = useRef<Array<() => boolean>>([]);
  const navStackRef = useRef<NavPage[]>([readInitialPageFromHash()]);
  const lastRootBackRef = useRef<number>(0);

  // Authoritative save verification state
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
    }, 3400);
  }, []);

  const triggerRefresh = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  const registerBackHandler = useCallback((handler: () => boolean) => {
    backHandlersRef.current.push(handler);
    return () => {
      const idx = backHandlersRef.current.lastIndexOf(handler);
      if (idx !== -1) backHandlersRef.current.splice(idx, 1);
    };
  }, []);

  // Initialize history state once on mount so mobile Back never immediately exits
  useEffect(() => {
    const initial = readInitialPageFromHash();
    if (!window.history.state || !window.history.state.finovitaPage) {
      // Seed a root guard entry so Back from dashboard can show "Press Back again to exit"
      window.history.replaceState({ finovitaGuard: true, finovitaPage: 'dashboard' }, '', '#dashboard');
      if (initial !== 'dashboard') {
        window.history.pushState({ finovitaPage: initial }, '', `#${initial}`);
      } else {
        window.history.pushState({ finovitaPage: 'dashboard' }, '', '#dashboard');
      }
    }
  }, []);

  // Handle hardware / browser Back button (popstate)
  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      // 1. Give topmost open modal/drawer first crack at Back
      while (backHandlersRef.current.length > 0) {
        const top = backHandlersRef.current[backHandlersRef.current.length - 1];
        if (top()) {
          // Restore the history entry so closing a modal doesn't navigate away from the page
          const curPage = navStackRef.current[navStackRef.current.length - 1] || 'dashboard';
          window.history.pushState({ finovitaPage: curPage }, '', `#${curPage}`);
          return;
        }
        backHandlersRef.current.pop();
      }

      const statePage = (e.state?.finovitaPage as NavPage | undefined) || readInitialPageFromHash();
      const isGuard = Boolean(e.state?.finovitaGuard);

      // 2. Popping onto the root guard from dashboard -> double-back-to-exit warning
      if (isGuard && navStackRef.current.length <= 1) {
        const now = Date.now();
        if (now - lastRootBackRef.current < 2200) {
          // Allow normal browser/OS exit on second press
          window.history.back();
          return;
        }
        lastRootBackRef.current = now;
        window.history.pushState({ finovitaPage: 'dashboard' }, '', '#dashboard');
        showToast(
          i18n.language === 'ta'
            ? 'வெளியேற மீண்டும் Back அழுத்தவும்.'
            : 'Press Back again to exit FINOVITA.',
          'info'
        );
        return;
      }

      // 3. Normal in-app back navigation
      const target = VALID_PAGES.has(statePage) ? statePage : 'dashboard';
      if (navStackRef.current.length > 1) {
        navStackRef.current.pop();
      } else {
        navStackRef.current = [target];
      }
      setPage(target);
      setPageParams({});
      window.scrollTo({ top: 0, behavior: 'auto' });
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [showToast, i18n.language]);

  const navigate = useCallback((nextPage: NavPage, params: Record<string, any> = {}) => {
    const current = navStackRef.current[navStackRef.current.length - 1];
    if (nextPage !== current) {
      navStackRef.current.push(nextPage);
      if (navStackRef.current.length > 40) navStackRef.current.shift();
      window.history.pushState({ finovitaPage: nextPage }, '', `#${nextPage}`);
    }
    setPage(nextPage);
    setPageParams(params);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const goBack = useCallback(() => {
    if (navStackRef.current.length > 1) {
      window.history.back();
    } else {
      navigate('dashboard');
    }
  }, [navigate]);

  const newIdempotencyKey = useCallback((prefix = 'op') => {
    const rand = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return `${prefix}_${rand}`;
  }, []);

  const parseResponse = useCallback(async (res: Response, path: string, method: string, isWrite: boolean) => {
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const json = isJson ? await res.json().catch(() => null) : null;
    const reqId = json?.requestId || json?.error?.requestId || res.headers.get('X-Request-Id');
    if (reqId) setLastRequestId(reqId);

    if (res.status === 409 && json?.error?.code === 'VERSION_CONFLICT') {
      if (isWrite) {
        setSaveStatus('conflict');
        setLastSaveError(json.error.message || 'Version conflict detected.');
      }
      throw new ApiConflictError(json.error.message || 'Version conflict detected', json.error.latestRecord, reqId);
    }

    // Guard against HTML SPA fallback accidentally answering an /api/* request
    if (res.ok && !isJson) {
      const msg = `Unexpected HTML response for ${method} ${path.split('?')[0]}. Check API routing/rewrites.`;
      if (isWrite) {
        setSaveStatus('failed');
        setLastSaveError(msg);
      }
      throw new Error(msg);
    }

    if (!res.ok || (json && json.success === false)) {
      const msg = classifyHttpError(res.status, path, method, json?.error?.code, json?.error?.message);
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

  const fetchWithTimeout = useCallback(async (path: string, init: RequestInit, timeoutMs = 20000) => {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await authFetch(path, { ...init, signal: ctrl.signal });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error('Request timed out. The server may still be processing — verify before retrying.');
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        throw new Error('You are offline. Connect to the internet and retry.');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  const apiGet = useCallback(async <T = any>(path: string): Promise<T> => {
    const res = await fetchWithTimeout(path, { method: 'GET' });
    return (await parseResponse(res, path, 'GET', false)) as T;
  }, [fetchWithTimeout, parseResponse]);

  const apiPost = useCallback(async <T = any>(
    path: string,
    body?: any,
    headers?: Record<string, string>,
    options?: { trackSaveStatus?: boolean }
  ): Promise<T> => {
    const track = options?.trackSaveStatus !== false;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (track) setSaveStatus('offline');
      throw new Error('Offline — cannot confirm save until connection is restored.');
    }
    if (track) {
      setSaveStatus('saving');
      setLastSaveError(null);
    }
    try {
      const res = await fetchWithTimeout(path, {
        method: 'POST',
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return (await parseResponse(res, path, 'POST', track)) as T;
    } catch (err: any) {
      if (track && !(err instanceof ApiConflictError)) {
        setSaveStatus(!navigator.onLine ? 'offline' : 'failed');
        setLastSaveError(err?.message || 'Save failed');
      }
      throw err;
    }
  }, [fetchWithTimeout, parseResponse]);

  const apiPut = useCallback(async <T = any>(path: string, body?: any, headers?: Record<string, string>): Promise<T> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSaveStatus('offline');
      throw new Error('Offline — cannot confirm save until connection is restored.');
    }
    setSaveStatus('saving');
    setLastSaveError(null);
    try {
      const res = await fetchWithTimeout(path, {
        method: 'PUT',
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return (await parseResponse(res, path, 'PUT', true)) as T;
    } catch (err: any) {
      if (!(err instanceof ApiConflictError)) {
        setSaveStatus(!navigator.onLine ? 'offline' : 'failed');
        setLastSaveError(err?.message || 'Save failed');
      }
      throw err;
    }
  }, [fetchWithTimeout, parseResponse]);

  const apiPatch = useCallback(async <T = any>(path: string, body?: any, headers?: Record<string, string>): Promise<T> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSaveStatus('offline');
      throw new Error('Offline — cannot confirm update until connection is restored.');
    }
    setSaveStatus('saving');
    setLastSaveError(null);
    try {
      const res = await fetchWithTimeout(path, {
        method: 'PATCH',
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return (await parseResponse(res, path, 'PATCH', true)) as T;
    } catch (err: any) {
      if (!(err instanceof ApiConflictError)) {
        setSaveStatus(!navigator.onLine ? 'offline' : 'failed');
        setLastSaveError(err?.message || 'Update failed');
      }
      throw err;
    }
  }, [fetchWithTimeout, parseResponse]);

  const apiDelete = useCallback(async <T = any>(path: string): Promise<T> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSaveStatus('offline');
      throw new Error('Offline — cannot confirm archive until connection is restored.');
    }
    setSaveStatus('saving');
    try {
      const res = await fetchWithTimeout(path, { method: 'DELETE' });
      return (await parseResponse(res, path, 'DELETE', true)) as T;
    } catch (err: any) {
      setSaveStatus(!navigator.onLine ? 'offline' : 'failed');
      setLastSaveError(err?.message || 'Action failed');
      throw err;
    }
  }, [fetchWithTimeout, parseResponse]);

  const refreshNotifications = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const rows = await apiGet<Array<{ isRead: boolean }>>('/api/v1/notifications');
      setUnreadCount((rows ?? []).filter((r) => !r.isRead).length);
    } catch (err) {
      console.warn('Background notifications fetch failed:', err);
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
        } catch (err: any) {
          console.error('Failed to sync user preferences:', err);
          showToast(err?.message || 'Could not reach backend server.', 'error');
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
        goBack,
        registerBackHandler,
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
        apiPatch,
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
