import { describe, expect, it } from 'vitest';
import {
  buildPokerdleShareGrid,
  evaluatePokerdleGuess,
  generatePokerdlePuzzle,
} from './pokerdleStore';

describe('pokerdleStore', () => {
  it('generates deterministic daily 5-card puzzles with 5 distinct cards', () => {
    const p1 = generatePokerdlePuzzle('2026-12-18');
    const p2 = generatePokerdlePuzzle('2026-12-18');
    expect(p1.secret).toEqual(p2.secret);
    expect(p1.category).toBe(p2.category);
    expect(new Set(p1.secret).size).toBe(5);
  });

  it('evaluates exact, present, rank_only, and absent slots accurately', () => {
    const secret = ['As', 'Ks', 'Qs', 'Js', '9s'] as const;
    const guess = ['As', 'Qs', 'Kh', '8d', '2c'] as const;
    const row = evaluatePokerdleGuess(guess, secret);
    expect(row.results[0]?.status).toBe('exact');
    expect(row.results[1]?.status).toBe('present');
    expect(row.results[2]?.status).toBe('rank_only');
    expect(row.results[3]?.status).toBe('absent');
    expect(row.results[4]?.status).toBe('absent');

    const share = buildPokerdleShareGrid(
      { dateKey: '2026-12-18', seed: 1, category: 'flush', secret },
      [row],
      false,
    );
    expect(share).toContain('♠ Riverline Pokerdle 2026-12-18 · X/6');
    expect(share).toContain('🟩🟨🟨⬛⬛');
  });
});
