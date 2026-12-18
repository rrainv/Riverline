import { signal } from '@preact/signals';
import type { DuelBotStyleId } from '../../engine-api';

const STORAGE_KEY = 'riverline.bossRush.v1';

export type BossId = 'nit' | 'station' | 'maniac' | 'reg' | 'astra';

export interface BossStageSpec {
  readonly id: BossId;
  readonly stage: number;
  readonly name: string;
  readonly title: string;
  readonly botStyle: DuelBotStyleId;
  readonly seed: number;
  readonly leakSummary: string;
  readonly exploitPlan: string;
}

export const BOSS_RUSH_STAGES: readonly BossStageSpec[] = [
  {
    id: 'nit',
    stage: 1,
    name: 'Viktor',
    title: 'Tight Nit',
    botStyle: 'tight_aggressive',
    seed: 101,
    leakSummary: 'Over-folds blinds and folds too much to turn pressure when unimproved.',
    exploitPlan: 'Open wider from the Button, c-bet small on dry boards, and respect big river raises.',
  },
  {
    id: 'station',
    stage: 2,
    name: 'Maya',
    title: 'Calling Station',
    botStyle: 'balanced',
    seed: 202,
    leakSummary: 'Calls down too light with second pair and draws, rarely folding to river bluffs.',
    exploitPlan: 'Cut pure bluffs on the river and size up your top-pair+ value bets.',
  },
  {
    id: 'maniac',
    stage: 3,
    name: 'Diego',
    title: 'Pressure Maniac',
    botStyle: 'loose_aggressive',
    seed: 303,
    leakSummary: 'Over-3-bets preflop and fires wide multi-street barrels with air.',
    exploitPlan: 'Trap strong hands in position and call down wider with good bluff-catchers.',
  },
  {
    id: 'reg',
    stage: 4,
    name: 'Elena',
    title: 'Solid Reg',
    botStyle: 'tight_aggressive',
    seed: 404,
    leakSummary: 'Disciplined preflop and balanced c-bets, but slightly capped on checked-back turns.',
    exploitPlan: 'Defend your Big Blind properly and probe aggressively when she checks back.',
  },
  {
    id: 'astra',
    stage: 5,
    name: 'Astra',
    title: 'Final Boss',
    botStyle: 'balanced',
    seed: 505,
    leakSummary: 'No glaring leak. Punishes predictable sizing and imbalanced river frequencies.',
    exploitPlan: 'Play a disciplined range, mix thin value with blocker bluffs, and control pot size OOP.',
  },
];

export interface BossRushProgress {
  readonly cleared: Readonly<Record<string, number>>; // bossId -> best netBb (> 0)
  readonly activeBossId: BossId | null;
}

function loadProgress(): BossRushProgress {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { cleared: {}, activeBossId: null };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { cleared: {}, activeBossId: null };
    const parsed = JSON.parse(raw) as Partial<BossRushProgress>;
    return {
      cleared: parsed.cleared && typeof parsed.cleared === 'object' ? parsed.cleared : {},
      activeBossId: null,
    };
  } catch {
    return { cleared: {}, activeBossId: null };
  }
}

function persistProgress(p: BossRushProgress): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ cleared: p.cleared }));
  } catch {
    // ignore storage errors
  }
}

export const bossRushProgressSignal = signal<BossRushProgress>(loadProgress());

export function setActiveBoss(bossId: BossId | null): void {
  bossRushProgressSignal.value = {
    ...bossRushProgressSignal.value,
    activeBossId: bossId,
  };
}

export function recordBossMatchResult(bossId: BossId, netBb: number): boolean {
  if (netBb <= 0) return false;
  const prev = bossRushProgressSignal.value;
  const prevBest = prev.cleared[bossId];
  const nextBest = prevBest !== undefined ? Math.max(prevBest, netBb) : netBb;
  const next: BossRushProgress = {
    cleared: { ...prev.cleared, [bossId]: Math.round(nextBest * 10) / 10 },
    activeBossId: null,
  };
  bossRushProgressSignal.value = next;
  persistProgress(next);
  return true;
}

export function isBossUnlocked(stage: number, cleared: Readonly<Record<string, number>>): boolean {
  if (stage <= 1) return true;
  const prevStage = BOSS_RUSH_STAGES.find((b) => b.stage === stage - 1);
  return prevStage ? cleared[prevStage.id] !== undefined : true;
}
