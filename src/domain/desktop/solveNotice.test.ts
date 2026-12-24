import { afterEach, expect, it, vi } from 'vitest';
import { desktopNoteSolveFinished } from './desktopBridge';

afterEach(() => vi.unstubAllGlobals());

it('flashes only after a long solve with another window in front', () => {
  const invoke = vi.fn(async () => undefined);
  let focused = false;
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });
  vi.stubGlobal('document', { hasFocus: () => focused });

  desktopNoteSolveFinished(Date.now() - 1000);
  focused = true;
  desktopNoteSolveFinished(Date.now() - 10_000);
  expect(invoke).not.toHaveBeenCalled();

  focused = false;
  desktopNoteSolveFinished(Date.now() - 10_000);
  expect(invoke).toHaveBeenCalledOnce();
});
