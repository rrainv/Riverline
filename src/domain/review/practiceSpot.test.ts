import { describe, expect, it } from 'vitest';
import { createEngineClient } from '../../engine-api';
import type { SavedHandPayload } from '../storage/types';
import { drillTargetForDecision, sandboxSpotForDecision } from './practiceSpot';
import { buildReviewReplaySession, buildStarterFridayHandRecord, unwrap } from './reviewHelpers';
import type { HeroDecisionRecord } from './types';

const preflop = (heroSeat: string, moves: readonly (readonly [string, string])[]) => {
  const recordedActions = moves.map(([positionLabel, type], i) => ({ seq: i + 1, street: 'preflop', positionLabel, type }));
  const target = (seq: number) =>
    drillTargetForDecision(
      { recordedActions } as unknown as SavedHandPayload,
      { street: 'preflop', actionMeta: { ...recordedActions[seq - 1], positionLabel: heroSeat } } as unknown as HeroDecisionRecord,
    );
  return target;
};

describe('practising a reviewed decision', () => {
  it('picks the drill of the decision on screen, not of the first one in the hand', () => {
    const target = preflop('BTN', [['BTN', 'raise'], ['SB', 'fold'], ['BB', 'raise'], ['BTN', 'call']]);
    expect(target(1)).toBe('preflop_rfi');
    expect(target(4)).toBe('preflop_facing_3bet');
    expect(preflop('BB', [['BTN', 'raise'], ['SB', 'fold'], ['BB', 'call']])(3)).toBe('preflop_facing_open');
  });

  it('has no drill for the big blind option', () => {
    expect(preflop('BB', [['SB', 'call'], ['BB', 'check']])(2)).toBeNull();
  });

  it('opens a decision after the flop as the same spot in the sandbox', () => {
    const engine = createEngineClient({ mode: 'inline' });
    const record = buildStarterFridayHandRecord(engine);
    const snap = buildReviewReplaySession(engine, record);
    const after = snap.decisions.filter((d) => d.street !== 'preflop');
    expect(after.length).toBeGreaterThan(0);
    for (const decision of after) {
      expect(drillTargetForDecision(record.payload, decision)).toBeNull();
      const before = unwrap(engine.sync.projectReplayState(snap.replaySource, decision.preActionFrameIndex), 'state');
      const spot = sandboxSpotForDecision(record.payload, decision, before);
      const hero = before.players.find((p) => p.playerId === record.payload.heroPlayerId)!;
      expect(spot.heroCards).toEqual(record.payload.heroCards);
      expect(spot.board).toEqual(before.board);
      expect(spot.potBb).toBeLessThanOrEqual(before.potMilliBb / 1000);
      expect(spot.stackBb).toBeLessThanOrEqual(hero.currentStackMilliBb / 1000);
      expect(spot.toCallBb ?? 0).toBe(decision.facingBet ? decision.callEconomics.callCommitmentMilliBb / 1000 : 0);
    }
    engine.dispose();
  });
});
