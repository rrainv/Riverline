import { SANDBOX_PRESETS } from './sandboxStore';
import { describe, expect, it } from 'vitest';
import {
  computeCausalWhyShift,
  simulateSpotLines,
  TOURNAMENT_BB_ANTE_GAME_RULES_PRESET,
} from '../../engine-api';
import {
  applyChance,
  CHANCE_TYPES,
  chooseDuelBotAction,
  createGameRulesSnapshot,
  createOpponentActorInformation,
  GAME_RULES_FORMATS,
  initializeHandFromGameRulesSnapshot,
} from '../../../engine';
import { applyGamePreset } from '../gameSettings';
import { computeMyPlayReport } from '../review/myPlayAnalytics';
import { createMemoryStudyBackend, createStudyRepository, type SavedHandRecord } from '../storage';
import { createSandboxStore } from './sandboxStore';
import { createTrainingStore } from './trainingStore';

describe('Slice 3 Spot Sandbox, Causal Teacher, Monte Carlo Simulator, Upgraded Bot & C2 Firewall', () => {
  it('computes deterministic Causal Why-Shift deltas across pool, stack gear, multiway, and ICM', () => {
    const loose = computeCausalWhyShift({
      position: 'BTN',
      stackBb: 40,
      poolStyle: 'loose_calling',
      bubbleFactor: 1.6,
      playersInPot: 3,
    });
    expect(loose.openDeltaPct).toBeLessThan(0);
    expect(loose.defendDeltaPct).toBeGreaterThan(0);
    expect(loose.bullets.some((b) => b.factor === 'pool')).toBe(true);
    expect(loose.bullets.some((b) => b.factor === 'multiway')).toBe(true);
    expect(loose.bullets.some((b) => b.factor === 'icm')).toBe(true);

    const pushFold = computeCausalWhyShift({
      position: 'SB',
      stackBb: 8,
      poolStyle: 'standard',
    });
    expect(pushFold.tier).toBe('verified');
    expect(pushFold.bullets.some((b) => b.id === 'stack-push-fold')).toBe(true);
  });

  it('simulates spot lines deterministically with Estimated badge and pool sensitivity', () => {
    const base = {
      heroCards: ['Ah', 'Ks'] as const,
      board: ['Kd', '7c', '2s'] as const,
      potBb: 8,
      effectiveStackBb: 40,
      trials: 400,
      seed: 77,
    };
    const looseSim = simulateSpotLines({ ...base, poolStyle: 'loose_calling' });
    const tightSim = simulateSpotLines({ ...base, poolStyle: 'tight_passive' });
    expect(looseSim.tier).toBe('estimated');
    expect(looseSim.exact).toBe(false);
    expect(looseSim.lines).toHaveLength(3);

    const looseBet75 = looseSim.lines.find((l) => l.lineId === 'bet_75')!;
    const tightBet75 = tightSim.lines.find((l) => l.lineId === 'bet_75')!;
    expect(tightBet75.foldOutPct).toBeGreaterThan(looseBet75.foldOutPct);
  });

  it('supports street rewind/branch, Socratic Ask First reveal, and sim in Spot Sandbox store', () => {
    const sb = createSandboxStore();
    sb.askFirstModeSignal.value = true;
    expect(sb.coachVisibleSignal.value).toBe(false);

    sb.submitHeroAction('bet_33');
    expect(sb.coachVisibleSignal.value).toBe(true);
    expect(sb.actionsSignal.value.length).toBe(1);

    sb.rewindToStreet('turn');
    sb.submitHeroAction('check');
    expect(sb.visibleBoardSignal.value).toHaveLength(4);
    expect(sb.actionsSignal.value.length).toBe(2);

    // Rewinding back to flop prunes turn actions cleanly
    sb.rewindToStreet('flop');
    expect(sb.visibleBoardSignal.value).toHaveLength(3);
    expect(sb.actionsSignal.value.length).toBe(1);

    const sim = sb.runMonteCarloSimulation(300);
    expect(sim.trials).toBe(300);
    expect(sb.simResultSignal.value?.tier).toBe('estimated');
  });

  it('upgrades duel bot to jam short stacks (<14bb) in tournament BB-ante without leaking opponent cards', () => {
    const snap = createGameRulesSnapshot({
      source: {
        kind: 'preset',
        presetId: TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.id,
        presetRevision: TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.revision,
      },
      setup: { seatedPlayers: 2 },
      definition: {
        ...TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.definition,
        format: GAME_RULES_FORMATS.TOURNAMENT,
      },
    });
    const initState = initializeHandFromGameRulesSnapshot({
      handId: 'bot-short-jam',
      rulesSnapshot: snap,
      players: [
        { playerId: 'bot', seat: 0, startingStackMilliBb: 10_000 },
        { playerId: 'hero', seat: 1, startingStackMilliBb: 10_000 },
      ],
      buttonSeat: 0,
    });
    const state = applyChance(initState, {
      type: CHANCE_TYPES.DEAL_HOLE,
      cardsByPlayer: {
        bot: ['As', 'Ks'],
        hero: ['7d', '2c'],
      },
      hiddenPlayerIds: [],
    });
    const actingSeat = state.players.find((p) => p.playerId === state.actingPlayerId)!.seat;
    const info = createOpponentActorInformation({
      pokerState: state,
      actorSeat: actingSeat,
      ownCards: ['As', 'Ks'],
    });
    const decision = chooseDuelBotAction({
      actorInfo: info,
      seed: 12,
      style: 'balanced',
      poolStyle: 'standard',
    });
    expect(decision.action.type).toBe('all_in');
  });

  it('enforces C2 firewall: hands saved with excludedFromObservedPlay=true never enter My Play stats', () => {
    const snap = createGameRulesSnapshot({
      source: {
        kind: 'preset',
        presetId: TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.id,
        presetRevision: TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.revision,
      },
      setup: { seatedPlayers: 2 },
      definition: TOURNAMENT_BB_ANTE_GAME_RULES_PRESET.definition,
    });
    const state = initializeHandFromGameRulesSnapshot({
      handId: 'sandbox-hand-1',
      rulesSnapshot: snap,
      players: [
        { playerId: 'hero', seat: 0, startingStackMilliBb: 40_000 },
        { playerId: 'villain', seat: 1, startingStackMilliBb: 40_000 },
      ],
      buttonSeat: 0,
    });
    const sandboxRec: SavedHandRecord = {
      objectId: 'sb-rec-1',
      createdAt: '2026-12-04T00:00:00Z',
      updatedAt: '2026-12-04T00:00:00Z',
      archived: false,
      factTitle: 'Sandbox test',
      tags: [],
      payload: {
        handId: 'sandbox-hand-1',
        tablePreset: 'six_max_100bb',
        unitLabel: 'bb',
        seatCount: 2,
        startingStackBb: 40,
        heroPlayerId: 'hero',
        heroSeat: 0,
        heroPositionLabel: 'BTN',
        heroCards: ['Ah', 'Ks'],
        pokerState: state,
        recordedActions: [],
        heroNotes: [],
        shorthandLine: '',
        savedKind: 'mid_hand_spot',
        excludedFromObservedPlay: true,
      },
    };
    const report = computeMyPlayReport([sandboxRec]);
    expect(report.totalHands).toBe(0);
  });

  it('supports custom card editing, external bridge seeding, canonical bot step, and Save to Review with C2 exclusion', async () => {
    const sb = createSandboxStore();
    sb.applyExternalSpot({
      handClass: 'AJs',
      board: ['Ad', '9c', '4h'],
      potBb: 9,
      stackBb: 32,
      position: 'CO',
      poolStyle: 'loose_calling',
      bbAnte: true,
    });
    expect(sb.heroHandClassSignal.value).toBe('AJs');
    expect(sb.visibleBoardSignal.value).toEqual(['Ad', '9c', '4h']);
    expect(sb.stackBbSignal.value).toBe(32);

    // Edit hero card 0 to a card currently on the board -> board resolves collision without duplicates
    sb.setHeroCard(0, 'Ad');
    expect(sb.heroCardsSignal.value[0]).toBe('Ad');
    expect(new Set([...sb.heroCardsSignal.value, ...sb.fullBoardSignal.value, ...sb.villainCardsSignal.value]).size).toBe(9);

    sb.submitHeroAction('bet_33');
    sb.stepVillainBot();
    expect(sb.actionsSignal.value.some((a) => a.actor === 'villain')).toBe(true);

    const repo = createStudyRepository(createMemoryStudyBackend());
    const savedId = await sb.saveToReview(repo);
    expect(savedId).toBeTruthy();
    const hands = await repo.listSavedHands();
    expect(hands).toHaveLength(1);
    expect(hands[0]!.payload.excludedFromObservedPlay).toBe(true);
    expect(computeMyPlayReport(hands).totalHands).toBe(0);
  });

  it('deals Tournament BB-ante stacks in Heads-Up Duel and 6-Max Orbit when tourney preset is active', async () => {
    applyGamePreset('tourney_30bb');
    try {
      const repo = createStudyRepository(createMemoryStudyBackend());
      const store = createTrainingStore({ repository: repo, instantTimers: true });
      await store.startHeadsUpDuel(777, 'balanced');
      const duel = store.duelStateSignal.value!;
      expect(duel.isTournament).toBe(true);
      expect(duel.startingStackBb).toBe(30);
      expect(duel.pokerState.rulesSnapshot?.definition.format).toBe('tournament');
      expect(duel.pokerState.rulesSnapshot?.definition.ante.type).toBe('big_blind');

      await store.startSixMaxOrbit(888, 'standard_mix');
      const orbit = store.orbitStateSignal.value!;
      expect(orbit.isTournament).toBe(true);
      expect(orbit.startingStackBb).toBe(30);
      expect(orbit.pokerState.rulesSnapshot?.definition.format).toBe('tournament');
    } finally {
      applyGamePreset('online_6max');
    }
  });
});

describe('the coach only quotes figures that belong to the spot shown', () => {
  const ids = (over: Record<string, unknown>) =>
    computeCausalWhyShift({ position: 'BTN', stackBb: 45, poolStyle: 'standard', ...over }).bullets.map((b) => b.id);

  it('keeps opening figures to the button and big blind before the flop', () => {
    expect(ids({ street: 'preflop' })).toContain('pool-standard');
    expect(ids({ street: 'preflop', position: 'BB' })).toContain('pool-standard');
    expect(ids({ street: 'preflop', position: 'CO' })).not.toContain('pool-standard');
    expect(ids({ street: 'flop' })).not.toContain('pool-standard');
  });

  it('keeps jam and reshove figures to the seats they were worked out for', () => {
    expect(ids({ street: 'preflop', stackBb: 10, position: 'SB' })).toContain('stack-push-fold');
    expect(ids({ street: 'preflop', stackBb: 10, position: 'UTG' })).not.toContain('stack-push-fold');
    expect(ids({ street: 'turn', stackBb: 10 })).not.toContain('stack-push-fold');
    expect(ids({ street: 'preflop', stackBb: 18, position: 'CO' })).not.toContain('stack-bridge');
  });

  it('offers no three-way preset, since the sandbox plays one opponent', () => {
    expect(SANDBOX_PRESETS.every((p) => p.playersInPot === 2)).toBe(true);
  });
});
