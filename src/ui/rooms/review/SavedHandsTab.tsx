import {
  runBatchSessionAudit,
} from '../../../domain/review/batchAudit';
import { loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip, TierBadge } from '../../kit/chip/Chip';
import { Panel } from '../../kit/panel/Panel';
import { SavedLibraryView } from './SavedLibraryView';
import styles from './ReviewRoom.module.css';

import { type ReviewRoomState } from './useReviewRoom';

/** The saved hands and spots. */
export function SavedHandsTab({ model }: { model: ReviewRoomState }) {
  const { store, onOpenInEquity, batchAuditReport, setBatchAuditReport } = model;
  return (
    <>
      <section className={styles.room} aria-label={t('savedLibrary.heading')}>
        <header className={styles.roomHeader}>
          <div className={styles.headingGroup}>
            <h1 className={styles.roomTitle}>{t('savedLibrary.heading')}</h1>
            <p className={styles.roomSubtitle}>{t('savedLibrary.subtitle')}</p>
          </div>
          <div className={styles.headerControls}>
            <Button
              variant="primary"
              onClick={() => {
                setBatchAuditReport(runBatchSessionAudit(store.savedHandsSignal.value));
              }}
            >
              {loc('Audit session (Top-5 bleeds)', 'Аудит сессии (Топ-5 потерь)', 'סרוק סשן (5 דליפות מובילות)')}
            </Button>
            <Button variant="secondary" onClick={() => store.setActiveSideTab('review')}>
              {t('review.side.review')}
            </Button>
          </div>
        </header>

        {batchAuditReport && (
          <Panel
            label={loc('Batch Leak Detective', 'Пакетный поиск ликов', 'בלש דליפות מרוכז')}
            title={loc(
              `Scanned ${batchAuditReport.scannedCount} hands · ${batchAuditReport.flaggedCount} flagged`,
              `Проверено раздач: ${batchAuditReport.scannedCount} · найдено: ${batchAuditReport.flaggedCount}`,
              `נסרקו ${batchAuditReport.scannedCount} ידיים · סומנו ${batchAuditReport.flaggedCount}`,
            )}
            tier={{
              tier: batchAuditReport.unavailableFlopCount > 0 ? 'estimated' : 'exact',
              detail:
                batchAuditReport.unavailableFlopCount > 0
                  ? loc(`flop spots not checked: ${batchAuditReport.unavailableFlopCount}`, `спотов флопа не проверено: ${batchAuditReport.unavailableFlopCount}`, `ספוטים בפלופ שלא נבדקו: ${batchAuditReport.unavailableFlopCount}`)
                  : loc('exact prices and preflop', 'точные цены и префлоп', 'מחירים מדויקים ופרה-פלופ'),
            }}
          >
            {batchAuditReport.topBleeds.length === 0 ? (
              <p className={styles.honestyNote}>
                {loc(
                  'No major preflop folds or 5+ bb turn/river losses detected across your saved hands.',
                  'Крупных фолдов на префлопе или потерь от 5+ bb на тёрне/ривере не обнаружено.',
                  'לא נמצאו קיפולי פרימיום בפריפלופ או הפסדים של 5+ bb בטרן/ריבר.',
                )}
              </p>
            ) : (
              <div className={styles.thinkingStack}>
                {batchAuditReport.topBleeds.map((bleed) => {
                  const rec = store.savedHandsSignal.value.find((h) => h.objectId === bleed.objectId);
                  return (
                    <div key={bleed.objectId} className={styles.decisionActions}>
                      <Chip>
                        <PokerNotation>{bleed.heroCards}</PokerNotation>
                      </Chip>
                      <Chip>
                        <PokerNotation>{bleed.board}</PokerNotation>
                      </Chip>
                      <TierBadge tier={bleed.tier} />
                      <span className={styles.honestyNote}>
                        <strong>{bleed.headline}</strong> · {bleed.detail}
                      </span>
                      {rec && (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            store.openSavedHand(rec);
                            store.setActiveSideTab('review');
                          }}
                        >
                          {loc('Review hand', 'Разобрать', 'סקור יד')}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        )}

        <SavedLibraryView store={store} onOpenInEquity={onOpenInEquity} />
      </section>
    </>
  );
}
