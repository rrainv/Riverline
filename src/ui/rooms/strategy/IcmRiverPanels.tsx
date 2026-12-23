import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  computeMultiwayFixedResponseBetEv,
  expandHandClassesToComboMap,
  solveRiverSubgameExactIcm,
} from '../../../engine-api';
import { formatNumber, loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { Lamp } from '../../kit/lamp/Lamp';
import { MixBar, type MixSegment } from '../../kit/mix-bar/MixBar';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { Stepper } from '../../kit/stepper/Stepper';
import styles from './StrategyRoom.module.css';
import { localizeSolverLabel, type PostflopSolverModel } from './postflopSolverModel';

/** River solving under tournament payouts, and the multiway view. */
export function IcmRiverPanels({ model }: { model: PostflopSolverModel }) {
  const { icmStackOop, setIcmStackOop, icmStackIp, setIcmStackIp, icmPotBb, setIcmPotBb, icmResult, setIcmResult, mwPlayers, setMwPlayers, mwPotBb, setMwPotBb, mwBetBb, setMwBetBb, mwEqAll, setMwEqAll, mwEqOne, setMwEqOne } = model;
  return (
    <>
        <div className={styles.splitGrid}>
          <div className={styles.colStack}>
            <Panel
              title={
                <PokerTerm term="icm">
                  {loc('Exact River ICM Solver (Malmuth-Harville)', 'Точный ICM-солвер ривера', 'סולבר ICM מדויק לריבר')}
                </PokerTerm>
              }
              tier={{
                tier: 'exact',
                detail: icmResult
                  ? `NashConv ${formatNumber(icmResult.nashConvPctAllInSwing, { maximumFractionDigits: 3 })}% swing`
                  : 'General-sum $EV',
              }}
            >
              <p className={styles.panelDesc}>
                4-player bubble (payouts 50 / 30 / 20, other stacks 12 bb & 30 bb) on K♠ Q♦ 7♣ 2♥ 4♠
              </p>
              <div className={styles.rangeCompareStack}>
                <div className={styles.rangeCompareHead}>
                  <span>{loc('Prize pool payout split', 'Распределение призовых', 'חלוקת פרסים')}</span>
                  <PokerNotation>1st 50% · 2nd 30% · 3rd 20% · 4th 0%</PokerNotation>
                </div>
                <div className={styles.payoutBar} aria-hidden="true">
                  <span className={styles.payoutFirst} style={{ inlineSize: '50%' }} />
                  <span className={styles.payoutSecond} style={{ inlineSize: '30%' }} />
                  <span className={styles.payoutThird} style={{ inlineSize: '20%' }} />
                  <span className={styles.payoutBubble} style={{ inlineSize: '8%' }} />
                </div>
                {(() => {
                  const totalChips = Math.max(1, icmStackOop + icmStackIp + 12 + 30);
                  return (
                    <div className={styles.chipGroup}>
                      <Chip>
                        <PokerNotation>
                          {`${loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)')}: ${Math.round((icmStackOop / totalChips) * 100)}% chips`}
                        </PokerNotation>
                      </Chip>
                      <Chip>
                        <PokerNotation>
                          {`${loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)')}: ${Math.round((icmStackIp / totalChips) * 100)}% chips`}
                        </PokerNotation>
                      </Chip>
                      <Chip>
                        <PokerNotation>{`Pot ${icmPotBb} bb · SPR ${(Math.min(icmStackOop, icmStackIp) / Math.max(1, icmPotBb)).toFixed(1)}`}</PokerNotation>
                      </Chip>
                    </div>
                  );
                })()}
              </div>
              <div className={styles.rulesControls}>
                <Stepper
                  label={loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)')}
                  ariaLabel={loc('Stack of the first to act', 'Стек первого', 'הסטאק של הראשון')}
                  value={icmStackOop}
                  onChange={setIcmStackOop}
                  min={5}
                  max={100}
                  step={5}
                  unit="bb"
                />
                <Stepper
                  label={loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)')}
                  ariaLabel={loc('Stack of the last to act', 'Стек последнего', 'הסטאק של האחרון')}
                  value={icmStackIp}
                  onChange={setIcmStackIp}
                  min={5}
                  max={100}
                  step={5}
                  unit="bb"
                />
                <Stepper
                  label={loc('Pot', 'Банк', 'קופה')}
                  ariaLabel={loc('Pot', 'Банк', 'קופה')}
                  value={icmPotBb}
                  onChange={setIcmPotBb}
                  min={2}
                  max={60}
                  step={2}
                  unit="bb"
                />
                <Button
                  variant="primary"
                  onClick={() => {
                    playTableSound('chip');
                    const eff = Math.min(icmStackOop, icmStackIp);
                    const res = solveRiverSubgameExactIcm(
                      {
                        spotId: 'ui-river-icm-bubble',
                        board: ['Ks', 'Qd', '7c', '2h', '4s'],
                        potBb: icmPotBb,
                        effectiveStackBb: eff,
                        oopRangeByCombo: expandHandClassesToComboMap(['KK', 'QJs', '98s']),
                        ipRangeByCombo: expandHandClassesToComboMap(['AA', 'AQo', '87s']),
                        betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
                      },
                      {
                        stacksBb: [icmStackOop, icmStackIp, 12, 30],
                        oopSeatIndex: 0,
                        ipSeatIndex: 1,
                        payouts: [50, 30, 20],
                      },
                      { alpha: 1.5, beta: 0, gamma: 2, iterations: 200 },
                    );
                    setIcmResult(res);
                  }}
                >
                  {loc('Solve with prizes', 'Решить с призовыми', 'פתור עם הפרסים')}
                </Button>
              </div>

              {icmResult && (
                <>
                  <PanelSection label={loc('First (OOP) Root ICM Mix', 'Микс первого (OOP) по ICM', 'מיקס ראשון (OOP) לפי ICM')}>
                    <MixBar
                      wipeKey={Math.round(icmResult.oopEvPrize * 1000)}
                      segments={icmResult.rootActions
                        .filter((a) => a.frequency > 0.005)
                        .map((a, idx): MixSegment => ({
                          id: `icm-act-${idx}`,
                          pct: a.frequency * 100,
                          label: `${localizeSolverLabel(a.label)} ${formatNumber(Math.round(a.frequency * 100))}%`,
                          tone:
                            a.label === 'Check'
                              ? 'call'
                              : a.label === 'All-in'
                                ? 'raise3'
                                : idx <= 1
                                  ? 'raise1'
                                  : 'raise2',
                        }))}
                    />
                  </PanelSection>
                  <FactTileRow columns={3}>
                    <FactTile label={loc('First (OOP) $EV', 'Первый (OOP) $EV', 'ראשון (OOP) $EV')} value={icmResult.oopEvPrize} decimals={2} unit="$" instant />
                    <FactTile label={loc('Last (IP) $EV', 'Последний (IP) $EV', 'אחרון (IP) $EV')} value={icmResult.ipEvPrize} decimals={2} unit="$" instant />
                    <FactTile
                      label={loc('Distance from perfect', 'Отклонение от идеала', 'מרחק ממושלם')}
                      value={icmResult.nashConvPctAllInSwing}
                      decimals={3}
                      unit="%"
                      instant
                    />
                  </FactTileRow>
                </>
              )}
            </Panel>
          </div>

          <div className={styles.colStack}>
            {(() => {
              const mw = computeMultiwayFixedResponseBetEv({
                potBb: mwPotBb,
                betBb: mwBetBb,
                playersInPot: mwPlayers,
                heroEquityVsAll: mwEqAll / 100,
                heroEquityVsOneCaller: mwEqOne / 100,
                checkRealization: 1.0,
              });
              return (
                <Panel
                  title={
                    <PokerTerm term="mdf">
                      {loc('Multiway Fixed-Response Best Response', 'Мультипот: Best Response (MDF)', 'מולטי-וויי: תגובת נגד ו-MDF')}
                    </PokerTerm>
                  }
                  tier={{ tier: 'estimated', detail: loc('one street, every defender alike', 'один стрит, все защищаются одинаково', 'רחוב אחד, כל המגינים זהים') }}
                >
                  <div className={styles.rulesControls}>
                    <Stepper
                      label={loc('Players in the pot', 'Игроков в банке', 'שחקנים בקופה')}
                      ariaLabel={loc('Players in the pot', 'Игроков в банке', 'שחקנים בקופה')}
                      value={mwPlayers}
                      onChange={setMwPlayers}
                      min={2}
                      max={6}
                      step={1}
                    />
                    <Stepper
                      label={loc('Pot', 'Банк', 'קופה')}
                      ariaLabel={loc('Pot', 'Банк', 'קופה')}
                      value={mwPotBb}
                      onChange={setMwPotBb}
                      min={2}
                      max={100}
                      step={1}
                      unit="bb"
                    />
                    <Stepper
                      label={loc('Bet', 'Бет', 'בט')}
                      ariaLabel={loc('Bet', 'Бет', 'בט')}
                      value={mwBetBb}
                      onChange={setMwBetBb}
                      min={1}
                      max={100}
                      step={0.5}
                      unit="bb"
                    />
                    <Stepper
                      label={loc('Your equity if all call', 'Ваше эквити против всех', 'האקוויטי שלך מול כולם')}
                      ariaLabel={loc('Your equity if all call', 'Ваше эквити против всех', 'האקוויטי שלך מול כולם')}
                      value={mwEqAll}
                      onChange={setMwEqAll}
                      min={5}
                      max={95}
                      step={1}
                      unit="%"
                    />
                    <Stepper
                      label={loc('Your equity against one caller', 'Ваше эквити против одного', 'האקוויטי שלך מול אחד')}
                      ariaLabel={loc('Your equity against one caller', 'Ваше эквити против одного', 'האקוויטי שלך מול אחד')}
                      value={mwEqOne}
                      onChange={setMwEqOne}
                      min={5}
                      max={95}
                      step={1}
                      unit="%"
                    />
                  </div>
                  <div className={styles.solverCoachBanner}>
                    <Lamp size={28} mood={mw.recommendedAction === 'bet' ? 'approving' : 'thinking'} />
                    <p className={styles.solverCoachText}>
                      {mw.recommendedAction === 'bet'
                        ? loc(`Betting is worth ${formatNumber(mw.evDeltaBb, { maximumFractionDigits: 2 })} bb more than checking. Everyone folds ${formatNumber(Math.round(mw.foldAllProb * 100))}% of the time.`, `Бет ценнее чека на ${formatNumber(mw.evDeltaBb, { maximumFractionDigits: 2 })} bb. Все пасуют в ${formatNumber(Math.round(mw.foldAllProb * 100))}% случаев.`, `הימור שווה ${formatNumber(mw.evDeltaBb, { maximumFractionDigits: 2 })} bb יותר מצ׳ק. כולם מקפלים ב-${formatNumber(Math.round(mw.foldAllProb * 100))}% מהמקרים.`)
                        : loc(`Checking is worth ${formatNumber(Math.abs(mw.evDeltaBb), { maximumFractionDigits: 2 })} bb more than betting. Everyone folds only ${formatNumber(Math.round(mw.foldAllProb * 100))}% of the time.`, `Чек ценнее бета на ${formatNumber(Math.abs(mw.evDeltaBb), { maximumFractionDigits: 2 })} bb. Все пасуют лишь в ${formatNumber(Math.round(mw.foldAllProb * 100))}% случаев.`, `צ׳ק שווה ${formatNumber(Math.abs(mw.evDeltaBb), { maximumFractionDigits: 2 })} bb יותר מהימור. כולם מקפלים רק ב-${formatNumber(Math.round(mw.foldAllProb * 100))}% מהמקרים.`)}
                    </p>
                  </div>
                  <FactTileRow columns={3}>
                    <FactTile label={loc('Value of betting', 'Ценность бета', 'ערך ההימור')} value={mw.evBetBb} decimals={2} unit="bb" instant />
                    <FactTile label={loc('Value of checking', 'Ценность чека', 'ערך הצ׳ק')} value={mw.evCheckBb} decimals={2} unit="bb" instant />
                    <FactTile
                      label={<PokerTerm term="mdf">{loc('Shared MDF', 'Общий MDF', 'MDF משותף')}</PokerTerm>}
                      value={mw.sharedMdfPerDefender * 100}
                      decimals={1}
                      unit="%"
                      instant
                    />
                  </FactTileRow>
                </Panel>
              );
            })()}
          </div>
        </div>
    </>
  );
}
