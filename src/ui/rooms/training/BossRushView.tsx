import { useState } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  BOSS_RUSH_STAGES,
  bossRushProgressSignal,
  isBossUnlocked,
  setActiveBoss,
  type BossId,
} from '../../../domain/training/bossRushStore';
import type { TrainingStore } from '../../../domain/training';
import { loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import styles from './BossRushView.module.css';
import room from './TrainingRoom.module.css';

interface BossRushViewProps {
  readonly store: TrainingStore;
  readonly onBack?: () => void;
}

export function BossRushView({ store, onBack }: BossRushViewProps) {
  const progress = bossRushProgressSignal.value;
  const clearedCount = Object.keys(progress.cleared).length;

  const defaultSelected: BossId =
    BOSS_RUSH_STAGES.find(
      (b) => isBossUnlocked(b.stage, progress.cleared) && progress.cleared[b.id] === undefined,
    )?.id ?? 'astra';

  const [selectedId, setSelectedId] = useState<BossId>(defaultSelected);
  const selectedBoss = BOSS_RUSH_STAGES.find((b) => b.id === selectedId) ?? BOSS_RUSH_STAGES[0]!;
  const selectedUnlocked = isBossUnlocked(selectedBoss.stage, progress.cleared);
  const selectedBest = progress.cleared[selectedBoss.id];

  const handleLaunchBoss = () => {
    if (!selectedUnlocked) return;
    playTableSound('confirm');
    setActiveBoss(selectedBoss.id);
    store.setActiveView('duel');
    void store.startHeadsUpDuel(selectedBoss.seed, selectedBoss.botStyle);
  };

  return (
    <div className={`${styles.wrap} ${room.screen}`}>
      <Panel
        label={loc('Campaign · 5-Boss Ladder', 'Кампания · 5 боссов', 'קמפיין · 5 בוסים')}
        title={loc('Beat the Table · Boss Rush', 'Покори стол · Boss Rush', 'כבוש את השולחן · Boss Rush')}
      >
        <div className={styles.wrap}>
          <div className={styles.topBar}>
            {onBack && (
              <Button variant="secondary" onClick={onBack}>
                {loc('← Back to Play', '← Назад в Игру', 'חזרה למשחק →')}
              </Button>
            )}
            <Chip>
              <PokerNotation>
                {`${clearedCount} / ${BOSS_RUSH_STAGES.length} ${loc('bosses defeated', 'боссов побеждено', 'בוסים נוצחו')}`}
              </PokerNotation>
            </Chip>
          </div>

          <div className={styles.ladder}>
            {BOSS_RUSH_STAGES.map((boss) => {
              const unlocked = isBossUnlocked(boss.stage, progress.cleared);
              const best = progress.cleared[boss.id];
              const isCleared = best !== undefined;
              return (
                <button
                  key={boss.id}
                  type="button"
                  disabled={!unlocked}
                  className={cx(
                    styles.bossCard,
                    boss.id === selectedId && styles.bossCardSelected,
                    isCleared && styles.bossCardCleared,
                  )}
                  onClick={() => setSelectedId(boss.id)}
                >
                  <div className={styles.bossHeader}>
                    <span className={styles.stageTag}>{`Stage ${boss.stage}`}</span>
                    <Chip>
                      {isCleared ? (
                        <PokerNotation>{`Cleared +${best} bb`}</PokerNotation>
                      ) : unlocked ? (
                        loc('Ready', 'Открыт', 'מוכן')
                      ) : (
                        loc('Locked', 'Закрыт', 'נעול')
                      )}
                    </Chip>
                  </div>
                  <h3 className={styles.bossName}>{boss.name}</h3>
                  <p className={styles.bossSub}>{boss.title}</p>
                </button>
              );
            })}
          </div>

          <PanelSection
            label={loc(
              `Scouting Report · ${selectedBoss.name} (${selectedBoss.title})`,
              `Разведданные · ${selectedBoss.name} (${selectedBoss.title})`,
              `דוח מודיעין · ${selectedBoss.name} (${selectedBoss.title})`,
            )}
          >
            <div className={styles.scoutBox}>
              <div className={styles.scoutRow}>
                <Lamp mood={selectedBest !== undefined ? 'approving' : 'speaking'} size={44} />
                <div className={styles.wrap}>
                  <p className={styles.scoutText}>
                    <strong>{loc('Observed leak: ', 'Замеченный лик: ', 'דליפה מזוהה: ')}</strong>
                    {selectedBoss.leakSummary}
                  </p>
                  <p className={styles.scoutText}>
                    <strong>{loc('Exploit gameplan: ', 'План эксплойта: ', 'תוכנית אקספלויט: ')}</strong>
                    {selectedBoss.exploitPlan}
                  </p>
                </div>
              </div>
              <div className={styles.actions}>
                <Button
                  variant="primary"
                  disabled={!selectedUnlocked}
                  onClick={handleLaunchBoss}
                >
                  {selectedBest !== undefined
                    ? loc(
                        `Rematch ${selectedBoss.name} (10 hands)`,
                        `Реванш с ${selectedBoss.name} (10 раздач)`,
                        `משחק חוזר מול ${selectedBoss.name} (10 ידיים)`,
                      )
                    : loc(
                        `Challenge ${selectedBoss.name} (10 hands)`,
                        `Вызвать ${selectedBoss.name} (10 раздач)`,
                        `אתגר את ${selectedBoss.name} (10 ידיים)`,
                      )}
                </Button>
                <span className={styles.bossSub}>
                  {loc(
                    'Finish the 10-hand heads-up match with positive net BB to unlock the next boss.',
                    'Завершите дуэль из 10 раздач в плюсе по ББ, чтобы открыть следующего босса.',
                    'סיים את הדו-קרב בן 10 הידיים ברווח BB כדי לפתוח את הבוס הבא.',
                  )}
                </span>
              </div>
            </div>
          </PanelSection>
        </div>
      </Panel>
    </div>
  );
}
