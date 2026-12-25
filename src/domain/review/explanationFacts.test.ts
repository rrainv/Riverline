import { describe, expect, it } from 'vitest';
import type { PreflopVerdict } from '../../engine-api';
import { mixFromPreflop, mixFromStreet } from './explanationFacts';
import type { StreetBaselineState } from './streetBaseline';

const ready: Extract<StreetBaselineState, { status: 'ready' }> = {
  status: 'ready',
  street: 'turn',
  options: [
    { label: 'Check', kind: 'check', amountBb: null, freqPct: 70, evBb: 4 },
    { label: 'Bet 6', kind: 'bet', amountBb: 6, freqPct: 30, evBb: 3.2 },
  ],
  playedIndex: 1,
  playedPct: 30,
  evGapBb: 0.8,
  band: 'close',
  sizeMatch: null,
  potBb: 9,
  effectiveStackBb: 90,
  heroOutsideBaselineRange: false,
  assumedCallers: [],
  rareLine: false,
  heroLeftRangeOn: 'flop',
};

describe('explanation facts', () => {
  it('reads a solved street: played, most frequent, EV gap and where the ranges parted', () => {
    expect(mixFromStreet(ready)).toEqual({
      mix: {
        played: { kind: 'bet', amountBb: 6 },
        playedPct: 30,
        band: 'close',
        top: { kind: 'check' },
        topPct: 70,
        source: 'street_solve',
        outsideRange: { since: 'flop' },
      },
      evGapBb: 0.8,
    });
  });

  it('names a cost only when it is larger than what the solve can be off by', () => {
    expect(mixFromStreet({ ...ready, evGapBb: 0.05 })).not.toHaveProperty('evGapBb');
    const flop = { ...ready, street: 'flop' as const, band: 'far' as const };
    expect(mixFromStreet({ ...flop, evGapBb: 0.4 })).not.toHaveProperty('evGapBb');
    expect(mixFromStreet({ ...flop, evGapBb: 0.5 })).toHaveProperty('evGapBb', 0.5);
    expect(mixFromStreet({ ...flop, evGapBb: 3, band: 'differs' })).not.toHaveProperty('evGapBb');
  });

  it('gives nothing when no baseline was solved', () => {
    expect(mixFromStreet({ status: 'idle' })).toBeNull();
    expect(mixFromStreet({ status: 'unavailable', reason: 'multiway' })).toBeNull();
    expect(mixFromPreflop({ status: 'unsupported' } as PreflopVerdict)).toBeNull();
  });

  it('reads a preflop verdict, with calling and checking as one action', () => {
    const verdict = {
      status: 'ready',
      mix: { raise: 0.08, call: 0, fold: 0.92 },
      played: 'call',
      playedBaselinePct: 0,
      band: 'far',
      callersIgnored: 2,
    } as unknown as PreflopVerdict;
    expect(mixFromPreflop(verdict)).toEqual({
      played: { kind: 'call_or_check' },
      playedPct: 0,
      band: 'far',
      top: { kind: 'fold' },
      topPct: 92,
      source: 'preflop_tables',
      callersIgnored: 2,
    });
  });
});
