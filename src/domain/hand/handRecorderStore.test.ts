import { POSITIONS_BY_TABLE_SIZE } from '../../../engine/positions';
import { validateSavedHandPayload } from '../storage/eventLog';
import { RECORDED_SEAT_COUNTS } from '../storage/types';
import { parseHandHistoryText } from './handHistoryParser';
import { describe, expect, it } from 'vitest';
import { createMemoryStudyBackend, createStudyRepository } from '../storage';
import { createEngineClient } from '../../engine-api';
import { activeTourSignal } from '../onboarding/onboardingPrefs';
import { computeMyPlayReport } from '../review/myPlayAnalytics';
import { createHandRecorderStore } from './handRecorderStore';

describe('handRecorderStore', () => {
  it('changes one earlier action, keeps what still fits after it, and can put the line back', () => {
    const engine = createEngineClient({ mode: 'inline' });
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createHandRecorderStore({ engine, repository: repo, autoLoadSaved: false });
    const record = (ticket: 'fold' | 'call' | 'raise') => {
      store.selectTicket(ticket);
      expect(store.confirmTicketAction()).toBe(true);
    };
    const line = () => store.handSnapshotSignal.value.recordedActions.map((a) => `${a.positionLabel} ${a.type}`);
    for (const t of ['fold', 'fold', 'fold', 'raise', 'fold', 'call'] as const) record(t);
    const before = line();

    // HJ called instead of folding: everyone after still acts as recorded.
    expect(store.legalActionsAt(2)?.playerId).toBeDefined();
    expect(store.changeAction(2, 'call', null)).toEqual({ ok: true, dropped: 0 });
    expect(line()).toEqual(before.map((a) => (a === 'HJ fold' ? 'HJ call' : a)));

    // The button never raised: the calls and folds after it no longer make sense from that point.
    const result = store.changeAction(4, 'fold', null);
    expect(result.ok).toBe(true);
    expect(line().slice(0, 4)).toEqual(['UTG fold', 'HJ call', 'CO fold', 'BTN fold']);
    expect(store.canRestoreLineSignal.value).toBe(true);
    store.restoreLine();
    expect(line()).toEqual(before.map((a) => (a === 'HJ fold' ? 'HJ call' : a)));
    expect(store.canRestoreLineSignal.value).toBe(false);

    // An impossible change leaves the line alone.
    expect(store.changeAction(1, 'check', null).ok).toBe(false);
    expect(line()[0]).toBe('UTG fold');
    store.dispose();
    engine.dispose();
  });

  it('supports 6-max and home game 8-seat table presets cleanly from engine positions', () => {
    const engine = createEngineClient({ mode: 'inline' });
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createHandRecorderStore({ engine, repository: repo, autoLoadSaved: false });

    expect(store.tablePresetSignal.value).toBe('six_max_100bb');
    expect(store.seatCountSignal.value).toBe(6);
    expect(store.unitLabelSignal.value).toBe('bb');
    expect(store.handSnapshotSignal.value.availablePositions.map((p) => p.position)).toEqual([
      'BTN',
      'SB',
      'BB',
      'UTG',
      'HJ',
      'CO',
    ]);

    store.setTablePreset('home_game_50bb');
    store.setSeatCount(8);
    expect(store.unitLabelSignal.value).toBe('₪');
    expect(store.startingStackBbSignal.value).toBe(50);
    expect(store.handSnapshotSignal.value.availablePositions.map((p) => p.position)).toEqual([
      'BTN',
      'SB',
      'BB',
      'UTG',
      'UTG+1',
      'LJ',
      'HJ',
      'CO',
    ]);

    store.dispose();
    engine.dispose();
  });

  it('records actions with select-then-confirm, approximate sizing, flop HeatGrid, and undo', () => {
    const engine = createEngineClient({ mode: 'inline' });
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createHandRecorderStore({
      engine,
      repository: repo,
      autoLoadSaved: false,
      initialPreset: 'raise',
    });

    // 'raise' preset folds UTG, HJ, CO to Hero BTN and highlights raise
    expect(store.handSnapshotSignal.value.pokerState.actingPlayerId).toBe('hero');
    expect(store.ladderOptionsSignal.value.length).toBe(3);

    store.setApproximateSize(true);
    expect(store.confirmTicketAction()).toBe(true);

    const lastHeroAction = store.handSnapshotSignal.value.recordedActions.find((a) => a.isHero);
    expect(lastHeroAction?.type).toBe('raise');
    expect(lastHeroAction?.approximate).toBe(true);

    // Fold SB, call BB -> enters deal_flop chance phase
    store.selectTicket('fold');
    expect(store.confirmTicketAction()).toBe(true);
    store.selectTicket('call');
    expect(store.confirmTicketAction()).toBe(true);
    expect(store.handSnapshotSignal.value.pokerState.phase).toBe('chance');

    // Stage 3 cards on HeatGrid and commit flop
    store.togglePendingBoardCard('Qh');
    store.togglePendingBoardCard('7c');
    store.togglePendingBoardCard('2h');
    expect(store.commitPendingBoardCards()).toBe(true);
    expect(store.handSnapshotSignal.value.pokerState.street).toBe('flop');
    expect(store.handSnapshotSignal.value.pokerState.board).toEqual(['Qh', '7c', '2h']);

    // Undo steps back to chance phase cleanly
    expect(store.stepBack()).toBe(true);
    expect(store.handSnapshotSignal.value.pokerState.phase).toBe('chance');

    store.dispose();
    engine.dispose();
  });

  it('applies valid shorthand lines and surfaces errors cleanly without mutating valid state', () => {
    const engine = createEngineClient({ mode: 'inline' });
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createHandRecorderStore({
      engine,
      repository: repo,
      autoLoadSaved: false,
      initialPreset: 'raise',
    });

    store.setInputMode('shorthand');
    store.setShorthandTokens(['f', 'f', 'f', 'r2.5', 'f', 'c', '/', 'Qh7c2h']);
    expect(store.applyShorthandLine()).toBe(true);
    expect(store.handSnapshotSignal.value.pokerState.street).toBe('flop');
    expect(store.handSnapshotSignal.value.pokerState.board).toEqual(['Qh', '7c', '2h']);

    // Invalid token does not discard the existing flop state
    store.setShorthandTokens(['f', 'oops']);
    expect(store.applyShorthandLine()).toBe(false);
    expect(store.shorthandErrorSignal.value).toBe('oops');
    expect(store.handSnapshotSignal.value.pokerState.board).toEqual(['Qh', '7c', '2h']);

    store.dispose();
    engine.dispose();
  });

  it('reveals showdown cards, saves completed hands & mid-hand spots, and reloads them', async () => {
    const engine = createEngineClient({ mode: 'inline' });
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createHandRecorderStore({
      engine,
      repository: repo,
      autoLoadSaved: false,
      initialPreset: 'raise',
    });

    // Save mid-hand spot immediately on Hero's BTN open decision
    store.toggleHeroReasonChip('stealing');
    store.setHeroCustomNote('Open light from button against tight blinds.');
    const midSpot = await store.saveCurrentHand();
    expect(midSpot.payload.savedKind).toBe('mid_hand_spot');
    expect(midSpot.payload.heroNotes[0]?.reasonChip).toBe('stealing');

    // Finish hand all-in preflop to showdown and reveal BB cards
    store.selectTicket('all_in');
    expect(store.confirmTicketAction()).toBe(true);
    store.selectTicket('fold');
    expect(store.confirmTicketAction()).toBe(true);
    store.selectTicket('call');
    expect(store.confirmTicketAction()).toBe(true);

    expect(store.handSnapshotSignal.value.pokerState.phase).toBe('chance');
    expect(store.dealRandomPendingStreet(1)).toBe(true);
    expect(store.dealRandomPendingStreet(2)).toBe(true);
    expect(store.dealRandomPendingStreet(3)).toBe(true);
    expect(store.handSnapshotSignal.value.pokerState.phase).toBe('showdown');

    expect(store.revealOpponentHoleCards('seat-2', ['Ac', 'Kc'])).toBe(true);
    expect(store.handSnapshotSignal.value.pokerState.phase).toBe('terminal');

    const completed = await store.saveCurrentHand();
    expect(completed.payload.savedKind).toBe('completed_hand');

    // Reset and reload mid-hand spot
    store.resetHand();
    expect(store.stepsSignal.value.length).toBe(0);
    store.loadSavedHand(midSpot);
    expect(store.handSnapshotSignal.value.pokerState.actingPlayerId).toBe('hero');
    expect(store.heroNotesSignal.value[0]?.reasonChip).toBe('stealing');

    // Archive and verify JSON backup roundtrip
    await store.archiveSavedHand(midSpot.objectId);
    const remaining = await store.refreshSavedHands();
    expect(remaining.map((r) => r.objectId)).toEqual([completed.objectId]);

    const bundle = await repo.exportBundle();
    const freshRepo = createStudyRepository(createMemoryStudyBackend());
    const imported = await freshRepo.importBundle(JSON.stringify(bundle));
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.savedHands.map((r) => r.objectId)).toEqual([completed.objectId]);
    }

    store.dispose();
    engine.dispose();
  });

  it('persists trimmed handNote, omits blank handNote, and configures cleanly from a Night session', async () => {
    const engine = createEngineClient({ mode: 'inline' });
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createHandRecorderStore({
      engine,
      repository: repo,
      autoLoadSaved: false,
      initialPreset: 'raise',
    });

    // Blank/whitespace handNote is omitted from saved payload
    store.setHandNote('   \n  ');
    expect('handNote' in store.buildSavedPayload()).toBe(false);
    const withoutNote = await store.saveCurrentHand();
    expect(withoutNote.payload.handNote).toBeUndefined();

    // Non-empty handNote is trimmed in saved payload and restored on loadSavedHand
    store.setHandNote('  Button vs tight blinds.\nKeep pressure on high cards.  ');
    const withNote = await store.saveCurrentHand();
    expect(withNote.payload.handNote).toBe('Button vs tight blinds.\nKeep pressure on high cards.');

    store.resetHand();
    expect(store.handNoteSignal.value).toBe('');
    expect(store.linkedNightSessionIdSignal.value).toBeNull();
    expect(store.linkedNightTitleSignal.value).toBeNull();

    store.loadSavedHand(withNote);
    expect(store.handNoteSignal.value).toBe('Button vs tight blinds.\nKeep pressure on high cards.');
    store.loadSavedHand(withoutNote);
    expect(store.handNoteSignal.value).toBe('');

    // configureFromNight configures preset, seats, night title/id, side tab, and preserves link on seat tweaks
    store.setActiveSideTab('saved');
    store.setHandNote('Stale note');
    store.configureFromNight({
      nightSessionId: 'night-9',
      nightTitle: 'Friday Cash',
      unitPreset: 'ils',
      seatCount: 8,
    });
    expect(store.tablePresetSignal.value).toBe('home_game_50bb');
    expect(store.seatCountSignal.value).toBe(8);
    expect(store.unitLabelSignal.value).toBe('₪');
    expect(store.linkedNightSessionIdSignal.value).toBe('night-9');
    expect(store.linkedNightTitleSignal.value).toBe('Friday Cash');
    expect(store.activeSideTabSignal.value).toBe('record');
    expect(store.handNoteSignal.value).toBe('');

    store.setHeroSeatIndex(2);
    expect(store.linkedNightSessionIdSignal.value).toBe('night-9');
    expect(store.linkedNightTitleSignal.value).toBe('Friday Cash');

    store.configureFromNight({
      nightSessionId: 'night-10',
      nightTitle: 'Six Max Chips',
      unitPreset: 'chips',
      seatCount: 6,
    });
    expect(store.tablePresetSignal.value).toBe('six_max_100bb');
    expect(store.seatCountSignal.value).toBe(6);
    expect(store.linkedNightSessionIdSignal.value).toBe('night-10');

    store.resetHand();
    expect(store.linkedNightSessionIdSignal.value).toBeNull();
    expect(store.linkedNightTitleSignal.value).toBeNull();

    store.dispose();
    engine.dispose();
  });

  it('supports starting stack overrides, BB and per-player antes, and per-seat stack overrides', () => {
    const engine = createEngineClient({ mode: 'inline' });
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createHandRecorderStore({
      engine,
      repository: repo,
      autoLoadSaved: false,
    });

    // Default stack is 100 bb, no ante -> pot = 1.5 bb (1500 milliBb)
    expect(store.startingStackBbSignal.value).toBe(100);
    expect(store.anteModeSignal.value).toBe('none');
    expect(store.handSnapshotSignal.value.pokerState.potMilliBb).toBe(1500);

    // Override default starting stack to 40 bb
    store.setStartingStackBb(40);
    expect(store.startingStackBbSignal.value).toBe(40);
    expect(
      store.handSnapshotSignal.value.pokerState.players.every(
        (p) => p.startingStackMilliBb === 40_000,
      ),
    ).toBe(true);

    // Switch ante to 1 bb BB ante -> pot includes 1.5 bb blinds + 1 bb ante = 2500 milliBb
    store.setAnteMode('bb_ante_1');
    expect(store.anteModeSignal.value).toBe('bb_ante_1');
    expect(store.handSnapshotSignal.value.pokerState.potMilliBb).toBe(2500);

    // Switch ante to 0.2 bb per player (6 seats * 200 = 1200 + 1500 blinds = 2700 milliBb)
    store.setAnteMode('per_player_0_2');
    expect(store.anteModeSignal.value).toBe('per_player_0_2');
    expect(store.handSnapshotSignal.value.pokerState.potMilliBb).toBe(2700);

    // Override seat 0 stack to 30 bb -> uneven stacks on dealt state
    store.setSeatStackOverrideBb(0, 30);
    expect(store.seatStackOverridesBbSignal.value[0]).toBe(30);
    const players = store.handSnapshotSignal.value.pokerState.players;
    expect(players.find((p) => p.seat === 0)?.startingStackMilliBb).toBe(30_000);
    expect(players.find((p) => p.seat === 1)?.startingStackMilliBb).toBe(40_000);

    // Clear seat 0 override -> returns to 40 bb
    store.setSeatStackOverrideBb(0, null);
    expect(store.seatStackOverridesBbSignal.value[0]).toBeUndefined();
    expect(
      store.handSnapshotSignal.value.pokerState.players.find((p) => p.seat === 0)
        ?.startingStackMilliBb,
    ).toBe(40_000);

    // Switching table preset resets stack overrides and ante mode
    store.setTablePreset('home_game_50bb');
    expect(store.startingStackOverrideBbSignal.value).toBeNull();
    expect(store.seatStackOverridesBbSignal.value).toEqual({});
    expect(store.anteModeSignal.value).toBe('none');
    expect(store.startingStackBbSignal.value).toBe(50);

    store.dispose();
    engine.dispose();
  });

  it('keeps a hand saved inside the Record tour out of Observed Play (C2)', async () => {
    const engine = createEngineClient({ mode: 'inline' });
    const repo = createStudyRepository(createMemoryStudyBackend());
    const store = createHandRecorderStore({ engine, repository: repo, autoLoadSaved: false });
    store.setInputMode('shorthand');
    store.setShorthandDraft('f f f r2.5 f c / Kh9s4d / x b4 c');
    expect(store.applyShorthandLine()).toBe(true);

    activeTourSignal.value = 'record-review';
    const example = await store.saveCurrentHand();
    activeTourSignal.value = null;
    const real = await store.saveCurrentHand();

    expect(example.payload.excludedFromObservedPlay).toBe(true);
    expect(example.payload.handNote).toContain('Example');
    expect(real.payload.excludedFromObservedPlay).toBeUndefined();
    expect(computeMyPlayReport([example]).totalHands).toBe(0);
    engine.dispose();
  });

  it('folds everyone before a picked seat, and never past Hero or a seat that has acted', () => {
    const engine = createEngineClient({ mode: 'inline' });
    const store = createHandRecorderStore({
      engine,
      repository: createStudyRepository(createMemoryStudyBackend()),
      autoLoadSaved: false,
    });
    // Six-handed, Hero on the button: UTG is first, so HJ, CO and Hero can be reached by folds.
    expect(store.foldToSeatIdsSignal.value).toEqual(['seat-4', 'seat-5', 'hero']);
    expect(store.foldToSeat('seat-1')).toBe(0);
    expect(store.foldToSeat('seat-5')).toBe(2);
    expect(store.handSnapshotSignal.value.pokerState.actingPlayerId).toBe('seat-5');
    expect(store.handSnapshotSignal.value.recordedActions.map((a) => a.type)).toEqual(['fold', 'fold']);

    // CO opened and Hero raised: folds may reach the big blind, but not CO, who has already acted.
    store.resetHand();
    store.setInputMode('shorthand');
    store.setShorthandDraft('f f r2.5 r8');
    expect(store.applyShorthandLine()).toBe(true);
    expect(store.foldToSeatIdsSignal.value).toEqual(['seat-2']);
    engine.dispose();
  });

  it('records a hand told in plain words', () => {
    const store = createHandRecorderStore();
    store.setShorthandDraft(
      'btn raises to 2.5, bb calls. Flop: Qh7c2h bb checks, btn bets 4, bb calls, turn 5d, bb checks, btn checks',
    );
    expect(store.applyShorthandLine()).toBe(true);
    expect(store.handSnapshotSignal.value.pokerState.board).toEqual(['Qh', '7c', '2h', '5d']);
  });

  it('works out a bet said as a share of the pot and marks it approximate', () => {
    const store = createHandRecorderStore();
    store.setShorthandDraft('btn raises 2.5, bb calls, flop Qh7c2h, bb checks, btn bets half pot');
    expect(store.applyShorthandLine()).toBe(true);
    // Half of 5.5 bb is 2.75, recorded as 2.8.
    expect(store.stepsSignal.value.at(-1)).toMatchObject({ type: 'bet', amountToMilliBb: 2800, approximate: true });
  });

  it('works out a raise said as a multiple, or as the smallest one', () => {
    const store = createHandRecorderStore();
    store.setShorthandDraft('co raises 2.5x, hero raises 3x, co min raises');
    expect(store.applyShorthandLine()).toBe(true);
    const raises = store.stepsSignal.value.filter((s) => s.kind === 'action' && s.type === 'raise');
    // 2.5 bb, then three times that, then up by the 5 bb of the last raise.
    expect(raises.map((s) => (s.kind === 'action' ? s.amountToMilliBb : null))).toEqual([2500, 7500, 12500]);
  });

  it('reads hands the way people tell them', () => {
    const told: readonly (readonly [line: string, cards: string, seat: string, actions: string])[] = [
      ["UTG opens to 2.5bb, folds to me on the button with AhKd, I 3bet to 8, blinds fold, UTG calls. Flop is Ks 7h 2d. UTG checks, I bet 6, UTG calls.", 'AhKd', 'BTN', 'UTG r2.5 BTN r8 UTG c UTG x BTN b6 UTG c'],
      ["I'm in the BB with 8s7s. BTN raises 2.5x, SB folds, I call. Flop 9s6h2s, I check, he bets 3, I raise to 10, he calls", '8s7s', 'BB', 'BTN r2.5 BB c BB x BTN b3 BB r10 BTN c'],
      ['Folded to me in the CO, I raise to 2.5 with KsTs. Button calls, blinds fold. Flop Tc7d4h, I bet 4, he calls.', 'KsTs', 'CO', 'CO r2.5 BTN c CO b4 BTN c'],
      ['hero (CO) raises 2.5 w/ 9h9d, bb 3-bets 10, hero 4-bets 22, bb shoves, hero calls', '9h9d', 'CO', 'CO r2.5 BB r10 CO r22 BB ai CO c'],
      ['Hero SB, 7h7s. BTN raises 2.5bb. Hero 3bets 11bb. BB folds. BTN folds.', '7h7s', 'SB', 'BTN r2.5 SB r11'],
      ['CO raises to 2.5, I raise to 8 on the btn with AcAd, everyone else folds, CO calls', 'AcAd', 'BTN', 'CO r2.5 BTN r8 CO c'],
      ['MP raises to 3, I flat on the BTN with TsTh, blinds fold', 'TsTh', 'BTN', 'HJ r3 BTN c'],
      ['я открываю с катоффа 2.5 с AdJd, баттон 3бет 8, я пас', 'AdJd', 'CO', 'CO r2.5 BTN r8'],
      ['Я в СБ с AsQh. Все пас до БТН, он рейзит 2.5. Я 3-бечу до 11. ББ пас, БТН колл.', 'AsQh', 'SB', 'BTN r2.5 SB r11 BTN c'],
      ["CO פתח 2.5, אני בביג בליינד עם 9s8s, משווה. פלופ 7d6c2h, אני צ'ק, הוא מהמר 3, אני משווה", '9s8s', 'BB', 'CO r2.5 BB c BB x CO b3 BB c'],
      ['כולם מקפלים אליי בכפתור, אני מעלה 2.5 עם KdJd, הביג בליינד משווה', 'KdJd', 'BTN', 'BTN r2.5 BB c'],
    ];
    const code: Record<string, string> = { check: 'x', call: 'c', bet: 'b', raise: 'r', all_in: 'ai' };
    for (const [line, cards, seat, actions] of told) {
      const store = createHandRecorderStore();
      store.setShorthandDraft(line);
      expect(store.applyShorthandLine(), line).toBe(true);
      const seats = new Map(store.handSnapshotSignal.value.pokerState.players.map((p) => [p.playerId, p.position]));
      expect(store.heroCardsSignal.value.join(''), line).toBe(cards);
      expect(seats.get('hero'), line).toBe(seat);
      const got = store.stepsSignal.value.flatMap((s) =>
        s.kind === 'action' && s.type !== 'fold'
          ? [`${seats.get(s.playerId)} ${code[s.type]}${s.amountToMilliBb && s.type !== 'all_in' ? s.amountToMilliBb / 1000 : ''}`]
          : [],
      );
      expect(got.join(' '), line).toBe(actions);
    }
  });

  it('refuses what it cannot be sure of and leaves the table alone', () => {
    for (const line of ['hero is CO with JJ, hero raises 2.2', 'btn raises $5, bb calls', 'I raise from the co, bb dances', 'hero in the co has QsJs, co raises 2.5, bb calls, flop Qs7h2d']) {
      const store = createHandRecorderStore();
      const [cards, seat] = [store.heroCardsSignal.value, store.heroSeatIndexSignal.value];
      store.setShorthandDraft(line);
      expect(store.applyShorthandLine(), line).toBe(false);
      expect([store.heroCardsSignal.value, store.heroSeatIndexSignal.value], line).toEqual([cards, seat]);
      expect(store.stepsSignal.value).toHaveLength(0);
    }
  });

  it('fills in checks nobody said and names the player it is missing', () => {
    const store = createHandRecorderStore();
    store.setShorthandDraft('co opens 2.5, hero just calls. flop Kh7c2d co checks. turn 5s. river 9d');
    expect(store.applyShorthandLine()).toBe(true);
    expect(store.stepsSignal.value.filter((s) => s.kind === 'action' && s.type === 'check')).toHaveLength(4);
    expect(store.handSnapshotSignal.value.pokerState.street).toBe('river');

    const unsure = createHandRecorderStore();
    unsure.setShorthandDraft('co raises 2.5, hero raises 8, sb raises 20, co calls. flop Kh7c2d');
    expect(unsure.applyShorthandLine()).toBe(false);
    expect(unsure.shorthandErrorDetailSignal.value).toMatchObject({ errorKind: 'board_timing', actorPosition: 'BTN' });
  });

  it("takes hero's own cards from the sentence", () => {
    for (const line of ['hero has QsJs, co opens 2.5, hero calls', 'co opens 2.5, hero Qs Js calls', 'I have QsJs. co opens 2.5, hero calls', 'I have QsJs, co 2.5, I call', 'у меня QsJs, co рейз 2.5, я колл', 'יש לי QsJs, co מעלה 2.5, אני משווה']) {
      const store = createHandRecorderStore();
      store.setShorthandDraft(line);
      expect(store.applyShorthandLine(), line).toBe(true);
      expect(store.heroCardsSignal.value).toEqual(['Qs', 'Js']);
      expect(store.stepsSignal.value.filter((s) => s.kind === 'action' && s.type === 'call')).toHaveLength(1);
    }
    const store = createHandRecorderStore();
    const before = store.heroCardsSignal.value;
    store.setShorthandDraft('hero QsJs, co opens 2.5, hero dances');
    expect(store.applyShorthandLine()).toBe(false);
    expect(store.heroCardsSignal.value).toEqual(before);
  });

  it('folds players nobody mentioned once the flop comes, but never one who already put chips in', () => {
    const store = createHandRecorderStore();
    store.setShorthandDraft('co opens 2.5, hero calls, flop Kh7c2d, co checks');
    expect(store.applyShorthandLine()).toBe(true);
    const { pokerState } = store.handSnapshotSignal.value;
    expect(pokerState.players.filter((p) => !p.folded).map((p) => p.position).sort()).toEqual(['BTN', 'CO']);

    store.setShorthandTokens([]);
    store.setShorthandDraft('co opens 2.5, hero 3bets to 8, flop Kh7c2d');
    expect(store.applyShorthandLine()).toBe(false);
  });

  function freshStore() {
    const engine = createEngineClient({ mode: 'inline' });
    return createHandRecorderStore({
      engine,
      repository: createStudyRepository(createMemoryStudyBackend()),
      autoLoadSaved: false,
    });
  }

  it('imports a pasted hand with its own cards and stacks', () => {
    const store = freshStore();
    const parsed = parseHandHistoryText(`PokerStars Hand #1: Hold'em No Limit ($0.50/$1.00 USD)
Table 'A' 6-max Seat #1 is the button
Seat 1: Hero ($40 in chips)
Seat 2: Small ($100 in chips)
Seat 3: Big ($62.50 in chips)
Seat 4: Utg ($100 in chips)
Seat 5: Hj ($100 in chips)
Seat 6: Co ($100 in chips)
*** HOLE CARDS ***
Dealt to Hero [Kd Qh]
Utg: folds
Hj: folds
Co: folds
Hero: raises $39 to $40 and is all-in
Small: folds
Big: calls $39
*** SUMMARY ***`);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(store.importParsedHand(parsed)).toBe(true);
    // The default hand is AsKd: the king must move to the first slot, not be refused.
    expect(store.heroCardsSignal.value).toEqual(['Kd', 'Qh']);
    const state = store.handSnapshotSignal.value.pokerState;
    expect(state.potMilliBb).toBe(80_500);
    expect(state.players.find((p) => p.position === 'BB')?.startingStackMilliBb).toBe(62_500);
  });

  it('reopens a saved hand with its stacks and ante', async () => {
    const store = freshStore();
    store.setStartingStackBb(200);
    store.setSeatStackOverrideBb(2, 160);
    store.setAnteMode('bb_ante_1');
    store.setShorthandDraft('f f f r150 f c');
    expect(store.applyShorthandLine()).toBe(true);
    const saved = await store.saveCurrentHand();
    store.applyPreset('raise');
    store.loadSavedHand(saved);
    const again = store.handSnapshotSignal.value;
    expect(again.pokerState.potMilliBb).toBe(saved.payload.pokerState.potMilliBb);
    expect(again.recordedActions).toHaveLength(saved.payload.recordedActions.length);
    expect(again.pokerState.players.map((p) => p.startingStackMilliBb)).toEqual(
      saved.payload.pokerState.players.map((p) => p.startingStackMilliBb),
    );
  });

  it('drops a note when its action is replaced, and keeps the others', () => {
    const store = freshStore();
    store.setShorthandDraft('f f f r2.5 f c / Qh7c2h / x b3 c');
    store.applyShorthandLine();
    store.selectNoteActionSeq(4);
    store.setHeroCustomNote('open');
    store.selectNoteActionSeq(8);
    store.setHeroCustomNote('small bet');
    store.setShorthandTokens(['f', 'f', 'f', 'r2.5', 'f', 'c', '/', 'Qh7c2h', '/', 'x', 'x']);
    expect(store.applyShorthandLine()).toBe(true);
    expect(store.heroNotesSignal.value.map((n) => n.customText)).toEqual(['open']);
  });

  it('keeps a simulated hand out of Observed Play when it is edited and saved again', async () => {
    const store = freshStore();
    store.setShorthandDraft('f f f r2.5 f f');
    store.applyShorthandLine();
    const real = await store.saveCurrentHand();
    store.loadSavedHand({ ...real, payload: { ...real.payload, excludedFromObservedPlay: true } });
    store.setHandNote('edited');
    expect((await store.saveCurrentHand()).payload.excludedFromObservedPlay).toBe(true);
    store.resetHand();
    store.setShorthandDraft('f f f r2.5 f f');
    store.applyShorthandLine();
    expect((await store.saveCurrentHand()).payload.excludedFromObservedPlay).toBeUndefined();
  });
});

describe('recorded hands keep the seats they had', () => {
  it('saves and reopens every seat count from 2 to 8', async () => {
    const engine = createEngineClient({ mode: 'inline' });
    for (const count of RECORDED_SEAT_COUNTS) {
      const repo = createStudyRepository(createMemoryStudyBackend());
      const store = createHandRecorderStore({ engine, repository: repo, autoLoadSaved: false });
      store.setSeatCount(count);
      expect(store.handSnapshotSignal.value.availablePositions.map((p) => p.position).sort()).toEqual(
        [...POSITIONS_BY_TABLE_SIZE[count]!].sort(),
      );
      const saved = await store.saveCurrentHand();
      expect(saved.payload.seatCount).toBe(count);
      expect(validateSavedHandPayload(saved.payload)).toBe(true);
      store.setSeatCount(count === 6 ? 8 : 6);
      store.loadSavedHand(saved);
      expect(store.seatCountSignal.value).toBe(count);
    }
  });

  it('reads a four-handed and a seven-handed history as that many seats', () => {
    for (const count of [4, 7]) {
      const seats = Array.from({ length: count }, (_, i) => `Seat ${i + 1}: p${i + 1} ($100 in chips)`).join('\n');
      const parsed = parseHandHistoryText(
        `PokerStars Hand #1: Hold'em No Limit ($0.50/$1.00)\nTable 'x' Seat #1 is the button\n${seats}\n*** HOLE CARDS ***\nDealt to p1 [As Kd]\np1: folds\n`,
      );
      expect(parsed.ok && parsed.seatCount).toBe(count);
    }
  });
});
