import { describe, expect, it } from 'vitest';
import { STRATEGY_TABLE_SIZES } from '../personal-strategy/context';
import { buildPreflopVerdict, type PreflopVerdictAction } from '../personal-strategy/preflop-verdict';
import { generateTrainingDrill } from '../training';

/** The same spot, asked the way Review asks it. */
function reviewMix(ex: ReturnType<typeof generateTrainingDrill>) {
  const seat = (id: string) => ex.pokerState.players.find((p) => p.playerId === id)!.position!;
  const actions: PreflopVerdictAction[] = ex.pokerState.actionHistory.map((r) => ({
    positionLabel: seat(r.playerId),
    type: r.submittedAction.type,
    ...(r.submittedAction.amountToMilliBb ? { amountToMilliBb: r.submittedAction.amountToMilliBb } : {}),
  }));
  actions.push({ positionLabel: ex.heroPosition, type: 'fold' });
  return buildPreflopVerdict({
    actions,
    decisionIndex: actions.length - 1,
    seatCount: ex.tableSize,
    stackBb: ex.stackDepthBb,
    heroCards: ex.heroCards,
    format: 'cash_norake',
  });
}

describe('quick drill preflop baseline', () => {
  it('is the one Review uses, for every table size and depth', () => {
    for (const tableSize of STRATEGY_TABLE_SIZES) {
      for (const stackDepthBb of [30, 40, 50, 60, 100] as const) {
        for (let seed = 1; seed <= 30; seed++) {
          const ex = generateTrainingDrill({ seed, tableSize, stackDepthBb });
          const review = reviewMix(ex);
          if (review.status !== 'ready') {
            expect(ex.baselineTier, ex.exerciseId).toBe('unavailable');
            continue;
          }
          expect(ex.baselineTier, ex.exerciseId).toBe('estimated');
          const share = (action: string) => ex.baselineMix.filter((s) => s.action === action).reduce((n, s) => n + s.pct, 0);
          expect(share('raise'), ex.exerciseId).toBe(Math.round(review.mix.raise * 100));
          expect(Math.abs(share('call') - review.mix.call * 100), ex.exerciseId).toBeLessThanOrEqual(1);
          expect(share('raise') + share('call') + share('fold'), ex.exerciseId).toBe(100);
        }
      }
    }
  }, 60_000);
});
