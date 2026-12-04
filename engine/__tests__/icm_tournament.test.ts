import { describe, expect, it } from 'vitest';
import {
  BBA_PUSHFOLD_TABLE,
  BBA_RESHOVE_TABLE,
  calculateBubbleFactor,
  calculateIcmEquities,
  computeEffectiveBb,
  computeStartingPotBb,
  createGameRulesSnapshot,
  deriveStackGear,
  GAME_RULES_FORMATS,
  getTournamentStructurePreset,
  initializeHandFromGameRulesSnapshot,
  lookupBbaPushFoldRow,
  lookupBbaReshoveRow,
  lookupTourneyPoolEqrRow,
  TOURNAMENT_BB_ANTE_GAME_RULES_PRESET,
  TOURNEY_POOL_EQR_TABLE,
} from '../index';

describe('Slice 1 Tournament engine, Malmuth-Harville ICM, and offline DCFR BB-ante tables', () => {
  it('matches exact Malmuth-Harville ICM Python oracle fixtures to < 1e-9 and preserves prize pool sum', () => {
    // Verified against python tools/icm_exact.py --fixtures
    const c3 = calculateIcmEquities([5000, 3000, 2000], [50, 30, 20]);
    expect(c3.exact).toBe(true);
    expect(c3.tier).toBe('verified');
    expect(Math.abs(c3.equities[0]! - 38.39285714285714)).toBeLessThan(1e-9);
    expect(Math.abs(c3.equities[1]! - 32.75)).toBeLessThan(1e-9);
    expect(Math.abs(c3.equities[2]! - 28.857142857142854)).toBeLessThan(1e-9);

    const c4 = calculateIcmEquities([6000, 4000, 2500, 1000], [50, 30, 20]);
    expect(c4.exact).toBe(true);
    expect(Math.abs(c4.equities[0]! - 35.5790581623399)).toBeLessThan(1e-9);
    expect(Math.abs(c4.equities[3]! - 10.757854231538442)).toBeLessThan(1e-9);
    const sum4 = c4.equities.reduce((a, b) => a + b, 0);
    expect(Math.abs(sum4 - 100)).toBeLessThan(1e-9);

    const c6 = calculateIcmEquities(
      [120_000, 95_000, 80_000, 65_000, 40_000, 20_000],
      [40, 27, 19, 14],
    );
    expect(c6.exact).toBe(true);
    expect(Math.abs(c6.equities[0]! - 24.062865057402707)).toBeLessThan(1e-9);
    expect(Math.abs(c6.equities[5]! - 6.348898221243768)).toBeLessThan(1e-9);
  });

  it('computes strict positive bubble factor and risk premium on a 4-handed SnG stone bubble', () => {
    // 4 players left, 3 paid (50/30/20): Hero (medium stack 4000) faces all-in from Chip Leader (6000) while 1000 shorty exists
    const bf = calculateBubbleFactor({
      stacks: [6000, 4000, 2500, 1000],
      payouts: [50, 30, 20],
      heroIndex: 1,
      villainIndex: 0,
      potBeforeActionChips: 4500,
      callChips: 4000,
    });
    expect(bf.exact).toBe(true);
    expect(bf.tier).toBe('verified');
    expect(bf.bubbleFactor).toBeGreaterThan(1.5);
    expect(bf.icmRequiredEquityPct).toBeGreaterThan(bf.chipEvRequiredEquityPct + 8);
    expect(bf.riskPremiumPct).toBeGreaterThan(8);
  });

  it('falls back deterministically to Estimated Monte Carlo ICM for >10 player fields', () => {
    const stacks = Array.from({ length: 12 }, (_, i) => (12 - i) * 10_000);
    const payouts = [28, 19, 13.5, 10, 8, 6.5, 5.5, 5, 4.5];
    const mcA = calculateIcmEquities(stacks, payouts, { seed: 99, samples: 4000 });
    const mcB = calculateIcmEquities(stacks, payouts, { seed: 99, samples: 4000 });
    expect(mcA.exact).toBe(false);
    expect(mcA.tier).toBe('estimated');
    expect(mcA.equities).toEqual(mcB.equities);
    const total = mcA.equities.reduce((a, b) => a + b, 0);
    expect(Math.abs(total - 100)).toBeLessThan(0.01);
  });

  it('supports format: tournament with BB ante (2.5 BB starting pot) and Pagum stack gears', () => {
    expect(TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.definition.format).toBe(GAME_RULES_FORMATS.TOURNAMENT);
    const snap = createGameRulesSnapshot({
      source: {
        kind: 'preset',
        presetId: TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.id,
        presetRevision: TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.revision,
      },
      setup: { seatedPlayers: 9 },
      definition: TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.definition,
    });
    const hand = initializeHandFromGameRulesSnapshot({
      handId: 'tourney-bba-test',
      rulesSnapshot: snap,
      players: Array.from({ length: 9 }, (_, i) => ({
        playerId: `p${i}`,
        label: `P${i}`,
        seat: i,
        startingStackMilliBb: 50_000,
      })),
      buttonSeat: 0,
    });
    // 0.5 SB + 1 BB + 1 BB ante = 2.5 BB = 2500 milliBb
    expect(hand.potMilliBb).toBe(2500);

    const pagum = getTournamentStructurePreset('pagum_mtt_75k');
    expect(computeEffectiveBb(75_000, 1_500)).toBe(50);
    expect(deriveStackGear(50).id).toBe('deep');
    expect(deriveStackGear(32).id).toBe('middle');
    expect(deriveStackGear(18).id).toBe('bridge');
    expect(deriveStackGear(10).id).toBe('push_fold');
    expect(computeStartingPotBb(pagum.levels[0]!)).toBe(2.5);
  });

  it('provides verified BB-ante push/fold, reshove, and pool-locked EQR lookup tables', () => {
    expect(BBA_PUSHFOLD_TABLE.every((r) => r.exploitabilityBb < 0.002)).toBe(true);
    expect(BBA_RESHOVE_TABLE.every((r) => r.exploitabilityBb < 0.002)).toBe(true);
    expect(TOURNEY_POOL_EQR_TABLE.length).toBeGreaterThanOrEqual(9);

    const sb8 = lookupBbaPushFoldRow('SB', 8);
    const sb12 = lookupBbaPushFoldRow('SB', 12);
    expect(sb8.jamPct).toBeGreaterThan(sb12.jamPct);
    expect(sb8.jamFreqByClass.AA).toBe(1);

    const rs15 = lookupBbaReshoveRow(15);
    const rs25 = lookupBbaReshoveRow(25);
    expect(rs15.bbReshovePct).toBeGreaterThanOrEqual(rs25.bbReshovePct);
    expect(rs15.bbReshoveFreqByClass.AA).toBe(1);

    const std40 = lookupTourneyPoolEqrRow(40, 'standard');
    const loose40 = lookupTourneyPoolEqrRow(40, 'loose_calling');
    const tight40 = lookupTourneyPoolEqrRow(40, 'tight_passive');
    expect(loose40.bbDefendPct).toBeGreaterThan(tight40.bbDefendPct);
    expect(tight40.btnOpenPct).toBeGreaterThanOrEqual(std40.btnOpenPct);
  });
});
