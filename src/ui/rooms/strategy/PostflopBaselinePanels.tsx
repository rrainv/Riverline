import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  getPostflopRule,
  POSTFLOP_RULE_LINES,
  POSTFLOP_RULE_TEXTURES,
  resetPostflopPlaybook,
  runStrategyPlaybookTest,
  updatePostflopRule,
  type PostflopRuleTextureId,
  type StrategyTestOpponentId,
} from '../../../domain/strategy';
import {
  PUSHFOLD_REFERENCE_TABLE,
} from '../../../engine-api';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { TextField } from '../../kit/input/TextField';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { Stepper } from '../../kit/stepper/Stepper';
import styles from './StrategyRoom.module.css';
import { SIZE_PRESETS, type PostflopSolverModel } from './postflopSolverModel';

/** The heuristic flop baseline tab. */
export function PostflopBaselinePanels({ model }: { model: PostflopSolverModel }) {
  const { selectedTexture, setSelectedTexture, testOpponent, setTestOpponent, testReport, setTestReport, onDrillTexture } = model;
  return (
    <>
        <div className={styles.splitGrid}>
          <div className={styles.colStack}>
            <Panel
              title={t('strategy.postflop.heading')}
              tier={{ tier: 'estimated', detail: t('strategy.postflop.tierDetail') }}
            >
              <div className={styles.rulesControls}>
                <SegmentedControl<PostflopRuleTextureId>
                  ariaLabel={t('strategy.postflop.textureAria')}
                  value={selectedTexture}
                  onChange={(val) => setSelectedTexture(val)}
                  options={POSTFLOP_RULE_TEXTURES.map((tex) => ({
                    value: tex,
                    label: t(`training.drill.texture.${tex}` as 'training.drill.texture.dry'),
                  }))}
                />
                {onDrillTexture && (
                  <Button variant="secondary" onClick={() => onDrillTexture(selectedTexture)}>
                    {t('strategy.postflop.drillTextureBtn')}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => resetPostflopPlaybook()}>
                  {t('strategy.postflop.resetBtn')}
                </Button>
              </div>

              <div className={styles.colStack}>
                {POSTFLOP_RULE_LINES.map((lineId) => {
                  const rule = getPostflopRule(selectedTexture, lineId);
                  return (
                    <PanelSection
                      key={`${selectedTexture}-${lineId}`}
                      label={t(`strategy.postflop.line.${lineId}` as 'strategy.postflop.line.flop_cbet_ip')}
                    >
                      <div className={styles.rulesControls}>
                        <Stepper
                          label={t('strategy.postflop.targetFreqLabel')}
                          ariaLabel={t('strategy.postflop.targetFreqLabel')}
                          value={rule.targetFreqPct}
                          onChange={(pct) => updatePostflopRule(selectedTexture, lineId, { targetFreqPct: pct })}
                          min={0}
                          max={100}
                          step={5}
                          unit="%"
                        />
                        <div className={styles.chipGroup}>
                          {SIZE_PRESETS.map((sz) => (
                            <ChipButton
                              key={sz}
                              selected={rule.sizeLabel === sz}
                              onToggle={() => updatePostflopRule(selectedTexture, lineId, { sizeLabel: sz })}
                            >
                              <PokerNotation>{sz}</PokerNotation>
                            </ChipButton>
                          ))}
                        </div>
                      </div>
                      <TextField
                        ariaLabel={t('strategy.postflop.noteLabel')}
                        value={rule.note}
                        placeholder={t('strategy.postflop.notePlaceholder')}
                        onValueChange={(nextNote: string) =>
                          updatePostflopRule(selectedTexture, lineId, { note: nextNote })
                        }
                      />
                    </PanelSection>
                  );
                })}
              </div>
            </Panel>
          </div>

          <div className={styles.colStack}>
            <Panel
              title={<PokerTerm term="node_lock">{t('strategy.tester.heading')}</PokerTerm>}
              tier={{
                tier: 'estimated',
                detail: testReport
                  ? t('strategy.tester.tierRan', { ms: formatNumber(testReport.elapsedMs) })
                  : t('strategy.tester.tierIdle'),
              }}
            >
              <p className={styles.panelDesc}>{t('strategy.tester.subtitle')}</p>
              <div className={styles.chipGroup}>
                {(
                  [
                    ['realistic_rec', 'strategy.solver.exploit.realisticRec'],
                    ['gto', 'strategy.solver.exploit.gto'],
                    ['calling_station', 'strategy.solver.exploit.station'],
                    ['nit', 'strategy.solver.exploit.nit'],
                    ['maniac', 'strategy.solver.exploit.maniac'],
                  ] as const
                ).map(([oid, key]) => (
                  <ChipButton
                    key={`test-opp-${oid}`}
                    selected={testOpponent === oid}
                    onToggle={() => setTestOpponent(oid as StrategyTestOpponentId)}
                  >
                    {t(key)}
                  </ChipButton>
                ))}
              </div>
              <div className={styles.rulesControls}>
                <Button
                  variant="primary"
                  onClick={() => {
                    playTableSound('confirm');
                    setTestReport(runStrategyPlaybookTest(testOpponent));
                  }}
                >
                  {t('strategy.tester.runBtn')}
                </Button>
              </div>

              {testReport && (
                <div className={styles.colStack}>
                  <FactTileRow>
                    <FactTile
                      label={t('strategy.tester.totalLossLabel')}
                      value={testReport.totalEvLossVsGtoBb}
                      decimals={2}
                      unit="bb"
                      instant
                    />
                    <FactTile
                      label={t('strategy.tester.avgBb100Label')}
                      value={testReport.avgEvLossBb100}
                      decimals={1}
                      unit="bb/100"
                      instant
                    />
                  </FactTileRow>

                  <PanelSection label={t('strategy.tester.topLeaksHeading')}>
                    <div className={styles.colStack}>
                      {testReport.topLeaks.map((spot) => (
                        <div key={`leak-${spot.texture}`} className={styles.rulesBar}>
                          <div className={styles.chipGroup}>
                            <Chip>{t(`training.drill.texture.${spot.texture}` as 'training.drill.texture.dry')}</Chip>
                            <Chip>
                              <PokerNotation>
                                {`${spot.yourBetPct}% vs GTO ${spot.gtoBetPct}%`}
                              </PokerNotation>
                            </Chip>
                            <Chip>
                              <PokerNotation>
                                {`-${formatNumber(spot.evLossBb100, { maximumFractionDigits: 1 })} bb/100`}
                              </PokerNotation>
                            </Chip>
                            {testReport.opponentArchetype !== 'gto' && (
                              <Chip>
                                <PokerNotation>
                                  {t('strategy.tester.poolDelta', {
                                    delta: `${spot.poolDeltaBb >= 0 ? '+' : ''}${formatNumber(spot.poolDeltaBb, { maximumFractionDigits: 2 })}`,
                                  })}
                                </PokerNotation>
                              </Chip>
                            )}
                          </div>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              updatePostflopRule(spot.texture, spot.recommendedLineId, {
                                targetFreqPct: spot.recommendedPct,
                              });
                              setTestReport(runStrategyPlaybookTest(testOpponent));
                            }}
                          >
                            {t('strategy.tester.applyFixBtn', {
                              pct: formatNumber(spot.recommendedPct),
                            })}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </PanelSection>
                </div>
              )}
            </Panel>

            <Panel
              title={t('strategy.pushfold.heading')}
              tier={{
                tier: 'estimated',
                detail: loc('offline Nash reference', 'офлайн-расчёт Нэша', 'ייחוס נאש אופליין'),
              }}
            >
              <div className={styles.chipGroup}>
                {PUSHFOLD_REFERENCE_TABLE.map((row) => (
                  <Chip key={`pf-${row.stackBb}`}>
                    <PokerNotation>
                      {`${row.stackBb}bb · SB ${row.sbJamPct}% / BB ${row.bbCallPct}%`}
                    </PokerNotation>
                  </Chip>
                ))}
              </div>
            </Panel>
          </div>
        </div>
    </>
  );
}
