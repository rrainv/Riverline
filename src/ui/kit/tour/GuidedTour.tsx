import { useEffect, useState } from 'preact/hooks';
import { navigateTo, type RouteId } from '../../../domain/shellState';
import { loc } from '../../../i18n';
import { Button } from '../button/Button';
import { Lamp, type LampMood } from '../lamp/Lamp';
import { Portal } from '../overlay/Portal';
import { cx } from '../state';
import styles from './GuidedTour.module.css';

export interface GuidedTourProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

interface TourStep {
  readonly mood: LampMood;
  readonly route?: RouteId;
  readonly chapter: () => string;
  readonly title: () => string;
  readonly body: () => string;
  readonly tip: () => string;
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    mood: 'approving',
    route: 'home',
    chapter: () => loc('1 · Home & Honesty', '1 · Главная и честность', '1 · בית וכנות'),
    title: () =>
      loc(
        'Honest math, never guesswork',
        'Честная математика, без догадок',
        'מתמטיקה כנה, בלי ניחושים',
      ),
    body: () =>
      loc(
        'Every number in Riverline carries a trust badge (Exact, Verified, Estimated, or Unavailable). Hover any dotted poker term anywhere in the app for a 3-tab explanation: Meaning, Math & Confidence, and At the Table.',
        'Каждое число в Riverline отмечено бейджем точности (Точно, Проверено, Оценка). Наводите курсор на любые подчёркнутые термины, чтобы открыть 3-вкладочную подсказку: Суть, Математика и За столом.',
        'כל מספר ב-Riverline מלווה בתג אמינות. רחף מעל כל מונח מסומן כדי לפתוח הסבר ב-3 לשוניות: משמעות, מתמטיקה ובשולחן.',
      ),
    tip: () =>
      loc(
        'Tip: Press keys 1 to 6 anytime to jump instantly between rooms.',
        'Совет: клавиши 1-6 мгновенно переключают разделы из любой точки.',
        'טיפ: מקשים 1 עד 6 עוברים מיד בין המסכים.',
      ),
  },
  {
    mood: 'curious',
    route: 'equity',
    chapter: () => loc('2 · Equity & Runouts', '2 · Эквити и ранауты', '2 · אקוויטי וראנאאוטים'),
    title: () =>
      loc(
        'Exact runouts, outs & pot price',
        'Точные ранауты, ауты и цена банка',
        'ראנאאוטים מדויקים, אאוטים ומחיר קופה',
      ),
    body: () =>
      loc(
        'Click any card or range to edit, step through every turn and river card in the 4x13 heat matrix, and hover board texture tags (Paired, Monotone, Broadway) to see who holds the advantage.',
        'Кликайте по картам и диапазонам, проходите по каждой карте тёрна и ривера в матрице 4x13 и наводите на теги текстуры доски (Спаренная, Монотонная, Бродвей).',
        'לחץ על כל קלף או טווח לעריכה, עבור על קלפי הטרן והריבר במטריצה ורחף מעל תגיות טקסטורה.',
      ),
    tip: () =>
      loc(
        'Tip: Press Ctrl+Z / Ctrl+Shift+Z in Equity to undo or redo any board clear or card edit.',
        'Совет: Ctrl+Z / Ctrl+Shift+Z в Эквити отменяют очистку доски или выбор карты.',
        'טיפ: Ctrl+Z / Ctrl+Shift+Z מבטלים או משחזרים שינויים בלוח.',
      ),
  },
  {
    mood: 'speaking',
    route: 'training',
    chapter: () => loc('3 · Play & Drills', '3 · Игра и дриллы', '3 · משחק ותרגול'),
    title: () =>
      loc(
        'Daily Pokerdle, Duels & Friend Gauntlets',
        'Ежедневный Pokerdle, дуэли и челленджи',
        'Pokerdle יומי, דו-קרב ואתגרי חברים',
      ),
    body: () =>
      loc(
        'Warm up with Daily Pokerdle, battle Astra in a 10-hand Heads-Up Duel with EV review, climb the 5-stage Boss Rush, or share a 5-spot RLG1 Gauntlet code with friends.',
        'Разомнитесь в ежедневном Pokerdle, сыграйте дуэль на 10 рук против Астры, пройдите Boss Rush или отправьте друзьям код челленджа RLG1.',
        'התחמם עם Pokerdle יומי, שחק דו-קרב מול אסטרה או שלח לחברים קוד אתגר RLG1.',
      ),
    tip: () =>
      loc(
        'Tip: Use your mouse wheel over bet buttons to dial exact sizings smoothly.',
        'Совет: колесо мыши над кнопками ставок плавно меняет сайзинг.',
        'טיפ: גלגל העכבר מעל כפתורי ההימור מכוון גדלים במהירות.',
      ),
  },
  {
    mood: 'approving',
    route: 'strategy',
    chapter: () => loc('4 · DCFR Solver', '4 · DCFR Солвер', '4 · סולבר DCFR'),
    title: () =>
      loc(
        'Offline Rust DCFR, Node-Lock & Model Library',
        'Офлайн Rust DCFR, нод-локинг и модели',
        'סולבר Rust DCFR, נעילת צמתים ומודלים',
      ),
    body: () =>
      loc(
        'Solve custom Turn and River spots natively on your CPU in seconds, inspect the 13x13 mix matrix, lock villain leaks to compute the highest-EV counter, and manage neural flop models in Model Library.',
        'Считайте любые споты тёрна и ривера на CPU за секунды, изучайте матрицу 13x13, фиксируйте лики соперника нод-локингом и управляйте моделями в Библиотеке моделей.',
        'פתור מצבי טרן וריבר על המעבד בשניות, חקור את מטריצת 13x13, נעל טעויות יריב ונהל מודלים בספריית המודלים.',
      ),
    tip: () =>
      loc(
        'Tip: Press Space to solve the active board, or right-click any 13x13 hand cell for quick node-lock actions.',
        'Совет: нажмите Space для расчёта или правый клик по ячейке 13x13 для быстрого нод-локинга.',
        'טיפ: לחץ Space לפתרון או קליק ימני על תא במטריצה לנעילה מהירה.',
      ),
  },
  {
    mood: 'curious',
    route: 'review',
    chapter: () => loc('5 · Review & Recorder', '5 · Разбор и запись', '5 · סקירה ותיעוד'),
    title: () =>
      loc(
        'Separate decisions from runout luck',
        'Отделяйте качество решений от удачи',
        'הפרד בין החלטות טובות למזל',
      ),
    body: () =>
      loc(
        'Record live hands in seconds or import PokerStars, GGPoker, Ignition, and ClubGG histories. Review hides villain cards before showdown to prevent hindsight bias and splits actual net result into Hand EV + Runout Luck.',
        'Записывайте живые раздачи или импортируйте истории PokerStars, GGPoker, Ignition и ClubGG. Разбор скрывает карты соперника до шоудауна и делит итог на EV решений + удачу ранаута.',
        'תעד ידיים חיות או ייבא היסטוריות. הסקירה מסתירה קלפי יריב לפני שואודאון ומפרידה בין EV למזל.',
      ),
    tip: () =>
      loc(
        'Tip: Copy any hand history or spot text ("AK vs QQ on Qh7c2h") and press Ctrl+V anywhere in Riverline.',
        'Совет: скопируйте историю раздачи или спот и нажмите Ctrl+V в любом месте Riverline.',
        'טיפ: העתק היסטוריית יד או ספוט ולחץ Ctrl+V בכל מקום באפליקציה.',
      ),
  },
  {
    mood: 'approving',
    route: 'nights',
    chapter: () => loc('6 · Game Nights & LAN', '6 · Домашние игры и LAN', '6 · ערבי פוקר ו-LAN'),
    title: () =>
      loc(
        'Ledger, Blinds TV & Phone QR Companion',
        'Учёт фишек, таймер и QR для телефонов',
        'קופה, שעון בליינדים ו-QR לטלפון',
      ),
    body: () =>
      loc(
        'Track buy-ins, rebuys, and instant minimum-transfer settlements with zero rake. Turn on LAN Live Companion and let friends scan the QR code to follow the live blinds clock and stack ledger on their phones.',
        'Ведите бай-ины, ребаи и мгновенные взаиморасчёты без рейка. Включите LAN Live Companion, и друзья смогут отсканировать QR-код с телефона, чтобы видеть таймер блайндов и таблицу.',
        'עקוב אחרי קניות והתחשבנות מהירה ללא רייק. הפעל LAN Live Companion וחברים יוכלו לסרוק QR מהטלפון.',
      ),
    tip: () =>
      loc(
        'Tip: Press Ctrl+K anytime to search rooms, saved hands, or type a spot in English, Russian, or Hebrew.',
        'Совет: Ctrl+K ищет разделы, раздачи или парсит споты на русском, английском и иврите.',
        'טיפ: Ctrl+K מחפש מסכים, ידיים או מפרסר ספוטים בעברית, אנגלית ורוסית.',
      ),
  },
];

export function GuidedTour({ open, onClose }: GuidedTourProps) {
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (!open) return;
    setStepIdx(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const isRtl =
        typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
      const nextKey = isRtl ? 'ArrowLeft' : 'ArrowRight';
      const prevKey = isRtl ? 'ArrowRight' : 'ArrowLeft';
      if (e.key === 'Escape') onClose();
      else if (e.key === nextKey) {
        setStepIdx((prev) => {
          const next = Math.min(TOUR_STEPS.length - 1, prev + 1);
          const route = TOUR_STEPS[next]?.route;
          if (route) navigateTo(route);
          return next;
        });
      } else if (e.key === prevKey) {
        setStepIdx((prev) => {
          const next = Math.max(0, prev - 1);
          const route = TOUR_STEPS[next]?.route;
          if (route) navigateTo(route);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const step = TOUR_STEPS[stepIdx] ?? TOUR_STEPS[0]!;
  const isLast = stepIdx >= TOUR_STEPS.length - 1;

  const goStep = (idx: number) => {
    const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, idx));
    setStepIdx(clamped);
    const targetRoute = TOUR_STEPS[clamped]?.route;
    if (targetRoute) {
      navigateTo(targetRoute);
    }
  };

  return (
    <Portal>
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={loc('Riverline guided tour', 'Подробный тур по Riverline', 'סיור מודרך ב-Riverline')}
    >
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.eyebrow}>
            {step.chapter()}
          </span>
          <Button variant="secondary" onClick={onClose}>
            {loc('Skip tour', 'Пропустить тур', 'דלג על הסיור')}
          </Button>
        </div>

        <div className={styles.titleRow}>
          <Lamp mood={step.mood} size={44} />
          <h2 className={styles.title}>{step.title()}</h2>
        </div>

        <p className={styles.body}>{step.body()}</p>
        <p className={styles.tipBox}>{step.tip()}</p>

        <div className={styles.footer}>
          <div className={styles.dots}>
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={idx}
                type="button"
                aria-label={s.chapter()}
                className={cx(styles.dot, idx === stepIdx && styles.dotActive)}
                onClick={() => goStep(idx)}
              />
            ))}
          </div>
          <div className={styles.actions}>
            {stepIdx > 0 && (
              <Button variant="secondary" onClick={() => goStep(stepIdx - 1)}>
                {loc('Back', 'Назад', 'הקודם')}
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => {
                if (isLast) {
                  onClose();
                } else {
                  goStep(stepIdx + 1);
                }
              }}
            >
              {isLast
                ? loc('Finish & start', 'Завершить', 'סיים והתחל')
                : loc('Next chapter', 'Дальше', 'השלב הבא')}
            </Button>
          </div>
        </div>
      </div>
    </div>
    </Portal>
  );
}
