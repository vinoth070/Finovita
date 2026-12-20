import { useEffect, useState, useCallback, useRef } from 'react';

/**
 * Stores ONLY temporary unconfirmed form drafts locally so user input is never lost
 * on refresh or failed saves. Never treated as the authoritative financial database.
 */
export function useDraftAutosave<T extends Record<string, any>>(
  draftKey: string,
  value: T,
  enabled: boolean,
  debounceMs = 600
) {
  const storageKey = `finovita_draft_${draftKey}`;
  const [hasSavedDraft, setHasSavedDraft] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem(storageKey));
    } catch {
      return false;
    }
  });
  const [draftTimestamp, setDraftTimestamp] = useState<string | null>(null);
  const isDirtyRef = useRef(false);

  // Save draft debounced while dialog/editor is open
  useEffect(() => {
    if (!enabled) return;
    isDirtyRef.current = true;
    const timer = window.setTimeout(() => {
      try {
        const payload = { value, savedAt: new Date().toISOString() };
        localStorage.setItem(storageKey, JSON.stringify(payload));
        setHasSavedDraft(true);
        setDraftTimestamp(payload.savedAt);
      } catch {
        // storage quota full — ignore gracefully
      }
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [value, enabled, storageKey, debounceMs]);

  // Warn before closing tab if user has an unconfirmed open draft
  useEffect(() => {
    if (!enabled) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [enabled]);

  const readDraft = useCallback((): T | null => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return (parsed?.value as T) ?? null;
    } catch {
      return null;
    }
  }, [storageKey]);

  const clearDraft = useCallback(() => {
    isDirtyRef.current = false;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    setHasSavedDraft(false);
    setDraftTimestamp(null);
  }, [storageKey]);

  return { hasSavedDraft, draftTimestamp, readDraft, clearDraft };
}
