import { t } from '../../../i18n';
import type { NightsStore } from '../../../domain/nights';
import { Button } from '../../kit/button/Button';
import { Panel } from '../../kit/panel/Panel';
import { PlayingCardPair } from '../../kit/playing-card/PlayingCard';
import { BlindsClockPanel } from './BlindsClockPanel';
import styles from './NightsRoom.module.css';

interface NightsEmptyStateProps {
  readonly store: NightsStore;
}

/**
 * Shared honest empty state for Game Night tabs when no night is open.
 */
export function NightsEmptyState({ store }: NightsEmptyStateProps) {
  const pastCount = store.sessionsSignal.value.length;

  return (
    <div className={styles.emptyWrap}>
      <div className={styles.emptyStart}>
      <Panel>
        <div className={styles.emptyHero}>
          <div className={styles.emptyArt} aria-hidden="true">
            <PlayingCardPair card="Ah" size="large" />
          </div>

          <div className={styles.emptyCopy}>
            <span className={styles.sectionHeadingAccent}>{t('nights.title')}</span>
            <h2 className={styles.emptyTitle}>{t('nights.ledger.noNightTitle')}</h2>
            <p className={styles.emptyBody}>{t('nights.ledger.noNightBody')}</p>
          </div>

          <div className={styles.emptyActions}>
            <Button variant="primary" tourAnchor="nights-new" onClick={() => store.setCreateModalOpen(true)}>
              {t('nights.actions.newNight')}
            </Button>
            {pastCount > 0 && (
              <Button variant="secondary" onClick={() => store.setActiveTab('past')}>
                {t('nights.rail.past')}
              </Button>
            )}
          </div>
        </div>

      </Panel>
      <div className={styles.emptyGuideGrid} data-tour="nights-guide">
        <div className={styles.emptyGuideCard}>
          <strong className={styles.emptyGuideTitle}>{t('nights.empty.stepBuyInsTitle')}</strong>
          <p className={styles.emptyGuideBody}>{t('nights.empty.stepBuyInsBody')}</p>
          <svg viewBox="0 0 100 100" className={styles.emptyGuideArt} aria-hidden="true">
            <circle cx="50" cy="34" r="22" />
            <path d="M28 34v14c0 12 44 12 44 0V34M28 48v14c0 12 44 12 44 0V48M28 62v14c0 12 44 12 44 0V62" />
          </svg>
        </div>
        <div className={styles.emptyGuideCard}>
          <strong className={styles.emptyGuideTitle}>{t('nights.empty.stepSettleTitle')}</strong>
          <p className={styles.emptyGuideBody}>{t('nights.empty.stepSettleBody')}</p>
          <svg viewBox="0 0 100 100" className={styles.emptyGuideArt} aria-hidden="true">
            <path d="M50 14v72M28 86h44M16 30h68M16 30 6 56h20zM84 30 74 56h20z" />
          </svg>
        </div>
        <div className={styles.emptyGuideCard}>
          <strong className={styles.emptyGuideTitle}>{t('nights.empty.stepHandsTitle')}</strong>
          <p className={styles.emptyGuideBody}>{t('nights.empty.stepHandsBody')}</p>
          <svg viewBox="0 0 100 100" className={styles.emptyGuideArt} aria-hidden="true">
            <rect x="18" y="20" width="36" height="56" rx="6" transform="rotate(-10 36 48)" />
            <rect x="46" y="20" width="36" height="56" rx="6" transform="rotate(10 64 48)" />
          </svg>
        </div>
      </div>
      </div>
      {/* The blinds clock needs no open night, so it is ready beside the start card. */}
      <div className={styles.emptyClock}>
        <BlindsClockPanel store={store} secondary />
      </div>
    </div>
  );
}
