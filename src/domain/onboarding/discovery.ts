import { signal } from '@preact/signals';
import { loadOnboardingState } from './onboardingPrefs';

/**
 * Which rooms and sub-tabs the user has opened, so the interface can mark the
 * ones never opened with a quiet dot. Interface state, not study data: it lives
 * in its own localStorage key. No counts, no progress, no score.
 */
export interface DiscoveryState {
  /** Room ids (`strategy`) and sub-tabs (`strategy:pushFoldIcm`) opened at least once. */
  readonly visited: readonly string[];
  /** Existing installs start with everything treated as seen. */
  readonly allSeen: boolean;
  /** Settings switch: show the dots at all. */
  readonly enabled: boolean;
}

const STORAGE_KEY = 'riverline.discovery.v1';

function readStored(): DiscoveryState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DiscoveryState>;
    return {
      visited: Array.isArray(parsed.visited) ? parsed.visited.filter((v) => typeof v === 'string') : [],
      allSeen: Boolean(parsed.allSeen),
      enabled: parsed.enabled !== false,
    };
  } catch {
    return null;
  }
}

function write(state: DiscoveryState): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage quota errors
  }
}

function initialState(): DiscoveryState {
  const stored = readStored();
  if (stored) return stored;
  // First run of this feature: an install that already finished the welcome tour has seen the app.
  const onboarding = loadOnboardingState();
  const fresh: DiscoveryState = {
    visited: [],
    allSeen: onboarding.tourCompleted,
    enabled: true,
  };
  write(fresh);
  return fresh;
}

export const discoverySignal = signal<DiscoveryState>(initialState());

export function markVisited(key: string): void {
  const state = discoverySignal.value;
  if (state.allSeen || state.visited.includes(key)) return;
  const next = { ...state, visited: [...state.visited, key] };
  discoverySignal.value = next;
  write(next);
}

export function isUnvisited(key: string): boolean {
  const state = discoverySignal.value;
  return state.enabled && !state.allSeen && !state.visited.includes(key);
}

export function setDiscoveryDotsEnabled(enabled: boolean): void {
  const next = { ...discoverySignal.value, enabled };
  discoverySignal.value = next;
  write(next);
}
