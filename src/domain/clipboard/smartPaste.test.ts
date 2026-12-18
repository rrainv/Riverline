import { describe, expect, it } from 'vitest';
import { detectSmartPaste } from './smartPaste';

describe('detectSmartPaste', () => {
  it('detects EN/RU/HE equity and solver spot queries from clipboard text', () => {
    const eq = detectSmartPaste('AK vs QQ on Qh7c2h');
    expect(eq?.kind).toBe('spot_intent');
    if (eq?.kind === 'spot_intent') {
      expect(eq.intent.kind).toBe('equity_matchup');
    }

    const ruSolver = detectSmartPaste('посчитай Ks7d2c 40бб');
    expect(ruSolver?.kind).toBe('spot_intent');
    if (ruSolver?.kind === 'spot_intent') {
      expect(ruSolver.intent.kind).toBe('solver_spot');
    }

    expect(detectSmartPaste('hello world random text')).toBeNull();
  });
});
