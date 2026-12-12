/**
 * Lightweight, zero-dependency bridge to Tauri v2 desktop runtime APIs.
 * Completely inert in web browsers and Vitest (returns safe no-ops / false),
 * while unlocking native Rust solver IPC, frameless window controls, and synced
 * backup / ONNX model folders when running inside Riverline Desktop.
 */

export interface TauriInternalsLike {
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  transformCallback?: (callback: (payload: unknown) => void, once?: boolean) => number;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternalsLike;
  }
}

export interface NativeCapabilities {
  readonly nativeSolver: boolean;
  readonly cpuThreads: number;
  readonly loadedOnnxModel: string | null;
  readonly appVersion: string;
}

export interface DetectedOnnxModel {
  readonly fileName: string;
  readonly fullPath: string;
  readonly sizeBytes: number;
  readonly abstractionId?: number;
  readonly trainSpots?: number;
  readonly valWmaePct?: number;
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__?.invoke);
}

export async function tauriInvoke<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const internals = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__ : undefined;
  if (!internals?.invoke) {
    throw new Error(`Tauri command "${cmd}" is only available in Riverline Desktop.`);
  }
  return internals.invoke<T>(cmd, args);
}

export async function desktopMinimizeWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await tauriInvoke('plugin:window|minimize', { label: 'main' });
  } catch {
    // Ignore if window permission unavailable
  }
}

export async function desktopToggleMaximizeWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await tauriInvoke('plugin:window|toggle_maximize', { label: 'main' });
  } catch {
    // Ignore if window permission unavailable
  }
}

export async function desktopCloseWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await tauriInvoke('plugin:window|close', { label: 'main' });
  } catch {
    // Ignore if window permission unavailable
  }
}

export async function getNativeCapabilities(): Promise<NativeCapabilities | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await tauriInvoke<NativeCapabilities>('get_native_capabilities');
  } catch {
    return null;
  }
}

export async function pickDesktopSyncFolder(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<string | null>('pick_sync_folder');
}

export async function writeDesktopBackup(folder: string, jsonPayload: string): Promise<string> {
  return tauriInvoke<string>('write_backup_file', { folder, jsonPayload });
}

export async function readDesktopBackup(folder: string): Promise<string | null> {
  return tauriInvoke<string | null>('read_backup_file', { folder });
}

export interface DesktopUpdateInfo {
  readonly available: boolean;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly notes: string | null;
  readonly configured: boolean;
}

export async function scanDesktopModelsFolder(folder: string): Promise<readonly DetectedOnnxModel[]> {
  if (!isTauriDesktop()) return [];
  return tauriInvoke<readonly DetectedOnnxModel[]>('scan_models_folder', { folder });
}

export async function checkDesktopUpdate(): Promise<DesktopUpdateInfo | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await tauriInvoke<DesktopUpdateInfo>('check_for_update');
  } catch {
    return null;
  }
}

export interface NativeRunoutCardResult {
  readonly card: number;
  readonly heroEquityPct: number;
}

export interface NativeRunoutResponse {
  readonly elapsedMs: number;
  readonly cards: readonly NativeRunoutCardResult[];
}

export async function computeDesktopRunouts(request: {
  readonly hero: readonly [number, number];
  readonly villains: readonly (readonly [number, number])[];
  readonly board: readonly number[];
  readonly dead?: readonly number[];
}): Promise<NativeRunoutResponse | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await tauriInvoke<NativeRunoutResponse>('compute_runouts_native', {
      request: {
        hero: [request.hero[0], request.hero[1]],
        villains: request.villains.map((v) => [v[0], v[1]]),
        board: [...request.board],
        dead: [...(request.dead ?? [])],
      },
    });
  } catch {
    return null;
  }
}

export async function installDesktopUpdate(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  return tauriInvoke<boolean>('install_update');
}

/** What a loaded model was trained on (present for RLM2 files; null for plain .onnx and RLM1). */
export interface TurnModelMetadata {
  readonly schema: number;
  readonly abstraction: string;
  readonly featureLayout: string;
  readonly rakeFree: boolean;
  readonly trainedSprMin: number;
  readonly trainedSprMax: number;
  readonly trainedPotMin: number;
  readonly trainedPotMax: number;
  readonly trainedRakePctMax?: number;
  readonly trainedRakeCapBbMax?: number;
  readonly arch?: string;
  readonly trainSpots: number;
  readonly labelIters: number;
  readonly valWMaePct?: number | null;
  readonly oodThreshold?: number | null;
  readonly oodOutput: boolean;
  readonly zeroSum?: string;
  readonly exporter?: string;
}

export interface OnnxSlotStatus {
  readonly featureEnabled: boolean;
  readonly loadedModelPath: string | null;
  readonly inputDim: number;
  readonly outputDim: number;
  readonly metadata: TurnModelMetadata | null;
  readonly hasOodOutput: boolean;
}

export async function loadDesktopTurnModel(
  path: string,
  hexKey?: string,
): Promise<OnnxSlotStatus | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<OnnxSlotStatus>('load_turn_model_native', {
    path,
    hexKey: hexKey ?? null,
  });
}
