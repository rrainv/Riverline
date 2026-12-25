import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSolverStore, rememberSolverSetup } from '../solver/solverStore';
import { activeRouteSignal, navigateTo } from '../shellState';
import { resumeLastScreen } from './resume';

const kept = new Map<string, string>();

beforeEach(() => {
  kept.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('brings the Solver back as it was left, and ignores what it cannot read', () => {
  const first = createSolverStore();
  rememberSolverSetup(first);
  first.boardSignal.value = ['As', 'Kd', '7c'];
  first.streetSignal.value = 'flop';
  first.potBbSignal.value = 7;

  const next = createSolverStore();
  rememberSolverSetup(next);
  expect([next.streetSignal.value, next.boardSignal.value, next.potBbSignal.value]).toEqual([
    'flop',
    ['As', 'Kd', '7c'],
    7,
  ]);

  kept.set('riverline.solverSetup.v1', '{"street":"flop","board":["zz"]}');
  const fresh = createSolverStore();
  rememberSolverSetup(fresh);
  expect(fresh.streetSignal.value).toBe('river');
});

it('opens the last screen in the desktop app', () => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke: async () => undefined } });
  kept.set('riverline.lastScreen.v1', '"nights"');
  activeRouteSignal.value = 'home';
  resumeLastScreen();
  expect(activeRouteSignal.value).toBe('nights');
  navigateTo('learn', { pushHistory: false });
  expect(kept.get('riverline.lastScreen.v1')).toBe('"learn"');
});
