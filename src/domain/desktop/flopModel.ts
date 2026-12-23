import {
  getBundledModelsDir,
  getDesktopDefaultModelsDir,
  getNativeCapabilities,
  loadDesktopTurnModel,
  scanDesktopModelsFolder,
} from './desktopBridge';

/**
 * Loads a flop model when none is loaded: the one shipped inside the installer first, then the
 * user's models folder. Plain `.onnx` with its manifest beside it; no key.
 */
export async function ensureFlopModelLoaded(): Promise<'ready' | 'no_model'> {
  const caps = await getNativeCapabilities();
  if (!caps?.nativeSolver) return 'no_model';
  if (caps.loadedOnnxModel) return 'ready';
  const dirs = [await getBundledModelsDir(), await getDesktopDefaultModelsDir()].filter(
    (d): d is string => Boolean(d),
  );
  for (const dir of dirs) {
    const found = (await scanDesktopModelsFolder(dir)).filter((m) => m.fileName.toLowerCase().endsWith('.onnx'));
    const pick = found.find((m) => m.fileName.toLowerCase().includes('int8')) ?? found[0];
    if (!pick) continue;
    const status = await loadDesktopTurnModel(pick.fullPath);
    if (status?.loadedModelPath) return 'ready';
  }
  return 'no_model';
}
