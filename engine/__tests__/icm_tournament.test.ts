import { describe, expect, it } from 'vitest';
import {
  BBA_PUSHFOLD_TABLE,
  BBA_RESHOVE_MATCHUPS,
  BBA_RESHOVE_TABLE,
  buildEqrAnchoredPreflopRow,
  calculateBubbleFactor,
  calculateIcmEquities,
  computeEffectiveBb,
  computeStartingPotBb,
  createGameRulesSnapshot,
  deriveStackGear,
  GAME_RULES_FORMATS,
  getTournamentStructurePreset,
  initializeHandFromGameRulesSnapshot,
  listBbaReshoveRows,
  lookupAllBbaReshoveMatchups,
  lookupBbaPushFoldRow,
  lookupBbaReshoveRow,
  lookupMultiSeatPreflopEqrSpot,
  lookupPreflopEqrSpot,
  lookupTourneyPoolEqrRow,
  PREFLOP_EQR_PROVENANCE_LEDGER,
  PREFLOP_EQR_SPOTS,
  PREFLOP_PACK_PROVENANCE_LEDGER,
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

  it('provides verified CO and HJ BB-ante push/fold tables with < 0.001 bb exploitability and positional monotonicity', () => {
    expect(BBA_PUSHFOLD_TABLE.every((r) => r.exploitabilityBb < 0.001)).toBe(true);
    for (const depth of [6, 8, 10, 12]) {
      const sb = lookupBbaPushFoldRow('SB', depth);
      const btn = lookupBbaPushFoldRow('BTN', depth);
      const co = lookupBbaPushFoldRow('CO', depth);
      const hj = lookupBbaPushFoldRow('HJ', depth);
      expect(co.jammerPosition).toBe('CO');
      expect(hj.jammerPosition).toBe('HJ');
      expect(sb.jamPct).toBeGreaterThan(btn.jamPct);
      expect(btn.jamPct).toBeGreaterThan(co.jamPct);
      expect(co.jamPct).toBeGreaterThan(hj.jamPct);
      expect(co.jamFreqByClass.AA).toBe(1);
      expect(hj.jamFreqByClass.AA).toBe(1);
    }
    expect(lookupBbaPushFoldRow('CO', 6).jamPct).toBeGreaterThan(lookupBbaPushFoldRow('CO', 12).jamPct);
    expect(lookupBbaPushFoldRow('HJ', 6).jamPct).toBeGreaterThan(lookupBbaPushFoldRow('HJ', 12).jamPct);
  });

  it('provides verified BB vs BTN, SB vs BTN, and BB vs CO reshove matchups (< 0.001 bb expl) with backwards-compatible defaults', () => {
    expect(BBA_RESHOVE_MATCHUPS).toEqual(['bb_vs_btn', 'sb_vs_btn', 'bb_vs_co']);
    expect(BBA_RESHOVE_TABLE.length).toBe(9);
    expect(BBA_RESHOVE_TABLE.every((r) => r.exploitabilityBb < 0.001)).toBe(true);

    // Default lookup remains bb_vs_btn
    const def20 = lookupBbaReshoveRow(20);
    const explicit20 = lookupBbaReshoveRow(20, 'bb_vs_btn');
    expect(def20.spotId).toBe(explicit20.spotId);
    expect(def20.matchup).toBe('bb_vs_btn');

    const sbVsBtn20 = lookupBbaReshoveRow(20, 'sb_vs_btn');
    const bbVsCo20 = lookupBbaReshoveRow(20, 'bb_vs_co');
    expect(sbVsBtn20.reshoverPosition).toBe('SB');
    expect(sbVsBtn20.openerPosition).toBe('BTN');
    expect(bbVsCo20.reshoverPosition).toBe('BB');
    expect(bbVsCo20.openerPosition).toBe('CO');
    expect(def20.bbReshovePct).toBeGreaterThan(sbVsBtn20.bbReshovePct);
    expect(sbVsBtn20.bbReshovePct).toBeGreaterThan(bbVsCo20.bbReshovePct);

    const allAt20 = lookupAllBbaReshoveMatchups(20);
    expect(allAt20.length).toBe(3);
    expect(listBbaReshoveRows('sb_vs_btn').length).toBe(3);
    expect(listBbaReshoveRows('bb_vs_co').length).toBe(3);
    expect(listBbaReshoveRows().length).toBe(9);
  });

  it('provides multi-seat offline EQR DCFR spots (BTN/CO/HJ/UTG at 40/100 bb across cash & tourney BBA) wired into preflop-pack', () => {
    expect(PREFLOP_EQR_SPOTS.length).toBe(17);
    expect(PREFLOP_EQR_SPOTS.every((s) => s.exploitabilityBb < 0.001)).toBe(true);
    expect(PREFLOP_EQR_PROVENANCE_LEDGER['preflop-eqr-multiseat-dcfr-v1']).toBeDefined();
    expect(PREFLOP_PACK_PROVENANCE_LEDGER['preflop-eqr-multiseat-dcfr-v1']).toBeDefined();

    // Backwards-compatible rake lookup preserved
    expect(lookupPreflopEqrSpot(0.05).spotId).toBe('btn_vs_bb_100bb_raked');
    expect(lookupPreflopEqrSpot(0).spotId).toBe('btn_vs_bb_100bb_unraked');

    for (const format of ['cash', 'tourney_bba'] as const) {
      for (const stackBb of [40, 100] as const) {
        const btn = lookupMultiSeatPreflopEqrSpot({ openerPosition: 'BTN', stackBb, format });
        const co = lookupMultiSeatPreflopEqrSpot({ openerPosition: 'CO', stackBb, format });
        const hj = lookupMultiSeatPreflopEqrSpot({ openerPosition: 'HJ', stackBb, format });
        const utg = lookupMultiSeatPreflopEqrSpot({ openerPosition: 'UTG', stackBb, format });
        expect(btn.ipOpenPct).toBeGreaterThan(co.ipOpenPct);
        expect(co.ipOpenPct).toBeGreaterThan(hj.ipOpenPct);
        expect(hj.ipOpenPct).toBeGreaterThan(utg.ipOpenPct);
      }
    }

    const anchoredCoOpener = buildEqrAnchoredPreflopRow({
      openerPosition: 'CO',
      stackBb: 40,
      format: 'tourney_bba',
      role: 'opener',
    });
    expect(anchoredCoOpener.spotId).toBe('co_vs_bb_40bb_tourney_bba');
    expect(anchoredCoOpener.provenanceId).toBe('preflop-eqr-multiseat-dcfr-v1');
    expect(anchoredCoOpener.frequencies.AA!.raise).toBe(1);
    expect(anchoredCoOpener.frequencies['72o']!.fold).toBe(1);

    const anchoredBbDef = buildEqrAnchoredPreflopRow({
      openerPosition: 'UTG',
      stackBb: 100,
      format: 'cash',
      role: 'bb_defender',
    });
    expect(anchoredBbDef.spotId).toBe('utg_vs_bb_100bb_cash');
    expect(anchoredBbDef.frequencies.AA!.raise).toBe(1);
  });
});
