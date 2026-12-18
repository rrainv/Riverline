import type { StrategyStore, StrategyViewId } from '../../../domain/strategy';
import { playTableSound } from '../../../domain/audio/tableAudio';
import { loc } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { Panel } from '../../kit/panel/Panel';
import styles from './StrategyRoom.module.css';

interface SolverToolCardSpec {
  readonly view: StrategyViewId;
  readonly badge: readonly [string, string, string];
  readonly title: readonly [string, string, string];
  readonly description: readonly [string, string, string];
  readonly cta: readonly [string, string, string];
}

const SOLVER_TOOL_CARDS: readonly SolverToolCardSpec[] = [
  {
    view: 'pushFoldIcm',
    badge: ['Exact · ICM & ChipEV', 'Точно · ICM и ChipEV', 'מדויק · ICM ו-ChipEV'],
    title: ['Push / Fold & ICM Solver', 'Солвер Пуш/Фолд и ICM', 'פותר פוש/פולד ו-ICM'],
    description: [
      'Solve 2 to 9 player short-stack Nash push/fold equilibria with exact Malmuth-Harville ICM bubble factors, antes, BBA, and up to 2 callers in under 300 ms.',
      'Расчёт равновесий Нэша пуш/фолд на 2-9 игроков с точным ICM Malmuth-Harville, баббл-факторами, анте/BBA и до 2 коллеров быстрее 300 мс.',
      'חשב שיווי משקל נאש פוש/פולד ל-2 עד 9 שחקנים עם ICM מדויק, פקטורי בועה, אנטה ו-BBA ועד 2 משווים בפחות מ-300 מ"ש.',
    ],
    cta: ['Open Push / Fold & ICM', 'Открыть Пуш/Фолд и ICM', 'פתח פוש/פולד ו-ICM'],
  },
  {
    view: 'multiwayPostflop',
    badge: ['Exact · Multiway', 'Точно · Мультипот', 'מדויק · מרובה שחקנים'],
    title: ['Honest Multiway Postflop', 'Честный постфлоп мультипот', 'פוסטפלופ מרובה שחקנים'],
    description: [
      'Exact 3 to 6 player card-removal equity, pot odds with prior callers, collective bluff break-even, and transparent per-opponent defense splits.',
      'Точное эквити на 3-6 игроков с учётом блокеров, шансы банка, общий блеф-порог и честное распределение защиты оппонентов.',
      'אקוויטי מדויק ל-3 עד 6 שחקנים עם הסרת קלפים, יחסי קופה, סף בלוף משותף וחלוקת הגנה שקופה.',
    ],
    cta: ['Open Multiway Math', 'Открыть мультипот', 'פתח מתמטיקת מולטיווי'],
  },
  {
    view: 'textureSubset',
    badge: ['Postflop Macro', 'Макро-постфлоп', 'מאקרו פוסטפלופ'],
    title: ['12-Flop Canonical Subset', 'Набор из 12 канонических флопов', 'תת-קבוצה של 12 פלופים'],
    description: [
      'Compare how your strategy shifts across 12 representative flop textures (dry, paired, monotone, connected) at a glance.',
      'Сравните, как меняется стратегия на 12 типовых текстурах флопа (сухие, спаренные, монотонные, связанные).',
      'השווה כיצד האסטרטגיה משתנה על 12 מרקמי פלופ מייצגים (יבש, זוגי, מונוטוני, מחובר).',
    ],
    cta: ['Open 12-Flop Subset', 'Открыть 12 флопов', 'פתח 12 פלופים'],
  },
  {
    view: 'rangeWalk',
    badge: ['Multi-Street', 'Мультистрит', 'רב-רחובי'],
    title: ['Range Walk', 'Проход диапазона по стритам', 'מסלול טווח ברחובות'],
    description: [
      'Trace how a preflop range filters and polarizes from Flop to Turn to River across real board runouts.',
      'Проследите, как префлоп-диапазон фильтруется и поляризуется от флопа до тёрна и ривера.',
      'עקוב אחר סינון וקיטוב הטווח מהפרפלופ דרך הפלופ, הטרן והריבר.',
    ],
    cta: ['Open Range Walk', 'Открыть проход диапазона', 'פתח מסלול טווח'],
  },
  {
    view: 'leakMap',
    badge: ['Diagnostics', 'Диагностика', 'אבחון'],
    title: ['Leak Map', 'Карта ликов', 'מפת דליפות'],
    description: [
      'Spot where your recorded hands and drills diverge from baseline frequencies across positions and action families.',
      'Увидьте, где ваши записанные раздачи и тренировки расходятся с базовыми частотами по позициям.',
      'זהה היכן הידיים המתועדות והתרגולים שלך סוטים מתדירויות הבסיס לפי עמדות.',
    ],
    cta: ['Open Leak Map', 'Открыть карту ликов', 'פתח מפת דליפות'],
  },
  {
    view: 'builder',
    badge: ['Preflop', 'Префлоп', 'פרפלופ'],
    title: ['Plan Builder', 'Конструктор префлоп-плана', 'בונה תוכנית פרפלופ'],
    description: [
      'Paint and customize your own 13x13 preflop strategy charts for 6-max and 8-max cash games.',
      'Настраивайте собственные префлоп-чарты 13x13 для кэш-игр 6-макс и 8-макс.',
      'צייר והתאם אישית טבלאות פרפלופ 13x13 למשחקי קאש 6-מקס ו-8-מקס.',
    ],
    cta: ['Open Plan Builder', 'Открыть конструктор', 'פתח בונה תוכנית'],
  },
  {
    view: 'commitment',
    badge: ['SPR & Stacks', 'SPR и стеки', 'SPR וערימות'],
    title: ['Stack & SPR Commitment', 'Стек и привязка по SPR', 'ערימה והתחייבות לפי SPR'],
    description: [
      'Visualize stack-to-pot thresholds, geometric bet sizing, and when top pair or overpairs become pot-committed.',
      'Изучайте пороги SPR, геометрический сайзинг и точки привязки к банку с топ-парами и оверпарами.',
      'המחישו ספי SPR, גודל הימור גיאומטרי ומתי טופ-פייר או אובר-פייר מחויבים לקופה.',
    ],
    cta: ['Open Stack & SPR', 'Открыть SPR', 'פתח SPR וערימות'],
  },
  {
    view: 'playbook',
    badge: ['Tournaments & ICM', 'Турниры и ICM', 'טורנירים ו-ICM'],
    title: ['Tourney Playbook', 'Турнирный плейбук', 'ספר מהלכים לטורניר'],
    description: [
      'Short-stack BB-ante push/fold equilibria, reshove charts, and stack-gear adjustments for tournaments.',
      'Пуш/фолд равновесия с BB-анте, чарты репушей и подстройки под глубину стека в турнирах.',
      'טבלאות פוש/פולד עם BB-אנטה, רישוב והתאמות עומק ערימה לטורנירים.',
    ],
    cta: ['Open Tourney Playbook', 'Открыть плейбук', 'פתח ספר טורניר'],
  },
];

export function SolverToolsHub({ store }: { readonly store: StrategyStore }) {
  return (
    <div className={styles.toolsHubGrid}>
      {SOLVER_TOOL_CARDS.map((tool) => {
        const badge = loc(tool.badge[0], tool.badge[1], tool.badge[2]);
        const title = loc(tool.title[0], tool.title[1], tool.title[2]);
        const desc = loc(tool.description[0], tool.description[1], tool.description[2]);
        const cta = loc(tool.cta[0], tool.cta[1], tool.cta[2]);
        return (
          <Panel key={tool.view} title={title} label={badge}>
            <p className={styles.panelDesc}>{desc}</p>
            <div className={styles.rulesControls}>
              <Button
                variant="secondary"
                onClick={() => {
                  playTableSound('confirm');
                  store.setActiveView(tool.view);
                }}
              >
                {cta}
              </Button>
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
