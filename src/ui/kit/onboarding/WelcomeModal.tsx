import { useState } from 'preact/hooks';
import {
  appearanceSignal,
  updateAppearance,
  type ThemeId,
} from '../../../domain/appearance';
import {
  saveOnboardingState,
  type OnboardingGoal,
} from '../../../domain/onboarding/onboardingPrefs';
import { loc } from '../../../i18n';
import { Button } from '../button/Button';
import { SegmentedControl } from '../choice/Choice';
import { Lamp } from '../lamp/Lamp';
import { Portal } from '../overlay/Portal';
import { cx } from '../state';
import styles from './WelcomeModal.module.css';

export interface WelcomeModalProps {
  readonly open: boolean;
  readonly onFinish: (opts: { readonly goal: OnboardingGoal; readonly startTour: boolean }) => void;
}

export function WelcomeModal({ open, onFinish }: WelcomeModalProps) {
  const [goal, setGoal] = useState<OnboardingGoal>('study');
  const prefs = appearanceSignal.value;

  if (!open) return null;

  const complete = (startTour: boolean) => {
    saveOnboardingState({ welcomeCompleted: true, goal });
    onFinish({ goal, startTour });
  };

  return (
    <Portal>
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={loc('Welcome to Riverline', 'Добро пожаловать в Riverline', 'ברוכים הבאים ל-Riverline')}
    >
      <div className={styles.card}>
        <div className={styles.topRow}>
          <span className={styles.eyebrow}>
            {loc('First-time setup', 'Первый запуск', 'הגדרה ראשונית')}
          </span>
          <Button variant="secondary" onClick={() => complete(false)}>
            {loc('Skip', 'Пропустить', 'דלג')}
          </Button>
        </div>

        <div className={styles.heroRow}>
          <Lamp mood="approving" size={44} />
          <div>
            <h2 className={styles.title}>
              {loc('Welcome to Riverline.', 'Добро пожаловать в Riverline.', 'ברוכים הבאים ל-Riverline.')}
            </h2>
            <p className={styles.desc}>
              {loc(
                'Your offline poker studio: honest math, interactive drills, home-game nights, and a native Rust DCFR solver.',
                'Ваша офлайн-студия покера: честная математика, тренажёры, домашние игры и нативный Rust DCFR-солвер.',
                'סטודיו הפוקר האופליין שלך: מתמטיקה כנה, תרגולים, ערבי פוקר ביתיים וסולבר DCFR מקומי.',
              )}
            </p>
          </div>
        </div>

        <div className={styles.section}>
          <span className={styles.label}>
            {loc('Language & table felt', 'Язык и тема стола', 'שפה וערכת עיצוב')}
          </span>
          <SegmentedControl<'en' | 'ru' | 'he'>
            ariaLabel={loc('Language', 'Язык', 'שפה')}
            value={prefs.lang}
            onChange={(lang) => updateAppearance({ lang })}
            options={[
              { value: 'en', label: 'English' },
              { value: 'ru', label: 'Русский' },
              { value: 'he', label: 'עברית' },
            ]}
          />
          <SegmentedControl<ThemeId>
            ariaLabel={loc('Theme', 'Тема', 'ערכת נושא')}
            value={prefs.theme}
            onChange={(theme) => updateAppearance({ theme })}
            options={[
              { value: 'midnight', label: loc('Midnight', 'Полночь', 'חצות') },
              { value: 'slate', label: loc('Slate', 'Сланец', 'צפחה') },
              { value: 'daylight', label: loc('Daylight', 'День', 'יום') },
              { value: 'paper', label: loc('Paper', 'Бумага', 'נייר') },
            ]}
          />
        </div>

        <div className={styles.section}>
          <span className={styles.label}>
            {loc('What brings you here first?', 'С чего хотите начать?', 'מאיפה תרצה להתחיל?')}
          </span>
          <div className={styles.goalGrid}>
            <button
              type="button"
              className={cx(styles.goalCard, goal === 'study' && styles.goalCardActive)}
              onClick={() => setGoal('study')}
            >
              <span className={styles.goalTitle}>
                {loc('Play & improve', 'Играть и расти', 'לשחק ולהשתפר')}
              </span>
              <span className={styles.goalSub}>
                {loc('Daily Pokerdle, duels vs Astra & drills', 'Ежедневный Pokerdle, дуэли и дриллы', 'Pokerdle יומי, דו-קרב ותרגולים')}
              </span>
            </button>
            <button
              type="button"
              className={cx(styles.goalCard, goal === 'solver' && styles.goalCardActive)}
              onClick={() => setGoal('solver')}
            >
              <span className={styles.goalTitle}>
                {loc('Solver & equity', 'Солвер и эквити', 'סולבר ואקוויטי')}
              </span>
              <span className={styles.goalSub}>
                {loc('Runout matrices, ranges & Rust DCFR', 'Ранауты, диапазоны и Rust DCFR', 'מטריצות ראנאאוטים ו-Rust DCFR')}
              </span>
            </button>
            <button
              type="button"
              className={cx(styles.goalCard, goal === 'nights' && styles.goalCardActive)}
              onClick={() => setGoal('nights')}
            >
              <span className={styles.goalTitle}>
                {loc('Home game nights', 'Домашние игры', 'ערבי פוקר')}
              </span>
              <span className={styles.goalSub}>
                {loc('Buy-in ledger, blinds TV & phone QR', 'Учёт бай-инов, таймер и QR для друзей', 'ניהול קופות, שעון בליינדים ו-QR')}
              </span>
            </button>
          </div>
        </div>

        <div className={styles.footer}>
          <Button variant="secondary" onClick={() => complete(false)}>
            {loc('Jump straight in', 'Сразу к делу', 'דלג ישר פנימה')}
          </Button>
          <div className={styles.actions}>
            <Button variant="primary" onClick={() => complete(true)}>
              {loc('Start full walkthrough', 'Пройти подробный тур', 'התחל סיור מלא')}
            </Button>
          </div>
        </div>
      </div>
    </div>
    </Portal>
  );
}
