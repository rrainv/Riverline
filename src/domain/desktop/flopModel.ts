import {
  getBundledModelsDir,
  getDesktopDefaultModelsDir,
  getNativeCapabilities,
  loadDesktopTurnModel,
  scanDesktopModelsFolder,
} from './desktopBridge';

/**
 * Loads a flop model when none is loaded: the one shipped inside the installer first, then the
 * user's models folder. Plain `.onnx` with its manifest beside it; no key. An update can leave the
 * previous network's file in the folder, so of several the last by name (the newest) is used.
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
    const pick = found.filter((m) => m.fileName.toLowerCase().includes('int8')).at(-1) ?? found.at(-1);
    if (!pick) continue;
    const status = await loadDesktopTurnModel(pick.fullPath);
    if (status?.loadedModelPath) return 'ready';
  }
  return 'no_model';
}
