import { shortcutsSignal } from '../../domain/appearance';
import { navigateTo, type RouteId } from '../../domain/shellState';
import { loc } from '../../i18n';
import type { LampMood } from '../kit/lamp/Lamp';
import type { TourDefinition } from '../kit/tour/GuidedTour';

interface TourBeat {
  readonly targets: readonly string[];
  readonly mood: LampMood;
  readonly title: () => string;
  readonly say: () => string;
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

/** The first-run walkthrough: one chapter per room, pointing at real controls. */
export const WELCOME_TOUR: TourDefinition = {
  id: 'welcome',
  finishLabel: () => loc('Start studying', 'Начать', 'מתחילים'),
  steps: CHAPTERS.flatMap((chapter) =>
    chapter.beats.map((beat) => ({
      ...beat,
      section: chapter.name,
      enter: chapter.route ? () => navigateTo(chapter.route!) : undefined,
    })),
  ),
};
