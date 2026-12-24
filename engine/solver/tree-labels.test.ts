import { describe, expect, it } from 'vitest';
import { buildRiverTree } from './river-subgame';

const labels = (pot: number) => {
  const root = buildRiverTree(pot, 50, { betPcts: [0.33, 0.75], raisePcts: [1], raiseCap: 1, includeAllIn: false })[0]!;
  return root.terminal ? [] : root.actions.map((a) => `${a.label} = ${a.amountBb}`);
};

describe('bet labels', () => {
  it('names the size really bet when a small pot rounds it far off the preset', () => {
    expect(labels(2)).toEqual(['Check = null', 'Bet 25% = 0.5', 'Bet 75% = 1.5']);
  });

  it('keeps the preset name when rounding moves it only a little', () => {
    expect(labels(12)).toEqual(['Check = null', 'Bet 33% = 4', 'Bet 75% = 9']);
  });
});
