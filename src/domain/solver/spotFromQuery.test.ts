import { describe, expect, it } from 'vitest';
import { parseSpotFromText } from '../../engine-api';
import { solverSpotFromQuery } from './spotFromQuery';

function spot(text: string) {
  const intent = parseSpotFromText(text);
  if (intent?.kind !== 'solver_spot') throw new Error(`not a solver spot: ${text}`);
  return solverSpotFromQuery(intent);
}

describe('solverSpotFromQuery', () => {
  it('gives the seats their own preflop ranges and the pot of a single raise', () => {
    const btn = spot('solve BTN vs BB on Ks7d2c');
    expect(btn.sourceRoomLabel).toBe('BTN vs BB');
    expect([btn.potBb, btn.effectiveStackBb]).toEqual([5.5, 97.5]);
    const utg = spot('solve UTG vs BB on Ks7d2c');
    expect(utg.ipRangeText).not.toBe(btn.ipRangeText);
    expect(btn.ipRangeText).toContain('AA');
  });

  it('puts the later seat in position whichever way round it is typed', () => {
    expect(spot('solve CO vs BTN on Ks7d2c').sourceRoomLabel).toBe('BTN vs CO');
    expect(spot('solve BB vs BTN on Ks7d2c').sourceRoomLabel).toBe('BTN vs BB');
    expect(spot('solve SB vs BB on Ks7d2c')).toMatchObject({ sourceRoomLabel: 'BB vs SB', potBb: 5 });
  });

  it('keeps a typed pot and stack, and takes BTN against BB when no seats are named', () => {
    const typed = spot('solve Ks7d2c 40bb pot 12');
    expect(typed).toMatchObject({ sourceRoomLabel: 'BTN vs BB', potBb: 12, effectiveStackBb: 40 });
  });
});
