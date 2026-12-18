const STORAGE_KEY = 'riverline.solverThreads.v1';

export type SolverThreadMode = 'auto' | number;

export function getRecommendedThreadCount(totalCores: number): number {
  const safe = Math.max(1, Math.floor(totalCores || 4));
  return Math.max(1, safe - 2);
}

export function loadSolverThreadCap(): SolverThreadMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'auto';
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw || raw === 'auto') return 'auto';
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 1 && n <= 64 ? n : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveSolverThreadCap(mode: SolverThreadMode): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, String(mode));
  } catch {
    // ignore storage errors
  }
}
