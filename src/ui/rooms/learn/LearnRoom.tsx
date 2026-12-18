import type { LearnStore } from '../../../domain/learn';
import { GTO_CONCEPT_IDS } from '../../../domain/learn/gtoConcepts';
import type { RouteId } from '../../../domain/shellState';
import type { ExternalSolverSpotInput } from '../../../domain/solver';
import { LEARN_CONCEPT_IDS } from '../../../engine-api';
import { formatNumber, t } from '../../../i18n';
import { LearnGlossaryView } from './LearnGlossaryView';
import { LearnPathView } from './LearnPathView';
import styles from './LearnRoom.module.css';
import { LearnWeaknessesView } from './LearnWeaknessesView';

export interface LearnRoomProps {
  readonly store: LearnStore;
  readonly onNavigateRoom: (room: RouteId) => void;
  readonly onSolveSpot?: (input: ExternalSolverSpotInput) => void;
  readonly onOpenTourney?: () => void;
}

export function LearnRoom({
  store,
  onNavigateRoom,
  onSolveSpot,
  onOpenTourney,
}: LearnRoomProps) {
  const section = store.activeSectionSignal.value;

  return (
    <div className={section === 'path' ? styles.roomCompact : styles.room}>
      {section !== 'path' && (
        <header className={styles.roomHeader}>
          <div className={styles.headingGroup}>
            <h1 className={styles.roomTitle}>{t('learn.title')}</h1>
            <p className={styles.roomSubtitle}>
              {t('learn.subtitle', {
                count: formatNumber(LEARN_CONCEPT_IDS.length + GTO_CONCEPT_IDS.length),
              })}
            </p>
          </div>
        </header>
      )}

      {section === 'glossary' ? (
        <LearnGlossaryView store={store} />
      ) : section === 'weaknesses' ? (
        <LearnWeaknessesView store={store} onNavigateRoom={onNavigateRoom} />
      ) : (
        <LearnPathView
          store={store}
          onDrillInTraining={() => onNavigateRoom('training')}
          onOpenEquity={() => onNavigateRoom('equity')}
          onSolveSpot={onSolveSpot}
          onOpenTourney={onOpenTourney}
        />
      )}
    </div>
  );
}
