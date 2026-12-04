import { describe, expect, it } from 'vitest';
import { createMemoryStudyBackend, createStudyRepository } from '../storage';
import {
  buildStarterSeedEvidence,
  createPlaybookStore,
  createStrategyStore,
  parseStrategyPackInput,
} from './index';

describe('Slice 2 Pagum Playbook store and Strategy Pack seeding/import/export', () => {
  it('auto-detects stack gears from Stack and Big Blind and switches to Verified BB-ante DCFR tables', () => {
    const pb = createPlaybookStore();
    pb.selectPreset('pagum_mtt_75k');
    pb.setStackChips(75_000);
    pb.setBigBlindChips(1_500);
    expect(pb.effectiveBbSignal.value).toBe(50);
    expect(pb.autoGearSignal.value.id).toBe('deep');

    // Step to <=12 BB Push/Fold -> Verified DCFR table
    pb.setStackChips(16_000);
    pb.setBigBlindChips(2_000);
    expect(pb.effectiveBbSignal.value).toBe(8);
    expect(pb.autoGearSignal.value.id).toBe('push_fold');
    pb.setTab('push_fold');
    expect(pb.matrixSnapshotSignal.value.tier).toBe('verified');
    expect(pb.matrixSnapshotSignal.value.cells.AA?.primaryPct).toBe(100);

    // Bridge 13 to 25 BB -> BB 3-bet reshove Verified DCFR table
    pb.setStackChips(40_000);
    pb.setBigBlindChips(2_000);
    pb.setTab('bridge');
    pb.setPosition('BB');
    expect(pb.matrixSnapshotSignal.value.tier).toBe('verified');
    expect(pb.matrixSnapshotSignal.value.cells.AA?.primaryPct).toBe(100);

    // Bubble / ICM verified calculation
    expect(pb.icmResultSignal.value.exact).toBe(true);
    expect(pb.bubbleFactorSignal.value.bubbleFactor).toBeGreaterThan(1.3);
  });

  it('seeds starter profiles without overwriting user edits and round-trips shorthand & JSON Strategy Packs', async () => {
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createStrategyStore({ repository: repo });
    await store.hydrate();

    // User pins custom fold on AA first
    await store.pinHandRule({ rowId: 'first_in', position: 'UTG', handClass: 'AA', action: 'fold' });
    const added = await store.seedStarterProfile('pagum_mtt', false);
    expect(added).toBeGreaterThan(50);

    // Must not overwrite user's existing AA rule (B14)
    const utgProj = store.matrixProjectionSignal.value;
    expect(utgProj.cells.find((c) => c.handClass === 'AA')?.dominantAction).toBe('fold');

    // Export JSON and re-parse cleanly
    const exported = store.exportStrategyPack('Test Pack');
    const parsedJson = parseStrategyPackInput(exported);
    expect(parsedJson.ok).toBe(true);
    expect(parsedJson.spots.length).toBeGreaterThan(0);

    // Shorthand pack parsing
    const parsedShort = parseStrategyPackInput('UTG: 77+, AJs+, KQo; BTN: 22+, A5s-A2s');
    expect(parsedShort.ok).toBe(true);
    expect(parsedShort.spots.length).toBe(2);
    expect(parsedShort.spots[0]?.raiseHands).toContain('77');
    expect(parsedShort.spots[0]?.raiseHands).toContain('AA');
    expect(parsedShort.spots[0]?.raiseHands).toContain('AJs');
    expect(parsedShort.spots[1]?.raiseHands).toContain('A2s');

    // Pure seed builder works deterministically
    const seedRows = buildStarterSeedEvidence({
      profileId: 'sixmax_100bb_tag',
      tableSize: 6,
      stackDepthBb: 100,
      existingEvidence: [],
      nowIso: '2026-12-04T00:00:00.000Z',
    });
    expect(seedRows.length).toBeGreaterThan(100);
  });
});
