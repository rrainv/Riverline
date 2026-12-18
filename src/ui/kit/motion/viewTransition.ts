import { motionIsInstant } from '../state';

/**
 * Runs a DOM/signal route update inside the native View Transitions API when supported
 * and motion is enabled; falls back cleanly to an immediate synchronous update otherwise.
 */
export function runViewTransition(update: () => void): void {
  if (typeof document === 'undefined' || motionIsInstant()) {
    update();
    return;
  }
  if (typeof document.startViewTransition !== 'function') {
    update();
    return;
  }
  try {
    document.startViewTransition(update);
  } catch {
    update();
  }
}
