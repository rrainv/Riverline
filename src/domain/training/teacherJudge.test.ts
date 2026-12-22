import { describe, expect, it } from 'vitest';
import { generateTrainingDrill } from '../../../engine/training';
import { drillJudgement } from './teacherJudge';

describe('the judge on a drill answer', () => {
  it('finds easy drills and grades the answer against the pure action', () => {
    let seen = 0;
    for (let seed = 1; seed <= 80; seed += 1) {
      const ex = generateTrainingDrill({ seed, tableSize: 6, stackDepthBb: 100 });
      const fold = drillJudgement(ex, 'fold');
      if (!fold || fold.kind !== 'obvious_followed') continue;
      seen += 1;
      expect(drillJudgement(ex, 'raise')?.kind).toBe('obvious_not_followed');
    }
    expect(seen).toBeGreaterThan(0);
  });
});
