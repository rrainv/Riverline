import { useMemo, useState } from 'preact/hooks';
import { computeHonestMultiwayPostflop } from '../../../engine-api';
import { formatNumber, loc, t } from '../../../i18n';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { Panel } from '../../kit/panel/Panel';
import styles from './MultiwayPostflopView.module.css';

interface MultiwayPreset {
  readonly id: string;
  readonly label: readonly [string, string, string];
  readonly hero: string;
  readonly opponents: readonly string[];
  readonly board: string;
  readonly potBb: number;
  readonly betBb: number;
  readonly priorCallers: number;
}

const PRESETS: readonly MultiwayPreset[] = [
  {
    id: '3way_draw_vs_set',
    label: ['3-Way Flop (NFD vs Set vs OESD)', '3-вей флоп (флеш-дро vs сет)', 'פלופ 3 שחקנים (דרו מול סט)'],
    hero: 'Ah Kh',
    opponents: ['Qs Qd', 'Jc Tc'],
    board: 'Qh 7h 2c',
    potBb: 12,
    betBb: 6,
    priorCallers: 0,
  },
  {
    id: '4way_turn_overcall',
    label: ['4-Way Turn (Facing Bet + Call)', '4-вей тёрн (бет + колл)', 'טרן 4 שחקנים (הימור והשוואה)'],
    hero: 'As Qs',
    opponents: ['Kd Kh', '9s 8s', '7d 7c'],
    board: 'Js Ts 2d 4c',
    potBb: 14,
    betBb: 10,
    priorCallers: 1,
  },
  {
    id: '3way_unknown',
    label: ['3-Way vs 2 Unknown Hands', '3-вей против 2 неизвестных', '3 שחקנים מול 2 ידיים לא ידועות'],
    hero: 'Ac Ad',
    opponents: ['any', 'any'],
    board: 'Kh 8d 3s',
    potBb: 9,
    betBb: 3,
    priorCallers: 0,
  },
];

function parseCardList(raw: string): string[] {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.toLowerCase() === 'any') return [];
  const tokens = cleaned.match(/[2-9TJQKA][cdhs]/gi);
  if (!tokens) return [];
  return tokens.map((tok) => `${tok[0]!.toUpperCase()}${tok[1]!.toLowerCase()}`);
}

export function MultiwayPostflopView() {
  const [heroText, setHeroText] = useState<string>('Ah Kh');
  const [oppTexts, setOppTexts] = useState<string[]>(['Qs Qd', 'Jc Tc']);
  const [boardText, setBoardText] = useState<string>('Qh 7h 2c');
  const [potBb, setPotBb] = useState<number>(12);
  const [betBb, setBetBb] = useState<number>(6);
  const [priorCallers, setPriorCallers] = useState<number>(0);

  function applyPreset(p: MultiwayPreset) {
    setHeroText(p.hero);
    setOppTexts([...p.opponents]);
    setBoardText(p.board);
    setPotBb(p.potBb);
    setBetBb(p.betBb);
    setPriorCallers(p.priorCallers);
  }

  function changeOppCount(count: number) {
    setOppTexts((prev) => Array.from({ length: count }, (_, i) => prev[i] ?? 'any'));
    setPriorCallers((prev) => Math.min(prev, count - 1));
  }

  const computed = useMemo(() => {
    try {
      const heroCards = parseCardList(heroText);
      if (heroCards.length !== 2) {
        return {
          ok: false as const,
          error: loc(
            'Enter 2 cards for Hero (e.g. Ah Kh).',
            'Введите 2 карты Hero (например Ah Kh).',
            'הזן 2 קלפים לגיבור (למשל Ah Kh).',
          ),
        };
      }
      const board = parseCardList(boardText);
      if (board.length < 3 || board.length > 5) {
        return {
          ok: false as const,
          error: loc(
            'Enter 3, 4, or 5 board cards (e.g. Qh 7h 2c).',
            'Введите 3, 4 или 5 карт борда (например Qh 7h 2c).',
            'הזן 3, 4 או 5 קלפי לוח (למשל Qh 7h 2c).',
          ),
        };
      }
      const opponents: (readonly [string, string] | null)[] = oppTexts.map((txt) => {
        const cards = parseCardList(txt);
        return cards.length === 2 ? [cards[0]!, cards[1]!] : null;
      });
      const res = computeHonestMultiwayPostflop({
        heroCards: [heroCards[0]!, heroCards[1]!],
        opponents,
        board,
        potBb: Math.max(0.5, potBb),
        betBb: Math.max(0.5, betBb),
        priorCallers,
        mcSamples: 12_000,
      });
      return { ok: true as const, res };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [heroText, oppTexts, boardText, potBb, betBb, priorCallers]);

  return (
    <div className={styles.layout}>
      <div className={styles.col}>
        <Panel
          title={loc('Multiway Postflop Setup', 'Настройка мультипота', 'הגדרת קופה מרובת שחקנים')}
          label={loc('Wave 3A · Honest Math', 'Wave 3A · Честная математика', 'Wave 3A · מתמטיקה מדויקת')}
        >
          <div className={styles.col}>
            <div className={styles.presetRow}>
              {PRESETS.map((p) => (
                <ChipButton key={p.id} selected={false} onToggle={() => applyPreset(p)}>
                  {loc(p.label[0], p.label[1], p.label[2])}
                </ChipButton>
              ))}
            </div>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>
                {loc('Opponents (2 to 5)', 'Оппоненты (от 2 до 5)', 'יריבים (2 עד 5)')}
              </span>
              <div className={styles.presetRow}>
                {[2, 3, 4, 5].map((cnt) => (
                  <ChipButton
                    key={cnt}
                    selected={oppTexts.length === cnt}
                    onToggle={() => changeOppCount(cnt)}
                  >
                    {`${cnt + 1}-way`}
                  </ChipButton>
                ))}
              </div>
            </div>

            <div className={styles.fieldGrid}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>{loc('Hero hand', 'Рука Hero', 'יד הגיבור')}</span>
                <input
                  type="text"
                  className={styles.input}
                  value={heroText}
                  onInput={(e) => setHeroText((e.target as HTMLInputElement).value)}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>{loc('Board (3 to 5 cards)', 'Борд (3-5 карт)', 'לוח (3 עד 5 קלפים)')}</span>
                <input
                  type="text"
                  className={styles.input}
                  value={boardText}
                  onInput={(e) => setBoardText((e.target as HTMLInputElement).value)}
                />
              </label>
            </div>

            <div className={styles.fieldGrid}>
              {oppTexts.map((txt, idx) => (
                <label key={idx} className={styles.field}>
                  <span className={styles.fieldLabel}>
                    {`${loc('Opponent', 'Оппонент', 'יריב')} ${idx + 1} (${loc('or any', 'или any', 'או any')})`}
                  </span>
                  <input
                    type="text"
                    className={styles.input}
                    value={txt}
                    onInput={(e) => {
                      const next = [...oppTexts];
                      next[idx] = (e.target as HTMLInputElement).value;
                      setOppTexts(next);
                    }}
                  />
                </label>
              ))}
            </div>

            <div className={styles.fieldGrid}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>{loc('Pot before bet (bb)', 'Банк до бета (bb)', 'קופה לפני הימור (bb)')}</span>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  className={styles.input}
                  value={potBb}
                  onInput={(e) => setPotBb(Math.max(0.5, Number((e.target as HTMLInputElement).value) || 0.5))}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>{loc('Bet size (bb)', 'Размер бета (bb)', 'גודל הימור (bb)')}</span>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  className={styles.input}
                  value={betBb}
                  onInput={(e) => setBetBb(Math.max(0.5, Number((e.target as HTMLInputElement).value) || 0.5))}
                />
              </label>
            </div>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>
                {loc('Prior callers before Hero', 'Коллеры до Hero', 'משווים לפני הגיבור')}
              </span>
              <div className={styles.presetRow}>
                {Array.from({ length: oppTexts.length }, (_, k) => (
                  <ChipButton
                    key={k}
                    selected={priorCallers === k}
                    onToggle={() => setPriorCallers(k)}
                  >
                    {String(k)}
                  </ChipButton>
                ))}
              </div>
            </div>

            {!computed.ok && <p className={styles.errorText}>{computed.error}</p>}
          </div>
        </Panel>
      </div>

      <div className={styles.col}>
        {computed.ok && (
          <>
            <Panel
              title={loc('Exact Multiway Equity & Card Removal', 'Точное эквити в мультипоте', 'אקוויטי רב-שחקנים והסרת קלפים')}
              label={
                computed.res.equityTier === 'exact'
                  ? loc('Exact', 'Точно', 'מדויק')
                  : loc(
                      `Estimated (${computed.res.equitySamples} MC)`,
                      `Оценка (${computed.res.equitySamples} MC)`,
                      `הערכה (${computed.res.equitySamples} MC)`,
                    )
              }
            >
              <div className={styles.col}>
                <div className={styles.presetRow}>
                  <Chip>{`${computed.res.playersInPot}-way · ${t(`recorder.street.${computed.res.street}`)}`}</Chip>
                  <Chip>
                    {`${loc('Fair share', 'Равная доля', 'חלק שווה')}: ${formatNumber(computed.res.fairSharePct, { maximumFractionDigits: 1 })}%`}
                  </Chip>
                  <Chip>
                    {`${loc('Hero vs fair share', 'Hero к равной доле', 'גיבור מול חלק שווה')}: ${computed.res.equityVsFairSharePct >= 0 ? '+' : ''}${formatNumber(computed.res.equityVsFairSharePct, { maximumFractionDigits: 1 })}%`}
                  </Chip>
                </div>

                <div className={styles.equityList}>
                  {computed.res.playerEquities.map((p, idx) => (
                    <div key={p.id} className={styles.equityRow}>
                      <div className={styles.equityHead}>
                        <span>
                          {p.isHero
                            ? `${loc('Hero', 'Hero', 'גיבור')} (${p.cards?.join(' ') ?? 'any'})`
                            : `${loc('Opponent', 'Оппонент', 'יריב')} ${idx} (${p.cards?.join(' ') ?? loc('any', 'любые', 'כל יד')})`}
                        </span>
                        <strong>{`${formatNumber(p.equityPct, { maximumFractionDigits: 1 })}%`}</strong>
                      </div>
                      <div className={styles.barTrack}>
                        <div
                          className={p.isHero ? styles.barFillHero : styles.barFillOpp}
                          style={{ width: `${Math.min(100, Math.max(0, p.equityPct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </Panel>

            <Panel
              title={loc('Exact Pot Math', 'Точная математика банка', 'מתמטיקת קופה מדויקת')}
              label={loc('Exact', 'Точно', 'מדויק')}
            >
              <div className={styles.metricGrid}>
                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>
                    {loc('Pot odds to call', 'Шансы банка на колл', 'יחסי קופה להשוואה')}
                  </span>
                  <span className={styles.metricValue}>
                    {`${formatNumber(computed.res.exactPotOddsPct, { maximumFractionDigits: 1 })}%`}
                  </span>
                  <span className={styles.metricSub}>
                    {loc('Exact equity required to break even', 'Точное эквити для нулевого колла', 'אקוויטי מדויק לאיזון')}
                  </span>
                </div>

                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>
                    {loc('Collective bluff break-even', 'Нужные фолды для блефа', 'קיפול משותף לאיזון בלוף')}
                  </span>
                  <span className={styles.metricValue}>
                    {`${formatNumber(computed.res.exactCollectiveBluffBreakevenPct, { maximumFractionDigits: 1 })}%`}
                  </span>
                  <span className={styles.metricSub}>
                    {loc('All opponents must fold combined: s / (P + s)', 'Все оппоненты вместе: s / (P + s)', 'כל היריבים יחד: s / (P + s)')}
                  </span>
                </div>

                <div className={styles.metricCard}>
                  <span className={styles.metricLabel}>
                    {loc('Collective MDF', 'Общий MDF', 'MDF משותף')}
                  </span>
                  <span className={styles.metricValue}>
                    {`${formatNumber(computed.res.exactCollectiveMdfPct, { maximumFractionDigits: 1 })}%`}
                  </span>
                  <span className={styles.metricSub}>
                    {loc('Total defense across all opponents: P / (P + s)', 'Суммарная защита стола: P / (P + s)', 'הגנה כוללת של השולחן: P / (P + s)')}
                  </span>
                </div>
              </div>
            </Panel>

            <Panel
              title={loc('Symmetric Per-Opponent Defense Split', 'Симметричное деление защиты', 'חלוקת הגנה סימטרית ליריב')}
              label={loc('Estimated · Assumption Stated', 'Оценка · С допущением', 'הערכה · עם הנחה מפורשת')}
            >
              <div className={styles.col}>
                <div className={styles.metricGrid}>
                  <div className={styles.metricCard}>
                    <span className={styles.metricLabel}>
                      {loc('Per-opponent defend share', 'Защита каждого оппонента', 'הגנה לכל יריב')}
                    </span>
                    <span className={styles.metricValue}>
                      {`${formatNumber(computed.res.estimatedPerOpponentDefendPct, { maximumFractionDigits: 1 })}%`}
                    </span>
                    <span className={styles.metricSub}>
                      {`1 - (1 - MDF)^(1 / ${computed.res.opponentCount})`}
                    </span>
                  </div>

                  <div className={styles.metricCard}>
                    <span className={styles.metricLabel}>
                      {loc('Per-opponent fold needed', 'Фолд каждого для блефа', 'קיפול נדרש מכל יריב')}
                    </span>
                    <span className={styles.metricValue}>
                      {`${formatNumber(computed.res.estimatedPerOpponentFoldNeededPct, { maximumFractionDigits: 1 })}%`}
                    </span>
                    <span className={styles.metricSub}>
                      {`alpha^(1 / ${computed.res.opponentCount})`}
                    </span>
                  </div>
                </div>

                <ul className={styles.assumptionsList}>
                  {computed.res.assumptions.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            </Panel>
          </>
        )}
      </div>
    </div>
  );
}
