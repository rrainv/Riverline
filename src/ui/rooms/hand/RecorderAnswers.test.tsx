import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handAnswersSignal, initAppearance } from '../../../domain/appearance';
import { createHandRecorderStore, type HandRecorderStore } from '../../../domain/hand';
import { resetSharedReviewStore } from '../../../domain/review';
import { navigateTo } from '../../../domain/shellState';
import { createMemoryStudyBackend, createStudyRepository } from '../../../domain/storage';
import { createEngineClient } from '../../../engine-api';
import { HandRoom } from './HandRoom';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 60));

describe('answers in Record a hand', () => {
  let host: HTMLDivElement;
  let store: HandRecorderStore;

  const panel = () => host.querySelector<HTMLElement>('[aria-label="Answers for this hand"]')!;
  const button = (name: string) =>
    [...panel().querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement;
  const tell = async (line: string) => {
    store.setShorthandTokens(line.split(' '));
    expect(store.applyShorthandLine()).toBe(true);
    await settle();
  };
  const shows = (text: string | RegExp) =>
    vi.waitFor(() => expect(panel().textContent).toMatch(text), { timeout: 4000 });
  const press = async (key: string) => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await settle();
  };

  beforeEach(async () => {
    window.localStorage.clear();
    initAppearance();
    resetSharedReviewStore();
    navigateTo('hand', { pushHistory: false });
    host = document.createElement('div');
    document.body.appendChild(host);
    store = createHandRecorderStore({
      engine: createEngineClient({ mode: 'inline' }),
      repository: createStudyRepository(createMemoryStudyBackend()),
      autoLoadSaved: false,
    });
    render(<HandRoom store={store} />, host);
    await settle();
  });

  afterEach(() => {
    render(null, host);
    host.remove();
    store.dispose();
    resetSharedReviewStore();
  });

  it('is off at first, says what it is for, and is remembered', async () => {
    await tell('f f f');
    expect(button('Show answers').getAttribute('aria-pressed')).toBe('false');
    await shows('Not for use while playing.');
    expect(panel().textContent).not.toContain('Preflop baseline');
    button('Show answers').click();
    await settle();
    await shows('Preflop baseline');
    initAppearance();
    expect(handAnswersSignal.value).toBe(true);
  });

  it('shows the mix before the action and the comparison after it, from the keyboard', async () => {
    button('Show answers').click();
    await tell('f f f');
    await shows(/Raise.*%/);
    expect(panel().textContent).not.toContain('You played');
    await press('r');
    expect(panel().textContent).not.toContain('You played');
    await press('Enter');
    expect(store.stepsSignal.value).toHaveLength(4);
    await shows('You played Raise.');
  });

  it('waits for the player, then says why a street has no baseline here', async () => {
    button('Show answers').click();
    store.resetHand();
    await settle();
    await shows('when it is your turn');
    await tell('f f f r2.5 f c / Qh7c2d b3');
    await shows('runs in the desktop app');
    button('Preflop').click();
    await settle();
    await shows('You played Raise.');
  });

  it('says why a cold four-bet pot has no baseline, and still gives the hand its equity', async () => {
    button('Show answers').click();
    await tell('r2.5 f r8 r20 f f f c / Qh7c2d x');
    await shows('preflop action in this hand is not covered');
    await shows(/Your hand.*%/);
  });

  it('prices several players against their types', async () => {
    button('Show answers').click();
    await tell('f f f r2.5 c c / Qh7c2d x x');
    await shows('Against these opponents');
  });
});
