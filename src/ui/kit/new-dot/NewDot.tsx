import { t } from '../../../i18n';
import styles from './NewDot.module.css';

/**
 * A quiet mark on a room or tab the user has never opened. It names itself for
 * screen readers and disappears on the first visit.
 */
export function NewDot() {
  return (
    <span className={styles.dot}>
      <span className={styles.srOnly}>{t('kit.newDot.label')}</span>
    </span>
  );
}
