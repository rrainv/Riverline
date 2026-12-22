import { getSharedHandRecorderStore } from '../../../domain/hand';
import { navigateTo } from '../../../domain/shellState';
import { loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { formatAmount, formatSignedAmount, formatStreetName } from './reviewFormatters';
import styles from './ReviewRoom.module.css';

import { type ReviewedHand } from './reviewedHand';

/** The hand at a glance and the hero's decisions. */
export function ReviewSummaryBar({ model }: { model: ReviewedHand }) {
  const { store, record, snap, frameMeta, pokerState, luck, unit } = model;
  return (
    <>
      <header className={styles.summaryBar}>
        <div className={styles.summaryLeft}>
          <div className={styles.heroCards} dir="ltr">
            {record.payload.heroCards.map((cardCode) => (
              <PlayingCard key={cardCode} card={cardCode} size="small" />
            ))}
          </div>
          <div className={styles.summaryText}>
            <div className={styles.summaryEyebrowRow}>
              <h1 className={styles.summaryTitle}>{t('review.title')}</h1>
              {snap.isStarterSample && <Chip>{t('review.starterBadge')}</Chip>}
            </div>
            <p className={styles.summaryFact}>
              <PokerNotation>{record.factTitle}</PokerNotation>
            </p>
          </div>
        </div>

        <div className={styles.summaryMeta} aria-label={loc('Hand summary metrics', 'Сводка раздачи', 'סיכום היד')}>
          {pokerState.players.find((p) => p.playerId === record.payload.heroPlayerId)?.position && (
            <Chip>
              <PokerNotation>
                {`${loc('Hero', 'Хиро', 'הירו')} ${pokerState.players.find((p) => p.playerId === record.payload.heroPlayerId)!.position}`}
              </PokerNotation>
            </Chip>
          )}
          <Chip>
            <PokerNotation>
              {`${formatStreetName(frameMeta.street)} · ${snap.decisions.length} ${loc('dec.', 'реш.', 'החל.')}`}
            </PokerNotation>
          </Chip>
          <Chip>
            <PokerNotation>
              {`${loc('Pot', 'Банк', 'קופה')} ${formatAmount(pokerState.potMilliBb / 1000, unit)}`}
            </PokerNotation>
          </Chip>
          {luck.isAvailable && luck.handEvBb !== null && (
            <Chip>
              <PokerNotation>
                {`${loc('EV', 'EV', 'EV')} ${formatSignedAmount(luck.handEvBb, luck.unitLabel)}`}
              </PokerNotation>
            </Chip>
          )}
          {luck.isAvailable && luck.runoutLuckBb !== null && (
            <Chip>
              <PokerNotation>
                {`${loc('Luck', 'Удача', 'מזל')} ${formatSignedAmount(luck.runoutLuckBb, luck.unitLabel)}`}
              </PokerNotation>
            </Chip>
          )}
        </div>

        <div className={styles.summaryRight}>
          <div className={styles.headerControls}>
            {!snap.isStarterSample && (
              <Button variant="secondary" onClick={() => store.openStarterFridayHand()}>
                {t('review.actions.loadExample')}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                getSharedHandRecorderStore().resetHand();
                navigateTo('hand');
              }}
            >
              {t('review.actions.recordNew')}
            </Button>
            <Button variant="secondary" onClick={() => store.setActiveSideTab('saved')}>
              {t('review.actions.openLibrary')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                getSharedHandRecorderStore().loadSavedHand(record);
                navigateTo('hand');
              }}
            >
              {t('review.actions.editInRecorder')}
            </Button>
          </div>

          {luck.isAvailable && luck.actualNetBb !== null && (
            <div className={styles.totalReadout}>
              <span className={styles.microLabel}>{t('review.summary.totalLabel')}</span>
              <strong
                className={cx(
                  styles.totalValue,
                  luck.actualNetBb < 0
                    ? styles.totalNegative
                    : luck.actualNetBb > 0
                      ? styles.totalPositive
                      : undefined,
                )}
              >
                <PokerNotation>{formatSignedAmount(luck.actualNetBb, luck.unitLabel)}</PokerNotation>
              </strong>
            </div>
          )}
        </div>
      </header>
    </>
  );
}
