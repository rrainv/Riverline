import { deepFreeze } from './freeze';
import type { PreflopPoolStyle } from './personal-strategy/preflop-pack';

export type TournamentStackGearId = 'push_fold' | 'bridge' | 'middle' | 'deep';

export interface TournamentStackGearSpec {
  readonly id: TournamentStackGearId;
  readonly minBb: number;
  readonly maxBb: number | null;
  readonly label: string;
  readonly shortLabel: string;
}

export const TOURNAMENT_STACK_GEARS: readonly TournamentStackGearSpec[] = Object.freeze([
  deepFreeze<TournamentStackGearSpec>({
    id: 'deep',
    minBb: 40,
    maxBb: null,
    label: 'Deep (40+ BB)',
    shortLabel: '40+ BB',
  }),
  deepFreeze<TournamentStackGearSpec>({
    id: 'middle',
    minBb: 26,
    maxBb: 39,
    label: 'Middle (26 to 39 BB)',
    shortLabel: '26 to 39 BB',
  }),
  deepFreeze<TournamentStackGearSpec>({
    id: 'bridge',
    minBb: 13,
    maxBb: 25,
    label: 'Bridge (13 to 25 BB)',
    shortLabel: '13 to 25 BB',
  }),
  deepFreeze<TournamentStackGearSpec>({
    id: 'push_fold',
    minBb: 0,
    maxBb: 12,
    label: 'Push/Fold (<=12 BB)',
    shortLabel: '<=12 BB',
  }),
]);

export interface TournamentBlindLevel {
  readonly level: number;
  readonly sb: number;
  readonly bb: number;
  readonly bbAnte: number;
  readonly durationMinutes: number;
}

export interface TournamentStructurePreset {
  readonly id: 'pagum_mtt_75k' | 'standard_sng_9max' | 'daily_mtt_30bb';
  readonly name: string;
  readonly startingStackChips: number;
  readonly totalEntrants: number;
  readonly tableSize: number;
  readonly defaultPoolStyle: PreflopPoolStyle;
  readonly payoutPercentages: readonly number[];
  readonly levels: readonly TournamentBlindLevel[];
}

export const TOURNAMENT_STRUCTURE_PRESETS: readonly TournamentStructurePreset[] = Object.freeze([
  deepFreeze<TournamentStructurePreset>({
    id: 'pagum_mtt_75k',
    name: 'Live tournament (75k · BB ante)',
    startingStackChips: 75_000,
    totalEntrants: 72,
    tableSize: 9,
    defaultPoolStyle: 'loose_calling',
    payoutPercentages: [28, 19, 13.5, 10, 8, 6.5, 5.5, 5, 4.5],
    levels: [
      { level: 1, sb: 100, bb: 200, bbAnte: 200, durationMinutes: 15 },
      { level: 2, sb: 200, bb: 400, bbAnte: 400, durationMinutes: 15 },
      { level: 3, sb: 300, bb: 600, bbAnte: 600, durationMinutes: 15 },
      { level: 4, sb: 400, bb: 800, bbAnte: 800, durationMinutes: 15 },
      { level: 5, sb: 500, bb: 1_000, bbAnte: 1_000, durationMinutes: 15 },
      { level: 6, sb: 600, bb: 1_200, bbAnte: 1_200, durationMinutes: 15 },
      { level: 7, sb: 800, bb: 1_600, bbAnte: 1_600, durationMinutes: 15 },
      { level: 8, sb: 1_000, bb: 2_000, bbAnte: 2_000, durationMinutes: 12 },
      { level: 9, sb: 1_500, bb: 3_000, bbAnte: 3_000, durationMinutes: 12 },
      { level: 10, sb: 2_000, bb: 4_000, bbAnte: 4_000, durationMinutes: 12 },
      { level: 11, sb: 2_500, bb: 5_000, bbAnte: 5_000, durationMinutes: 12 },
      { level: 12, sb: 3_000, bb: 6_000, bbAnte: 6_000, durationMinutes: 12 },
      { level: 13, sb: 4_000, bb: 8_000, bbAnte: 8_000, durationMinutes: 12 },
      { level: 14, sb: 5_000, bb: 10_000, bbAnte: 10_000, durationMinutes: 12 },
      { level: 15, sb: 8_000, bb: 16_000, bbAnte: 16_000, durationMinutes: 12 },
      { level: 16, sb: 10_000, bb: 20_000, bbAnte: 20_000, durationMinutes: 12 },
    ],
  }),
  deepFreeze<TournamentStructurePreset>({
    id: 'standard_sng_9max',
    name: '9-Max SnG (50/30/20)',
    startingStackChips: 1_500,
    totalEntrants: 9,
    tableSize: 9,
    defaultPoolStyle: 'standard',
    payoutPercentages: [50, 30, 20],
    levels: [
      { level: 1, sb: 10, bb: 20, bbAnte: 0, durationMinutes: 10 },
      { level: 2, sb: 15, bb: 30, bbAnte: 0, durationMinutes: 10 },
      { level: 3, sb: 25, bb: 50, bbAnte: 50, durationMinutes: 10 },
      { level: 4, sb: 50, bb: 100, bbAnte: 100, durationMinutes: 10 },
      { level: 5, sb: 75, bb: 150, bbAnte: 150, durationMinutes: 10 },
      { level: 6, sb: 100, bb: 200, bbAnte: 200, durationMinutes: 10 },
      { level: 7, sb: 150, bb: 300, bbAnte: 300, durationMinutes: 10 },
      { level: 8, sb: 200, bb: 400, bbAnte: 400, durationMinutes: 10 },
    ],
  }),
  deepFreeze<TournamentStructurePreset>({
    id: 'daily_mtt_30bb',
    name: 'Daily MTT (30k · BB Ante)',
    startingStackChips: 30_000,
    totalEntrants: 45,
    tableSize: 9,
    defaultPoolStyle: 'standard',
    payoutPercentages: [32, 22, 16, 12, 10, 8],
    levels: [
      { level: 1, sb: 100, bb: 200, bbAnte: 200, durationMinutes: 15 },
      { level: 2, sb: 200, bb: 400, bbAnte: 400, durationMinutes: 15 },
      { level: 3, sb: 300, bb: 600, bbAnte: 600, durationMinutes: 15 },
      { level: 4, sb: 500, bb: 1_000, bbAnte: 1_000, durationMinutes: 15 },
      { level: 5, sb: 800, bb: 1_600, bbAnte: 1_600, durationMinutes: 15 },
      { level: 6, sb: 1_000, bb: 2_000, bbAnte: 2_000, durationMinutes: 15 },
      { level: 7, sb: 1_500, bb: 3_000, bbAnte: 3_000, durationMinutes: 15 },
      { level: 8, sb: 2_500, bb: 5_000, bbAnte: 5_000, durationMinutes: 15 },
    ],
  }),
]);

export function computeEffectiveBb(stackChips: number, bigBlindChips: number): number {
  if (!Number.isFinite(stackChips) || !Number.isFinite(bigBlindChips) || bigBlindChips <= 0) {
    return 0;
  }
  return Math.max(0, Math.round((stackChips / bigBlindChips) * 10) / 10);
}

export function deriveStackGear(effectiveBb: number): TournamentStackGearSpec {
  const bb = Number.isFinite(effectiveBb) ? Math.max(0, effectiveBb) : 0;
  if (bb <= 12.5) return TOURNAMENT_STACK_GEARS[3]!;
  if (bb <= 25.5) return TOURNAMENT_STACK_GEARS[2]!;
  if (bb < 40) return TOURNAMENT_STACK_GEARS[1]!;
  return TOURNAMENT_STACK_GEARS[0]!;
}

export function getTournamentStructurePreset(
  id: TournamentStructurePreset['id'],
): TournamentStructurePreset {
  return TOURNAMENT_STRUCTURE_PRESETS.find((p) => p.id === id) ?? TOURNAMENT_STRUCTURE_PRESETS[0]!;
}

/** Starting dead pot in BB (0.5 SB + 1 BB + BB ante ratio). */
export function computeStartingPotBb(level: Pick<TournamentBlindLevel, 'sb' | 'bb' | 'bbAnte'>): number {
  if (level.bb <= 0) return 1.5;
  return Math.round(((level.sb + level.bb + level.bbAnte) / level.bb) * 100) / 100;
}
