import { describe, expect, it } from 'vitest';
import type { SavedHandPayload } from '../storage/types';
import { effectiveStackBb, preflopVerdictForDecision } from './preflopBaseline';

/** A six-handed hand where each seat may have its own stack; the hero is on the button. */
function hand(stacks: Record<string, number>, actions: readonly (readonly [string, 'fold' | 'raise' | 'call', number?])[]): SavedHandPayload {
  return {
    tablePreset: 'six_max_100bb',
    seatCount: 6,
    startingStackBb: 100,
    heroPlayerId: 'hero',
    heroPositionLabel: 'BTN',
    heroCards: ['As', 'Kd'],
    pokerState: {
      players: ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'].map((position) => ({
        playerId: position === 'BTN' ? 'hero' : position,
        position,
        startingStackMilliBb: (stacks[position] ?? 100) * 1000,
      })),
    },
    recordedActions: actions.map(([positionLabel, type, bb], seq) => ({
      seq,
      street: 'preflop',
      positionLabel,
      type,
      ...(bb !== undefined ? { amountMilliBb: bb * 1000 } : {}),
    })),
  } as unknown as SavedHandPayload;
}

const toButton = [['UTG', 'fold'], ['HJ', 'fold'], ['CO', 'raise', 2.5], ['BTN', 'call']] as const;

describe('the stack a preflop decision is judged at', () => {
  it("is the hero's when somebody still in has as much", () => {
    expect(effectiveStackBb(hand({ CO: 15 }, toButton), 3)).toBe(100);
  });

  it('is the biggest stack still in when every opponent is shorter', () => {
    expect(effectiveStackBb(hand({ CO: 15, SB: 20, BB: 12 }, toButton), 3)).toBe(20);
  });

  it('does not count a player who has folded', () => {
    expect(effectiveStackBb(hand({ CO: 15, SB: 15, BB: 15, UTG: 300, HJ: 300 }, toButton), 3)).toBe(15);
  });

  it('reaches the verdict', () => {
    const verdict = preflopVerdictForDecision(hand({ CO: 25, SB: 25, BB: 25 }, toButton), 3);
    expect(verdict?.status === 'ready' && verdict.stackBb).toBe(25);
  });
});
