import { useMemo } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import { createGauntletStore } from '../../../domain/training/gauntletStore';
import { formatNumber, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import styles from './SpotSandboxView.module.css';

export function GauntletView() {
  const store = useMemo(() => createGauntletStore(1), []);
  const spots = store.spotsSignal.value;
  const idx = store.currentIndexSignal.value;
  const spot = store.currentSpotSignal.value;
  const answer = store.currentAnswerSignal.value;
  const isComplete = store.isCompleteSignal.value;
  const alignedCount = store.alignedCountSignal.value;

  if (isComplete) {
    return (
      <div className={styles.sandbox}>
        <Panel
          label={t('training.gauntlet.eyebrow')}
          title={t('training.gauntlet.completeTitle', {
            aligned: formatNumber(alignedCount),
            total: formatNumber(spots.length),
          })}
        >
          <div className={styles.colStack}>
            <div className={styles.coachHeader}>
              <Lamp mood={alignedCount >= 4 ? 'approving' : 'curious'} size={44} />
              <p className={styles.wellBody}>{t('training.gauntlet.completeBody')}</p>
            </div>
            <div className={styles.barRow}>
              <Button
                variant="primary"
                onClick={() => {
                  playTableSound('card');
                  store.startNewRun();
                }}
              >
                {t('training.gauntlet.newRunBtn')}
              </Button>
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  if (!spot) return null;

  return (
    <div className={styles.sandbox}>
      <Panel
        label={t('training.gauntlet.progress', {
          current: formatNumber(idx + 1),
          total: formatNumber(spots.length),
        })}
        title={t('training.gauntlet.title')}
        tier={{ tier: spot.tier }}
      >
        <div className={styles.colStack}>
          <div className={styles.barRow}>
            <Chip>
              <PokerNotation>{spot.handClass}</PokerNotation>
            </Chip>
            {spot.board.map((card) => (
              <PlayingCard key={card} card={card} size="mini" />
            ))}
          </div>

          <p className={styles.wellBody}>{t(spot.promptKey as never, spot.promptParams)}</p>

          <div className={styles.barRow}>
            {spot.options.map((opt) => (
              <Button
                key={opt.id}
                variant={
                  answer
                    ? opt.id === spot.correctOptionId
                      ? 'primary'
                      : 'secondary'
                    : 'secondary'
                }
                disabled={Boolean(answer)}
                onClick={() => {
                  playTableSound('confirm');
                  store.submitAnswer(opt.id);
                }}
              >
                {t(opt.labelKey as never)}
              </Button>
            ))}
          </div>

          {answer && (
            <div className={styles.wellCard}>
              <h4 className={styles.wellTitle}>
                {answer.isCorrect
                  ? t('training.gauntlet.alignedLabel')
                  : t('training.gauntlet.reviewLabel')}
              </h4>
              <p className={styles.wellSub}>
                {t(spot.debriefKey as never, spot.debriefParams)}
              </p>
              <div className={styles.barRow}>
                {idx < spots.length - 1 ? (
                  <Button
                    variant="primary"
                    onClick={() => {
                      playTableSound('card');
                      store.nextSpot();
                    }}
                  >
                    {t('training.gauntlet.nextBtn')}
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => store.startNewRun()}>
                    {t('training.gauntlet.newRunBtn')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
