import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAppearance, updateAppearance } from '../../../domain/appearance';
import { createNightsStore } from '../../../domain/nights';
import { createMemoryStudyBackend, createStudyRepository } from '../../../domain/storage';
import { NightsDealerView } from './NightsDealerView';

async function flush() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 10));
}

function findButton(root: HTMLElement, text: string): HTMLButtonElement {
  const btn = Array.from(root.querySelectorAll('button')).find((b) =>
    b.textContent?.trim() === text || b.textContent?.includes(text),
  );
  if (!btn) {
    throw new Error(`Button containing "${text}" not found`);
  }
  return btn;
}

describe('NightsDealerView', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    initAppearance();
    updateAppearance({ lang: 'en', motion: 'reduced' }, { persist: false });
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    render(null, host);
    host.remove();
  });

  it('renders seats/stacks, controls shot clock, adjusts stacks, logs actions, undoes, and rotates dealer', async () => {
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createNightsStore({ repository: repo });

    await store.createNight({
      title: 'Dealer Night',
      unitPreset: 'chips',
      players: [
        { displayName: 'Eli', initialBuyInInput: '200' },
        { displayName: 'Dan', initialBuyInInput: '200' },
        { displayName: 'Maya', initialBuyInInput: '200' },
      ],
    });

    render(<NightsDealerView store={store} />, host);
    await flush();

    // Active seats and synced stacks render
    expect(host.textContent).toContain('Eli');
    expect(host.textContent).toContain('Dan');
    expect(host.textContent).toContain('Maya');
    expect(host.textContent).toContain('200 chips');
    expect(host.textContent).toContain('30s');

    // Shot clock controls: +30s, 60s, Start/Pause, Reset
    findButton(host, '+30s').click();
    await flush();
    expect(host.textContent).toContain('60s');

    findButton(host, 'Reset').click();
    await flush();
    expect(host.textContent).toContain('30s');

    findButton(host, 'Start clock').click();
    await flush();
    expect(host.textContent).toContain('Pause');
    findButton(host, 'Pause').click();
    await flush();
    expect(host.textContent).toContain('Start clock');

    // Adjust stack on first seat (+50 -> 250, -10 -> 240)
    const plus50 = findButton(host, '+50');
    plus50.click();
    await flush();
    expect(host.textContent).toContain('250 chips');

    const minus10 = findButton(host, '-10');
    minus10.click();
    await flush();
    expect(host.textContent).toContain('240 chips');

    // Log Bet (default 6), then Call, then Undo
    findButton(host, 'Bet').click();
    await flush();
    expect(host.textContent).toContain('bet 6 chips');

    findButton(host, 'Call').click();
    await flush();
    expect(host.textContent).toContain('call 6 chips');

    findButton(host, 'Fold').click();
    await flush();
    expect(host.textContent).toContain('fold');

    findButton(host, 'Undo').click();
    await flush();
    expect(host.textContent).not.toContain('PREFLOP · Maya');

    // Next hand rotates dealer and increments hand number
    expect(host.textContent).toContain('Hand #1');
    findButton(host, 'Next hand (Rotate D)').click();
    await flush();
    expect(host.textContent).toContain('Hand #2');

    // Verify dealer badge moved off the first seat card (Eli)
    const seatCards = Array.from(host.querySelectorAll('[role="button"]'));
    expect(seatCards[0]?.textContent).not.toContain('DEli');
    expect(seatCards[1]?.textContent).toContain('DDan');

    store.dispose();
  });
});
