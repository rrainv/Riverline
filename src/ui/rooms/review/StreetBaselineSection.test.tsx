import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { StreetBaselineState } from '../../../domain/review/types';
import { StreetBaselineSection } from './StreetBaselineSection';

const host = document.createElement('div');
afterEach(() => render(null, host));

describe('the badge on a street baseline', () => {
  // The turn is judged by the exact solver even though the flop before it was solved by the model.
  const state = {
    status: 'ready',
    street: 'turn',
    options: [{ kind: 'check', amountBb: null, frequencyPct: 100 }],
    playedIndex: 0,
    playedPct: 100,
    band: 'common',
    sizeMatch: null,
    potBb: 9.5,
    effectiveStackBb: 95.5,
    heroOutsideBaselineRange: false,
    heroLeftRangeOn: null,
    neuralStats: { uncharacterized: true },
  } as unknown as StreetBaselineState;

  it('names the exact solver on the turn', () => {
    render(<StreetBaselineSection street="turn" state={state} handClass="AKo" onRun={() => {}} onCancel={() => {}} />, host);
    expect(host.textContent).not.toContain('Neural flop solve');
    expect(host.textContent).toContain('Exact solve, assumed ranges');
  });
});
