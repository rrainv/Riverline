import { useRef, useState } from 'preact/hooks';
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
import { Lamp } from '../lamp/Lamp';
import { trapFocusKeyDown, useEscapeLayer, useModalFocus } from '../overlay/Overlay';
import { Portal } from '../overlay/Portal';
import { cx } from '../state';
import styles from './WelcomeModal.module.css';

export interface WelcomeModalProps {
  readonly open: boolean;
  readonly onFinish: (opts: { readonly goal: OnboardingGoal; readonly startTour: boolean }) => void;
  readonly onCustomizeTheme?: () => void;
}

const WELCOME_THEMES: readonly {
  readonly id: ThemeId;
  readonly mode: 'dark' | 'light';
}[] = [
  { id: 'midnight', mode: 'dark' },
  { id: 'slate', mode: 'dark' },
  { id: 'daylight', mode: 'light' },
  { id: 'paper', mode: 'light' },
];

function LanguageFlag({ lang }: { readonly lang: 'en' | 'ru' | 'he' }) {
  if (lang === 'en') {
    return (
      <svg className={styles.flagIcon} viewBox="0 0 18 12" aria-hidden="true">
        <rect width="18" height="12" fill="#012169" /> {/* raw-ok: flag icon */}
        <path d="M0 0L18 12M18 0L0 12" stroke="#FFFFFF" strokeWidth="2.2" /> {/* raw-ok: flag icon */}
        <path d="M0 0L18 12M18 0L0 12" stroke="#C8102E" strokeWidth="1" /> {/* raw-ok: flag icon */}
        <path d="M9 0V12M0 6H18" stroke="#FFFFFF" strokeWidth="3.6" /> {/* raw-ok: flag icon */}
        <path d="M9 0V12M0 6H18" stroke="#C8102E" strokeWidth="2" /> {/* raw-ok: flag icon */}
      </svg>
    );
  }
  if (lang === 'ru') {
    return (
      <svg className={styles.flagIcon} viewBox="0 0 18 12" aria-hidden="true">
        <rect width="18" height="4" y="0" fill="#FFFFFF" /> {/* raw-ok: flag icon */}
        <rect width="18" height="4" y="4" fill="#0039A6" /> {/* raw-ok: flag icon */}
        <rect width="18" height="4" y="8" fill="#D52B1E" /> {/* raw-ok: flag icon */}
      </svg>
    );
  }
  return (
    <svg className={styles.flagIcon} viewBox="0 0 18 12" aria-hidden="true">
      <rect width="18" height="12" fill="#FFFFFF" /> {/* raw-ok: flag icon */}
      <rect width="18" height="2" y="1.4" fill="#0038B8" /> {/* raw-ok: flag icon */}
      <rect width="18" height="2" y="8.6" fill="#0038B8" /> {/* raw-ok: flag icon */}
      <polygon points="9,3.5 11.1,7.1 6.9,7.1" fill="none" stroke="#0038B8" strokeWidth="0.7" /> {/* raw-ok: flag icon */}
      <polygon points="9,8.5 11.1,4.9 6.9,4.9" fill="none" stroke="#0038B8" strokeWidth="0.7" /> {/* raw-ok: flag icon */}
    </svg>
  );
}

export function WelcomeModal({ open, onFinish, onCustomizeTheme }: WelcomeModalProps) {
  const [goal, setGoal] = useState<OnboardingGoal>('study');
  const prefs = appearanceSignal.value;

  const dialogRef = useRef<HTMLDivElement>(null);

  const complete = (startTour: boolean) => {
    saveOnboardingState({ welcomeCompleted: true, goal });
    onFinish({ goal, startTour });
  };
  // Escape does what Skip does.
  useEscapeLayer(open, () => complete(false));
  useModalFocus(open, dialogRef);

  if (!open) return null;

  const handleCustomizeTheme = () => {
    saveOnboardingState({ welcomeCompleted: true, goal });
    updateAppearance({
      customTheme: {
        ...prefs.customTheme,
        enabled: true,
      },
    });
    if (onCustomizeTheme) {
      onCustomizeTheme();
    } else {
      onFinish({ goal, startTour: false });
    }
  };

  const themeName = (id: ThemeId) => {
    if (id === 'midnight') return loc('Midnight', 'Полночь', 'חצות');
    if (id === 'slate') return loc('Slate', 'Сланец', 'צפחה');
    if (id === 'daylight') return loc('Daylight', 'День', 'יום');
    return loc('Paper', 'Бумага', 'נייר');
  };

  return (
    <Portal>
    <div
      ref={dialogRef}
      className={styles.backdrop}
      onKeyDown={(event) => trapFocusKeyDown(event, dialogRef.current)}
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
                'Your offline poker studio: honest math, interactive drills, home-game nights, and a solver that runs on your own machine.',
                'Ваша офлайн-студия покера: честная математика, тренажёры, домашние игры и солвер, который считает на вашем компьютере.',
                'סטודיו הפוקר האופליין שלך: מתמטיקה כנה, תרגולים, ערבי פוקר ביתיים וסולבר שרץ על המחשב שלך.',
              )}
            </p>
          </div>
        </div>

        <div className={styles.section}>
          <span className={styles.label}>
            {loc('Language & table felt', 'Язык и тема стола', 'שפה וערכת עיצוב')}
          </span>
          <div className={styles.langRow} role="group" aria-label={loc('Language', 'Язык', 'שפה')}>
            {(
              [
                { id: 'en', label: 'English' },
                { id: 'ru', label: 'Русский' },
                { id: 'he', label: 'עברית' },
              ] as const
            ).map((opt) => {
              const active = prefs.lang === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  className={cx(styles.langBtn, active && styles.langBtnActive)}
                  onClick={() => updateAppearance({ lang: opt.id })}
                >
                  <LanguageFlag lang={opt.id} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
          <div className={styles.themeGrid} role="group" aria-label={loc('Theme', 'Тема', 'ערכת נושא')}>
            {WELCOME_THEMES.map((item) => {
              const active = prefs.theme === item.id;
              const modeLabel =
                item.mode === 'dark'
                  ? loc('Dark', 'Тёмная', 'כהה')
                  : loc('Light', 'Светлая', 'בהירה');
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  className={cx(styles.themeTile, active && styles.themeTileActive)}
                  onClick={() => updateAppearance({ theme: item.id })}
                >
                  <span
                    className={styles.swatchBar}
                    data-theme={item.id}
                    data-audit-allow="theme-swatch"
                    aria-hidden="true"
                  >
                    <span className={styles.swatchBg} />
                    <span className={styles.swatchPanel} />
                    <span className={styles.swatchAccent} />
                  </span>
                  <span className={styles.themeMeta}>
                    <span className={styles.themeName}>{themeName(item.id)}</span>
                    <span className={styles.themeMode}>{modeLabel}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className={styles.customThemeLink}
            onClick={handleCustomizeTheme}
          >
            <span>
              {loc(
                'Want your own colours? Create a custom theme',
                'Хотите свои цвета? Создать свою тему',
                'רוצה צבעים משלך? צור ערכת עיצוב אישית',
              )}
            </span>
            <span aria-hidden="true">{'→'}</span>
          </button>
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
                {loc('Solve any spot, card by card', 'Решение любого спота, карта за картой', 'פתרון כל ספוט, קלף אחר קלף')}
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
