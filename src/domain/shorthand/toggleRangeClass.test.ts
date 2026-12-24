import { describe, expect, it } from 'vitest';
import { toggleRangeClass } from './toggleRangeClass';

const set = (...classes: string[]) => new Set(classes);

describe('toggleRangeClass', () => {
  it('adds a class that is not in the range and keeps the written text', () => {
    expect(toggleRangeClass('AA, KQs:50%', 'JTs', set('AA', 'KQs'))).toBe('AA, KQs:50%, JTs');
  });

  it('removes a class written on its own, with or without a share', () => {
    expect(toggleRangeClass('AA, KQs:50%, JTs', 'KQs', set('AA', 'KQs', 'JTs'))).toBe('AA, JTs');
  });

  it('rewrites a plain grouped range to take one class out', () => {
    expect(toggleRangeClass('QQ+', 'KK', set('AA', 'KK', 'QQ'))).toBe('AA, QQ');
  });

  it('leaves text it cannot rewrite without losing shares or exact cards', () => {
    expect(toggleRangeClass('QQ+, AKs:50%', 'KK', set('AA', 'KK', 'QQ', 'AKs'))).toBe('QQ+, AKs:50%');
    expect(toggleRangeClass('AsKs, QQ', 'AKs', set('AKs', 'QQ'))).toBe('AsKs, QQ');
  });
});
