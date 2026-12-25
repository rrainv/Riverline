import { describe, expect, it, vi } from 'vitest';
import { holdemComboIdForCards } from '../../engine';
import { solveRiverThreeNative } from './river-three';

const bridge = vi.hoisted(() => ({
  desktop: true,
  invoke: vi.fn(),
}));

vi.mock('../domain/desktop/desktopBridge', () => ({
  isTauriDesktop: () => bridge.desktop,
  tauriInvoke: (cmd: string, args?: unknown) => bridge.invoke(cmd, args),
}));

describe('solveRiverThreeNative', () => {
  it('encodes 3-player river inputs, unpacks root strategies, and inspects child nodes', async () => {
    bridge.desktop = true;
    const h0 = holdemComboIdForCards(['As', 'Ah']);
    const h1 = holdemComboIdForCards(['Ks', 'Kh']);
    const h2 = holdemComboIdForCards(['Qs', 'Qh']);
    bridge.invoke.mockImplementation(async (cmd: string, args: any) => {
      if (cmd === 'solve_river_three_native') {
        expect(args.request.board).toHaveLength(5);
        expect(args.request.potBb).toBe(20);
        expect(args.request.stacks).toEqual([60, 60, 60]);
        expect(args.request.ranges[0]).toHaveLength(1);
        return {
          stopReason: 'converged',
          passes: 60,
          elapsedMs: 42.5,
          valuesBb: [7.2, 6.4, 6.4],
          gainsBb: [0.05, 0.04, 0.03],
          worstGainPctPot: 0.25,
          nodes: [
            { id: 0, player: 0, invested: [0, 0, 0], folded: [false, false, false], kids: [1, 2], actionLabels: ['check', 'to 10.0'] },
            { id: 1, player: 1, invested: [0, 0, 0], folded: [false, false, false], kids: [3, 4], actionLabels: ['check', 'to 10.0'] },
          ],
          handsByPlayer: [
            [[50, 51]], // Ah As (rank 12 -> 48..51)
            [[46, 47]], // Kh Ks
            [[42, 43]], // Qh Qs
          ],
          rootStrategy: [0.2, 0.8],
          rootReachShare: 1.0,
          rootActionFreqs: [0.2, 0.8],
        };
      }
      if (cmd === 'inspect_native_river_three_node') {
        expect(args.nodeId).toBe(1);
        return {
          player: 1,
          reachShare: 0.2,
          actionFreqs: [0.6, 0.4],
          strategy: [0.6, 0.4],
        };
      }
      throw new Error(`unexpected command: ${cmd}`);
    });

    const result = await solveRiverThreeNative({
      board: ['2c', '7d', '9h', 'Js', '4c'],
      potBb: 20,
      stacksBb: [60, 60, 60],
      ranges: [{ [h0]: 1 }, { [h1]: 1 }, { [h2]: 1 }],
    });

    expect(result.stopReason).toBe('converged');
    expect(result.worstGainPctPot).toBe(0.25);
    expect(result.rootStrategy.byCombo.get(h0)).toEqual([0.2, 0.8]);

    const child = await result.inspectNode(1);
    expect(child?.player).toBe(1);
    expect(child?.byCombo.get(h1)).toEqual([0.6, 0.4]);
  });

  it('refuses cleanly outside desktop', async () => {
    bridge.desktop = false;
    const h0 = holdemComboIdForCards(['As', 'Ah']);
    await expect(
      solveRiverThreeNative({
        board: ['2c', '7d', '9h', 'Js', '4c'],
        potBb: 20,
        stacksBb: [60, 60, 60],
        ranges: [{ [h0]: 1 }, { [h0]: 1 }, { [h0]: 1 }],
      }),
    ).rejects.toThrow(/Riverline Desktop/);
  });
});
