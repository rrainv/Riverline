import { describe, expect, it } from 'vitest';
import { decodeGauntletChallenge } from '../training/gauntletStore';
import { decodeSpotCode, encodeSpotCode, SPOT_CODE_PREFIX } from './spotCode';

const SPOT = {
  street: 'river' as const,
  board: ['Ks', 'Qd', '7c', '2h', '4s'],
  potBb: 18,
  effectiveStackBb: 40,
  oopRange: 'QQ, JJ, TT, AQo, KJs',
  ipRange: 'KK, AA, AKs, QJs, 98s',
};

function rawCode(payload: unknown): string {
  return `${SPOT_CODE_PREFIX}${btoa(JSON.stringify(payload))}`;
}

describe('solver spot codes', () => {
  it('round-trips a spot, including codes made by the previous encoder', () => {
    const decoded = decodeSpotCode(encodeSpotCode(SPOT));
    expect(decoded).toEqual({ ok: true, spot: SPOT });
    const legacy = `RL1:${btoa(unescape(encodeURIComponent(JSON.stringify({ s: 'river', b: SPOT.board, p: 18, k: 40, o: SPOT.oopRange, i: SPOT.ipRange }))))}`;
    expect(decodeSpotCode(legacy).ok).toBe(true);
  });

  it('rejects hostile or broken codes with a reason', () => {
    const base = { s: 'river', b: SPOT.board, p: 18, k: 40, o: 'QQ', i: 'KK' };
    expect(decodeSpotCode('hello')).toEqual({ ok: false, error: 'not_a_spot_code' });
    expect(decodeSpotCode('RL1:%%%')).toEqual({ ok: false, error: 'unreadable' });
    expect(decodeSpotCode(rawCode({ ...base, b: ['Ks', 'Ks', '7c', '2h', '4s'] }))).toEqual({ ok: false, error: 'bad_board' });
    expect(decodeSpotCode(rawCode({ ...base, b: ['Zz', 'Qd', '7c', '2h', '4s'] }))).toEqual({ ok: false, error: 'bad_board' });
    expect(decodeSpotCode(rawCode({ ...base, s: 'turn' }))).toEqual({ ok: false, error: 'bad_board' });
    expect(decodeSpotCode(rawCode({ ...base, p: 1e308 }))).toEqual({ ok: false, error: 'bad_numbers' });
    expect(decodeSpotCode(rawCode({ ...base, k: -5 }))).toEqual({ ok: false, error: 'bad_numbers' });
    expect(decodeSpotCode(rawCode({ ...base, o: 'AA,'.repeat(1000) }))).toEqual({ ok: false, error: 'bad_ranges' });
    expect(decodeSpotCode(rawCode([1, 2, 3]))).toEqual({ ok: false, error: 'unreadable' });
  });
});

describe('gauntlet challenge codes', () => {
  it('accepts only the exact shape', () => {
    expect(decodeGauntletChallenge('rlg1:42:3')).toEqual({ seed: 42, challengerScore: 3, totalSpots: 5 });
    expect(decodeGauntletChallenge('RLG1:42')).toEqual({ seed: 42, challengerScore: null, totalSpots: 5 });
    expect(decodeGauntletChallenge('RLG1:12abc')).toBeNull();
    expect(decodeGauntletChallenge('RLG1:99999999999999999999')).toBeNull();
    expect(decodeGauntletChallenge('RLG1:0')).toBeNull();
    expect(decodeGauntletChallenge('RLG1:42:9')).toEqual({ seed: 42, challengerScore: null, totalSpots: 5 });
  });
});
