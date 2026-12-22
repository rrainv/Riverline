import type { TrainingStore } from '../../../domain/training';
import { HeadsUpDuelView } from './HeadsUpDuelView';
import { BossRushView } from './BossRushView';
import { GauntletView } from './GauntletView';
import { PokerdleView } from './PokerdleView';
import { RangePaintTrainerView } from './RangePaintTrainerView';
import { HandReadingDrillView } from './HandReadingDrillView';
import { LimpLabView } from './LimpLabView';
import { PlayableSolverTableView } from './PlayableSolverTableView';
import { QuickDrillView } from './QuickDrillView';
import { SixMaxOrbitView } from './SixMaxOrbitView';
import { SpotSandboxView } from './SpotSandboxView';
import { TrainingHubView } from './TrainingHubView';
import styles from './TrainingRoom.module.css';

export interface TrainingRoomProps {
  readonly store: TrainingStore;
  readonly onOpenReview?: () => void;
}

export function TrainingRoom({ store, onOpenReview }: TrainingRoomProps) {
  const activeView = store.activeViewSignal.value;

  return (
    <div className={styles.room}>
      {activeView === 'hub' ? (
        <TrainingHubView store={store} />
      ) : activeView === 'sandbox' ? (
        <SpotSandboxView />
      ) : activeView === 'gauntlet' ? (
        <GauntletView onBack={() => store.setActiveView('hub')} />
      ) : activeView === 'range_paint' ? (
        <RangePaintTrainerView onBack={() => store.setActiveView('hub')} />
      ) : activeView === 'boss_rush' ? (
        <BossRushView store={store} onBack={() => store.setActiveView('hub')} />
      ) : activeView === 'pokerdle' ? (
        <PokerdleView onBack={() => store.setActiveView('hub')} />
      ) : activeView === 'solver_table' ? (
        <PlayableSolverTableView />
      ) : activeView === 'duel' ? (
        <HeadsUpDuelView store={store} onOpenReview={onOpenReview} />
      ) : activeView === 'orbit' ? (
        <SixMaxOrbitView store={store} onOpenReview={onOpenReview} />
      ) : activeView === 'limp_lab' ? (
        <LimpLabView store={store} />
      ) : activeView === 'hand_reading' ? (
        <HandReadingDrillView onOpenLimpLab={() => store.openLimpLab()} />
      ) : activeView === 'leak_lab' ? (
        <QuickDrillView store={store} isLeakLab />
      ) : (
        <QuickDrillView store={store} />
      )}
    </div>
  );
}
