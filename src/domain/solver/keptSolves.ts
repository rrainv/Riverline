import { signal } from '@preact/signals';
import { isTauriDesktop, tauriInvoke } from '../desktop/desktopBridge';
import { isValidBoard, type SolverStreet, type SpotCodePayload } from './spotCode';
import type { SolverBetMenuPresetId } from './solverStore';

/** Everything the Solver room needs to ask the same question again. */
export interface KeptQuestion extends SpotCodePayload {
  readonly deadCards: readonly string[];
  readonly rakePct: number;
  readonly rakeCapBb: number;
  readonly betMenu: SolverBetMenuPresetId;
  readonly nodeLocks: readonly unknown[];
}

/** Mirrors `KeptSolveEntry` in `src-tauri/src/kept_solves.rs`. */
export interface KeptSolve {
  readonly id: string;
  readonly street: SolverStreet;
  readonly savedAtMs: number;
  readonly pinned: boolean;
  readonly question: KeptQuestion;
  /** False when only the question is left: opening it solves the spot again. */
  readonly complete: boolean;
  readonly olderVersion: boolean;
  readonly sizeBytes: number;
}

/** Mirrors `SpaceUsed`. */
export interface SpaceUsed {
  readonly programBytes: number;
  readonly dataBytes: number;
  readonly solvesBytes: number;
  readonly solvesCount: number;
  readonly limitBytes: number;
}

export const KEPT_LIMITS_MB = [250, 1024, 5120] as const;

/** Newest first, pinned before the rest. Empty in the browser, which keeps no solves. */
export const keptSolvesSignal = signal<readonly KeptSolve[]>([]);

function readable(entry: KeptSolve): boolean {
  const q = entry.question;
  return (
    Array.isArray(q.board) &&
    isValidBoard(q.board, entry.street) &&
    typeof q.oopRange === 'string' &&
    typeof q.ipRange === 'string' &&
    Number.isFinite(q.potBb) &&
    Number.isFinite(q.effectiveStackBb) &&
    Number.isFinite(q.rakePct) &&
    Number.isFinite(q.rakeCapBb) &&
    Array.isArray(q.deadCards) &&
    Array.isArray(q.nodeLocks) &&
    (q.betMenu === 'lean' || q.betMenu === 'standard' || q.betMenu === 'rich')
  );
}

export async function refreshKeptSolves(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    keptSolvesSignal.value = (await tauriInvoke<readonly KeptSolve[]>('list_kept_solves')).filter(readable);
  } catch {
    keptSolvesSignal.value = [];
  }
}

/** Puts the spot just solved in the list. A solve that cannot be kept is still on screen. */
export async function describeKeptSolve(question: KeptQuestion): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await tauriInvoke('describe_kept_solve', { street: question.street, question });
    await refreshKeptSolves();
  } catch {
    // Nothing on screen depends on it.
  }
}

/** The next solve of this spot may answer from its file even when an older version made it. */
export async function allowKeptSolve(id: string): Promise<void> {
  await tauriInvoke('open_kept_solve', { id });
}

export async function pinKeptSolve(id: string, pinned: boolean): Promise<void> {
  await tauriInvoke('pin_kept_solve', { id, pinned });
  await refreshKeptSolves();
}

export async function removeKeptSolves(id?: string): Promise<void> {
  await tauriInvoke('remove_kept_solves', { id: id ?? null });
  await refreshKeptSolves();
}

/** Adds the pinned spots to a backup. Only the questions travel: answers are solved again. */
export async function withKeptSpots<T extends object>(bundle: T): Promise<T & { keptSpots?: KeptQuestion[] }> {
  await refreshKeptSolves();
  const pinned = keptSolvesSignal.value.filter((k) => k.pinned).map((k) => k.question);
  return pinned.length === 0 ? bundle : { ...bundle, keptSpots: pinned };
}

/** Puts a backup's pinned spots back in the list. A backup already imported adds nothing. */
export async function restoreKeptSpots(rawBackup: string): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    const spots = (JSON.parse(rawBackup) as { keptSpots?: unknown }).keptSpots;
    if (!Array.isArray(spots)) return;
    for (const question of spots) {
      if (question && typeof question === 'object') {
        await tauriInvoke('restore_kept_solve', { street: (question as KeptQuestion).street, question });
      }
    }
    await refreshKeptSolves();
  } catch {
    // The study data is already in; a spot that cannot be read is only missing from the list.
  }
}

export async function readSpaceUsed(): Promise<SpaceUsed | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await tauriInvoke<SpaceUsed>('space_used');
  } catch {
    return null;
  }
}

export async function setKeptSolvesLimit(mb: number): Promise<void> {
  await tauriInvoke('set_kept_solves_limit', { limitBytes: mb * 1024 * 1024 });
  await refreshKeptSolves();
}

/** Finds spots by the cards on their board in any order: "As 7d", "a7", "7dAs", or a street's name. */
export function searchKeptSolves(all: readonly KeptSolve[], text: string): readonly KeptSolve[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return all;
  if (wanted === 'flop' || wanted === 'turn' || wanted === 'river') return all.filter((k) => k.street === wanted);
  const cards = wanted.replace(/10/g, 't').match(/[2-9tjqka][cdhs]?/g) ?? [];
  if (cards.length === 0) return [];
  // Whole cards first, so that a bare rank cannot take the card another word asked for.
  cards.sort((a, b) => b.length - a.length);
  return all.filter((k) => {
    const left = k.question.board.map((c) => c.toLowerCase());
    return cards.every((card) => {
      const at = left.findIndex((c) => c.startsWith(card));
      if (at < 0) return false;
      left.splice(at, 1);
      return true;
    });
  });
}
