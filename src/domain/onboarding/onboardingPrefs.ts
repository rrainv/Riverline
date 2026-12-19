import { signal } from '@preact/signals';

export type OnboardingGoal = 'nights' | 'study' | 'solver';

export interface OnboardingState {
  readonly welcomeCompleted: boolean;
  readonly tourCompleted: boolean;
  readonly goal: OnboardingGoal;
}

const STORAGE_KEY = 'riverline.onboarding.v1';

const DEFAULT_STATE: OnboardingState = {
  welcomeCompleted: false,
  tourCompleted: false,
  goal: 'study',
};

export function loadOnboardingState(): OnboardingState {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_STATE;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<OnboardingState>;
    return {
      welcomeCompleted: Boolean(parsed.welcomeCompleted),
      tourCompleted: Boolean(parsed.tourCompleted),
      goal:
        parsed.goal === 'nights' || parsed.goal === 'solver' || parsed.goal === 'study'
          ? parsed.goal
          : 'study',
    };
  } catch {
    return DEFAULT_STATE;
  }
}

export function saveOnboardingState(patch: Partial<OnboardingState>): OnboardingState {
  const next: OnboardingState = {
    ...loadOnboardingState(),
    ...patch,
  };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage quota errors
  }
  return next;
}

/**
 * Auto-open the first-timer welcome screen only for real interactive desktop/browser users
 * who have not yet completed onboarding (never blocks automated tests or ?kit previews).
 */
export function shouldAutoOpenWelcome(): boolean {
  if (typeof window === 'undefined') return false;
  if (import.meta.env.MODE === 'test') return false;
  if (typeof navigator !== 'undefined' && (navigator.webdriver || /jsdom/i.test(navigator.userAgent))) {
    return false;
  }
  if (window.location.pathname.startsWith('/kit') || window.location.search.includes('kit')) {
    return false;
  }
  return !loadOnboardingState().welcomeCompleted;
}

/** Top-level reactive triggers so Settings, TopBar, or Command Palette can launch onboarding anytime. */
export const welcomeOpenSignal = signal<boolean>(shouldAutoOpenWelcome());
export const tourOpenSignal = signal<boolean>(false);

export function openWelcomeSetup(): void {
  tourOpenSignal.value = false;
  welcomeOpenSignal.value = true;
}

export function openBeginnerWalkthrough(): void {
  welcomeOpenSignal.value = false;
  tourOpenSignal.value = true;
}

export function closeWelcomeSetup(): void {
  welcomeOpenSignal.value = false;
}

export function closeBeginnerWalkthrough(): void {
  saveOnboardingState({ tourCompleted: true });
  tourOpenSignal.value = false;
}
