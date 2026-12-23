import { beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({
  getBundledModelsDir: vi.fn(),
  getDesktopDefaultModelsDir: vi.fn(),
  getNativeCapabilities: vi.fn(),
  loadDesktopTurnModel: vi.fn(),
  scanDesktopModelsFolder: vi.fn(),
}));
vi.mock('./desktopBridge', () => bridge);

import { ensureFlopModelLoaded } from './flopModel';

const file = (fileName: string) => ({ fileName, fullPath: `/models/${fileName}` });

describe('ensureFlopModelLoaded', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    bridge.getNativeCapabilities.mockResolvedValue({ nativeSolver: true, loadedOnnxModel: null });
    bridge.getBundledModelsDir.mockResolvedValue('/models');
    bridge.getDesktopDefaultModelsDir.mockResolvedValue(null);
    bridge.loadDesktopTurnModel.mockImplementation(async (path: string) => ({ loadedModelPath: path }));
  });

  it('uses the newest network when an update left the previous one in the folder', async () => {
    bridge.scanDesktopModelsFolder.mockResolvedValue([file('C2_student_int8.onnx'), file('C3_split_int8.onnx')]);
    expect(await ensureFlopModelLoaded()).toBe('ready');
    expect(bridge.loadDesktopTurnModel).toHaveBeenCalledExactlyOnceWith('/models/C3_split_int8.onnx');
  });

  it('says so when no folder holds a network', async () => {
    bridge.scanDesktopModelsFolder.mockResolvedValue([]);
    expect(await ensureFlopModelLoaded()).toBe('no_model');
    expect(bridge.loadDesktopTurnModel).not.toHaveBeenCalled();
  });
});
