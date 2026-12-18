import { describe, expect, it } from 'vitest';
import { computeHonestMultiwayPostflop } from '../personal-strategy/multiway-honest';

describe('computeHonestMultiwayPostflop (Wave 3A)', () => {
  it('computes exact 3-way flop equity with card removal, exact pot odds, bluff breakeven, and collective MDF', () => {
    // 3-way known hands on Flop: AhKh (nut flush draw + overcards) vs QsQd (top set) vs JcTc (open-ended straight draw) on Qh7h2c
    const res = computeHonestMultiwayPostflop({
      heroCards: ['Ah', 'Kh'],
      opponents: [
        ['Qs', 'Qd'],
        ['Jc', 'Tc'],
      ],
      board: ['Qh', '7h', '2c'],
      potBb: 12,
      betBb: 6, // 50% pot
      priorCallers: 0,
    });

    expect(res.playersInPot).toBe(3);
    expect(res.street).toBe('flop');
    expect(res.equityTier).toBe('exact');
    expect(res.equitySamples).toBeNull();

    // Equities sum to 100%
    const sumEq = res.playerEquities.reduce((acc, p) => acc + p.equityPct, 0);
    expect(sumEq).toBeCloseTo(100, 3);

    // Exact pot odds for 50% pot bet with 0 prior callers: 6 / (12 + 6 + 6) = 25.0%
    expect(res.exactPotOddsPct).toBeCloseTo(25.0, 6);
    // Exact collective bluff breakeven: 6 / (12 + 6) = 33.333%
    expect(res.exactCollectiveBluffBreakevenPct).toBeCloseTo(33.3333, 3);
    // Exact collective MDF: 12 / (12 + 6) = 66.667%
    expect(res.exactCollectiveMdfPct).toBeCloseTo(66.6667, 3);
    // Estimated per-opponent symmetric defense for 2 opponents: 1 - (1 - 2/3)^(1/2) = 1 - sqrt(1/3) = 42.265%
    expect(res.estimatedPerOpponentDefendPct).toBeCloseTo((1 - Math.sqrt(1 / 3)) * 100, 3);
    // Estimated per-opponent fold needed for pure bluff: sqrt(1/3) = 57.735%
    expect(res.estimatedPerOpponentFoldNeededPct).toBeCloseTo(Math.sqrt(1 / 3) * 100, 3);
    expect(res.assumptions.length).toBeGreaterThanOrEqual(2);
  });

  it('adjusts exact pot odds when prior callers already called the bet', () => {
    const res = computeHonestMultiwayPostflop({
      heroCards: ['As', 'Qs'],
      opponents: [
        ['Kd', 'Kh'],
        ['9s', '8s'],
        ['7d', '7c'],
      ],
      board: ['Js', 'Ts', '2d', '4c'],
      potBb: 10,
      betBb: 10, // pot-sized bet
      priorCallers: 1, // 1 caller already called 10 into 10 -> pot is 30, Hero calls 10 to win 40 -> 25%
    });

    expect(res.playersInPot).toBe(4);
    expect(res.street).toBe('turn');
    expect(res.equityTier).toBe('exact');
    expect(res.exactPotOddsPct).toBeCloseTo(25.0, 6);
    expect(res.exactCollectiveBluffBreakevenPct).toBeCloseTo(50.0, 6);
    expect(res.exactCollectiveMdfPct).toBeCloseTo(50.0, 6);
  });

  it('falls back cleanly to deterministic Monte Carlo with estimated badge when opponents are unknown', () => {
    const res = computeHonestMultiwayPostflop({
      heroCards: ['Ac', 'Ad'],
      opponents: [null, null],
      board: ['Kh', '8d', '3s'],
      potBb: 9,
      betBb: 3,
      mcSamples: 2000,
      seed: 42,
    });

    expect(res.equityTier).toBe('estimated');
    expect(res.equitySamples).toBe(2000);
    expect(res.heroEquityPct).toBeGreaterThan(55);
    expect(res.heroEquityPct).toBeLessThan(85);
    // Collective bluff breakeven & MDF remain exact regardless of MC equity
    expect(res.exactCollectiveBluffBreakevenPct).toBeCloseTo(25.0, 6);
    expect(res.exactCollectiveMdfPct).toBeCloseTo(75.0, 6);
  });
});
