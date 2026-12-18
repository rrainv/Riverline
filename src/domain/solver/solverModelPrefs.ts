const LAST_MODEL_KEY = 'riverline.lastModel.v1';

export interface SavedModelPrefs {
  readonly path: string;
  readonly autoLoad: boolean;
}

export function loadSavedModelPrefs(): SavedModelPrefs | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LAST_MODEL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedModelPrefs>;
    if (typeof parsed.path !== 'string' || !parsed.path.trim()) return null;
    return {
      path: parsed.path.trim(),
      autoLoad: parsed.autoLoad !== false,
    };
  } catch {
    return null;
  }
}

export function saveLastModelPrefs(path: string, autoLoad = true): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const clean = path.trim();
    if (!clean) return;
    window.localStorage.setItem(
      LAST_MODEL_KEY,
      JSON.stringify({ path: clean, autoLoad } satisfies SavedModelPrefs),
    );
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function clearSavedModelPrefs(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(LAST_MODEL_KEY);
  } catch {
    // ignore
  }
}
