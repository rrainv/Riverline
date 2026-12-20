import {
  getDesktopDefaultModelsDir,
  isTauriDesktop,
  scanDesktopModelsFolder,
  type DetectedOnnxModel,
} from '../desktop/desktopBridge';

export type ModelSourceKind = 'builtin' | 'official' | 'local' | 'community';
export type ModelStatus = 'ready' | 'installed' | 'coming_soon';

export interface SolverModelCatalogEntry {
  readonly id: string;
  readonly schemaVersion: 'riverline-model-catalog/v1';
  readonly name: string;
  readonly author: string;
  readonly source: ModelSourceKind;
  readonly status: ModelStatus;
  readonly streetScope: 'turn_river_exact' | 'flop_neural';
  readonly summary: string;
  readonly abstractionId?: number;
  readonly trainSpots?: number;
  readonly valWmaePct?: number;
  readonly sizeBytes?: number;
  readonly localPath?: string;
  readonly sha256?: string;
  readonly tags: readonly string[];
}

export const BUILTIN_AND_OFFICIAL_CATALOG: readonly SolverModelCatalogEntry[] = [
  {
    id: 'riverline-exact-turn-river',
    schemaVersion: 'riverline-model-catalog/v1',
    name: 'Exact Turn & River DCFR Engine',
    author: 'Riverline Core',
    source: 'builtin',
    status: 'ready',
    streetScope: 'turn_river_exact',
    summary: 'Built-in multi-threaded Rust DCFR solver for any custom Turn or River spot with exact card removal and node-locking.',
    tags: ['Built-in', 'Exact DCFR', 'Turn & River'],
  },
  {
    id: 'riverline-golden-v2-flop-student',
    schemaVersion: 'riverline-model-catalog/v1',
    name: 'Golden v2 Neural Flop Student (INT8)',
    author: 'Riverline Official',
    source: 'official',
    status: 'coming_soon',
    streetScope: 'flop_neural',
    summary: 'Fast distilled ONNX flop leaf evaluator trained across SPR 0.1 to 25 with cash rake and rich 3-size trees.',
    abstractionId: 3,
    tags: ['Official', 'SPR 0.1-25', 'Cash + MTT'],
  },
];

function detectedToCatalogEntry(m: DetectedOnnxModel): SolverModelCatalogEntry {
  return {
    id: `local:${m.fullPath}`,
    schemaVersion: 'riverline-model-catalog/v1',
    name: m.fileName.replace(/\.(onnx|rlm2?)$/i, ''),
    author: 'Local disk',
    source: 'local',
    status: 'installed',
    streetScope: 'flop_neural',
    summary: m.fullPath,
    abstractionId: m.abstractionId ?? undefined,
    trainSpots: m.trainSpots ?? undefined,
    valWmaePct: m.valWmaePct ?? undefined,
    sizeBytes: m.sizeBytes,
    localPath: m.fullPath,
    tags: [
      'ONNX',
      ...(m.abstractionId !== null && m.abstractionId !== undefined ? [`Abs #${m.abstractionId}`] : []),
    ],
  };
}

export async function discoverModelCatalog(
  extraFolder?: string | null,
): Promise<{ readonly entries: readonly SolverModelCatalogEntry[]; readonly defaultDir: string | null }> {
  const entries: SolverModelCatalogEntry[] = [...BUILTIN_AND_OFFICIAL_CATALOG];
  if (!isTauriDesktop()) {
    return { entries, defaultDir: null };
  }

  const defaultDir = await getDesktopDefaultModelsDir();
  const seenPaths = new Set<string>();
  const foldersToScan = [defaultDir, extraFolder].filter(
    (f): f is string => typeof f === 'string' && f.trim().length > 0,
  );

  for (const folder of foldersToScan) {
    try {
      const detected = await scanDesktopModelsFolder(folder);
      for (const m of detected) {
        if (seenPaths.has(m.fullPath)) continue;
        seenPaths.add(m.fullPath);
        entries.push(detectedToCatalogEntry(m));
      }
    } catch {
      // Ignore unreadable custom folders
    }
  }

  return { entries, defaultDir };
}

export function formatModelBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '-';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
