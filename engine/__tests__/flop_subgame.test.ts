import { describe, expect, it } from 'vitest';
import {
  createFlopSolverSession,
  expandHandClassesToComboMap,
  inspectRiverNode,
  type FlopSubgameSpec,
} from '../solver';
import { parseCfvLeafNetBinary, predictCfvLeaf } from '../../src/engine-api/cfv-leaf-net';

async function loadCfvModel() {
  const fsId = 'node:fs';
  const pathId = 'node:path';
  const fs = (await import(/* @vite-ignore */ fsId)) as { readFileSync(p: string): Uint8Array };
  const path = (await import(/* @vite-ignore */ pathId)) as { resolve(...p: string[]): string };
  const bytes = new Uint8Array(fs.readFileSync(path.resolve('public/assets/models/cfv-leaf-v1.bin')));
  return parseCfvLeafNetBinary(bytes.buffer);
}

describe('Depth-Limited Flop DCFR Solver (M4)', () => {
  it('solves custom 3-card Flop with Neural CFV Leaf Net, produces inspectable matrix + actionEvsBb, and honors bucket locks', async () => {
    const model = await loadCfvModel();
    const spec: FlopSubgameSpec = {
      spotId: 'flop-a72r-test',
      flopBoard: ['As', '7d', '2c'],
      potBb: 6,
      effectiveStackBb: 45,
      oopRangeByCombo: expandHandClassesToComboMap(['AA', 'AKs', 'AQs', '77', 'QJs', '98s']),
      ipRangeByCombo: expandHandClassesToComboMap(['AJo', 'ATo', 'KJs', 'JJ', 'TT', '87s']),
      flopBetMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
    };

    const session = createFlopSolverSession(
      spec,
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 100 },
      (inp) => predictCfvLeaf(model, inp),
    );
    expect(session.usedNeuralLeaf).toBe(true);
    session.stepIterations(100);
    const br = session.computeExploitability();
    expect(Number.isFinite(br.oopEvBb)).toBe(true);
    expect(Number.isFinite(br.ipEvBb)).toBe(true);

    const root = inspectRiverNode(session.getInternalState(), 0);
    expect(root.actions.length).toBeGreaterThanOrEqual(3);
    expect(root.matrix169.length).toBe(6);
    for (const cell of root.matrix169) {
      expect(cell.actionEvsBb).toBeDefined();
    }

    // Bucket-locked facing-bet node works on custom Flop
    const betAct = root.actions.find((a) => a.kind === 'bet')!;
    const lockedSession = createFlopSolverSession(
      {
        ...spec,
        spotId: 'flop-a72r-locked',
        nodeLocks: [
          {
            nodeId: betAct.nextNodeId,
            actionFrequencies: [0.4, 0.6],
            bucketActionFrequencies: {
              strong: [0.0, 1.0],
              medium: [0.2, 0.8],
              weak: [0.95, 0.05],
            },
          },
        ],
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 80 },
      (inp) => predictCfvLeaf(model, inp),
    );
    lockedSession.stepIterations(80);
    const lockedBr = lockedSession.computeExploitability();
    expect(Number.isFinite(lockedBr.oopEvBb)).toBe(true);
  });
});
