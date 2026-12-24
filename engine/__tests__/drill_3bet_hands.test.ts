import { describe, expect, it } from 'vitest';
import { buildPreflopVerdict } from '../personal-strategy';
import { positionsForTableSize, STRATEGY_TABLE_SIZES } from '../personal-strategy/context';
import { generateTrainingDrill } from '../training';

describe('drills facing a 3-bet', () => {
  it('only deal hands the baseline would have opened from that seat', () => {
    const never: string[] = [];
    for (const tableSize of STRATEGY_TABLE_SIZES) {
      for (let seed = 1; seed <= 60; seed += 1) {
        const ex = generateTrainingDrill({ seed, tableSize, target: 'preflop_facing_3bet' });
        const seats = positionsForTableSize(tableSize);
        const hero = seats.indexOf(ex.heroPosition);
        const verdict = buildPreflopVerdict({
          actions: seats.slice(0, hero + 1).map((positionLabel) => ({ positionLabel, type: 'fold' as const })),
          decisionIndex: hero,
          seatCount: tableSize,
          stackBb: 100,
          heroCards: [ex.heroCards[0], ex.heroCards[1]],
          format: 'cash_norake',
        });
        if (verdict.status === 'ready' && verdict.mix.raise < 0.5) never.push(`${ex.heroPosition} ${ex.handClass}`);
      }
    }
    expect(never).toEqual([]);
  }, 20_000);
});
