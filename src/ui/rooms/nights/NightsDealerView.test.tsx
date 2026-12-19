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

    // Verify zero nested interactive buttons and dealer badge moved off the first seat card (Eli)
    expect(host.querySelectorAll('div[role="button"]').length).toBe(0);
    expect(host.querySelectorAll('button button, [role="button"] button').length).toBe(0);

    const seatCards = Array.from(host.querySelectorAll('[data-seat-card]'));
    expect(seatCards[0]?.textContent).not.toContain('DEli');
    expect(seatCards[1]?.textContent).toContain('DDan');

    store.dispose();
  });

  it('clamps short all-in raises, disables empty/non-positive raise, marks short blind all-in, and undoes blinds and pot award', async () => {
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createNightsStore({ repository: repo });

    await store.createNight({
      title: 'Short Stack Night',
      unitPreset: 'chips',
      players: [
        { displayName: 'Eli', initialBuyInInput: '100' },
        { displayName: 'Dan', initialBuyInInput: '1' },
        { displayName: 'Maya', initialBuyInInput: '5' },
      ],
    });

    render(<NightsDealerView store={store} />, host);
    await flush();

    // Post 1/2 blinds -> Dan (SB, stack 1) and Maya (BB, stack 2 vs 2 -> Wait: Dan posts 1/1 -> 0 left -> allIn; Maya posts 2/5 -> 3 left)
    findButton(host, 'Post').click();
    await flush();

    const danCard = host.querySelector('[data-seat-card]:nth-of-type(2)') ?? Array.from(host.querySelectorAll('[data-seat-card]'))[1]!;
    expect(danCard.textContent).toContain('All-in');
    expect(host.textContent).toContain('3 chips'); // pot = 1 + 2

    // Undo blinds restores pot to 0 and Dan's stack to 1
    findButton(host, 'Undo').click();
    await flush();
    expect(danCard.textContent).not.toContain('All-in');
    expect(danCard.textContent).toContain('1 chips');

    // Empty / non-positive custom input disables Bet/Raise
    const betInput = host.querySelector<HTMLInputElement>('input[aria-label="Bet or raise to amount"]')!;
    betInput.value = '';
    betInput.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await flush();
    expect(findButton(host, 'Bet').disabled).toBe(true);

    betInput.value = '-5';
    betInput.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await flush();
    expect(findButton(host, 'Bet').disabled).toBe(true);

    // Eli bets 4, then Dan (stack 1) tries to raise to 10 -> clamped to 1 (all-in)
    betInput.value = '4';
    betInput.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await flush();
    findButton(host, 'Bet').click();
    await flush();

    betInput.value = '10';
    betInput.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await flush();
    findButton(host, 'Raise to').click();
    await flush();

    expect(danCard.textContent).toContain('All-in');
    expect(danCard.textContent).toContain('0 chips');
    expect(host.textContent).toContain('5 chips'); // 4 + 1 pot (not 4 + 10)

    // Award pot to Eli, then Undo award -> restores pot 5 and Eli stack 96
    findButton(host, 'Award Eli').click();
    await flush();
    const eliCard = Array.from(host.querySelectorAll('[data-seat-card]'))[0]!;
    expect(eliCard.textContent).toContain('101 chips');

    findButton(host, 'Undo').click();
    await flush();
    expect(eliCard.textContent).toContain('96 chips');
    expect(host.textContent).toContain('5 chips');

    store.dispose();
  });

  it('splits pots deterministically left of dealer, syncs ledger rebuy deltas, and supports scoped keyboard shortcuts', async () => {
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createNightsStore({ repository: repo });

    await store.createNight({
      title: 'Split & Rebuy Night',
      unitPreset: 'chips',
      players: [
        { displayName: 'Eli', initialBuyInInput: '100' },
        { displayName: 'Dan', initialBuyInInput: '100' },
        { displayName: 'Maya', initialBuyInInput: '100' },
      ],
    });

    render(<NightsDealerView store={store} />, host);
    await flush();

    // Eli bets 11 using R focus + input + R submit
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    await flush();
    const betInput = host.querySelector<HTMLInputElement>('input[aria-label="Bet or raise to amount"]')!;
    expect(document.activeElement).toBe(betInput);
    betInput.value = '11';
    betInput.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await flush();
    betInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    await flush();

    // Dan folds via 'f' outside input, Maya checks/calls via 'c' outside input
    betInput.blur();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    await flush();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    await flush();

    // Pot is now 22; let's test odd-chip split with 11+12=23: Undo Maya call, Maya bets/raises? No, undo Dan+Maya, have Eli bet 11 and Maya fold?
    // Even simpler: undo Maya call (Ctrl+Z), Maya is acting, let's adjust pot to odd: Ctrl+Z undoes Maya's call, so pot=11.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    await flush();
    expect(host.textContent).not.toContain('PREFLOP · Maya');

    // Sync incremental ledger rebuy (+50 for Dan) while pot=11 is live
    const danId = store.activeNightSignal.value!.session.participants[1]!.playerId;
    await store.addRebuy(danId, 50, 'rebuy');
    await flush();
    const danCard = Array.from(host.querySelectorAll('[data-seat-card]'))[1]!;
    expect(danCard.textContent).toContain('150 chips');

    // Split pot of 11 chips between Eli (dealer idx 0) and Maya (idx 2, left of dealer -> wait: idx 1 folded, idx 2 is clockwise left of idx 0!)
    // Eli started with 100, bet 11 -> 89. Maya has 100.
    // Split 11 chips: Maya (clockwise left of dealer idx 0) gets 6, Eli gets 5 -> Maya=106, Eli=94!
    findButton(host, 'Split pot').click();
    await flush();
    const splitGroup = host.querySelector('[aria-label="Select split pot winners"]')!;
    Array.from(splitGroup.querySelectorAll('button')).forEach((b) => {
      if (b.textContent === 'Eli' || b.textContent === 'Maya') b.click();
    });
    await flush();
    findButton(host, 'Confirm split (2)').click();
    await flush();

    const seatCards = Array.from(host.querySelectorAll('[data-seat-card]'));
    expect(seatCards[0]!.textContent).toContain('94 chips');
    expect(seatCards[2]!.textContent).toContain('106 chips');

    // Undo split via 'u' key
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', bubbles: true }));
    await flush();
    expect(seatCards[0]!.textContent).toContain('89 chips');
    expect(seatCards[2]!.textContent).toContain('100 chips');

    store.dispose();
  });

  it('selects SB/Dealer first to act in heads-up preflop after posting blinds', async () => {
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createNightsStore({ repository: repo });

    await store.createNight({
      title: 'HU Blinds',
      unitPreset: 'chips',
      players: [
        { displayName: 'Eli', initialBuyInInput: '100' },
        { displayName: 'Dan', initialBuyInInput: '100' },
      ],
    });

    render(<NightsDealerView store={store} />, host);
    await flush();

    findButton(host, 'Post 1/2').click();
    await flush();

    expect(host.textContent).toContain('To act: Eli');
    expect(host.textContent).not.toContain('To act: Dan');

    store.dispose();
  });

  it('preserves mid-hand ledger rebuys across Undo', async () => {
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createNightsStore({ repository: repo });

    await store.createNight({
      title: 'Rebuy Undo',
      unitPreset: 'chips',
      players: [
        { displayName: 'Eli', initialBuyInInput: '100' },
        { displayName: 'Dan', initialBuyInInput: '100' },
      ],
    });

    render(<NightsDealerView store={store} />, host);
    await flush();

    findButton(host, 'Post 1/2').click();
    await flush();
    findButton(host, 'Call').click();
    await flush();

    const eliId = store.activeNightSignal.value!.session.participants[0]!.playerId;
    await store.addRebuy(eliId, 50, 'rebuy');
    await flush();

    const seatCards = Array.from(host.querySelectorAll('[data-seat-card]'));
    expect(seatCards[0]!.textContent).toContain('148 chips');

    // Undo Eli's Call: pot returns to 3, Eli keeps the +50 rebuy (99 + 50 = 149)
    findButton(host, 'Undo').click();
    await flush();
    expect(seatCards[0]!.textContent).toContain('149 chips');

    // Undo Post 1/2: pot returns to 0, Eli keeps the +50 rebuy (100 + 50 = 150)
    findButton(host, 'Undo').click();
    await flush();
    expect(seatCards[0]!.textContent).toContain('150 chips');
    expect(seatCards[1]!.textContent).toContain('100 chips');

    store.dispose();
  });

  it('disables action buttons and ignores F/C/R keys when acting seat is all-in or folded', async () => {
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createNightsStore({ repository: repo });

    await store.createNight({
      title: 'Action Guard',
      unitPreset: 'chips',
      players: [
        { displayName: 'Eli', initialBuyInInput: '50' },
        { displayName: 'Dan', initialBuyInInput: '100' },
        { displayName: 'Maya', initialBuyInInput: '100' },
      ],
    });

    render(<NightsDealerView store={store} />, host);
    await flush();

    // Eli goes all-in, Dan folds
    findButton(host, 'All-in').click();
    await flush();
    findButton(host, 'Fold').click();
    await flush();

    const seatCards = Array.from(host.querySelectorAll('[data-seat-card]'));
    expect(seatCards[0]!.textContent).toContain('All-in');
    expect(seatCards[1]!.textContent).toContain('Folded');

    const betInput = host.querySelector<HTMLInputElement>('input[aria-label="Bet or raise to amount"]')!;

    // Select already all-in seat (Eli)
    seatCards[0]!.querySelector<HTMLButtonElement>('button')!.click();
    await flush();
    expect(host.textContent).toContain('To act: Eli');
    expect(findButton(host, 'Fold').disabled).toBe(true);
    expect(findButton(host, 'Check').disabled).toBe(true);
    expect(findButton(host, 'Call').disabled).toBe(true);
    expect(findButton(host, 'Raise to').disabled).toBe(true);
    expect(findButton(host, 'All-in').disabled).toBe(true);

    const textBeforeEliKeys = host.textContent;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    await flush();
    expect(seatCards[0]!.textContent).not.toContain('Folded');
    expect(document.activeElement).not.toBe(betInput);
    expect(host.textContent).toBe(textBeforeEliKeys);

    // Select already folded seat (Dan)
    seatCards[1]!.querySelector<HTMLButtonElement>('button')!.click();
    await flush();
    expect(host.textContent).toContain('To act: Dan');
    expect(findButton(host, 'Fold').disabled).toBe(true);
    expect(findButton(host, 'Check').disabled).toBe(true);
    expect(findButton(host, 'Call').disabled).toBe(true);
    expect(findButton(host, 'Raise to').disabled).toBe(true);
    expect(findButton(host, 'All-in').disabled).toBe(true);

    const textBeforeDanKeys = host.textContent;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    await flush();
    expect(document.activeElement).not.toBe(betInput);
    expect(host.textContent).toBe(textBeforeDanKeys);

    store.dispose();
  });
});
