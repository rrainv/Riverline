import type { BoardTextureTagId } from '../../../domain/equity/boardTexture';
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
  | 'decisions_vs_luck'
  | 'position_oop_ip'
  | 'eqr'
  | 'node_lock'
  | 'counterfactual_range'
  | 'gto_mix';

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
            'Шансы банка не учитывают будущие стриты: имплайд-оддсы позволяют коллировать чуть шире, а обратные имплайд-оддсы требуют запаса.',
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
  position_oop_ip: {
    title: () => loc('OOP vs IP (Acting Order)', 'OOP и IP (Позиция)', 'OOP מול IP (סדר פעולה)'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'OOP (Out of Position) acts first on every postflop street (like BB). IP (In Position) acts last (like BTN) after seeing what the opponent does.',
            'OOP (без позиции) ходит первым на всех стритах постфлопа (например BB). IP (в позиции) ходит последним (например BTN), видя действие соперника.',
            'OOP (מחוץ למיקום) פועל ראשון אחרי הפלופ (כמו BB). IP (במיקום) פועל אחרון (כמו BTN) לאחר שראה מה היריב עשה.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Acting last typically lets IP realize 10% to 20% more equity than OOP with the exact same hand strength.',
            'Ход последним обычно позволяет IP реализовывать на 10-20% больше эквити, чем OOP с той же силой руки.',
            'פעולה אחרונה מאפשרת ל-IP לממש בדרך כלל 10% עד 20% יותר אקוויטי מאשר OOP עם אותה יד.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Play tighter out of position and check more often; in position, control pot size and pressure capped ranges.',
            'Без позиции играйте тайтовее и чаще чекайте; в позиции контролируйте банк и давите на капнутые диапазоны.',
            'שחק הדוק יותר מחוץ למיקום ועשה יותר צ׳ק; במיקום שלוט בגודל הקופה והפעל לחץ.',
          ),
      },
    ],
  },
  eqr: {
    title: () => loc('EQR (Equity Realization)', 'EQR (Реализация эквити)', 'EQR (מימוש אקוויטי)'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Measures what share of your raw showdown equity you actually convert into real EV once postflop betting is factored in.',
            'Показывает, какую долю своего сырого эквити рука реально превращает в EV с учётом ставок на постфлопе.',
            'מודד איזה חלק מהאקוויטי הגולמי היד באמת ממירה ל-EV אמיתי כשמתחשבים בהימורים.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'EQR = Realized EV / (Raw Equity x Pot). Suited connectors in position often exceed 110% EQR; weak offsuit hands OOP drop under 75%.',
            'EQR = Реализованное EV / (Эквити x Банк). Одномастные коннекторы в позиции часто > 110% EQR, а слабые разномастные OOP < 75%.',
            'EQR = EV בפועל חלקי (אקוויטי x קופה). ידיים סוטד במיקום עוברות 110%; ידיים חלשות מחוץ למיקום יורדות מתחת ל-75%.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'This is why suited hands and in-position calls outperform offsuit hands with identical preflop equity.',
            'Именно поэтому одномастные руки и коллы в позиции приносят больше EV, чем разномастные с тем же эквити.',
            'לכן ידיים סוטד והשוואות במיקום מרוויחות יותר מידיים לא-סוטד עם אותו אקוויטי.',
          ),
      },
    ],
  },
  node_lock: {
    title: () => loc('Node-Locking (Exploit Solver)', 'Нод-локинг (Поиск эксплойта)', 'נעילת צומת (אקספלויט)'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Freezes how a real opponent actually plays a decision (for example, over-folding or never bluffing), then re-solves your optimal counter-strategy.',
            'Фиксирует реальную ошибку соперника (например оверфолд или отсутствие блефов) и пересчитывает ваш максимальный контр-эксплойт.',
            'מקבע איך יריב אמיתי משחק בצומת (למשל מקפל יותר מדי או לא מבלף) ומחשב מחדש את האקספלויט הרווחי ביותר.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Computes the exact Best Response against the locked frequencies while keeping downstream streets balanced.',
            'Находит точный Best Response против зафиксированных частот при сохранении баланса на следующих стритах.',
            'מחשב את תגובת הנגד האופטימלית (Best Response) מול התדירויות הנעולות.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Use Nit, Calling Station, or Maniac presets to see how much EV changes when you deviate from the solver baseline against that opponent.',
            'Используйте пресеты Нит, Телефон или Маньяк, чтобы увидеть, как меняется EV при отклонении от базы солвера против такого соперника.',
            'השתמש בפריסטים של Nit, Calling Station או Maniac כדי לראות כמה EV נוסף אפשר להרוויח.',
          ),
      },
    ],
  },
  counterfactual_range: {
    title: () => loc('Counterfactual Villain Range', 'Предполагаемый диапазон оппонента', 'טווח יריב משוער'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'Tests your decision against realistic opponent archetypes (Nit 12%, TAG 22%, LAG 34%, 3-bet Polar) without peeking at their actual hole cards.',
            'Проверяет ваше решение против реалистичных архетипов соперника (Nit 12%, TAG 22%, LAG 34%, 3-bet Polar) без подглядывания в его карты.',
            'בודק את ההחלטה שלך מול טווחי יריב ריאליסטיים (Nit, TAG, LAG, 3-bet Polar) בלי להציץ בקלפים שלו.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'Changing the assumed range recalculates your exact equity against that range, never altering what villain actually held.',
            'Смена диапазона пересчитывает точное эквити против этой модели и не меняет фактическую руку соперника.',
            'שינוי הטווח מחשב מחדש את האקוויטי המדויק מול המודל הזה ואינו משנה את מה שהיריב החזיק.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'If a call is +EV against both Tight and Standard ranges, it is a rock-solid continue; if it only works vs Loose, be cautious.',
            'Если колл плюсовый и против Tight, и против Standard, это уверенный колл; если только против Loose, будьте осторожнее.',
            'אם השוואה רווחית גם מול Tight וגם מול Standard, זו החלטה יציבה; אם רק מול Loose, היה זהיר.',
          ),
      },
    ],
  },
  gto_mix: {
    title: () => loc('Solver mix and EV difference', 'Микс солвера и разница EV', 'מיקס סולבר והפרש EV'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_MEANING,
        body: () =>
          loc(
            'When two actions have nearly identical EV, a balanced strategy mixes between them so your opponent cannot read your hand.',
            'Когда два действия дают почти одинаковое EV, сбалансированная стратегия миксует их, чтобы соперник не мог прочитать вашу руку.',
            'כאשר לשתי פעולות יש EV כמעט זהה, אסטרטגיה מאוזנת מערבבת ביניהן כדי שהיריב לא יוכל לקרוא אותך.',
          ),
      },
      {
        id: 'math',
        label: TAB_MATH,
        body: () =>
          loc(
            'EV loss under 0.15 bb is effectively indifferent (both lines are fine). Large EV leaks (> 0.5 bb) are where real winrate is won or lost.',
            'Потеря EV менее 0.15 bb почти безразлична (обе линии хороши). Крупные лики (> 0.5 bb) сильнее всего влияют на винрейт.',
            'אובדן EV מתחת ל-0.15 bb הוא זניח. טעויות גדולות (> 0.5 bb) הן המקום שבו מרוויחים או מפסידים כסף.',
          ),
      },
      {
        id: 'table',
        label: TAB_TABLE,
        body: () =>
          loc(
            'Focus on eliminating big EV mistakes first rather than memorizing exact 63% vs 37% mixed frequencies.',
            'Сначала устраняйте крупные ошибки по EV, а не пытайтесь заучить точные миксы 63% на 37%.',
            'התמקד קודם בתיקון טעויות EV גדולות במקום לשנן אחוזי מיקס מדויקים.',
          ),
      },
    ],
  },
};

const TAB_TEXTURE = () => loc('Texture', 'Текстура', 'טקסטורה');
const TAB_FAVORS = () => loc('Who it favors', 'Кому выгодно', 'למי זה מתאים');
const TAB_SIZING = () => loc('Typical sizing', 'Сайзинг', 'גודל הימור');

export const BOARD_TEXTURE_GLOSSARY: Readonly<Record<BoardTextureTagId, PokerTermEntry>> = {
  monotone: {
    title: () => loc('Monotone board', 'Монотонная доска', 'לוח מונוטוני'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'All three flop cards share one suit. Made flushes are already possible and single high flush cards carry huge blocker value.',
            'Все три карты флопа одной масти. Готовые флеши уже возможны, а старшая карта этой масти служит сильным блокером.',
            'כל שלושת קלפי הפלופ באותו צבע. פלאש כבר אפשרי וקלף גבוה באותו צבע משמש כבלוקר חזק.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'Equity runs closer between ranges. The caller often holds many suited connectors and suited Aces that connect hard.',
            'Эквити диапазонов сближается. У коллера много одномастных коннекторов и тузов, хорошо попадающих в такую доску.',
            'האקוויטי בין הטווחים מתקרב. למשווה יש הרבה ידיים סוטד שמתחברות חזק ללוח.',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'Favor small bets (25% to 33% pot) and high check frequency. Large bets isolate you against flushes and nut draws.',
            'Предпочитайте мелкие ставки (25-33% банка) и частые чеки. Крупные ставки изолируют вас против флешей и натс-дро.',
            'העדף הימורים קטנים (25% עד 33% קופה) והרבה צ׳קים. הימור גדול מבודד אותך מול פלאשים.',
          ),
      },
    ],
  },
  two_tone: {
    title: () => loc('Two-tone board', 'Двухмастная доска', 'לוח דו-צבעי'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'Two cards share a suit, creating flush draws and backdoor flush possibilities on turn and river.',
            'Две карты одной масти: на доске есть флеш-дро и потенциал бэкдорных флешей на тёрне и ривере.',
            'שני קלפים באותו צבע, מה שיוצר פלאש-דרוז ואיומי צבע בטרן ובריבר.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'Balanced dynamic texture where both players hold flush draws; high-card nut advantage depends on the ranks.',
            'Динамичная текстура, где флеш-дро есть у обоих игроков; преимущество по натсам зависит от номиналов доски.',
            'טקסטורה דינמית שבה לשני השחקנים יש פלאש-דרוז; יתרון הנאטס נקבע לפי גובה הקלפים.',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'Medium to large bets (50% to 75% pot) charge draws and protect vulnerable top pairs.',
            'Средние и крупные ставки (50-75% банка) заставляют дро платить и защищают уязвимые топ-пары.',
            'הימורים בינוניים עד גדולים (50% עד 75% קופה) גובים מחיר מדרוז ומגנים על זוג עליון.',
          ),
      },
    ],
  },
  rainbow: {
    title: () => loc('Rainbow board', 'Радужная доска', 'לוח ריינבואו'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'All flop cards have different suits. No immediate flush draws exist, so hand equities shift more slowly.',
            'Все карты флопа разных мастей. Прямых флеш-дро нет, поэтому эквити рук меняется спокойнее.',
            'כל קלפי הפלופ בצבעים שונים. אין פלאש-דרו מיידי ולכן האקוויטי יציב יותר.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'Usually favors the preflop aggressor on high boards because overpairs and top pairs hold steady equity.',
            'Чаще выгодна префлоп-агрессору на высоких досках: оверпары и топ-пары уверенно удерживают эквити.',
            'לרוב מתאים לתוקף הפרפלופ על לוחות גבוהים כי אוברפייר וזוג עליון שומרים על אקוויטי.',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'High-frequency small c-bets (25% to 33% pot) work well when you hold range advantage.',
            'Частые мелкие контбеты (25-33% банка) отлично работают при преимуществе диапазона.',
            'הימורי המשך קטנים בתדירות גבוהה (25% עד 33% קופה) יעילים מאוד עם יתרון טווח.',
          ),
      },
    ],
  },
  paired: {
    title: () => loc('Paired board', 'Спаренная доска', 'לוח עם זוג'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'Two board cards share a rank. Full houses and trips are possible, while single pairs become much less polarized.',
            'На доске есть пара. Возможны трипсы и фулл-хаусы, а обычные пары чаще играют как блеф-кетчеры.',
            'שני קלפים על הלוח באותו ערך. שלישיות ופול-האוס אפשריים וזוגות רגילים הופכים לקאצ׳רים.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'High paired boards (K-K-x, Q-Q-x) favor the preflop raiser; low paired boards (6-6-x, 5-5-x) give the big blind more trips.',
            'Высокие пары (K-K-x, Q-Q-x) выгодны рейзеру; низкие (6-6-x, 5-5-x) дают больше трипсов большому блайнду.',
            'זוגות גבוהים (K-K-x) מתאימים לתוקף; זוגות נמוכים (6-6-x) נותנים יותר שלישיות לביג בליינד.',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'Small bets (25% to 33% pot) apply cheap pressure to missed overcards without bloating the pot into trips.',
            'Мелкие ставки (25-33% банка) дёшево выбивают промазавшие оверкарты, не раздувая банк против трипсов.',
            'הימורים קטנים (25% עד 33% קופה) מפעילים לחץ זול על אוברקארדס בלי לנפח קופה מול שלישייה.',
          ),
      },
    ],
  },
  trips: {
    title: () => loc('Trips on board', 'Трипс на доске', 'שלישייה על הלוח'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'Three board cards share the same rank. Quads and pocket-pair full houses dominate the top of both ranges.',
            'Три карты одного ранга на доске. Каре и фулл-хаусы с карманными парами доминируют наверху диапазонов.',
            'שלושה קלפים באותו ערך על הלוח. רביעייה ופול-האוס עם זוג ביד שולטים בקצה הטווח.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'Heavily favors whichever player holds more high pocket pairs (AA, KK, QQ) and Ace-high kickers.',
            'Сильно выгодна игроку с большим числом высоких карманных пар (AA, KK, QQ) и туз-хай кикеров.',
            'מעדיף מאוד את השחקן עם יותר זוגות גבוהים (AA, KK, QQ) ואס-היי.',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'Use small range bets on the flop and polarize sharply on turn and river.',
            'Используйте мелкую ставку диапазоном на флопе и резко поляризуйтесь на тёрне и ривере.',
            'השתמש בהימור קטן עם כל הטווח בפלופ וקוטב בחדות בטרן ובריבר.',
          ),
      },
    ],
  },
  connected: {
    title: () => loc('Connected board', 'Связанная доска', 'לוח מקושר'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'Board ranks sit close together, creating many straight draws, two-pair combos, and equity-shifting turn cards.',
            'Номиналы доски расположены близко друг к другу: много стрит-дро, двух пар и опасных карт на тёрне.',
            'ערכי הלוח קרובים זה לזה ויוצרים הרבה סטרייט-דרוז, שני זוגות וקלפי טרן מסוכנים.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'Mid-connected boards (9-8-6, T-9-7) smash the big blind calling range and reduce the preflop raiser’s nut advantage.',
            'Средние связанные доски (9-8-6, T-9-7) отлично подходят диапазону колла BB и снижают перевес рейзера.',
            'לוחות בינוניים מקושרים (9-8-6, T-9-7) פוגעים חזק בטווח ההשוואה של ה-BB.',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'Check back more medium hands and use larger, polarized bets (66% to 100% pot) when you do bet.',
            'Чаще чекайте со средними руками и выбирайте более крупные полярные ставки (66-100% банка) при бете.',
            'עשה יותר צ׳ק עם ידיים בינוניות והשתמש בהימורים גדולים ומקוטבים (66% עד 100%) כשאתה מהמר.',
          ),
      },
    ],
  },
  dry: {
    title: () => loc('Dry board', 'Сухая доска', 'לוח יבש'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'Spread-out ranks with few straight or flush draws. Current hand strength rarely changes dramatically on the next card.',
            'Разрозненные номиналы почти без дро. Сила рук редко резко меняется на следующем стрите.',
            'קלפים מפוזרים עם מעט מאוד דרוז. חוזק הידיים כמעט לא משתנה דרמטית בקלף הבא.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'Strongly favors the player with more high cards and overpairs (usually the preflop aggressor).',
            'Сильно выгодна игроку с большим числом старших карт и оверпар (обычно префлоп-агрессору).',
            'מתאים מאוד לשחקן עם יותר קלפים גבוהים ואוברפיירס (לרוב התוקף הפרפלופ).',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'Frequent small bets (25% to 33% pot) fold out villain’s raw air cheaply while getting thin value.',
            'Частые мелкие ставки (25-33% банка) дёшево выбивают воздух оппонента и добирают тонкое вэлью.',
            'הימורים קטנים בתדירות גבוהה (25% עד 33% קופה) מקפלים ידיים ריקות בזול.',
          ),
      },
    ],
  },
  broadway: {
    title: () => loc('Broadway heavy', 'Бродвейная доска', 'לוח ברודוויי'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'Contains multiple Ten-through-Ace cards. Top pairs, strong two pairs, and broadway straight draws dominate.',
            'На доске несколько карт от десятки до туза. Доминируют старшие пары, две пары и бродвейные стрит-дро.',
            'כולל מספר קלפים מעשר עד אס. זוגות גבוהים, שני זוגות ודרוז לסטרייט גבוה שולטים.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'Heavily favors preflop raisers and 3-bettors whose ranges are dense with AK, AQ, KQ, and high pocket pairs.',
            'Сильно выгодна рейзерам и 3-бетторам, чьи диапазоны насыщены AK, AQ, KQ и высокими парами.',
            'מעדיף בחדות תוקפים ו-3-בטורים שהטווח שלהם מלא ב-AK, AQ, KQ וזוגות גבוהים.',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'Both small high-frequency c-bets and large polarized bets perform well depending on SPR and draw density.',
            'Хорошо работают как частые мелкие контбеты, так и крупные полярные ставки в зависимости от SPR.',
            'גם הימורי המשך קטנים וגם הימורים גדולים עובדים היטב בהתאם ל-SPR וצפיפות הדרוז.',
          ),
      },
    ],
  },
  low: {
    title: () => loc('Low board', 'Низкая доска', 'לוח נמוך'),
    tabs: [
      {
        id: 'meaning',
        label: TAB_TEXTURE,
        body: () =>
          loc(
            'All cards are Nine or lower. Overpairs are strong, but low two pairs and sets hide heavily in defending ranges.',
            'Все карты девятка и ниже. Оверпары сильны, но у защищающегося много низких двух пар и сетов.',
            'כל הקלפים הם 9 ומטה. אוברפיירס חזקים, אך לטווח ההגנה יש הרבה שני זוגות וסטים נמוכים.',
          ),
      },
      {
        id: 'math',
        label: TAB_FAVORS,
        body: () =>
          loc(
            'The big blind often holds a nut advantage (more sets and two pair), while the aggressor holds more overpairs.',
            'У BB часто есть натсовое преимущество (сеты и две пары), а у агрессора больше оверпар.',
            'ל-BB יש לרוב יתרון נאטס (סטים ושני זוגות), בעוד לתוקף יש יותר אוברפיירס.',
          ),
      },
      {
        id: 'table',
        label: TAB_SIZING,
        body: () =>
          loc(
            'Avoid mindlessly c-betting 100% of your range. Mix checks with overcards and protect vulnerable pairs.',
            'Не ставьте контбет со всем диапазоном. Миксуйте чеки с оверкартами и защищайте уязвимые пары.',
            'הימנע מהימור המשך אוטומטי עם כל הטווח. שלב צ׳קים עם אוברקארדס והגן על זוגות פגיעים.',
          ),
      },
    ],
  },
};
