import { afterEach, describe, expect, it } from 'vitest';
import { explainHandClassDecision } from '../../../engine/personal-strategy/hand-explainer';
import {
  addPinnedNote,
  clearPinnedNotes,
  pinnedNotesSignal,
  removePinnedNote,
} from '../notes/pinboardStore';
import {
  createGauntletStore,
  decodeGauntletChallenge,
  encodeGauntletChallenge,
} from './gauntletStore';

describe('Slice 3C Hand Explainer, Pinboard & 5-Spot Mixed Gauntlet', () => {
  afterEach(() => {
    clearPinnedNotes();
  });

  it('produces deterministic plain-language reason IDs for premium, blocker jam, suited playability, and mixed border', () => {
    expect(
      explainHandClassDecision({
        handClass: 'AA',
        position: 'BTN',
        stackBb: 40,
        dominantAction: 'raise',
        dominantPct: 100,
      }).reasonId,
    ).toBe('premium_value');

    expect(
      explainHandClassDecision({
        handClass: 'A5s',
        position: 'BTN',
        stackBb: 12,
        dominantAction: 'jam',
        dominantPct: 95,
      }).reasonId,
    ).toBe('blocker_jam');

    expect(
      explainHandClassDecision({
        handClass: '76s',
        position: 'CO',
        stackBb: 50,
        dominantAction: 'raise',
        dominantPct: 85,
      }).reasonId,
    ).toBe('suited_playability');

    expect(
      explainHandClassDecision({
        handClass: 'KQo',
        position: 'BTN',
        stackBb: 30,
        dominantAction: 'call',
        dominantPct: 51,
        isCloseCall: true,
      }).reasonId,
    ).toBe('mixed_indifferent');

    expect(
      explainHandClassDecision({
        handClass: '65s',
        position: 'OOP',
        stackBb: 40,
        dominantAction: 'check',
        dominantPct: 100,
        isCloseCall: true,
        street: 'river',
      }).reasonId,
    ).toBe('one_sided_close');
  });

  it('adds, deduplicates, and removes takeaways on the personal Pinboard', () => {
    const note = addPinnedNote({
      title: 'BTN A5s',
      body: 'Blocks AA/AK at 12 BB',
      sourceRoom: 'playbook',
      handClass: 'A5s',
    });
    addPinnedNote({
      title: 'BTN A5s',
      body: 'Blocks AA/AK at 12 BB',
      sourceRoom: 'playbook',
      handClass: 'A5s',
    });
    expect(pinnedNotesSignal.value).toHaveLength(1);
    removePinnedNote(note.id);
    expect(pinnedNotesSignal.value).toHaveLength(0);
  });

  it('completes a deterministic 5-spot mixed Gauntlet run across all 5 poker pillars', () => {
    const g = createGauntletStore(1);
    expect(g.spotsSignal.value).toHaveLength(5);
    for (let i = 0; i < 5; i += 1) {
      const spot = g.currentSpotSignal.value!;
      g.submitAnswer(spot.correctOptionId);
      if (i < 4) g.nextSpot();
    }
    expect(g.isCompleteSignal.value).toBe(true);
    expect(g.alignedCountSignal.value).toBe(5);

    g.startNewRun();
    expect(g.isCompleteSignal.value).toBe(false);
    expect(g.currentIndexSignal.value).toBe(0);

    const code = encodeGauntletChallenge(42, 4);
    expect(code).toBe('RLG1:42:4');
    const parsed = decodeGauntletChallenge(code);
    expect(parsed).toEqual({ seed: 42, challengerScore: 4, totalSpots: 5 });
    expect(decodeGauntletChallenge('invalid')).toBeNull();
    g.loadChallenge(parsed!);
    expect(g.seedSignal.value).toBe(42);
    expect(g.challengeSignal.value?.challengerScore).toBe(4);
  });
});
