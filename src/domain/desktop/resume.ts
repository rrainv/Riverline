/**
 * Where you were when the app closed: the screen (desktop only, a browser keeps it in the address)
 * and what was entered in the Solver. A convenience: anything unreadable is ignored.
 */
import { effect } from '@preact/signals';
import { activeRouteSignal, isRouteId, navigateTo, type RouteId } from '../shellState';
import { isTauriDesktop } from './desktopBridge';

const SCREEN_KEY = 'riverline.lastScreen.v1';

export function readResume(key: string): unknown {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

export function writeResume(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked storage only loses the convenience.
  }
}

/** Opens the last screen, then keeps note of the screen in front. */
export function resumeLastScreen(): void {
  if (!isTauriDesktop()) return;
  const last = readResume(SCREEN_KEY);
  if (activeRouteSignal.peek() === 'home' && isRouteId(last) && last !== 'home') navigateTo(last as RouteId);
  effect(() => {
    const route = activeRouteSignal.value;
    if (route !== 'settings' && route !== 'kit') writeResume(SCREEN_KEY, route);
  });
}
