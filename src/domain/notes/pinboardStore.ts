import { signal } from '@preact/signals';

export const PINBOARD_STORAGE_KEY = 'riverline.pinboard.v1';

export interface PinnedTakeawayNote {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly sourceRoom: 'sandbox' | 'playbook' | 'solver' | 'gauntlet' | 'review';
  readonly handClass?: string;
  readonly createdAt: string;
}

function readStoredPinboard(): readonly PinnedTakeawayNote[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(PINBOARD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is PinnedTakeawayNote =>
          Boolean(x) &&
          typeof x.id === 'string' &&
          typeof x.title === 'string' &&
          typeof x.body === 'string' &&
          typeof x.sourceRoom === 'string',
      )
      .slice(0, 40);
  } catch {
    return [];
  }
}

function writeStoredPinboard(notes: readonly PinnedTakeawayNote[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PINBOARD_STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // ignore storage quota errors
  }
}

export const pinnedNotesSignal = signal<readonly PinnedTakeawayNote[]>(readStoredPinboard());

export function addPinnedNote(input: {
  readonly title: string;
  readonly body: string;
  readonly sourceRoom: PinnedTakeawayNote['sourceRoom'];
  readonly handClass?: string;
}): PinnedTakeawayNote {
  const existing = pinnedNotesSignal.value.find(
    (n) => n.title === input.title.trim().slice(0, 120) && n.body === input.body.trim().slice(0, 280),
  );
  if (existing) return existing;
  const note: PinnedTakeawayNote = {
    id: `pin-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    title: input.title.trim().slice(0, 120),
    body: input.body.trim().slice(0, 280),
    sourceRoom: input.sourceRoom,
    ...(input.handClass ? { handClass: input.handClass } : {}),
    createdAt: new Date().toISOString(),
  };
  const next = [note, ...pinnedNotesSignal.value].slice(0, 40);
  pinnedNotesSignal.value = next;
  writeStoredPinboard(next);
  return note;
}

export function removePinnedNote(id: string): void {
  const next = pinnedNotesSignal.value.filter((n) => n.id !== id);
  pinnedNotesSignal.value = next;
  writeStoredPinboard(next);
}

export function clearPinnedNotes(): void {
  pinnedNotesSignal.value = [];
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(PINBOARD_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

export function exportPinnedNotes(): readonly PinnedTakeawayNote[] {
  return pinnedNotesSignal.value;
}

export function importPinnedNotes(notes: readonly PinnedTakeawayNote[]): void {
  const valid = notes
    .filter(
      (x): x is PinnedTakeawayNote =>
        Boolean(x) &&
        typeof x.id === 'string' &&
        typeof x.title === 'string' &&
        typeof x.body === 'string',
    )
    .slice(0, 40);
  pinnedNotesSignal.value = valid;
  writeStoredPinboard(valid);
}

export function reloadPinnedNotes(): void {
  pinnedNotesSignal.value = readStoredPinboard();
}
