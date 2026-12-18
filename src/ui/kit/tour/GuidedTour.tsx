import { useEffect, useState } from 'preact/hooks';
import { loc } from '../../../i18n';
import { Button } from '../button/Button';
import { Lamp, type LampMood } from '../lamp/Lamp';
import { cx } from '../state';
import styles from './GuidedTour.module.css';

export interface GuidedTourProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

interface TourStep {
  readonly mood: LampMood;
  readonly title: () => string;
  readonly body: () => string;
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    mood: 'approving',
    title: () =>
      loc(
        'Honest math, never guesswork',
        'Честная математика, без догадок',
        'מתמטיקה כנה, בלי ניחושים',
      ),
    body: () =>
      loc(
        'Every panel carries a tier badge: Exact, Verified, Estimated, or Unavailable. Click any badge to inspect its method and precision.',
        'На каждой панели есть бейдж доверия: Точно, Проверено, Оценка или Недоступно. Нажмите на любой бейдж, чтобы увидеть метод расчёта.',
        'לכל פאנל יש תג אמינות: מדויק, מאומת, הערכה או לא זמין. לחץ על כל תג כדי לראות את השיטה והדיוק.',
      ),
  },
  {
    mood: 'curious',
    title: () =>
      loc(
        'Jump anywhere with Ctrl+K',
        'Мгновенный переход по Ctrl+K',
        'קפוץ לכל מקום עם Ctrl+K',
      ),
    body: () =>
      loc(
        'Press Ctrl+K from any room to jump between tools or type a poker spot directly, like "AKs vs QQ on K72" or "10bb BTN push/fold".',
        'Нажмите Ctrl+K из любой комнаты, чтобы перейти к инструменту или ввести спот напрямую, например "AKs vs QQ on K72" или "10bb BTN push/fold".',
        'לחץ Ctrl+K מכל מסך כדי לעבור בין כלים או להקליד מצב ישירות, כמו "AKs vs QQ on K72" או "10bb BTN push/fold".',
      ),
  },
  {
    mood: 'speaking',
    title: () =>
      loc(
        'Play, drill, and review',
        'Играйте, тренируйтесь и разбирайте',
        'שחק, תרגל ונתח',
      ),
    body: () =>
      loc(
        'Use Play for 5-spot Gauntlets, Heads-Up Duels vs Astra, and Play vs Solver. Use Review to import PokerStars, GGPoker, Ignition, or ClubGG histories.',
        'В разделе Игра доступны спринты, дуэли против Астры и игра против солвера. В Разборе можно импортировать истории PokerStars, GGPoker, Ignition и ClubGG.',
        'במשחק תמצא אתגרי 5 ספוטים, דו-קרב מול אסטרה ומשחק מול פותר. בסקירה אפשר לייבא ידיים מ-PokerStars, GGPoker, Ignition ו-ClubGG.',
      ),
  },
  {
    mood: 'approving',
    title: () =>
      loc(
        'Offline solver & home game studio',
        'Офлайн-солвер и студия домашних игр',
        'פותר אופליין וסטודיו משחקים ביתיים',
      ),
    body: () =>
      loc(
        'Run exact Push/Fold ICM, Honest Multiway Postflop, and DCFR subgames offline. Use Nights to track home-game ledgers, settlements, and tournament blinds.',
        'Считайте точный Push/Fold ICM, честный мультивей-постфлоп и DCFR-сабгеймы офлайн. В Вечерах ведите учёт фишек, расчёты и турнирный таймер.',
        'הרץ Push/Fold ICM מדויק, פוסטפלופ מולטי-וויי כנה ותתי-משחקים אופליין. בלילות נהל קופות, התחשבנויות ושעון בליינדים.',
      ),
  },
];

export function GuidedTour({ open, onClose }: GuidedTourProps) {
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (!open) return;
    setStepIdx(0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const step = TOUR_STEPS[stepIdx] ?? TOUR_STEPS[0]!;
  const isLast = stepIdx >= TOUR_STEPS.length - 1;

  return (
    <div className={styles.backdrop} role="dialog" aria-modal="true" aria-label={loc('Riverline guided tour', 'Тур по Riverline', 'סיור מודרך ב-Riverline')}>
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.eyebrow}>
            {loc(
              `60-second tour · Step ${stepIdx + 1} of ${TOUR_STEPS.length}`,
              `Тур за 60 секунд · Шаг ${stepIdx + 1} из ${TOUR_STEPS.length}`,
              `סיור ב-60 שניות · שלב ${stepIdx + 1} מתוך ${TOUR_STEPS.length}`,
            )}
          </span>
          <Button variant="secondary" onClick={onClose}>
            {loc('Skip', 'Пропустить', 'דלג')}
          </Button>
        </div>

        <div className={styles.titleRow}>
          <Lamp mood={step.mood} size={44} />
          <h2 className={styles.title}>{step.title()}</h2>
        </div>

        <p className={styles.body}>{step.body()}</p>

        <div className={styles.footer}>
          <div className={styles.dots} aria-hidden="true">
            {TOUR_STEPS.map((_, idx) => (
              <span key={idx} className={cx(styles.dot, idx === stepIdx && styles.dotActive)} />
            ))}
          </div>
          <div className={styles.actions}>
            {stepIdx > 0 && (
              <Button variant="secondary" onClick={() => setStepIdx((i) => i - 1)}>
                {loc('Back', 'Назад', 'הקודם')}
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => {
                if (isLast) {
                  onClose();
                } else {
                  setStepIdx((i) => i + 1);
                }
              }}
            >
              {isLast
                ? loc('Start studying', 'Начать работу', 'התחל ללמוד')
                : loc('Next', 'Далее', 'הבא')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
