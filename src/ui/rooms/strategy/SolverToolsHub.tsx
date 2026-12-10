import type { StrategyStore, StrategyViewId } from '../../../domain/strategy';
import { playTableSound } from '../../../domain/audio/tableAudio';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { Panel } from '../../kit/panel/Panel';
import styles from './StrategyRoom.module.css';

interface SolverToolCardSpec {
  readonly view: StrategyViewId;
  readonly badge: string;
  readonly title: string;
  readonly description: string;
  readonly cta: string;
}

const SOLVER_TOOL_CARDS: readonly SolverToolCardSpec[] = [
  {
    view: 'textureSubset',
    badge: 'Postflop Macro',
    title: '12-Flop Canonical Subset',
    description:
      'Compare how your strategy shifts across 12 representative flop textures (dry, paired, monotone, connected) at a glance.',
    cta: 'Open 12-Flop Subset',
  },
  {
    view: 'rangeWalk',
    badge: 'Multi-Street',
    title: 'Range Walk',
    description:
      'Trace how a preflop range filters and polarizes from Flop to Turn to River across real board runouts.',
    cta: 'Open Range Walk',
  },
  {
    view: 'leakMap',
    badge: 'Diagnostics',
    title: 'Leak Map',
    description:
      'Spot where your recorded hands and drills diverge from baseline frequencies across positions and action families.',
    cta: 'Open Leak Map',
  },
  {
    view: 'builder',
    badge: 'Preflop',
    title: 'Plan Builder',
    description:
      'Paint and customize your own 13×13 preflop strategy charts for 6-max and 8-max cash games.',
    cta: 'Open Plan Builder',
  },
  {
    view: 'commitment',
    badge: 'SPR & Stacks',
    title: 'Stack & SPR Commitment',
    description:
      'Visualize stack-to-pot thresholds, geometric bet sizing, and when top pair or overpairs become pot-committed.',
    cta: 'Open Stack & SPR',
  },
  {
    view: 'playbook',
    badge: 'Tournaments & ICM',
    title: 'Tourney Playbook',
    description:
      'Short-stack BB-ante push/fold equilibria, reshove charts, and stack-gear adjustments for tournaments.',
    cta: 'Open Tourney Playbook',
  },
];

export function SolverToolsHub({ store }: { readonly store: StrategyStore }) {
  return (
    <div className={styles.toolsHubGrid}>
      {SOLVER_TOOL_CARDS.map((tool) => (
        <Panel key={tool.view} title={tool.title} label={tool.badge}>
          <p className={styles.eyebrow}>{tool.description}</p>
          <div className={styles.rulesControls}>
            <Chip>{tool.badge}</Chip>
            <Button
              variant="secondary"
              onClick={() => {
                playTableSound('confirm');
                store.setActiveView(tool.view);
              }}
            >
              {tool.cta}
            </Button>
          </div>
        </Panel>
      ))}
    </div>
  );
}
