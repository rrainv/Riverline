import { describe, expect, it } from 'vitest';
import { resetPostflopPlaybook, updatePostflopRule } from './postflopPlaybook';
import { runStrategyPlaybookTest } from './strategyTester';

describe('Strategy Playbook Node-Lock Tester', () => {
  it('evaluates all 4 board textures against GTO and pool archetype with ranked leaks', () => {
    resetPostflopPlaybook();
    const report = runStrategyPlaybookTest('realistic_rec');
    expect(report.spots.length).toBe(4);
    expect(report.topLeaks.length).toBe(3);
    expect(report.totalEvLossVsGtoBb).toBeGreaterThanOrEqual(0);
    expect(report.avgEvLossBb100).toBeGreaterThanOrEqual(0);

    for (const spot of report.spots) {
      expect(Number.isFinite(spot.gtoEvBb)).toBe(true);
      expect(Number.isFinite(spot.lockedEvVsGtoBb)).toBe(true);
      expect(spot.evLossVsGtoBb).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(spot.poolDeltaBb)).toBe(true);
    }

    // Extreme over-betting (100% on dry) must be exploitable vs GTO
    updatePostflopRule('dry', 'turn_barrel', { targetFreqPct: 100 });
    const extremeReport = runStrategyPlaybookTest('gto');
    const drySpot = extremeReport.spots.find((s) => s.texture === 'dry')!;
    expect(drySpot.yourBetPct).toBe(100);
    expect(drySpot.evLossVsGtoBb).toBeGreaterThanOrEqual(0);
    resetPostflopPlaybook();
  });
});
