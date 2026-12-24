import type { TrainingStore } from '../../../domain/training';
import { loc, t } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { Panel } from '../../kit/panel/Panel';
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
  readonly onOpenReview?: (handId?: string) => void;
  readonly onOpenPlan?: () => void;
}

export function TrainingRoom({ store, onOpenReview, onOpenPlan }: TrainingRoomProps) {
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
      ) : activeView === 'leak_lab' && store.leakLabTargetsSignal.value.length === 0 ? (
        <div className={`${styles.column} ${styles.screen} ${styles.screenNarrow}`}>
          <Panel title={t('training.rail.leakLab')}>
            <div className={styles.spotSummary}>
              <p className={styles.promptText}>
                {loc(
                  'Leak lab drills the spots where your plan differs from the baseline. There are none yet: set a spot in your plan first.',
                  'Лаборатория ликов тренирует споты, где ваш план расходится с базой. Пока таких нет: сначала задайте спот в плане.',
                  'מעבדת הדליפות מתרגלת ספוטים שבהם התוכנית שלכם שונה מקו הבסיס. עדיין אין כאלה: קודם הגדירו ספוט בתוכנית.',
                )}
              </p>
              <div className={styles.actionRow}>
                <Button variant="primary" onClick={() => onOpenPlan?.()}>
                  {loc('Open my plan', 'Открыть план', 'פתח את התוכנית')}
                </Button>
                <Button variant="secondary" onClick={() => store.openQuickDrill()}>
                  {t('training.rail.drill')}
                </Button>
              </div>
            </div>
          </Panel>
        </div>
      ) : activeView === 'leak_lab' ? (
        <QuickDrillView store={store} isLeakLab />
      ) : (
        <QuickDrillView store={store} />
      )}
    </div>
  );
}
