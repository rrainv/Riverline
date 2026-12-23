import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initAppearance } from '../../../domain/appearance';
import { createReviewStore } from '../../../domain/review';
import { navigateTo } from '../../../domain/shellState';
import { createMemoryStudyBackend, createStudyRepository } from '../../../domain/storage';
import { buildPreflopVerdict, createEngineClient } from '../../../engine-api';
import { PreflopBaselineSection } from './PreflopBaselineSection';
import { ReviewRoom } from './ReviewRoom';

async function waitUntil(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) break;
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
  }
}

describe('PreflopBaselineSection', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    initAppearance();
    navigateTo('review', { pushHistory: false });
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('shows the played action against the baseline mix with an Estimated badge', () => {
    const verdict = buildPreflopVerdict({
      actions: [
        { positionLabel: 'UTG', type: 'fold' },
        { positionLabel: 'HJ', type: 'fold' },
        { positionLabel: 'CO', type: 'fold' },
        { positionLabel: 'BTN', type: 'raise', amountToMilliBb: 2500 },
      ],
      decisionIndex: 3,
      seatCount: 6,
      stackBb: 100,
      heroCards: ['As', 'Kd'],
    });
    render(<PreflopBaselineSection verdict={verdict} />, host);
    const text = host.textContent ?? '';
    expect(text).toContain('Preflop baseline');
    expect(text).toContain('Estimated');
    expect(text).toContain('AKo');
    expect(text).toContain('You played Raise.');
    expect(text).not.toMatch(/mistake/i);
  });

  it('says plainly when the baseline does not cover the spot', () => {
    const verdict = buildPreflopVerdict({
      actions: [
        { positionLabel: 'UTG', type: 'raise', amountToMilliBb: 3000 },
        { positionLabel: 'HJ', type: 'raise', amountToMilliBb: 10000 },
        { positionLabel: 'CO', type: 'raise', amountToMilliBb: 24000 },
        { positionLabel: 'BTN', type: 'call' },
      ],
      decisionIndex: 3,
      seatCount: 6,
      stackBb: 100,
      heroCards: ['Jh', 'Jd'],
    });
    render(<PreflopBaselineSection verdict={verdict} />, host);
    expect(host.textContent).toContain('No baseline for facing a 4-bet without having 3-bet. The price and equity facts still apply');
    expect(host.textContent).toContain('price and equity facts still apply');
  });

  it('appears in Review on a preflop decision', async () => {
    const store = createReviewStore({
      engine: createEngineClient({ mode: 'inline' }),
      repository: createStudyRepository(createMemoryStudyBackend()),
      autoLoadSaved: false,
    });
    render(<ReviewRoom store={store} />, host);
    await waitUntil(() => !store.decisionEvaluationSignal.value.isLoading);
    const dec1 = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Decision 1'),
    );
    expect(dec1).toBeTruthy();
    dec1!.click();
    await waitUntil(() => !store.decisionEvaluationSignal.value.isLoading);
    expect(host.textContent).toContain('Preflop baseline');
    // The hand story uses raise-to amounts, like the decision list (bug 52).
    Array.from(host.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Hand story')!
      .click();
    await waitUntil(() => host.textContent?.includes('You raised') ?? false);
    const plain = (host.textContent ?? '').replace(/[\u2066-\u2069]/g, '');
    expect(plain).toContain('You raised 3.0 bb, BB raised 10.0 bb, you called 7.0 bb');
  });
});
