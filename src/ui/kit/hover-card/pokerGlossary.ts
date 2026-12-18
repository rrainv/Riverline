import { loc } from '../../../i18n';

export type PokerTermId =
  | 'spr'
  | 'pot_odds'
  | 'ev'
  | 'equity'
  | 'clean_outs'
  | 'runout_volatility'
  | 'dcfr'
  | 'mdf'
  | 'icm'
  | 'nut_advantage'
  | 'blockers'
  | 'decisions_vs_luck';

export interface GlossaryTab {
  readonly id: 'meaning' | 'math' | 'table';
  readonly label: () => string;
  readonly body: () => string;
}

export interface PokerTermEntry {
  readonly title: () => string;
  readonly tabs: readonly GlossaryTab[];
}

const TAB_MEANING = () => loc('Meaning', 'Суть', 'משמעות');
const TAB_MATH = () => loc('Math & confidence', 'Математика', 'מתמטיקה ודיוק');
const TAB_TABLE = () => loc('At the table', 'За столом', 'בשולחן');

export const POKER_GLOSSARY: Readonly<Record<PokerTermId, PokerTermEntry>> = {
  spr: {
    title: () => loc('SPR (Stack-to-Pot Ratio)', 'SPR (Стек к банку)', 'SPR (יחס ערימה לקופה)'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Effective remaining stack divided by the current pot. Tells you how much room is left to maneuver postflop.',
            'Эффективный стек, делённый на текущий банк. Показывает, сколько глубины осталось на постфлопе.',
            'הערימה האפקטיבית חלקי הקופה הנוכחית. מראה כמה עומק נשאר לשחק אחרי הפלופ.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Exact ratio: effectiveStack / pot. Only meaningful from the Flop onward once the pot is established.',
            'Точное отношение: effectiveStack / pot. Имеет смысл начиная с флопа.',
            'יחס מדויק: ערימה אפקטיבית חלקי קופה. רלוונטי החל מהפלופ.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'SPR < 3: top pair is often willing to stack off. SPR > 10: implied odds and sets/nut draws dominate.',
            'SPR < 3: топ-пара часто готова играть на стек. SPR > 10: решают имплайд-оддсы, сеты и натсовые дро.',
            'SPR < 3: זוג עליון לרוב מוכן לשחק על כל הערימה. SPR > 10: סטים ודרוז חזקים שולטים.',
          ),
      },
    ],
  },
  pot_odds: {
    title: () => loc('Pot Odds (Required Equity)', 'Шансы банка (порог эквити)', 'יחס קופה (אקוויטי נדרש)'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'The minimum share of the pot you need to win so that calling breaks even against a bet.',
            'Минимальная доля банка, которую нужно выигрывать, чтобы колл был безубыточным.',
            'אחוז הזכייה המינימלי הדרוש כדי שהשוואה תהיה מאוזנת מול הימור.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Exact formula: call / (pot + call). Facing a half-pot bet needs 25%; facing a pot bet needs 33.3%.',
            'Точная формула: call / (pot + call). Против полбанка нужно 25%, против банка 33.3%.',
            'נוסחה מדויקת: השוואה חלקי (קופה + השוואה). מול חצי קופה נדרש 25%, מול קופה מלאה 33.3%.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Pot odds ignore future betting. With cards to come, implied odds can let you call slightly below raw odds, while reverse implied odds demand more.',
            'Шансы банка не учитывают будущие улицы: имплайд-оддсы позволяют коллировать чуть шире, а обратные имплайд-оддсы требуют запаса.',
            'יחס הקופה לא כולל הימורים עתידיים. עם קלפים נוספים, אימפלייד אודס יכולים להצדיק השוואה קרובה.',
          ),
      },
    ],
  },
  ev: {
    title: () => loc('EV (Expected Value)', 'EV (Математическое ожидание)', 'EV (תוחלת רווח)'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Average profit or loss in big blinds if you played this exact spot thousands of times.',
            'Средняя прибыль или потеря в больших блайндах на длинной дистанции.',
            'הרווח או ההפסד הממוצע בבליינדים גדולים בטווח הארוך.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Measured in BB. Folding is always 0.00 bb from the decision point (past chips already belong to the pot).',
            'Измеряется в BB. Фолд всегда равен 0.00 bb с момента решения (уже вложенные фишки принадлежат банку).',
            'נמדד ב-BB. קיפול תמיד שווה 0.00 bb מנקודת ההחלטה (הז׳יטונים שכבר בקופה אינם שלך).',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'EV differences under 0.15 bb are close spots where mixed strategies or villain reads matter most.',
            'Разница EV менее 0.15 bb считается близким спотом, где важны миксы и ридсы на оппонента.',
            'פער EV מתחת ל-0.15 bb הוא מצב צמוד שבו מיקסים וקריאות יריב מכריעים.',
          ),
      },
    ],
  },
  equity: {
    title: () => loc('Equity is not EV', 'Эквити: это не EV', 'אקוויטי אינו EV'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Equity is your raw chance to win if both hands are checked down to showdown with no more betting.',
            'Эквити: ваш шанс выиграть, если до шоудауна больше не будет ставок.',
            'אקוויטי הוא הסיכוי הגולמי לנצח אם שני השחקנים יגיעו לשואודאון ללא הימורים נוספים.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Exact enumeration over all remaining runouts (or 50k+ deterministic trials preflop).',
            'Точный перебор всех оставшихся ранаутов (или детерминированный расчёт на префлопе).',
            'ספירה מדויקת של כל הרצות הקלפים האפשריות (או סימולציה דטרמיניסטית בפריפלופ).',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Position, nut advantage, and fold equity let you realize more (or less) than your raw equity.',
            'Позиция, натсовое преимущество и фолд-эквити позволяют реализовывать больше или меньше сырого эквити.',
            'מיקום, יתרון נאטס ופולד-אקוויטי קובעים כמה מהאקוויטי הגולמי באמת תממש.',
          ),
      },
    ],
  },
  clean_outs: {
    title: () => loc('Clean Outs', 'Чистые ауты', 'אאוטים נקיים'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Remaining cards that improve your hand into a clear winner without completing an obvious stronger draw for villain.',
            'Оставшиеся карты, которые выводят вас вперёд и не закрывают более сильную руку оппоненту.',
            'קלפים שנותרו בחפיסה ומשפרים את היד שלך למנצחת מבלי להשלים יד חזקה יותר ליריב.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'The percentage shown assumes every out wins cleanly. True equity can be lower if villain can redraw on the river.',
            'Показанный процент предполагает чистую победу каждого аута. Реальное эквити может быть ниже из-за редро оппонента.',
            'האחוז מניח שכל אאוט מנצח נקי. האקוויטי האמיתי יכול להיות נמוך יותר אם ליריב יש שיפור חוזר.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Watch for dirty outs that pair the board or complete a flush for your opponent.',
            'Следите за «грязными» аутами, которые спаривают доску или закрывают флеш оппоненту.',
            'שים לב לאאוטים מלוכלכים שיוצרים זוג על הלוח או משלימים פלאש ליריב.',
          ),
      },
    ],
  },
  runout_volatility: {
    title: () => loc('Runout Volatility & Favorability', 'Волатильность ранаутов', 'תנודתיות קלפים עתידיים'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Shows how dramatically the next card changes your equity: Upgrades (+5%+), Bricks (within ±5%), and Danger cards (−5%+).',
            'Показывает, насколько сильно следующая карта меняет эквити: усиления (+5%+), бланки (±5%) и опасные карты (−5%+).',
            'מראה עד כמה הקלף הבא משנה את האקוויטי: שדרוגים (+5%+), בריקים (±5%) וקלפים מסוכנים (−5%+).',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Every bar in the curve is one exact next card sorted from worst to best. Green bars mean ≥ 50% equity; coral bars mean < 50%.',
            'Каждый столбец на графике: одна точная следующая карта от худшей к лучшей. Зелёные ≥ 50% эквити, коралл < 50%.',
            'כל עמודה בגרף היא קלף הבא מדויק מהגרוע לטוב. ירוק = ≥ 50% אקוויטי, קורל = < 50%.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'High volatility (many danger cards) favors betting larger now for protection and denying villain’s equity.',
            'Высокая волатильность (много опасных карт) часто поощряет более крупную ставку для защиты эквити.',
            'תנודתיות גבוהה (הרבה קלפים מסוכנים) מעודדת הימור גדול יותר להגנה ומניעת אקוויטי.',
          ),
      },
    ],
  },
  dcfr: {
    title: () => loc('DCFR & Exploitability', 'DCFR и эксплойтабельность', 'DCFR וניצול'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Discounted Counterfactual Regret Minimization iteratively computes a balanced Nash strategy inside the chosen bet tree.',
            'DCFR итеративно находит сбалансированную стратегию Нэша внутри заданного дерева ставок.',
            'אלגוריתם DCFR מחשב באיטרציות אסטרטגיית שיווי משקל מאוזנת בתוך עץ ההימורים הנבחר.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Exploitability (% pot) is the maximum EV an omniscient counter-strategy could gain. Under 0.5% pot is near-exact.',
            'Эксплойтабельность (% банка): максимум EV, который идеальный контр-игрок может выиграть. Ниже 0.5%: почти точно.',
            'אחוז הניצול מהקופה הוא המקסימום שיריב מושלם יכול להרוויח מול הפתרון. מתחת ל-0.5% נחשב כמעט מדויק.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Use Node Lock to freeze how a real opponent deviates, then re-solve to see the exact counter-exploit.',
            'Используйте нод-локинг, чтобы зафиксировать лик реального оппонента и пересчитать максимальный эксплойт.',
            'השתמש בנעילת צומת כדי לקבע טעות של יריב אמיתי ולחשב מחדש את האקספלויט המדויק.',
          ),
      },
    ],
  },
  mdf: {
    title: () => loc('MDF (Minimum Defense Frequency)', 'MDF (Минимальная защита)', 'MDF (תדירות הגנה מינימלית)'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'The share of your range that must continue (call or raise) so villain cannot profitably bluff any two cards.',
            'Доля диапазона, с которой нужно продолжать, чтобы блефы оппонента не давали автоприбыль.',
            'אחוז הטווח שחייב להמשיך כדי שהיריב לא יוכל לבלף ברווחיות עם כל שני קלפים.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Exact formula: Pot / (Pot + Bet). Multiway, defense burden is shared across all players left to act.',
            'Точная формула: Банк / (Банк + Ставка). В мультивее нагрузка защиты делится между всеми игроками.',
            'נוסחה מדויקת: קופה חלקי (קופה + הימור). במולטי-וויי נטל ההגנה מתחלק בין כל השחקנים.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'MDF is a baseline, not a law. Against under-bluffing players or when you have a range disadvantage, folding more than MDF is right.',
            'MDF это ориентир, а не закон. Против тайтовых игроков, которые мало блефуют, оверфолд часто плюсовее.',
            'MDF הוא קו מנחה, לא חוק. מול יריבים שמבלפים מעט מדי, עדיף לקפל יותר מ-MDF.',
          ),
      },
    ],
  },
  icm: {
    title: () => loc('ICM & Bubble Factor', 'ICM и бабл-фактор', 'ICM ופקטור בועה'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Independent Chip Model converts tournament chips into real prize-pool equity because surviving matters more than doubling.',
            'ICM переводит турнирные фишки в реальную долю призового фонда: вылет стоит дороже удвоения.',
            'מודל ICM ממיר ז׳יטונים לשווי כספי אמיתי בפרסים כי הדחה עולה יותר מהכפלה.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Exact Malmuth-Harville DP. Bubble Factor > 1.0 raises the equity you need to call an all-in.',
            'Точный расчёт Malmuth-Harville. Бабл-фактор > 1.0 повышает требуемое эквити для колла олл-ина.',
            'חישוב מדויק לפי Malmuth-Harville. פקטור בועה > 1.0 מעלה את האקוויטי הנדרש להשוואת אול-אין.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'As a medium stack on the bubble, avoid coin-flips against the chip leader; as the big stack, apply relentless pressure.',
            'Со средним стеком на бабле избегайте коинфлипов против чиплидера; с большим стеком давите на средние стеки.',
            'עם ערימה בינונית בבועה הימנע מהטלות מטבע מול המוביל; עם ערימה גדולה הפעל לחץ מתמיד.',
          ),
      },
    ],
  },
  nut_advantage: {
    title: () => loc('Nut Advantage & Polarization', 'Натсовое преимущество', 'יתרון נאטס וקיטוב'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Which player holds a higher concentration of the very strongest hands (two pair+, sets, straights, flushes) on this board.',
            'У кого из игроков выше доля самых сильных комбинаций (две пары+, сеты, стриты, флеши) на этой доске.',
            'לאיזה שחקן יש ריכוז גבוה יותר של הידיים החזקות ביותר (שני זוגות+, סטים, סטרייטים, פלאשים).',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Computed directly from exact combo counts in OOP vs IP ranges on the active board.',
            'Считается напрямую по точным комбинациям в диапазонах OOP и IP на текущей доске.',
            'מחושב ישירות מספירת קומבואים מדויקת בטווחי OOP מול IP על הלוח הנוכחי.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Having the nut advantage unlocks large overbets (100%+ pot); lacking it favors smaller bets or checking.',
            'Натсовое преимущество открывает крупные овербеты (100%+ банка); без него лучше ставить меньше или чекать.',
            'יתרון נאטס מאפשר אוברבטים גדולים (100%+ קופה); בלעדיו עדיף הימורים קטנים או צ׳ק.',
          ),
      },
    ],
  },
  blockers: {
    title: () => loc('Card Removal (Blockers)', 'Блокеры (удаление карт)', 'בלוקרים (הסרת קלפים)'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Holding a specific card makes it impossible for your opponent to hold that same card, shifting their range.',
            'Ваши карты убирают из колоды часть сильных комбинаций или блефов оппонента.',
            'הקלפים שבידך מונעים מהיריב להחזיק אותם ומשנים את הסתברות הקומבואים בטווח שלו.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Holding the Ace of a flush suit removes 100% of nut-flush combos from villain’s range.',
            'Туз флешовой масти убирает 100% натсовых флешей из диапазона соперника.',
            'החזקת האס של צבע הפלאש מסירה 100% מקומבואי הפלאש-נאטס מטווח היריב.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Best river bluffs block villain’s calling range (e.g. nut flush) and unblock villain’s missed draws that fold.',
            'Лучшие блефы на ривере блокируют коллы соперника и НЕ блокируют его промазавшие дро, которые сфолдят.',
            'הבלאפים הטובים ביותר בריבר חוסמים את ידי ההשוואה של היריב ולא חוסמים את הדרוז שהחטיאו.',
          ),
      },
    ],
  },
  decisions_vs_luck: {
    title: () => loc('Decisions vs Runout Luck', 'Решения против удачи', 'החלטות מול מזל'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Separates what your play was worth mathematically (Hand EV) from whether the turn and river cards ran hot or cold (Runout luck).',
            'Отделяет математическую ценность вашей игры (EV) от того, повезло ли вам на тёрне и ривере (Удача ранаута).',
            'מפריד בין הערך המתמטי של ההחלטה שלך (EV) לבין האם הטרן והריבר עזרו או פגעו בך (מזל).',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Exact identity: Actual Net Result = Total Hand EV + Runout Luck.',
            'Точное тождество: Фактический результат = EV руки + Удача ранаута.',
            'זהות מדויקת: תוצאה בפועל = EV כולל של היד + מזל הרצה.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'A +EV call can still lose a big pot to a bad river. Judge your decisions by EV, never by one outcome.',
            'Плюсовый колл может проиграть банк на плохом ривере. Оценивайте решения по EV, а не по одному исходу.',
            'השוואה רווחית יכולה להפסיד לקלף ריבר גרוע. שפוט את עצמך לפי EV ולא לפי תוצאה בודדת.',
          ),
      },
    ],
  },
};
