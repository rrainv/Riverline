import { render } from 'preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { initAppearance } from './domain/appearance';
import { peekEquityStore, peekStrategyStore, resetLazyStoreCache } from './domain/lazyStores';
import { activeTourSignal, welcomeOpenSignal } from './domain/onboarding/onboardingPrefs';
import {
  activeRouteSignal,
  focusModeSignal,
  openPalette,
  paletteOpenSignal,
  railCollapsedSignal,
  settingsSectionSignal,
} from './domain/shellState';
import { getSharedSolverStore } from './domain/solver';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function waitUntil(pred: () => boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for async App state');
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 15));
  }
}

// Load the lazily imported rooms up front so no dynamic import resolves after the test environment is torn down.
beforeAll(async () => {
  await Promise.all([
    import('./ui/kit/sheet/KitSheet'),
    import('./ui/rooms/equity'),
    import('./ui/rooms/hand'),
    import('./ui/rooms/learn'),
    import('./ui/rooms/nights'),
    import('./ui/rooms/review'),
    import('./ui/rooms/SettingsRoom'),
    import('./ui/rooms/strategy'),
    import('./ui/rooms/training'),
  ]);
}, 60_000);

describe('App keyboard routing and CommandPalette spot intent wiring', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
    initAppearance();
    resetLazyStoreCache();
    activeRouteSignal.value = 'home';
    railCollapsedSignal.value = true;
    focusModeSignal.value = false;
    paletteOpenSignal.value = false;
    welcomeOpenSignal.value = false;
    activeTourSignal.value = null;
    settingsSectionSignal.value = 'appearance';

    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (host.firstChild) {
      render(null, host);
    }
    host.remove();
    paletteOpenSignal.value = false;
    activeRouteSignal.value = 'home';
  });

  it('stays in the room when digits are typed next to an amount', async () => {
    render(<App />, host);
    await flush();
    const amount = document.createElement('div');
    amount.setAttribute('data-amount-entry', '');
    const button = amount.appendChild(document.createElement('button'));
    host.appendChild(amount);
    button.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    expect(activeRouteSignal.value).toBe('home');
    amount.remove();
  });

  it('navigates on 2 from home unless a dialog is open, and ignores 1 while in training', async () => {
    render(<App />, host);
    await flush();

    expect(activeRouteSignal.value).toBe('home');

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
      await flush();
      expect(activeRouteSignal.value).toBe('home');
    } finally {
      dialog.remove();
    }

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    await flush();
    expect(activeRouteSignal.value).toBe('training');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    await flush();
    expect(activeRouteSignal.value).toBe('training');
  }, 15000);

  it('routes CommandPalette solver_spot (Ks 7d 2c) into strategy + solverStore and equity_matchup into equity', async () => {
    render(<App />, host);
    await flush();

    openPalette();
    await waitUntil(() => document.body.querySelector('[role="dialog"] input') !== null);

    const solverInput = document.body.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    solverInput.value = 'solve BTN vs BB on Ks7d2c 40bb';
    solverInput.dispatchEvent(new InputEvent('input', { bubbles: true }));

    await waitUntil(() =>
      Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')).some((b) =>
        b.textContent?.includes('Ks 7d 2c'),
      ),
    );
    const solverOption = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((b) => b.textContent?.includes('Ks 7d 2c'))!;
    solverOption.click();

    await waitUntil(
      () =>
        activeRouteSignal.value === 'strategy' &&
        getSharedSolverStore().boardSignal.value.join(' ') === 'Ks 7d 2c' &&
        peekStrategyStore()?.activeViewSignal.value === 'postflopLab',
    );
    expect(activeRouteSignal.value).toBe('strategy');
    expect(paletteOpenSignal.value).toBe(false);
    expect(getSharedSolverStore().boardSignal.value).toEqual(['Ks', '7d', '2c']);
    expect(getSharedSolverStore().effectiveStackBbSignal.value).toBe(40);
    expect(peekStrategyStore()?.activeViewSignal.value).toBe('postflopLab');

    openPalette();
    await waitUntil(() => document.body.querySelector('[role="dialog"] input') !== null);

    const equityInput = document.body.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    equityInput.value = 'AK vs QQ on Qh7c2h';
    equityInput.dispatchEvent(new InputEvent('input', { bubbles: true }));

    await waitUntil(() =>
      Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')).some((b) =>
        b.textContent?.includes('AK vs QQ'),
      ),
    );
    const equityOption = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((b) => b.textContent?.includes('AK vs QQ'))!;
    equityOption.click();

    await waitUntil(
      () =>
        activeRouteSignal.value === 'equity' &&
        (peekEquityStore()?.boardSignal.value.join(' ') ?? '') === 'Qh 7c 2h',
    );
    expect(activeRouteSignal.value).toBe('equity');
    expect(paletteOpenSignal.value).toBe(false);
    const eqStore = peekEquityStore()!;
    expect(eqStore.boardSignal.value).toEqual(['Qh', '7c', '2h']);
    expect(eqStore.playersSignal.value.map((p) => p.rawInput)).toEqual(['AK', 'QQ']);
  }, 15000);
});
