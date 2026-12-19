import type { LearnConceptId } from '../../engine-api';
import { loc } from '../../i18n';
import type { ExternalSolverSpotInput } from '../solver';

export type GtoConceptId =
  | 'range_nut_advantage'
  | 'mdf_indifference'
  | 'node_locking'
  | 'icm_bubble'
  | 'depth_limited_gto';

export const GTO_CONCEPT_IDS: readonly GtoConceptId[] = [
  'range_nut_advantage',
  'mdf_indifference',
  'node_locking',
  'icm_bubble',
  'depth_limited_gto',
] as const;

export interface GtoConceptSpec {
  readonly id: GtoConceptId;
  readonly name: string;
  readonly lead: string;
  readonly insightLabel: string;
  readonly insightBody: string;
  readonly board?: readonly string[];
  readonly solverSpot?: ExternalSolverSpotInput;
  readonly bridgeKind: 'solver' | 'tourney';
  readonly bridgeLabel: string;
  readonly interactiveKind?: 'mdf_slider' | 'icm_slider';
}

export function getGtoConcept(id: GtoConceptId): GtoConceptSpec {
  switch (id) {
    case 'range_nut_advantage':
      return {
        id,
        name: loc('Range & nut advantage', 'Преимущество диапазона и натсов', 'יתרון טווח ונאטס'),
        lead: loc(
          'Range advantage (higher average equity) lets you bet frequently for a small size. Nut advantage (more sets, straights, and top two-pair) lets you bet large and polarized.',
          'Преимущество диапазона (выше среднее эквити) позволяет часто ставить мелко. Натсовое преимущество (больше сетов и стритов) позволяет ставить крупно и полярно.',
          'יתרון טווח (אקוויטי ממוצע גבוה יותר) מאפשר להמר קטן בתדירות גבוהה. יתרון נאטס (יותר סטים וסטרייטים) מאפשר הימור גדול ומקוטב.',
        ),
        insightLabel: loc('A-7-2 rainbow vs 9-8-6 two-tone', 'A-7-2 радуга против 9-8-6 двухмастного', 'A-7-2 קשת מול 9-8-6 דו-צבעי'),
        insightBody: loc(
          'On A-7-2 rainbow, BTN holds AA, AK, AQ while BB capped preflop by calling. BTN owns both range and nut advantage and c-bets 33% pot at high frequency. On 9-8-6, BB has more two-pair and straights, forcing BTN to check back often.',
          'На A-7-2 радуге у BTN есть AA, AK, AQ, а BB капнут коллом на префлопе. BTN ставит 33% банка очень часто. На 9-8-6 у BB больше двух пар и стритов, поэтому BTN чаще чекает вдогон.',
          'על A-7-2 קשת ל-BTN יש AA, AK, AQ בעוד BB חסום מהקול בפרפלופ. BTN מהמר 33% קופה בתדירות גבוהה. על 9-8-6 ל-BB יש יותר זוגיים וסטרייטים, מה שמאלץ את BTN לעשות צ׳ק-בק.',
        ),
        board: ['As', '7d', '2c'],
        solverSpot: {
          sourceRoomLabel: 'Learn',
          board: ['As', '7d', '2c'],
          oopRangeText: 'A9s-A2s, KJs-K9s, QJs-Q9s, JTs-J9s, T9s, 98s, 87s, 76s, 77-22, ATo-A8o, KQo-KJo',
          ipRangeText: 'AA-22, AKs-A2s, KQs-K7s, QJs-Q8s, JTs-J8s, T9s-T8s, 98s, 87s, 76s, AKo-A9o, KQo-KTo, QJo',
          potBb: 6.5,
          effectiveStackBb: 96,
          summaryLine: 'Learn: Range Advantage (A-7-2r)',
        },
        bridgeKind: 'solver',
        bridgeLabel: loc('Load A-7-2r in Solver', 'Открыть A-7-2r в солвере', 'טען A-7-2r בסולבר'),
      };
    case 'mdf_indifference':
      return {
        id,
        name: loc('MDF & indifference', 'MDF и индифферентность', 'MDF ואדישות'),
        lead: loc(
          'Minimum Defense Frequency (pot / (pot + bet)) is the baseline share of your range that prevents an opponent from profiting with any two cards as a bluff.',
          'Минимальная частота защиты (MDF = банк / (банк + ставка)) не даёт оппоненту прибыльно блефовать с любыми двумя картами.',
          'תדירות הגנה מינימלית (MDF) היא חלק הטווח שמונע מהיריב להרוויח מבלוף עם כל שני קלפים.',
        ),
        insightLabel: loc('Why bluff-catchers mix in GTO', 'Почему блефкетчеры миксуются в GTO', 'למה בלאף-קצ׳רים מתערבבים ב-GTO'),
        insightBody: loc(
          'Against a pot-sized river bet, MDF is 50% and the bettor needs 33.3% bluffs to make your bluff-catchers indifferent. Hold blockers to their value combos and unblock their missed draws to pick your best calls.',
          'Против ставки в банк на ривере MDF равна 50%, а агрессору нужно 33.3% блефов. Лучшие коллы блокируют велью оппонента и не блокируют его недоехавшие дро.',
          'מול הימור בגודל הקופה בריבר, MDF הוא 50% והמהמר צריך 33.3% בלופים. בחר קולים שחוסמים ווליו ולא חוסמים דרוז שהחטיאו.',
        ),
        board: ['Ks', '9h', '4d', '2c', '7s'],
        solverSpot: {
          sourceRoomLabel: 'Learn',
          board: ['Ks', '9h', '4d', '2c', '7s'],
          oopRangeText: 'KQs, KJs, KTs, Q9s, J9s, T9s, 98s, 77, 44, A9s, QJs, QTs, JTs',
          ipRangeText: 'AA, KK, 99, AKs, AKo, KQs, K9s, QJs, QTs, JTs, T8s, 86s, 65s, A5s-A3s',
          potBb: 18,
          effectiveStackBb: 40,
          summaryLine: 'Learn: River MDF & Bluff-Catching',
        },
        bridgeKind: 'solver',
        bridgeLabel: loc('Load river spot in Solver', 'Открыть ривер в солвере', 'טען ספוט ריבר בסולבר'),
        interactiveKind: 'mdf_slider',
      };
    case 'node_locking':
      return {
        id,
        name: loc('Node-locking & exploits', 'Нод-локинг и эксплойты', 'נעילת צמתים ואקספלויטים'),
        lead: loc(
          'GTO is your unexploitable baseline. Node-locking freezes an opponent leak (like over-folding to 75% bets or never bluff-raising rivers) and recomputes the highest-EV counter-strategy.',
          'GTO это ваша неэксплуатируемая база. Нод-локинг фиксирует лик оппонента (например, оверфолд на 75%) и пересчитывает максимально плюсовую контрстратегию.',
          'GTO הוא הבסיס הבלתי-ניתן-לניצול שלך. נעילת צומת מקבעת דליפה של היריב ומחשבת מחדש את אסטרטגיית הנגד הרווחית ביותר.',
        ),
        insightLabel: loc('Punishing leaks without guessing', 'Наказание ликов по математике', 'ענישת דליפות בלי ניחושים'),
        insightBody: loc(
          'If a home-game player folds 65% to turn barrels instead of 45%, locking their fold frequency immediately shows your solver shifting from balanced checks into near-100% turn bluffs with equity.',
          'Если игрок в домашней игре фолдит 65% на баррели тёрна вместо 45%, нод-локинг сразу покажет, как солвер переводит почти все руки с эквити в блеф.',
          'אם שחקן מקפל 65% לברל בטרן במקום 45%, נעילת תדירות הפולד שלו מראה מיד שהסולבר עובר לבלופים כמעט ב-100% עם אקוויטי.',
        ),
        board: ['Kd', 'Qc', '7s', '3h'],
        solverSpot: {
          sourceRoomLabel: 'Learn',
          board: ['Kd', 'Qc', '7s', '3h'],
          oopRangeText: 'QQ, JJ, TT, AQo, KJs, KTs, QJs, JTs, 77',
          ipRangeText: 'AA, KK, AKs, AKo, KQs, QJs, JTs, 98s, T9s, A5s-A4s',
          potBb: 16,
          effectiveStackBb: 75,
          summaryLine: 'Learn: Turn Node-Locking',
        },
        bridgeKind: 'solver',
        bridgeLabel: loc('Open & node-lock in Solver', 'Открыть нод-локинг в солвере', 'פתח ונעל צומת בסולבר'),
      };
    case 'icm_bubble':
      return {
        id,
        name: loc('ICM & bubble factor', 'ICM и баббл-фактор', 'ICM ופקטור באבל'),
        lead: loc(
          'In tournaments, chips you lose hurt more than chips you win help. The Bubble Factor measures how much extra equity you need to risk your stack compared to cash.',
          'В турнирах проигранные фишки стоят дороже выигранных. Баббл-фактор показывает, сколько дополнительного эквити нужно для игры на стек по сравнению с кэшем.',
          'בטורנירים, צ׳יפים שמפסידים כואבים יותר מצ׳יפים שמרוויחים. פקטור הבאבל מודד כמה אקוויטי נוסף נדרש כדי לסכן את הערימה.',
        ),
        insightLabel: loc('Tighter calls, wider pressure', 'Тайтовее коллы, шире давление', 'קולים הדוקים יותר, לחץ רחב יותר'),
        insightBody: loc(
          'Near the money bubble or final table pay jumps, medium stacks face Bubble Factors of 1.5x to 2.2x. Big stacks can shove wider because medium stacks mathematically cannot call off thin.',
          'На баббле или пейджампах финалки средние стеки сталкиваются с баббл-фактором 1.5x до 2.2x. Чиплидер может пушить шире, так как средним стекам математически нельзя тонко коллировать.',
          'ליד הבאבל או קפיצות תשלום בשולחן הגמר, ערימות בינוניות מתמודדות עם פקטור 1.5x עד 2.2x. ערימות גדולות יכולות לדחוף רחב יותר.',
        ),
        bridgeKind: 'tourney',
        bridgeLabel: loc('Open Tourney Playbook', 'Открыть турнирный плейбук', 'פתח ספר טורניר'),
        interactiveKind: 'icm_slider',
      };
    case 'depth_limited_gto':
      return {
        id,
        name: loc('Depth-limited solving', 'Солвер с ограниченной глубиной', 'פתרון מוגבל עומק'),
        lead: loc(
          'Modern solvers compute exact equilibrium strategies on the current street while evaluating future streets via continuation values, measuring quality by exploitability (% pot).',
          'Современные солверы считают точное равновесие на текущем стрите, оценивая будущие стриты через нейросеть, и измеряют точность через эксплойтабельность (% банка).',
          'סולברים מודרניים מחשבים שיווי משקל מדויק ברחוב הנוכחי ומעריכים רחובות עתידיים דרך ערכי המשך, תוך מדידת ניצול באחוז מהקופה.',
        ),
        insightLabel: loc('Reading Riverline exploitability', 'Как читать точность Riverline', 'קריאת מדד הניצול ב-Riverline'),
        insightBody: loc(
          'Under 0.5% pot exploitability is indistinguishable from exact GTO in human play. Watch the convergence sparkline in Solver flatten out as DCFR iterations refine mixed frequencies.',
          'Эксплойтабельность ниже 0.5% банка неотличима от точного GTO в игре людей. Следите за графиком сходимости в солвере, пока итерации DCFR уточняют частоты.',
          'ניצול מתחת ל-0.5% מהקופה אינו מובחן מ-GTO מדויק במשחק אנושי. עקוב אחר גרף ההתכנסות בסולבר כשהאיטרציות מתייצבות.',
        ),
        board: ['Jh', '8s', '4c'],
        solverSpot: {
          sourceRoomLabel: 'Learn',
          board: ['Jh', '8s', '4c'],
          oopRangeText: 'JJ-55, AJs-A8s, KJs-K9s, QJs-Q9s, JTs-J9s, T9s, 98s, 87s, AJo, KJo',
          ipRangeText: 'AA-66, AKs-A9s, KQs-KTs, QJs-QTs, JTs, T9s, 98s, 76s, AKo-ATo, KQo',
          potBb: 12,
          effectiveStackBb: 85,
          summaryLine: 'Learn: Depth-Limited Flop Solve',
        },
        bridgeKind: 'solver',
        bridgeLabel: loc('Inspect convergence in Solver', 'Открыть сходимость в солвере', 'בדוק התכנסות בסולבר'),
      };
  }
}

export interface FoundationBridge {
  readonly kind: 'equity' | 'solver' | 'drill';
  readonly label: string;
  readonly solverSpot?: ExternalSolverSpotInput;
  readonly interactiveSlider?: 'pot_odds' | 'bluff' | 'spr';
}

export function getFoundationBridge(id: LearnConceptId): FoundationBridge {
  switch (id) {
    case 'pot_odds':
      return {
        kind: 'equity',
        label: loc('Test pot price in Equity', 'Проверить цену банка в Эквити', 'בדוק מחיר קופה באקוויטי'),
        interactiveSlider: 'pot_odds',
      };
    case 'equity':
      return {
        kind: 'equity',
        label: loc('Run live matchups in Equity', 'Запустить расчёт в Эквити', 'הרץ מצ׳אפים חיים באקוויטי'),
      };
    case 'ranges':
      return {
        kind: 'solver',
        label: loc('Inspect 13x13 range in Solver', 'Открыть матрицу 13x13 в солвере', 'בדוק טווח 13x13 בסולבר'),
        solverSpot: getGtoConcept('range_nut_advantage').solverSpot,
      };
    case 'blockers':
      return {
        kind: 'solver',
        label: loc('See combo blockers in Solver', 'Посмотреть блокеры в солвере', 'ראה בלוקרים בסולבר'),
        solverSpot: getGtoConcept('mdf_indifference').solverSpot,
      };
    case 'position':
      return {
        kind: 'solver',
        label: loc('Compare OOP vs IP in Solver', 'Сравнить OOP и IP в солвере', 'השווה OOP מול IP בסולבר'),
        solverSpot: getGtoConcept('depth_limited_gto').solverSpot,
      };
    case 'spr':
      return {
        kind: 'solver',
        label: loc('Solve low-SPR spot in Solver', 'Решить низкий SPR в солвере', 'פתור ספוט SPR נמוך בסולבר'),
        interactiveSlider: 'spr',
        solverSpot: {
          sourceRoomLabel: 'Learn',
          board: ['Qh', '9d', '4s'],
          oopRangeText: 'QQ, JJ, TT, AQs, KQs, QJs, JTs, 99',
          ipRangeText: 'AA, KK, AKs, AQs, AQo, KQs, JTs, T9s',
          potBb: 22,
          effectiveStackBb: 44,
          summaryLine: 'Learn: SPR 2.0 Commitment',
        },
      };
    case 'bluffing':
      return {
        kind: 'solver',
        label: loc('Check bluff ratios in Solver', 'Проверить блефы в солвере', 'בדוק יחסי בלוף בסולבר'),
        interactiveSlider: 'bluff',
        solverSpot: getGtoConcept('mdf_indifference').solverSpot,
      };
    case 'value':
      return {
        kind: 'solver',
        label: loc('See thin value in Solver', 'Посмотреть тонкое велью в солвере', 'ראה ווליו דק בסולבר'),
        solverSpot: getGtoConcept('node_locking').solverSpot,
      };
    case 'multiway':
      return {
        kind: 'equity',
        label: loc('Compare 3-way equity live', 'Сравнить 3-вей эквити', 'השווה אקוויטי ל-3 שחקנים'),
      };
  }
}

const GTO_STORAGE_KEY = 'riverline.learn.gtoUnderstood.v1';

export function readGtoUnderstoodMap(): Partial<Record<GtoConceptId, boolean>> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(GTO_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<Record<GtoConceptId, boolean>>) : {};
  } catch {
    return {};
  }
}

export function writeGtoUnderstoodMap(map: Partial<Record<GtoConceptId, boolean>>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(GTO_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}
