import { startTour } from '../../../domain/onboarding/onboardingPrefs';
import { t } from '../../../i18n';
import { Panel } from '../../kit/panel/Panel';
import { GUIDES } from '../../tours/featureTours';
import styles from './LearnRoom.module.css';

/** The guided tours, one row each: the Lamp walks through the feature on the real screen. */
export function LearnGuidesPanel() {
  return (
    <Panel title={t('learn.guides.heading')} tourAnchor="learn-guides">
      <div className={styles.guideList}>
        {GUIDES.map((guide) => (
          <button
            key={guide.id}
            type="button"
            className={styles.guideRow}
            onClick={() => startTour(guide.id)}
          >
            <span className={styles.guideName}>{guide.name()}</span>
            <span className={styles.guideSummary}>{guide.summary()}</span>
          </button>
        ))}
      </div>
    </Panel>
  );
}
