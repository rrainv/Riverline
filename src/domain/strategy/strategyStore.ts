import { computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import {
  createStrategyContext,
  decisionFamilyForSpotRow,
  defaultOpenerForSpotRow,
  getSharedEngineClient,
  getStrategyFamily,
  isSpotMapCellPossible,
  positionsForTableSize,
  strategyContextKey,
  strategyTableSizeFor,
  type EngineClient,
  type StrategyActionType,
  type StrategyBaselineComparison,
  type StrategyContext,
  type StrategyEvidenceEntry,
  type StrategyFamilyId,
  type StrategyLeakMapProjection,
  type StrategyMatrixProjection,
  type StrategySpotMapProjection,
  type StrategySpotRowId,
  type StrategyStackDepthBb,
  type StrategyTableSize,
} from '../../engine-api';
import { computeMyPlayReport, type MyPlayReport } from '../review/myPlayAnalytics';
import { activeGameSettingsSignal } from '../gameSettings';
import { getDefaultStudyRepository, type StudyRepository } from '../storage';
import {
  buildEvidenceFromStrategyPack,
  buildStarterSeedEvidence,
  exportStrategyPackJson,
  parseStrategyPackInput,
  type StarterStrategyProfileId,
} from './strategyPack';

export interface RangeWalkSeed {
  readonly rangeText: string;
  readonly flop: readonly [string, string, string];
}

/** Which part of the Postflop Lab is open; each is its own tab in the room strip. */
export type PostflopLabTabId = 'workbench' | 'playbook' | 'icm_mw';

export type StrategyViewId =
  | 'playbook'
  | 'pushFoldIcm'
  | 'multiwayPostflop'
  | 'spotMap'
  | 'builder'
  | 'leakMap'
  | 'commitment'
  | 'rangeWalk'
  | 'textureSubset'
  | 'postflopLab'
  | 'toolsHub';
export type StrategyPaintAction = 'raise' | 'call' | 'fold' | 'clear';

export interface SelectedStrategySpot {
  readonly rowId: StrategySpotRowId;
  readonly position: string;
}

export interface StrategyStoreOptions {
  readonly engine?: EngineClient;
  readonly repository?: StudyRepository;
}

export interface StrategyStore {
  readonly activeViewSignal: Signal<StrategyViewId>;
  readonly postflopLabTabSignal: Signal<PostflopLabTabId>;
  readonly tableSizeSignal: Signal<StrategyTableSize>;
  readonly stackDepthBbSignal: Signal<StrategyStackDepthBb>;
  readonly selectedSpotSignal: Signal<SelectedStrategySpot>;
  readonly selectedFamilyIdSignal: Signal<StrategyFamilyId>;
  readonly paintActionSignal: Signal<StrategyPaintAction>;
  readonly baselineRevealedSignal: Signal<boolean>;
  readonly evidenceSignal: Signal<readonly StrategyEvidenceEntry[]>;
  readonly saveStatusSignal: Signal<'idle' | 'saved'>;
  readonly selectedLeakCellKeySignal: Signal<string | null>;
  readonly pendingRangeWalkSeedSignal: Signal<RangeWalkSeed | null>;
  readonly pendingTextureSubsetRangeSignal: Signal<string | null>;
  readonly myPlayReportSignal: Signal<MyPlayReport | null>;

  readonly activeContextSignal: ReadonlySignal<StrategyContext>;
  readonly spotMapSignal: ReadonlySignal<StrategySpotMapProjection>;
  readonly matrixProjectionSignal: ReadonlySignal<StrategyMatrixProjection>;
  readonly baselineComparisonSignal: ReadonlySignal<StrategyBaselineComparison>;
  readonly leakMapSignal: ReadonlySignal<StrategyLeakMapProjection>;

  hydrate: () => Promise<void>;
  setActiveView: (view: StrategyViewId) => void;
  openRangeWalkWithSeed: (rangeText: string, flop: readonly [string, string, string]) => void;
  openTextureSubsetWithRange: (rangeText: string) => void;
  setTableSize: (tableSize: StrategyTableSize) => void;
  setStackDepthBb: (stackDepthBb: StrategyStackDepthBb) => void;
  selectSpot: (rowId: StrategySpotRowId, position: string) => void;
  openSpotInBuilder: (rowId: StrategySpotRowId, position: string) => void;
  selectFamily: (familyId: StrategyFamilyId) => void;
  setPaintAction: (action: StrategyPaintAction) => void;
  setFamilyCutoff: (cutoffIndex: number) => Promise<void>;
  clearSelectedFamily: () => Promise<void>;
  paintMatrixCell: (handClass: string) => Promise<void>;
  revealBaseline: () => void;
  resolveConflict: (
    handClass: string,
    resolution: 'keep' | 'change' | 'later',
  ) => Promise<void>;
  seedStarterProfile: (profileId: StarterStrategyProfileId, overwrite?: boolean) => Promise<number>;
  importStrategyPack: (rawText: string, overwrite?: boolean) => Promise<{
    readonly ok: boolean;
    readonly importedCount: number;
    readonly spotsCount: number;
    readonly error?: string;
  }>;
  exportStrategyPack: (name?: string) => string;
  pinHandRule: (input: {
    readonly rowId: StrategySpotRowId;
    readonly position: string;
    readonly handClass: string;
    readonly action: StrategyActionType;
  }) => Promise<void>;
}

function nextEvidenceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sev-${crypto.randomUUID()}`;
  }
  return `sev-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createStrategyStore(options: StrategyStoreOptions = {}): StrategyStore {
  const engine = options.engine ?? getSharedEngineClient();
  const repository = options.repository ?? getDefaultStudyRepository();

  const gs = activeGameSettingsSignal.value;
  const initialTableSize: StrategyTableSize = strategyTableSizeFor(gs.tableSize);
  const STACK_DEPTH_CHOICES: readonly StrategyStackDepthBb[] = [30, 40, 50, 60, 100];
  const initialStackDepth = STACK_DEPTH_CHOICES.reduce((best, cand) =>
    Math.abs(cand - gs.defaultStackBb) < Math.abs(best - gs.defaultStackBb) ? cand : best,
  );

  const activeViewSignal = signal<StrategyViewId>('postflopLab');
  const postflopLabTabSignal = signal<PostflopLabTabId>('workbench');
  const tableSizeSignal = signal<StrategyTableSize>(initialTableSize);
  const stackDepthBbSignal = signal<StrategyStackDepthBb>(initialStackDepth);
  const selectedSpotSignal = signal<SelectedStrategySpot>({
    rowId: 'first_in',
    position: positionsForTableSize(initialTableSize)[0]!,
  });
  const selectedFamilyIdSignal = signal<StrategyFamilyId>('suited_kings');
  const paintActionSignal = signal<StrategyPaintAction>('raise');
  const baselineRevealedSignal = signal<boolean>(false);
  const evidenceSignal = signal<readonly StrategyEvidenceEntry[]>([]);
  const saveStatusSignal = signal<'idle' | 'saved'>('idle');
  const selectedLeakCellKeySignal = signal<string | null>(null);
  const pendingRangeWalkSeedSignal = signal<RangeWalkSeed | null>(null);
  const pendingTextureSubsetRangeSignal = signal<string | null>(null);
  const myPlayReportSignal = signal<MyPlayReport | null>(null);

  const activeContextSignal = computed<StrategyContext>(() => {
    const spot = selectedSpotSignal.value;
    const tableSize = tableSizeSignal.value;
    const positions = positionsForTableSize(tableSize);
    const validPos = positions.includes(spot.position) ? spot.position : positions[0]!;
    return createStrategyContext({
      tableSize,
      stackDepthBb: stackDepthBbSignal.value,
      decisionFamily: decisionFamilyForSpotRow(spot.rowId),
      position: validPos,
      openerPosition: defaultOpenerForSpotRow(spot.rowId, tableSize),
    });
  });

  const spotMapSignal = computed<StrategySpotMapProjection>(() => {
    const res = engine.sync.projectStrategySpotMap(
      tableSizeSignal.value,
      stackDepthBbSignal.value,
      evidenceSignal.value,
    );
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    return res.data;
  });

  const matrixProjectionSignal = computed<StrategyMatrixProjection>(() => {
    const res = engine.sync.projectStrategyMatrix(
      activeContextSignal.value,
      evidenceSignal.value,
    );
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    return res.data;
  });

  const baselineComparisonSignal = computed<StrategyBaselineComparison>(() => {
    const res = engine.sync.compareStrategyBaseline(
      matrixProjectionSignal.value,
      selectedFamilyIdSignal.value,
    );
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    return res.data;
  });

  const leakMapSignal = computed<StrategyLeakMapProjection>(() => {
    const nonDrillEvidence = evidenceSignal.value.filter((e) => e.source !== 'drill');
    const res = engine.sync.projectStrategyLeakMap(
      tableSizeSignal.value,
      stackDepthBbSignal.value,
      nonDrillEvidence,
    );
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    return res.data;
  });

  let inFlightHydrate: Promise<void> | null = null;

  async function appendEvidence(entries: readonly StrategyEvidenceEntry[]): Promise<void> {
    if (entries.length === 0) return;
    evidenceSignal.value = [...evidenceSignal.value, ...entries];
    await repository.recordStrategyEvidence(entries);
    saveStatusSignal.value = 'saved';
  }

  return {
    activeViewSignal,
    postflopLabTabSignal,
    tableSizeSignal,
    stackDepthBbSignal,
    selectedSpotSignal,
    selectedFamilyIdSignal,
    paintActionSignal,
    baselineRevealedSignal,
    evidenceSignal,
    saveStatusSignal,
    selectedLeakCellKeySignal,
    pendingRangeWalkSeedSignal,
    pendingTextureSubsetRangeSignal,
    myPlayReportSignal,
    activeContextSignal,
    spotMapSignal,
    matrixProjectionSignal,
    baselineComparisonSignal,
    leakMapSignal,

    async hydrate() {
      if (inFlightHydrate) return inFlightHydrate;
      inFlightHydrate = Promise.all([
        repository.listStrategyEvidence(),
        repository.listSavedHands(),
      ])
        .then(([entries, hands]) => {
          evidenceSignal.value = entries;
          myPlayReportSignal.value = computeMyPlayReport(hands);
        })
        .finally(() => {
          inFlightHydrate = null;
        });
      return inFlightHydrate;
    },

    setActiveView(view) {
      activeViewSignal.value = view;
    },

    openRangeWalkWithSeed(rangeText, flop) {
      pendingRangeWalkSeedSignal.value = { rangeText, flop };
      activeViewSignal.value = 'rangeWalk';
    },

    openTextureSubsetWithRange(rangeText) {
      pendingTextureSubsetRangeSignal.value = rangeText;
      activeViewSignal.value = 'textureSubset';
    },

    setTableSize(tableSize) {
      tableSizeSignal.value = tableSize;
      const spot = selectedSpotSignal.value;
      if (!isSpotMapCellPossible(tableSize, spot.rowId, spot.position)) {
        selectedSpotSignal.value = { rowId: 'first_in', position: positionsForTableSize(tableSize)[0]! };
      }
      baselineRevealedSignal.value = false;
    },

    setStackDepthBb(stackDepthBb) {
      stackDepthBbSignal.value = stackDepthBb;
      baselineRevealedSignal.value = false;
    },

    selectSpot(rowId, position) {
      if (!isSpotMapCellPossible(tableSizeSignal.value, rowId, position)) return;
      selectedSpotSignal.value = { rowId, position };
      baselineRevealedSignal.value = false;
    },

    openSpotInBuilder(rowId, position) {
      if (!isSpotMapCellPossible(tableSizeSignal.value, rowId, position)) return;
      selectedSpotSignal.value = { rowId, position };
      baselineRevealedSignal.value = false;
      activeViewSignal.value = 'builder';
    },

    selectFamily(familyId) {
      selectedFamilyIdSignal.value = familyId;
      baselineRevealedSignal.value = false;
    },

    setPaintAction(action) {
      paintActionSignal.value = action;
    },

    async setFamilyCutoff(cutoffIndex) {
      const ctx = activeContextSignal.value;
      const contextKey = strategyContextKey(ctx);
      const family = getStrategyFamily(selectedFamilyIdSignal.value);
      const now = new Date().toISOString();

      const entries: StrategyEvidenceEntry[] = family.hands.map((hand, index) => ({
        evidenceId: nextEvidenceId(),
        occurredAt: now,
        contextKey,
        handClass: hand.handClass,
        source: 'calibration',
        action: index <= cutoffIndex ? 'raise' : 'fold',
      }));

      baselineRevealedSignal.value = false;
      await appendEvidence(entries);
    },

    async clearSelectedFamily() {
      const ctx = activeContextSignal.value;
      const contextKey = strategyContextKey(ctx);
      const family = getStrategyFamily(selectedFamilyIdSignal.value);
      const familyHands = new Set(family.hands.map((h) => h.handClass));
      const now = new Date().toISOString();

      const toRetract = evidenceSignal.value.filter(
        (e) =>
          e.contextKey === contextKey &&
          familyHands.has(e.handClass) &&
          !e.retracted,
      );
      if (toRetract.length === 0) return;

      const retractions: StrategyEvidenceEntry[] = toRetract.map((e) => ({
        evidenceId: nextEvidenceId(),
        occurredAt: now,
        contextKey,
        handClass: e.handClass,
        source: 'calibration',
        action: e.action,
        retracted: true,
        supersedesEvidenceId: e.evidenceId,
      }));

      baselineRevealedSignal.value = false;
      await appendEvidence(retractions);
    },

    async paintMatrixCell(handClass) {
      const ctx = activeContextSignal.value;
      const contextKey = strategyContextKey(ctx);
      const now = new Date().toISOString();
      const brush = paintActionSignal.value;

      if (brush === 'clear') {
        const toRetract = evidenceSignal.value.filter(
          (e) =>
            e.contextKey === contextKey &&
            e.handClass === handClass &&
            !e.retracted,
        );
        if (toRetract.length === 0) return;
        await appendEvidence(
          toRetract.map((e) => ({
            evidenceId: nextEvidenceId(),
            occurredAt: now,
            contextKey,
            handClass,
            source: 'matrix',
            action: e.action,
            retracted: true,
            supersedesEvidenceId: e.evidenceId,
          })),
        );
        return;
      }

      const action: StrategyActionType = brush;
      await appendEvidence([
        {
          evidenceId: nextEvidenceId(),
          occurredAt: now,
          contextKey,
          handClass,
          source: 'matrix',
          action,
        },
      ]);
    },

    revealBaseline() {
      baselineRevealedSignal.value = true;
    },

    async resolveConflict(handClass, resolution) {
      if (resolution === 'later') return;
      const ctx = activeContextSignal.value;
      const contextKey = strategyContextKey(ctx);
      const cell = matrixProjectionSignal.value.cells.find(
        (c) => c.handClass === handClass,
      );
      if (!cell) return;

      const currentAction = cell.dominantAction ?? 'raise';
      const nextAction: StrategyActionType =
        resolution === 'keep'
          ? currentAction
          : currentAction === 'fold'
            ? 'raise'
            : 'fold';

      await appendEvidence([
        {
          evidenceId: nextEvidenceId(),
          occurredAt: new Date().toISOString(),
          contextKey,
          handClass,
          source: 'conflict_resolution',
          action: nextAction,
        },
      ]);
    },

    async seedStarterProfile(profileId, overwrite = false) {
      const entries = buildStarterSeedEvidence({
        profileId,
        tableSize: tableSizeSignal.value,
        stackDepthBb: stackDepthBbSignal.value,
        existingEvidence: evidenceSignal.value,
        overwriteExisting: overwrite,
      });
      await appendEvidence(entries);
      return entries.length;
    },

    async importStrategyPack(rawText, overwrite = false) {
      const parsed = parseStrategyPackInput(rawText);
      if (!parsed.ok) {
        return { ok: false, importedCount: 0, spotsCount: 0, error: parsed.error };
      }
      const entries = buildEvidenceFromStrategyPack({
        spots: parsed.spots,
        tableSize: tableSizeSignal.value,
        stackDepthBb: stackDepthBbSignal.value,
        existingEvidence: evidenceSignal.value,
        overwriteExisting: overwrite,
      });
      await appendEvidence(entries);
      return { ok: true, importedCount: entries.length, spotsCount: parsed.spots.length };
    },

    exportStrategyPack(name = 'Riverline Personal Strategy') {
      return exportStrategyPackJson({
        name,
        tableSize: tableSizeSignal.value,
        stackDepthBb: stackDepthBbSignal.value,
        evidence: evidenceSignal.value,
      });
    },

    async pinHandRule({ rowId, position, handClass, action }) {
      const ctx = createStrategyContext({
        tableSize: tableSizeSignal.value,
        stackDepthBb: stackDepthBbSignal.value,
        decisionFamily: decisionFamilyForSpotRow(rowId),
        position,
        openerPosition: defaultOpenerForSpotRow(rowId, tableSizeSignal.value),
      });
      await appendEvidence([
        {
          evidenceId: nextEvidenceId(),
          occurredAt: new Date().toISOString(),
          contextKey: strategyContextKey(ctx),
          handClass,
          source: 'matrix',
          action,
        },
      ]);
    },
  };
}

let sharedStrategyStore: StrategyStore | null = null;

export function getSharedStrategyStore(): StrategyStore {
  if (!sharedStrategyStore) {
    sharedStrategyStore = createStrategyStore();
  }
  return sharedStrategyStore;
}

export function resetSharedStrategyStore(): void {
  sharedStrategyStore = null;
}
