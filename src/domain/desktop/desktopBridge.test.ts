import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  desktopMinimizeWindow,
  getNativeCapabilities,
  isTauriDesktop,
  scanDesktopModelsFolder,
} from './desktopBridge';

describe('desktopBridge', () => {
  afterEach(() => {
    delete window.__TAURI_INTERNALS__;
  });

  it('returns false and safe no-ops in browser / jsdom environment', async () => {
    expect(isTauriDesktop()).toBe(false);
    expect(await getNativeCapabilities()).toBeNull();
    expect(await scanDesktopModelsFolder('C:\\Models')).toEqual([]);
    await expect(desktopMinimizeWindow()).resolves.toBeUndefined();
  });

  it('detects Tauri runtime and invokes native desktop commands cleanly', async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'get_native_capabilities') {
        return {
          nativeSolver: true,
          cpuThreads: 16,
          loadedOnnxModel: null,
          appVersion: '0.1.0',
        };
      }
      if (cmd === 'scan_models_folder') {
        return [
          {
            fileName: 'turn_mlp_100k.onnx',
            fullPath: 'C:\\Sync\\turn_mlp_100k.onnx',
            sizeBytes: 14_200_000,
            abstractionId: 1,
            trainSpots: 100000,
            valWmaePct: 3.45,
          },
        ];
      }
      return null;
    });
    window.__TAURI_INTERNALS__ = {
      invoke: invoke as unknown as <T = unknown>(
        cmd: string,
        args?: Record<string, unknown>,
      ) => Promise<T>,
    };

    expect(isTauriDesktop()).toBe(true);
    const caps = await getNativeCapabilities();
    expect(caps?.nativeSolver).toBe(true);
    expect(caps?.cpuThreads).toBe(16);

    const models = await scanDesktopModelsFolder('C:\\Sync');
    expect(models).toHaveLength(1);
    expect(models[0]?.fileName).toBe('turn_mlp_100k.onnx');
    expect(models[0]?.valWmaePct).toBe(3.45);

    await desktopMinimizeWindow();
    expect(invoke).toHaveBeenCalledWith('plugin:window|minimize', { label: 'main' });
  });
});
