import { describe, expect, it } from 'vitest';
import { calculateIcmEquities } from '../icm';

/**
 * Hand-worked Malmuth-Harville numbers. The same fixtures appear in the Rust solver's tests
 * (`crates/riverline-solver/src/pushfold.rs`), so the two implementations are held to the same answers.
 */
describe('ICM fixtures shared with the Rust solver', () => {
  it('equal stacks split the prize pool equally', () => {
    const r = calculateIcmEquities([10, 10, 10], [50, 30, 20]).equities;
    for (const v of r) expect(v).toBeCloseTo(100 / 3, 10);
  });

  it('20 / 10 / 10 with prizes 50 / 30 / 20', () => {
    const r = calculateIcmEquities([20, 10, 10], [50, 30, 20]).equities;
    expect(r[0]).toBeCloseTo(38.333333333333336, 9);
    expect(r[1]).toBeCloseTo(30.833333333333332, 9);
    expect(r[2]).toBeCloseTo(30.833333333333332, 9);
  });

  it('a tiny stack still finishes third and takes the third prize', () => {
    const r = calculateIcmEquities([20, 0.0001, 10], [50, 30, 20]).equities;
    expect(r[0]).toBeCloseTo(43.33333, 3);
    expect(r[1]).toBeCloseTo(20, 2);
    expect(r[2]).toBeCloseTo(36.66667, 3);
  });

  it('a stack of exactly zero is a player who is already out and takes nothing', () => {
    const r = calculateIcmEquities([20, 0, 10], [50, 30, 20]).equities;
    expect(r[1]).toBe(0);
    expect(r[0]! + r[2]!).toBeCloseTo(80, 9);
  });
});
