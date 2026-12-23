import { describe, expect, it } from 'vitest';
import { createEngineClient } from '../../engine-api';
import { formatRangeText, parsePlayerHandInput } from '../shorthand';
import { assumedRangeFromPlay, assumedRangeText, solverSpotForStreet } from './assumedRange';
import { buildReviewReplaySession, buildStarterFridayHandRecord, unwrap } from './reviewHelpers';
import type { SavedHandPayload } from '../storage/types';

const engine = createEngineClient({ mode: 'inline' });

function combos(text: string): number {
  const parsed = parsePlayerHandInput(text, { engine });
  if (!parsed.ok || parsed.kind !== 'range') throw new Error(`not a range: ${text}`);
  return parsed.weightedEligibleCombos;
}

/** Button opens, the big blind answers with `reply`. */
function openedPot(reply: 'call' | 'raise'): SavedHandPayload {
  const base = buildStarterFridayHandRecord(engine).payload;
  const action = (seq: number, positionLabel: string, type: string, amountMilliBb?: number) =>
    ({ seq, playerId: positionLabel, positionLabel, street: 'preflop', type, ...(amountMilliBb ? { amountMilliBb } : {}) });
  return {
    ...base,
    seatCount: 6,
    startingStackBb: 100,
    recordedActions: [
      ...['UTG', 'HJ', 'CO'].map((p, i) => action(i + 1, p, 'fold')),
      action(4, 'BTN', 'raise', 2500),
      action(5, 'SB', 'fold'),
      reply === 'call' ? action(6, 'BB', 'call') : action(6, 'BB', 'raise', 11000),
    ],
  } as unknown as SavedHandPayload;
}
const BB = { playerId: 'BB', positionLabel: 'BB' };

describe('range text', () => {
  it('is read back with the same shares', () => {
    const shares = { AA: 1, KK: 1, QQ: 0.5, A5s: 0.4, A4s: 0.4, T9o: 0.25, 72: 0 };
    const text = formatRangeText(shares);
    expect(text).toBe('AA-KK, QQ:50%, A5s-A4s:40%, T9o:25%');
    const parsed = parsePlayerHandInput(text, { engine });
    expect(parsed.ok && parsed.kind === 'range' && parsed.handClassWeights).toEqual({
      AA: 1, KK: 1, QQ: 0.5, A5s: 0.4, A4s: 0.4, T9o: 0.25,
    });
  });
});

describe('assumed ranges', () => {
  it('gives a caller more and weaker hands than a re-raiser', () => {
    const called = assumedRangeFromPlay('standard', openedPot('call'), BB);
    const raised = assumedRangeFromPlay('standard', openedPot('raise'), BB);
    expect(combos(called)).toBeGreaterThan(1.5 * combos(raised));
    const holds = (text: string, cls: string) => {
      const parsed = parsePlayerHandInput(text, { engine });
      return (parsed.ok && parsed.kind === 'range' && parsed.handClassWeights[cls]) || 0;
    };
    expect(holds(raised, 'AA')).toBeGreaterThan(0.9);
    expect(holds(called, 'AA')).toBeLessThan(0.1);
    // Small pairs call for a set; re-raising them was a fault in the pot shares once.
    for (const pair of ['22', '44', '66']) expect(holds(called, pair), pair).toBeGreaterThan(0.7);
  });

  it('uses only what had happened by then', () => {
    const early = assumedRangeFromPlay('standard', openedPot('raise'), BB, 6);
    expect(combos(early)).toBe(1326);
  });

  it('orders tight, standard and loose by how much they play', () => {
    const [tight, standard, loose] = (['tight', 'standard', 'loose'] as const).map((id) =>
      combos(assumedRangeFromPlay(id, openedPot('call'), BB)),
    );
    expect(tight).toBeLessThan(standard!);
    expect(standard).toBeLessThan(loose!);
    expect(combos(assumedRangeText('tight'))).toBeLessThan(combos(assumedRangeText('loose')));
  });

  it('hands a street to the solver with each player in their own seat, and the pot before any bet', () => {
    const record = buildStarterFridayHandRecord(engine);
    const snap = buildReviewReplaySession(engine, record);
    const stateAt = (i: number) => unwrap(engine.sync.projectReplayState(snap.replaySource, i), 'state');
    const flop = snap.frames.find((f) => f.street === 'flop' && (f.boardAdded?.length ?? 0) > 0)!;
    const live = stateAt(flop.index).players.filter((p) => p.dealtIn && !p.folded);
    const spot = solverSpotForStreet(record.payload, snap.frames, stateAt, 'flop');
    if (live.length !== 2) {
      expect(spot).toBeNull();
      return;
    }
    expect(spot?.facts.board).toHaveLength(3);
    expect(spot?.facts.potBb).toBe(flop.potMilliBb / 1000);
    expect(spot?.oopRangeText).not.toBe(spot?.ipRangeText);
  });
});
