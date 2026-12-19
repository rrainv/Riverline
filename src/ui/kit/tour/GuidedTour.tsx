import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { shortcutsSignal } from '../../../domain/appearance';
import { navigateTo, type RouteId } from '../../../domain/shellState';
import { loc } from '../../../i18n';
import { renderColorizedCards } from '../../../i18n/PokerNotation';
import { Button } from '../button/Button';
import { Lamp, type LampMood } from '../lamp/Lamp';
import { Portal } from '../overlay/Portal';
import { cx, motionIsInstant, readDurationMs } from '../state';
import styles from './GuidedTour.module.css';

export interface GuidedTourProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * One thing the Lamp points at and talks about. A beat names `data-tour`
 * anchors on real interface elements, in order of preference; when none is on
 * screen the card sits centred and the Lamp still speaks.
 */
interface TourBeat {
  readonly targets: readonly string[];
  readonly mood: LampMood;
  readonly title: () => string;
  /** What the Lamp says, typed out word by word. */
  readonly say: () => string;
  /** Optional nudge to try the highlighted control right now. */
  readonly tryIt?: () => string;
}

interface TourChapter {
  readonly route?: RouteId;
  readonly name: () => string;
  readonly beats: readonly TourBeat[];
}

const paletteKey = () => shortcutsSignal.value.palette;

const CHAPTERS: readonly TourChapter[] = [
  {
    route: 'home',
    name: () => loc('Welcome', 'Добро пожаловать', 'ברוכים הבאים'),
    beats: [
      {
        targets: [],
        mood: 'celebrating',
        title: () => loc('Hello, I am the Lamp', 'Привет, я Лампа', 'שלום, אני המנורה'),
        say: () =>
          loc(
            'I am your study coach. In the next few minutes I will walk you through every room, point at the controls that matter, and tell you what each one is for. You can click any highlighted control to try it while I talk.',
            'Я ваш тренер. За несколько минут я проведу вас по всем разделам, покажу важные элементы и объясню, зачем каждый нужен. Подсвеченный элемент можно нажать прямо во время тура.',
            'אני המאמן שלך. בדקות הקרובות אעביר אותך בכל החדרים, אצביע על הפקדים החשובים ואסביר למה כל אחד משמש. אפשר ללחוץ על כל פקד מודגש ולנסות אותו בזמן שאני מדברת.',
          ),
      },
      {
        targets: [],
        mood: 'speaking',
        title: () => loc('How I talk about numbers', 'Как я говорю о числах', 'איך אני מדברת על מספרים'),
        say: () =>
          loc(
            'I keep facts, guesses and your own plan apart. A calculated number is Exact. A rule of thumb is Estimated. If I do not know something, I say Unavailable instead of pretending.',
            'Я разделяю факты, оценки и ваш собственный план. Посчитанное число помечено как Точно. Эмпирическое правило помечено как Оценка. Если я чего-то не знаю, я так и пишу: Недоступно.',
            'אני מפרידה בין עובדות, הערכות והתוכנית שלך. מספר מחושב מסומן כמדויק. כלל אצבע מסומן כמוערך. אם אני לא יודעת משהו, אני כותבת לא זמין במקום להעמיד פנים.',
          ),
      },
    ],
  },
  {
    route: 'home',
    name: () => loc('Home desk', 'Главная', 'שולחן הבית'),
    beats: [
      {
        targets: ['home-hero'],
        mood: 'approving',
        title: () => loc('Your study desk', 'Ваш рабочий стол', 'שולחן הלימוד שלך'),
        say: () =>
          loc(
            'This is where every evening starts. I leave a short note here about what is worth studying next, based only on hands you have actually recorded.',
            'Здесь начинается каждый вечер. Я оставляю короткую заметку о том, что стоит изучить дальше, только на основе реально записанных раздач.',
            'כאן מתחיל כל ערב. אני משאירה כאן הערה קצרה על מה כדאי ללמוד עכשיו, רק לפי ידיים שבאמת הקלטת.',
          ),
      },
      {
        targets: ['home-felt'],
        mood: 'curious',
        title: () => loc('Deal a hand from the felt', 'Раздача прямо со стола', 'חלוקה ישר מהשולחן'),
        say: () =>
          loc(
            'The little table is a door. Click it and you sit down for a live hand against the solver bot. No setup, no logged hands needed.',
            'Этот маленький стол как дверь. Нажмите, и вы сядете за живую раздачу против бота-солвера. Без настройки и без записанных раздач.',
            'השולחן הקטן הוא דלת. לחיצה מושיבה אותך ליד יד חיה מול בוט הסולבר. בלי הגדרות ובלי ידיים מוקלטות.',
          ),
        tryIt: () => loc('Hover it to see the cards fidget.', 'Наведите курсор, и карты оживут.', 'רחפו מעליו כדי לראות את הקלפים זזים.'),
      },
      {
        targets: ['home-warmup'],
        mood: 'speaking',
        title: () => loc('A quick warm-up spot', 'Быстрая разминка', 'ספוט חימום קצר'),
        say: () =>
          loc(
            'One small decision to wake your brain up. Pick an answer and I explain the price and the reasoning behind it.',
            'Одно небольшое решение, чтобы размяться. Выберите ответ, и я объясню цену и логику.',
            'החלטה קטנה אחת כדי להתחמם. בחרו תשובה ואסביר את המחיר ואת ההיגיון.',
          ),
        tryIt: () => loc('Go on, pick one.', 'Попробуйте выбрать.', 'קדימה, בחרו אחת.'),
      },
    ],
  },
  {
    route: 'home',
    name: () => loc('Getting around', 'Навигация', 'ניווט'),
    beats: [
      {
        targets: ['search'],
        mood: 'speaking',
        title: () => loc('Jump anywhere', 'Переход куда угодно', 'קפיצה לכל מקום'),
        say: () =>
          loc(
            `Search opens a jump palette. Type a room, a saved hand, or a spot like "AK vs QQ on Q♥7♣2♥". The shortcut is ${paletteKey()}.`,
            `Поиск открывает палитру перехода. Введите раздел, сохранённую раздачу или спот вроде "AK vs QQ on Q♥7♣2♥". Сочетание клавиш: ${paletteKey()}.`,
            `החיפוש פותח לוח קפיצה. הקלידו חדר, יד שמורה או ספוט כמו "AK vs QQ on Q♥7♣2♥". הקיצור הוא ${paletteKey()}.`,
          ),
      },
      {
        targets: ['dock', 'rail'],
        mood: 'curious',
        title: () => loc('Six rooms', 'Шесть разделов', 'שישה חדרים'),
        say: () =>
          loc(
            'Home, Play, Solver, Review, Nights and Learn. Number keys 1 to 6 jump straight to each room, and ? shows every shortcut on the current screen.',
            'Главная, Игра, Солвер, Разбор, Вечера и Обучение. Клавиши 1-6 сразу открывают каждый раздел, а ? показывает все сочетания на текущем экране.',
            'בית, משחק, סולבר, סקירה, ערבים ולימוד. מקשי 1 עד 6 קופצים ישר לכל חדר, ו-? מציג את כל הקיצורים במסך.',
          ),
      },
      {
        targets: ['account'],
        mood: 'approving',
        title: () => loc('Your corner', 'Ваш уголок', 'הפינה שלך'),
        say: () =>
          loc(
            'Settings, your backup, and this walkthrough live here. Everything stays on this device.',
            'Здесь настройки, резервная копия и этот тур. Всё хранится только на этом устройстве.',
            'כאן נמצאים ההגדרות, הגיבוי והסיור הזה. הכול נשאר במכשיר הזה.',
          ),
      },
    ],
  },
  {
    route: 'training',
    name: () => loc('Play', 'Игра', 'משחק'),
    beats: [
      {
        targets: ['play-lobby', 'panel'],
        mood: 'speaking',
        title: () => loc('Play and drill', 'Игра и тренировки', 'משחק ותרגול'),
        say: () =>
          loc(
            'Sit at the solver table, play a short heads-up duel against Astra, or run quick drills. Practice hands stay apart from your real played hands, so drills never bend your statistics.',
            'Садитесь за стол с солвером, сыграйте короткую дуэль с Astra или пройдите быстрые дриллы. Тренировочные раздачи хранятся отдельно от реальных, поэтому не искажают статистику.',
            'שבו ליד שולחן הסולבר, שחקו דו-קרב קצר מול Astra או הריצו תרגולים מהירים. ידי תרגול נשמרות בנפרד מהידיים האמיתיות, כך שהן לא מעוותות את הסטטיסטיקה.',
          ),
      },
      {
        targets: ['subnav'],
        mood: 'curious',
        title: () => loc('Modes in every room', 'Режимы в каждом разделе', 'מצבים בכל חדר'),
        say: () =>
          loc(
            'Each room keeps its modes in this strip. Switching modes never loses what you were doing.',
            'Режимы каждого раздела находятся в этой полосе. Переключение не теряет вашу работу.',
            'כל חדר שומר את המצבים שלו בפס הזה. מעבר בין מצבים לא מאבד את מה שעשיתם.',
          ),
      },
    ],
  },
  {
    route: 'strategy',
    name: () => loc('Solver', 'Солвер', 'סולבר'),
    beats: [
      {
        targets: ['subnav', 'panel'],
        mood: 'speaking',
        title: () => loc('The strategy room', 'Раздел стратегии', 'חדר האסטרטגיה'),
        say: () =>
          loc(
            'Preflop charts, push or fold tables, and the Postflop Lab, a solver that runs on your own computer. Nothing is sent anywhere.',
            'Префлоп-чарты, таблицы пуш-фолд и Postflop Lab, солвер, который работает на вашем компьютере. Ничего никуда не отправляется.',
            'טבלאות פרפלופ, טבלאות פוש או פולד ו-Postflop Lab, סולבר שרץ על המחשב שלכם. שום דבר לא נשלח לשום מקום.',
          ),
      },
      {
        targets: ['solver-templates'],
        mood: 'curious',
        title: () => loc('Start from a template', 'Начните с шаблона', 'התחילו מתבנית'),
        say: () =>
          loc(
            'Each template loads a board, both ranges and a pot. Board cards in my notes follow your deck colours, so K♠ Q♦ 7♣ 2♥ read at a glance.',
            'Каждый шаблон загружает борд, оба диапазона и банк. Карты в моих заметках следуют цветам колоды: K♠ Q♦ 7♣ 2♥ читаются с одного взгляда.',
            'כל תבנית טוענת לוח, את שני הטווחים וקופה. הקלפים בהערות שלי צבועים לפי צבעי החפיסה, כך ש-K♠ Q♦ 7♣ 2♥ נקראים במבט.',
          ),
        tryIt: () => loc('Click a template now.', 'Нажмите шаблон.', 'לחצו על תבנית.'),
      },
      {
        targets: ['solver-solve'],
        mood: 'thinking',
        title: () => loc('Solve', 'Расчёт', 'פתרון'),
        say: () =>
          loc(
            'Press Solve or Space. When it finishes, click any hand in the 13 by 13 grid and I explain why it bets or checks.',
            'Нажмите Рассчитать или Space. Когда расчёт закончится, нажмите любую руку в сетке 13 на 13, и я объясню, почему она ставит или чекает.',
            'לחצו פתרון או Space. כשזה מסתיים, לחצו על כל יד ברשת 13 על 13 ואסביר למה היא מהמרת או עושה צ׳ק.',
          ),
      },
      {
        targets: ['teacher'],
        mood: 'speaking',
        title: () => loc('My notes on every screen', 'Мои заметки на каждом экране', 'ההערות שלי בכל מסך'),
        say: () =>
          loc(
            'This strip is me. I say what the screen is for and what to try next. Press Why? for the reasoning, or close me when you want quiet.',
            'Эта полоса и есть я. Я подсказываю, для чего экран и что попробовать дальше. Нажмите «Почему?», чтобы увидеть логику, или закройте меня, когда нужна тишина.',
            'הפס הזה הוא אני. אני אומרת למה המסך משמש ומה לנסות אחר כך. לחצו למה? כדי לראות את ההיגיון, או סגרו אותי כשרוצים שקט.',
          ),
      },
      {
        targets: ['tier'],
        mood: 'stern',
        title: () => loc('One honest badge per panel', 'Один честный значок на панель', 'תג כן אחד לכל פאנל'),
        say: () =>
          loc(
            'The badge says how sure a panel is: Exact, Verified, Estimated or Unavailable. A solver answer only holds inside its bet menu, and the badge says so.',
            'Значок показывает, насколько надёжна панель: Точно, Проверено, Оценка или Недоступно. Ответ солвера верен только в рамках его меню ставок, и значок это указывает.',
            'התג אומר כמה הפאנל בטוח: מדויק, מאומת, מוערך או לא זמין. תשובת סולבר תקפה רק בתוך תפריט ההימורים שלה, והתג אומר את זה.',
          ),
      },
    ],
  },
  {
    route: 'equity',
    name: () => loc('Equity', 'Эквити', 'אקוויטי'),
    beats: [
      {
        targets: ['panel'],
        mood: 'curious',
        title: () => loc('Exact equity', 'Точное эквити', 'אקוויטי מדויק'),
        say: () =>
          loc(
            'Put in hands or ranges and a board. Each player is one row with an exact share of the pot, and the runout map shows how every turn and river card moves it. Equity is a share of the pot, not profit.',
            'Введите руки или диапазоны и борд. Каждый игрок занимает одну строку с точной долей банка, а карта ранаутов показывает, как её меняет каждая карта тёрна и ривера. Эквити это доля банка, а не прибыль.',
            'הזינו ידיים או טווחים ולוח. כל שחקן הוא שורה אחת עם חלק מדויק בקופה, ומפת הראנאאוטים מראה איך כל קלף טרן וריבר משנה אותו. אקוויטי הוא חלק בקופה, לא רווח.',
          ),
      },
    ],
  },
  {
    route: 'review',
    name: () => loc('Review', 'Разбор', 'סקירה'),
    beats: [
      {
        targets: ['review-table', 'panel'],
        mood: 'speaking',
        title: () => loc('Decisions apart from luck', 'Решения отдельно от удачи', 'החלטות בנפרד ממזל'),
        say: () =>
          loc(
            'Step through a hand you played. Your opponent stays face down until showdown, just like at the table, so you judge each decision with what you knew then.',
            'Пройдите по сыгранной раздаче. Карты соперника закрыты до шоудауна, как за столом, поэтому каждое решение оценивается по тому, что вы знали тогда.',
            'עברו צעד אחר צעד על יד ששיחקתם. קלפי היריב נשארים הפוכים עד השואודאון, כמו בשולחן, כך שכל החלטה נשפטת לפי מה שידעתם אז.',
          ),
        tryIt: () => loc('Left and right arrows step through it.', 'Стрелки влево и вправо переключают шаги.', 'החצים ימינה ושמאלה עוברים בין הצעדים.'),
      },
    ],
  },
  {
    route: 'nights',
    name: () => loc('Nights', 'Вечера', 'ערבים'),
    beats: [
      {
        targets: ['panel'],
        mood: 'approving',
        title: () => loc('Home games', 'Домашние игры', 'משחקי בית'),
        say: () =>
          loc(
            'Run a home game here: buy-ins, a blinds clock, a dealer tablet view, and a settlement with the fewest transfers at the end of the night.',
            'Проводите домашнюю игру: бай-ины, часы блайндов, режим дилера и расчёт с наименьшим числом переводов в конце вечера.',
            'נהלו כאן משחק בית: כניסות, שעון בליינדים, תצוגת טאבלט לדילר והתחשבנות עם כמה שפחות העברות בסוף הערב.',
          ),
      },
    ],
  },
  {
    route: 'settings',
    name: () => loc('Make it yours', 'Под себя', 'התאמה אישית'),
    beats: [
      {
        targets: ['settings-deck', 'panel'],
        mood: 'curious',
        title: () => loc('Deck colours', 'Цвета колоды', 'צבעי חפיסה'),
        say: () =>
          loc(
            'Choose a 2-colour or 4-colour deck. Cards on the table and card text in every sentence follow it: A♠ K♥ Q♦ J♣.',
            'Выберите 2- или 4-цветную колоду. Карты на столе и карты в тексте следуют этой настройке: A♠ K♥ Q♦ J♣.',
            'בחרו חפיסה של 2 או 4 צבעים. הקלפים על השולחן והקלפים בטקסט עוקבים אחריה: A♠ K♥ Q♦ J♣.',
          ),
        tryIt: () => loc('Flip it and watch the cards above change.', 'Переключите и посмотрите на карты выше.', 'החליפו וראו את הקלפים למעלה משתנים.'),
      },
    ],
  },
  {
    route: 'home',
    name: () => loc('Ready', 'Готово', 'מוכנים'),
    beats: [
      {
        targets: [],
        mood: 'celebrating',
        title: () => loc('That is the whole desk', 'Вот и весь стол', 'זה כל השולחן'),
        say: () =>
          loc(
            'Start by dealing one hand from the felt, or record a hand you played tonight. You can replay this walkthrough any time from the account menu or Settings.',
            'Начните с одной раздачи со стола или запишите раздачу, сыгранную сегодня. Этот тур можно повторить в любое время из меню аккаунта или в Настройках.',
            'התחילו בחלוקת יד אחת מהשולחן, או הקליטו יד ששיחקתם הערב. אפשר להפעיל את הסיור שוב בכל זמן מתפריט החשבון או מההגדרות.',
          ),
      },
    ],
  },
];

interface FlatBeat {
  readonly chapterIdx: number;
  readonly beatIdx: number;
  readonly chapter: TourChapter;
  readonly beat: TourBeat;
}

const FLAT: readonly FlatBeat[] = CHAPTERS.flatMap((chapter, chapterIdx) =>
  chapter.beats.map((beat, beatIdx) => ({ chapterIdx, beatIdx, chapter, beat })),
);

const FIRST_BEAT_OF_CHAPTER: readonly number[] = CHAPTERS.map((_, ci) =>
  FLAT.findIndex((f) => f.chapterIdx === ci),
);

const SPOT_PAD = 8;
const EDGE = 6;
/** Frames to keep looking for a target that a room renders a little later. */
const FIND_FRAMES = 60;

function isShown(el: Element): boolean {
  if (el.closest('[aria-hidden="true"]')) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0;
}

function findTarget(names: readonly string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const name of names) {
    const all = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`));
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.width >= 16 && r.height >= 16 && isShown(el)) return el;
    }
  }
  return null;
}

function rectOf(el: HTMLElement): Rect {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const r = el.getBoundingClientRect();
  const left = Math.max(EDGE, Math.round(r.left - SPOT_PAD));
  const top = Math.max(EDGE, Math.round(r.top - SPOT_PAD));
  const right = Math.min(vw - EDGE, Math.round(r.right + SPOT_PAD));
  const bottom = Math.min(vh - EDGE, Math.round(r.bottom + SPOT_PAD));
  return { left, top, width: Math.max(16, right - left), height: Math.max(16, bottom - top) };
}

function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (!a || !b) return a === b;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

/** Docks the card beside the target: below, above, inline-end, inline-start, then a corner. */
function placeCard(target: Rect | null, cardW: number, cardH: number): { left: number; top: number } | null {
  if (!target) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 16;
  const gap = 18;
  const below = vh - margin - (target.top + target.height + gap);
  const above = target.top - gap - margin;
  const right = vw - margin - (target.left + target.width + gap);
  const leftSpace = target.left - gap - margin;
  let left: number;
  let top: number;
  if (below >= cardH) {
    top = target.top + target.height + gap;
    left = target.left + target.width / 2 - cardW / 2;
  } else if (above >= cardH) {
    top = target.top - gap - cardH;
    left = target.left + target.width / 2 - cardW / 2;
  } else if (right >= cardW) {
    left = target.left + target.width + gap;
    top = target.top + target.height / 2 - cardH / 2;
  } else if (leftSpace >= cardW) {
    left = target.left - gap - cardW;
    top = target.top + target.height / 2 - cardH / 2;
  } else {
    left = vw - cardW - margin * 2;
    top = vh - cardH - margin * 2;
  }
  left = Math.max(margin, Math.min(left, vw - cardW - margin));
  top = Math.max(margin, Math.min(top, vh - cardH - margin));
  return { left: Math.round(left), top: Math.round(top) };
}

/** Evenodd path: the whole screen minus a rounded hole, so clicks pass through the hole. */
function scrimPath(vw: number, vh: number, hole: Rect | null, radius: number): string {
  const outer = `M0 0H${vw}V${vh}H0Z`;
  if (!hole) return outer;
  const { left: x, top: y, width: w, height: h } = hole;
  const r = Math.min(radius, w / 2, h / 2);
  return (
    `${outer}M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}` +
    `V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}` +
    `A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
  );
}

/** Reveals the Lamp's line word by word; instant under reduced motion. */
function useTypedText(text: string, key: number): { shown: string; done: boolean; finish: () => void } {
  const [count, setCount] = useState(0);
  const words = text.split(' ');
  useEffect(() => {
    if (motionIsInstant()) {
      setCount(words.length);
      return;
    }
    setCount(0);
    const perWord = Math.max(16, readDurationMs('--dur-1') / 4);
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      setCount(n);
      if (n >= words.length) window.clearInterval(id);
    }, perWord);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, key]);
  const done = count >= words.length;
  return {
    shown: done ? text : words.slice(0, count).join(' '),
    done,
    finish: () => setCount(words.length),
  };
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

export function GuidedTour({ open, onClose }: GuidedTourProps) {
  const [idx, setIdx] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardPos, setCardPos] = useState<{ left: number; top: number } | null>(null);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (open) setIdx(0);
  }, [open]);

  const flat = FLAT[idx] ?? FLAT[0]!;
  const { chapter, beat } = flat;
  const isLast = idx === FLAT.length - 1;
  const typed = useTypedText(open ? beat.say() : '', idx);

  useEffect(() => {
    if (open && chapter.route) navigateTo(chapter.route);
  }, [open, chapter.route]);

  // Find the target (rooms render a few frames after navigation), bring it into
  // view, then follow it through scroll and resize.
  useLayoutEffect(() => {
    if (!open) {
      setRect(null);
      setCardPos(null);
      return;
    }
    let frame = 0;
    let raf = 0;
    let el: HTMLElement | null = null;
    let scrolled = false;
    setRect(null);

    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const next = el && el.isConnected ? rectOf(el) : null;
      setRect((prev) => (sameRect(prev, next) ? prev : next));
      const cw = cardRef.current?.offsetWidth ?? 420;
      const ch = cardRef.current?.offsetHeight ?? 280;
      setCardPos(placeCard(next, cw, ch));
    };

    const seek = () => {
      el = beat.targets.length > 0 ? findTarget(beat.targets) : null;
      if (el && !scrolled) {
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > window.innerHeight) {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
        scrolled = true;
      }
      measure();
      frame += 1;
      if (!el && beat.targets.length > 0 && frame < FIND_FRAMES) {
        raf = requestAnimationFrame(seek);
      }
    };
    raf = requestAnimationFrame(seek);

    const onMove = () => measure();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, idx, beat]);

  // Re-place the card once the typed text has grown it.
  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    setCardPos(placeCard(rect, cardRef.current.offsetWidth, cardRef.current.offsetHeight));
  }, [open, rect, typed.done]);

  const next = () => {
    if (!typed.done) {
      typed.finish();
      return;
    }
    if (isLast) onClose();
    else setIdx((i) => i + 1);
  };
  const back = () => setIdx((i) => Math.max(0, i - 1));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (isTypingTarget(e.target)) return;
      const rtl = document.documentElement.dir === 'rtl';
      if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
        e.preventDefault();
        next();
      } else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open) return null;

  const radius = 12;
  const tryIt = beat.tryIt?.();

  return (
    <Portal>
      <div className={styles.layer} role="dialog" aria-modal="false" aria-labelledby={titleId}>
        <svg className={styles.scrimSvg} aria-hidden="true">
          <path
            key={`scrim-${idx}`}
            className={styles.scrimFill}
            fill-rule="evenodd"
            d={scrimPath(viewport.w, viewport.h, rect, radius)}
          />
        </svg>

        {rect && (
          <div
            key={`ring-${idx}`}
            className={styles.ring}
            aria-hidden="true"
            style={{
              left: `${rect.left}px`,
              top: `${rect.top}px`,
              inlineSize: `${rect.width}px`,
              blockSize: `${rect.height}px`,
            }}
          >
            <span className={styles.ringGlow} />
          </div>
        )}

        <div
          ref={cardRef}
          key={`card-${idx}`}
          className={cx(styles.card, !cardPos && styles.cardCentered)}
          style={cardPos ? { left: `${cardPos.left}px`, top: `${cardPos.top}px` } : undefined}
        >
          <div className={styles.header}>
            <div className={styles.stepMeta}>
              <span className={styles.eyebrow}>{chapter.name()}</span>
              {chapter.beats.length > 1 && (
                <bdi dir="ltr" className={styles.beatCount}>{`${flat.beatIdx + 1} / ${chapter.beats.length}`}</bdi>
              )}
            </div>
            <Button variant="secondary" onClick={onClose}>
              {loc('Skip tour', 'Пропустить', 'דלג על הסיור')}
            </Button>
          </div>

          <div className={styles.speaker}>
            <span className={cx(styles.lampWrap, !typed.done && styles.lampTalking)} aria-hidden="true">
              <Lamp size={44} mood={typed.done ? beat.mood : 'speaking'} decorative />
            </span>
            <div className={styles.bubble}>
              <h2 id={titleId} className={styles.title}>
                {beat.title()}
              </h2>
              <p className={styles.say} aria-live="polite">
                {renderColorizedCards(typed.shown)}
                {!typed.done && <span className={styles.caret} aria-hidden="true" />}
              </p>
            </div>
          </div>

          {tryIt && typed.done && <p className={styles.tryIt}>{tryIt}</p>}

          <div className={styles.footer}>
            <div className={styles.chapters} role="group" aria-label={loc('Walkthrough chapters', 'Главы тура', 'פרקי הסיור')}>
              {CHAPTERS.map((c, ci) => (
                <button
                  key={ci}
                  type="button"
                  aria-current={ci === flat.chapterIdx ? 'step' : undefined}
                  aria-label={c.name()}
                  title={c.name()}
                  className={styles.chapterBtn}
                  onClick={() => setIdx(FIRST_BEAT_OF_CHAPTER[ci] ?? 0)}
                >
                  <span
                    className={cx(
                      styles.chapterDot,
                      ci < flat.chapterIdx && styles.chapterDotDone,
                      ci === flat.chapterIdx && styles.chapterDotActive,
                    )}
                  />
                </button>
              ))}
            </div>
            <div className={styles.actions}>
              {idx > 0 && (
                <Button variant="secondary" onClick={back}>
                  {loc('Back', 'Назад', 'הקודם')}
                </Button>
              )}
              <Button variant="primary" onClick={next}>
                {!typed.done
                  ? loc('Show all', 'Показать всё', 'הצג הכול')
                  : isLast
                    ? loc('Start studying', 'Начать', 'מתחילים')
                    : loc('Next', 'Далее', 'הבא')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}
