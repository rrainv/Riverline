import { render } from 'preact';
import { t } from '../../../i18n';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAppearance, updateAppearance } from '../../../domain/appearance';
import { ensureLocaleLoaded } from '../../../i18n';
import { createHomeStore } from '../../../domain/home';
import { HomeRoom } from './HomeRoom';

async function flush() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 10));
}

function findButtonByText(root: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(root.querySelectorAll('button'));
  const found = buttons.find((btn) => (btn.textContent ?? '').includes(text));
  if (!found) {
    throw new Error(`Button containing "${text}" not found`);
  }
  return found;
}

describe('HomeRoom (/)', () => {
  let host: HTMLDivElement;

  beforeAll(async () => {
    await Promise.all([ensureLocaleLoaded('ru'), ensureLocaleLoaded('he')]);
  });

  beforeEach(() => {
    initAppearance();
    updateAppearance({ lang: 'en', theme: 'midnight', motion: 'reduced' }, { persist: false });
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('renders returning coach layout with single primary button, daily spot, week card, recent hands and night card', async () => {
    const store = createHomeStore({
      nowFn: () => new Date('2026-11-16T20:00:00').getTime(),
    });
    store.applyPreset('returning');

    const onOpenTraining = vi.fn();
    const onOpenStrategy = vi.fn();
    const onOpenReview = vi.fn();
    const onOpenHandRecorder = vi.fn();
    const onOpenEquity = vi.fn();
    const onOpenNights = vi.fn();

    render(
      <HomeRoom
        store={store}
        onOpenTraining={onOpenTraining}
        onOpenStrategy={onOpenStrategy}
        onSolveSpot={vi.fn()}
        onOpenReview={onOpenReview}
        onCheckHands={vi.fn()}
        onOpenHandRecorder={onOpenHandRecorder}
        onOpenEquity={onOpenEquity}
        onOpenNights={onOpenNights}
      />,
      host,
    );
    await flush();

    const heading = host.querySelector('h1');
    expect(heading?.textContent).toBe('Good evening.');
    expect(host.textContent).toContain("Friday at Dan's");
    expect(host.querySelector('[data-tour="home-warmup"]')).not.toBeNull();
    expect(host.textContent).toContain('Recent hands');

    findButtonByText(host, 'Training').click();
    expect(onOpenTraining).toHaveBeenCalledWith('hub');

    const expectedLeak = store.topLeakSignal.value;
    expect(expectedLeak).not.toBeNull();

    findButtonByText(host, 'Open night').click();
    expect(onOpenNights).toHaveBeenCalledWith('home-friday', 'settle');

    findButtonByText(host, 'Review hand').click();
    expect(onOpenReview).toHaveBeenCalledWith('home-preset-friday-hand');
  });

  it('renders honest first_visit starter without fake nights or fake leaks', async () => {
    const store = createHomeStore({
      nowFn: () => new Date('2026-11-16T09:00:00').getTime(),
    });
    store.applyPreset('first_visit');

    const onOpenHandRecorder = vi.fn();

    render(
      <HomeRoom
        store={store}
        onOpenTraining={vi.fn()}
        onOpenStrategy={vi.fn()}
        onSolveSpot={vi.fn()}
        onOpenReview={vi.fn()}
        onCheckHands={vi.fn()}
        onOpenHandRecorder={onOpenHandRecorder}
        onOpenEquity={vi.fn()}
        onOpenNights={vi.fn()}
      />,
      host,
    );
    await flush();

    expect(host.querySelector('h1')?.textContent).toBe('Good morning.');
    expect(host.textContent).toContain('Start from a real hand or spot');
    expect(host.textContent).not.toContain('Last game night');

    findButtonByText(host, 'Record a hand').click();
    expect(onOpenHandRecorder).toHaveBeenCalledTimes(1);
  });

  it('shows two front doors and gives the one primary button to Play now on a first visit', async () => {
    const store = createHomeStore({ nowFn: () => new Date('2026-11-16T09:00:00').getTime() });
    store.applyPreset('first_visit');
    const onOpenTraining = vi.fn();
    const onOpenNights = vi.fn();
    render(
      <HomeRoom
        store={store}
        onOpenTraining={onOpenTraining}
        onOpenStrategy={vi.fn()}
        onSolveSpot={vi.fn()}
        onOpenReview={vi.fn()}
        onCheckHands={vi.fn()}
        onOpenHandRecorder={vi.fn()}
        onOpenEquity={vi.fn()}
        onOpenNights={onOpenNights}
      />,
      host,
    );
    await flush();

    expect(host.textContent).toContain('Play now');
    expect(host.textContent).toContain('Your hands');
    expect(host.textContent).not.toContain('Studio modes');
    const primaries = Array.from(host.querySelectorAll<HTMLButtonElement>('button[data-audit-allow="accent-fill"]'));
    expect(primaries.map((b) => b.textContent)).toEqual(['Deal a hand']);

    primaries[0]!.click();
    expect(onOpenTraining).toHaveBeenCalledWith('duel');
    findButtonByText(host, 'All ways to play').click();
    expect(onOpenTraining).toHaveBeenCalledWith('hub');
    findButtonByText(host, 'Start a game night').click();
    expect(onOpenNights).toHaveBeenCalledWith();
  });

  it('gives the one primary button to the next step in Your hands once there is data', async () => {
    const store = createHomeStore({ nowFn: () => new Date('2026-11-16T20:00:00').getTime() });
    store.applyPreset('returning');
    const onOpenReview = vi.fn();
    render(
      <HomeRoom
        store={store}
        onOpenTraining={vi.fn()}
        onOpenStrategy={vi.fn()}
        onSolveSpot={vi.fn()}
        onOpenReview={onOpenReview}
        onCheckHands={vi.fn()}
        onOpenHandRecorder={vi.fn()}
        onOpenEquity={vi.fn()}
        onOpenNights={vi.fn()}
      />,
      host,
    );
    await flush();

    const primaries = Array.from(host.querySelectorAll<HTMLButtonElement>('button[data-audit-allow="accent-fill"]'));
    expect(primaries).toHaveLength(1);
    expect(primaries[0]!.textContent).not.toBe('Deal a hand');
    findButtonByText(host, 'All your hands').click();
    expect(onOpenReview).toHaveBeenCalledWith();
  });

  it('switches presentation cleanly between en, ru, and he', async () => {
    const store = createHomeStore({
      nowFn: () => new Date('2026-11-16T14:00:00').getTime(),
    });
    store.applyPreset('returning');

    const props = {
      store,
      onOpenTraining: vi.fn(),
      onOpenStrategy: vi.fn(),
      onSolveSpot: vi.fn(),
      onOpenReview: vi.fn(),
      onCheckHands: vi.fn(),
      onOpenHandRecorder: vi.fn(),
      onOpenEquity: vi.fn(),
      onOpenNights: vi.fn(),
    };

    render(<HomeRoom {...props} />, host);
    await flush();
    expect(host.querySelector('h1')?.textContent).toBe('Good afternoon.');

    updateAppearance({ lang: 'ru' }, { persist: false });
    render(<HomeRoom {...props} />, host);
    await flush();
    expect(host.querySelector('h1')?.textContent).toBe('Добрый день.');

    updateAppearance({ lang: 'he' }, { persist: false });
    render(<HomeRoom {...props} />, host);
    await flush();
    expect(host.querySelector('h1')?.textContent).toBe('צהריים טובים.');
  });

  it('personalizes greeting when playerName is set and renders compact Bento level badge', async () => {
    updateAppearance({ lang: 'en', playerName: 'Alex', dailyStudyGoal: 10 }, { persist: false });
    const store = createHomeStore({
      nowFn: () => new Date('2026-11-16T20:00:00').getTime(),
    });
    store.applyPreset('returning');

    const onOpenReview = vi.fn();
    render(
      <HomeRoom
        store={store}
        onOpenTraining={vi.fn()}
        onOpenStrategy={vi.fn()}
        onSolveSpot={vi.fn()}
        onOpenReview={onOpenReview}
        onCheckHands={vi.fn()}
        onOpenHandRecorder={vi.fn()}
        onOpenEquity={vi.fn()}
        onOpenNights={vi.fn()}
      />,
      host,
    );
    await flush();

    expect(host.querySelector('h1')?.textContent).toBe('Good evening, Alex.');
    expect(host.textContent).toContain('Lv.');

    findButtonByText(host, 'Review hand').click();
    expect(onOpenReview).toHaveBeenCalled();
  });

  it('keeps the five studio mode tiles on Home so the big features are one click away', async () => {
    const store = createHomeStore({ nowFn: () => new Date('2026-11-16T09:00:00').getTime() });
    store.applyPreset('returning');
    const onOpenStrategy = vi.fn();
    const onOpenTraining = vi.fn();
    const onOpenEquity = vi.fn();
    const onOpenHandRecorder = vi.fn();
    render(
      <HomeRoom
        store={store}
        onOpenTraining={onOpenTraining}
        onOpenStrategy={onOpenStrategy}
        onSolveSpot={vi.fn()}
        onOpenReview={vi.fn()}
        onCheckHands={vi.fn()}
        onOpenHandRecorder={onOpenHandRecorder}
        onOpenEquity={onOpenEquity}
        onOpenNights={vi.fn()}
      />,
      host,
    );
    await flush();

    const row = host.querySelector('section[aria-label="Studio modes"]');
    expect(row).not.toBeNull();
    const tiles = Array.from(row!.querySelectorAll<HTMLButtonElement>('button'));
    expect(tiles).toHaveLength(5);
    const tile = (label: string) => tiles.find((b) => b.textContent?.startsWith(label))!;

    tile('Postflop solver').click();
    expect(onOpenStrategy).toHaveBeenCalledWith('postflopLab');
    tile('Heads-up duel').click();
    expect(onOpenTraining).toHaveBeenCalledWith('duel');
    tile('Equity and runouts').click();
    expect(onOpenEquity).toHaveBeenCalledTimes(1);
    tile('Friend gauntlet').click();
    expect(onOpenTraining).toHaveBeenCalledWith('gauntlet');
    tile('Record a hand').click();
    expect(onOpenHandRecorder).toHaveBeenCalledTimes(1);
  });

  it('hands the daily spot itself to the solver', async () => {
    updateAppearance({ lang: 'en' }, { persist: false });
    const onSolveSpot = vi.fn();
    const noop = vi.fn();
    render(
      <HomeRoom
        store={createHomeStore()}
        onOpenTraining={noop}
        onOpenStrategy={noop}
        onSolveSpot={onSolveSpot}
        onOpenReview={noop}
        onCheckHands={noop}
        onOpenHandRecorder={noop}
        onOpenEquity={noop}
        onOpenNights={noop}
      />,
      host,
    );
    await flush();
    Array.from(host.querySelectorAll('button'))
      .find((b) => b.textContent === t('home.warmup.inspect'))!
      .click();
    const sent = onSolveSpot.mock.calls[0]![0];
    expect(sent.board).toHaveLength(5);
    expect(sent.oopRangeText).not.toBe('');
    expect(sent.ipRangeText).not.toBe('');
    expect(sent.potBb).toBeGreaterThan(0);
  });
});
