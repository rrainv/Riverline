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

/** A solve this long is one you may have looked away from. */
const LONG_SOLVE_MS = 4000;

/** Flashes the taskbar button when a long solve ends while another window is in front. */
export function desktopNoteSolveFinished(startedAtMs: number): void {
  if (!isTauriDesktop() || Date.now() - startedAtMs < LONG_SOLVE_MS || document.hasFocus()) return;
  void tauriInvoke('plugin:window|request_user_attention', { label: 'main', value: { type: 'Informational' } }).catch(
    () => {},
  );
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

/** How far the solve running in the desktop app has come. */
export interface NativeSolveProgress {
  readonly fraction: number;
  readonly secondsLeft: number | null;
}

/** Null when no solve is running, or outside the desktop app. */
export async function readNativeSolveProgress(): Promise<NativeSolveProgress | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await tauriInvoke<NativeSolveProgress | null>('native_solve_progress');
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

export async function getDesktopDefaultModelsDir(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await tauriInvoke<string>('get_default_models_dir');
  } catch {
    return null;
  }
}

/** The models folder shipped inside the installer, or null when the installer has none. */
export async function getBundledModelsDir(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await tauriInvoke<string | null>('get_bundled_models_dir');
  } catch {
    return null;
  }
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

export interface NativePushFoldRequest {
  readonly stacksBb: readonly number[];
  readonly payouts?: readonly number[];
  readonly sbBb?: number;
  readonly bbBb?: number;
  readonly anteBb?: number;
  readonly bbAnteBb?: number;
  readonly maxCallers?: 1 | 2;
  readonly iters?: number;
}

export interface NativePushFoldCallSpot {
  readonly pusher: number;
  readonly caller: number;
  readonly callFreq: readonly number[];
  readonly callEv: readonly number[];
  readonly callPct: number;
}

export interface NativePushFoldOvercall {
  readonly pusher: number;
  readonly caller1: number;
  readonly caller2: number;
  readonly overcallPct: number;
}

export interface NativePushFoldResponse {
  readonly numPlayers: number;
  readonly isIcm: boolean;
  readonly maxCallers: number;
  readonly seatLabels: readonly string[];
  readonly handClasses: readonly string[];
  readonly pushFreq: readonly (readonly number[])[];
  readonly pushEvDiff: readonly (readonly number[])[];
  readonly pushPct: readonly number[];
  readonly callSpots: readonly NativePushFoldCallSpot[];
  readonly overcallSummaries: readonly NativePushFoldOvercall[];
  readonly foldEquities: readonly number[];
  readonly bubbleFactors: readonly (readonly number[])[];
  readonly exploitability: number;
  readonly exploitabilityUnit: string;
  readonly iterations: number;
  readonly elapsedMs: number;
  readonly modelTier: string;
  readonly assumptions: readonly string[];
}

export async function solvePushFoldNative(
  request: NativePushFoldRequest,
): Promise<NativePushFoldResponse | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<NativePushFoldResponse>('solve_pushfold_native', {
    request: {
      stacksBb: [...request.stacksBb],
      payouts: [...(request.payouts ?? [])],
      sbBb: request.sbBb ?? 0.5,
      bbBb: request.bbBb ?? 1.0,
      anteBb: request.anteBb ?? 0.0,
      bbAnteBb: request.bbAnteBb ?? 0.0,
      maxCallers: request.maxCallers ?? (request.stacksBb.length === 2 ? 1 : 2),
      iters: request.iters ?? (request.stacksBb.length === 2 ? 1000 : 200),
    },
  });
}

export interface LanCompanionInfo {
  readonly running: boolean;
  readonly url: string;
  readonly port: number;
  readonly lanIp: string;
}

export async function startLanCompanion(snapshotJson: string): Promise<LanCompanionInfo | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<LanCompanionInfo>('start_lan_companion', { snapshotJson });
}

export async function updateLanCompanion(snapshotJson: string): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const res = await tauriInvoke<boolean>('update_lan_companion', { snapshotJson });
  return Boolean(res);
}

export async function stopLanCompanion(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const res = await tauriInvoke<boolean>('stop_lan_companion');
  return Boolean(res);
}
