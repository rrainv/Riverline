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
/**
 * Guided tours. `welcome` is the first-run walkthrough; the others are short feature
 * tours a user starts from a room ("Show me"), the Help button or the palette.
 */
export type TourId = 'welcome' | 'deal-hand' | 'solve-spot' | 'record-review' | 'equity-ranges' | 'game-night';

export const activeTourSignal = signal<TourId | null>(null);

export interface TourEvent {
  readonly name: string;
  readonly seq: number;
}

/** The last thing a room reported doing; a tour step that waits for it advances. */
export const tourEventSignal = signal<TourEvent | null>(null);

/** Rooms call this when the user does something a tour step may be waiting for. */
export function emitTourEvent(name: string): void {
  if (activeTourSignal.value === null) return;
  tourEventSignal.value = { name, seq: (tourEventSignal.value?.seq ?? 0) + 1 };
}

export function startTour(id: TourId): void {
  // Leaving the welcome walkthrough for a feature tour counts as finishing it.
  if (activeTourSignal.value === 'welcome') saveOnboardingState({ tourCompleted: true });
  welcomeOpenSignal.value = false;
  tourEventSignal.value = null;
  activeTourSignal.value = id;
}

export function endTour(): void {
  if (activeTourSignal.value === 'welcome') saveOnboardingState({ tourCompleted: true });
  activeTourSignal.value = null;
}

export function openWelcomeSetup(): void {
  activeTourSignal.value = null;
  welcomeOpenSignal.value = true;
}

export function openBeginnerWalkthrough(): void {
  startTour('welcome');
}

export function closeWelcomeSetup(): void {
  welcomeOpenSignal.value = false;
}
