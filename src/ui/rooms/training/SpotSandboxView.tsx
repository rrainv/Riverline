import { useEffect, useMemo, useState } from 'preact/hooks';
import { handLine, potOddsFacts, type PreflopPoolStyle } from '../../../engine-api';
import { langSignal } from '../../../domain/appearance';
import {
  createSandboxStore,
  pendingSandboxPresetSignal,
  pendingSandboxSeedSignal,
  SANDBOX_PRESETS,
  type SandboxStreetId,
} from '../../../domain/training/sandboxStore';
import { getSharedStrategyStore } from '../../../domain/strategy';
import { addPinnedNote } from '../../../domain/notes/pinboardStore';
import { playTableSound } from '../../../domain/audio/tableAudio';
import { formatNumber, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FeltTable, type TableCardSpec, type TableSeat } from '../../kit/felt-table/FeltTable';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel } from '../../kit/panel/Panel';
import { CardPicker } from '../../kit/playing-card/CardPicker';
import { InlineEquityDrawer } from '../equity/InlineEquityDrawer';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './SpotSandboxView.module.css';

type CardEditTarget =
  | { readonly kind: 'hero'; readonly slot: 0 | 1 }
  | { readonly kind: 'board'; readonly slot: 0 | 1 | 2 | 3 | 4 };

function localizedPoolLabel(pool: PreflopPoolStyle): string {
  if (pool === 'loose_calling') return t('settings.game.pool.looseCalling');
  if (pool === 'tight_passive') return t('settings.game.pool.tightPassive');
  return t('settings.game.pool.standard');
}

export function SpotSandboxView() {
  const sandbox = useMemo(() => createSandboxStore(), []);
  const [notice, setNotice] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [equityDrawerOpen, setEquityDrawerOpen] = useState(false);
  const [cardPickerTarget, setCardPickerTarget] = useState<CardEditTarget | null>(null);

  const pendingPreset = pendingSandboxPresetSignal.value;
  useEffect(() => {
    if (!pendingPreset) return;
    sandbox.loadPreset(pendingPreset);
    pendingSandboxPresetSignal.value = null;
  }, [pendingPreset, sandbox]);

  const pendingSeed = pendingSandboxSeedSignal.value;
  useEffect(() => {
    if (!pendingSeed) return;
    sandbox.applyExternalSpot(pendingSeed);
    pendingSandboxSeedSignal.value = null;
    setNotice(null);
  }, [pendingSeed, sandbox]);

  const heroCards = sandbox.heroCardsSignal.value;
  const villainCards = sandbox.villainCardsSignal.value;
  const visibleBoard = sandbox.visibleBoardSignal.value;
  const boardHand = handLine(heroCards, visibleBoard, langSignal.value);
  const street = sandbox.streetSignal.value;
  const potBb = sandbox.currentPotBbSignal.value;
  const heroStack = sandbox.heroRemainingStackBbSignal.value;
  const villainStack = sandbox.villainRemainingStackBbSignal.value;
  const poolStyle = sandbox.poolStyleSignal.value;
  const actions = sandbox.actionsSignal.value;
  const causal = sandbox.causalReportSignal.value;
  const simResult = sandbox.simResultSignal.value;
  const betting = sandbox.bettingSignal.value;
  const coachVisible = sandbox.coachVisibleSignal.value;
  const revealVillain = sandbox.revealVillainSignal.value;
  const handClass = sandbox.heroHandClassSignal.value;

  const lastHeroAct = [...actions].reverse().find((a) => a.actor === 'hero');
  const lastVillainAct = [...actions].reverse().find((a) => a.actor === 'villain');

  // The plan holds preflop rules, so only a preflop fold or raise can become one.
  const preflopAct = [...actions].reverse().find((a) => a.actor === 'hero' && a.street === 'preflop')?.label;
  const planAction = preflopAct === 'Fold' ? 'fold' : preflopAct?.startsWith('Bet') ? 'raise' : null;
  const streetClosed = !betting.over && !betting.canCheckOrBet && !betting.canCall && !betting.canStepVillain;
  const nextStreet = ({ preflop: 'flop', flop: 'turn', turn: 'river', river: null } as const)[street];

  const act = (kind: Parameters<typeof sandbox.submitHeroAction>[0], sound: Parameters<typeof playTableSound>[0]) => {
    playTableSound(sound);
    sandbox.submitHeroAction(kind);
    // The opponent answers a bet or a check without being asked.
    if (sandbox.bettingSignal.value.canStepVillain) sandbox.stepVillainBot();
  };

  const tableSeats: TableSeat[] = [
    {
      id: 'hero',
      name: t('training.sandbox.heroSeat', { pos: sandbox.positionSignal.value }),
      stack: `${formatNumber(heroStack)} bb`,
      emblem: 'hero',
      isHero: true,
      isDealer: sandbox.positionSignal.value === 'BTN',
      actionBubble: lastHeroAct?.label,
      cards: [
        { card: heroCards[0], state: 'face' },
        { card: heroCards[1], state: 'face' },
      ],
    },
    {
      id: 'villain',
      name: t('training.sandbox.villainSeat', { pool: localizedPoolLabel(poolStyle) }),
      stack: `${formatNumber(villainStack)} bb`,
      emblem: 'wave',
      isDealer: sandbox.positionSignal.value !== 'BTN',
      actionBubble: lastVillainAct?.label,
      cards: revealVillain
        ? [
            { card: villainCards[0], state: 'face' },
            { card: villainCards[1], state: 'face' },
          ]
        : [{ state: 'back' }, { state: 'back' }],
    },
  ];

  const boardCards: TableCardSpec[] = visibleBoard.map((c) => ({ card: c, state: 'face' }));

  const streetOptions: Array<{ value: SandboxStreetId; label: string }> = [
    { value: 'preflop', label: t('training.sandbox.street.preflop') },
    { value: 'flop', label: t('training.sandbox.street.flop') },
    { value: 'turn', label: t('training.sandbox.street.turn') },
    { value: 'river', label: t('training.sandbox.street.river') },
  ];

  const poolOptions: Array<{ value: PreflopPoolStyle; label: string }> = [
    { value: 'standard', label: t('settings.game.pool.standard') },
    { value: 'loose_calling', label: t('settings.game.pool.looseCalling') },
    { value: 'tight_passive', label: t('settings.game.pool.tightPassive') },
  ];

  const handlePinRule = async (action: 'fold' | 'raise') => {
    const strategyStore = getSharedStrategyStore();
    await strategyStore.hydrate();
    const pos = sandbox.positionSignal.value === 'BB' ? 'BTN' : sandbox.positionSignal.value;
    await strategyStore.pinHandRule({
      rowId: 'first_in',
      position: pos,
      handClass,
      action,
    });
    setNotice(t('training.sandbox.pinnedNotice', { hand: handClass, action }));
  };

  const handleSaveToReview = async () => {
    const savedId = await sandbox.saveToReview();
    if (savedId) {
      setNotice(t('training.sandbox.savedNotice'));
    }
  };

  const deadCardsForPicker = useMemo(() => {
    const set = new Set<string>([...heroCards, ...visibleBoard]);
    return set;
  }, [heroCards, visibleBoard]);

  const pickerSelectedCard = cardPickerTarget
    ? cardPickerTarget.kind === 'hero'
      ? heroCards[cardPickerTarget.slot]
      : visibleBoard[cardPickerTarget.slot] ?? null
    : null;

  const priceFacts = betting.canCall
    ? {
        requiredPct: Math.round(potOddsFacts(betting.toCallBb * 1000, potBb * 1000).requiredPercent * 10) / 10,
        callLabel: `${formatNumber(betting.toCallBb)} bb`,
        potLabel: `${formatNumber(potBb)} bb`,
      }
    : null;

  return (
    <div className={styles.sandbox}>
      <div className={styles.splitGrid}>
        <Panel
          title={t('training.sandbox.title')}
          tier={{ tier: causal.tier, detail: t('training.sandbox.badge') }}
        >
          <div className={styles.colStack}>
            <div className={styles.barRow}>
              {SANDBOX_PRESETS.map((p) => (
                <ChipButton
                  key={p.id}
                  selected={sandbox.presetIdSignal.value === p.id}
                  onToggle={() => {
                    sandbox.loadPreset(p.id);
                    setNotice(null);
                  }}
                >
                  {t(`training.sandbox.preset.${p.id}` as never)}
                </ChipButton>
              ))}
              <Button
                variant="secondary"
                onClick={() => {
                  playTableSound('card');
                  sandbox.randomizeSpot();
                  setNotice(null);
                }}
              >
                {t('training.sandbox.randomize')}
              </Button>
            </div>

            <div className={styles.table}>
              <FeltTable
                mode="hand"
                ariaLabel={t('training.sandbox.title')}
                seats={tableSeats}
                board={boardCards}
                pot={potBb}
                potUnit="bb"
              />
            </div>

            <div className={styles.barRow}>
              {betting.canCheckOrBet && (
                <>
                  <Button variant="secondary" onClick={() => act('check', 'check')}>
                    {t('training.sandbox.action.check')}
                  </Button>
                  <Button variant="secondary" onClick={() => act('bet_33', 'chip')}>
                    {t('training.sandbox.action.bet33')}
                  </Button>
                  <Button variant="secondary" onClick={() => act('bet_75', 'chip')}>
                    {t('training.sandbox.action.bet75')}
                  </Button>
                </>
              )}
              {betting.canCall && (
                <>
                  <Button variant="secondary" onClick={() => act('fold', 'fold')}>
                    {t('training.sandbox.action.fold')}
                  </Button>
                  <Button variant="secondary" onClick={() => act('call', 'chip')}>
                    {t('training.sandbox.action.call')}
                  </Button>
                </>
              )}
              {betting.canCheckOrBet && betting.canStepVillain && (
                <Button variant="secondary" onClick={() => sandbox.stepVillainBot()}>
                  {t('training.sandbox.stepBot')}
                </Button>
              )}
              {streetClosed && nextStreet && (
                <Button
                  variant="primary"
                  onClick={() => {
                    playTableSound('card');
                    sandbox.rewindToStreet(nextStreet);
                  }}
                >
                  {t(`training.sandbox.deal.${nextStreet}`)}
                </Button>
              )}
              {(betting.over || (streetClosed && !nextStreet)) && (
                <Button variant="primary" onClick={() => sandbox.rewindToStart()}>
                  {t('training.sandbox.playAgain')}
                </Button>
              )}
            </div>

            {actions.length > 0 && (
              <div className={styles.barRow}>
                {actions.map((a, i) => (
                  <Chip key={i}>
                    <PokerNotation>{`${t(`training.sandbox.street.${a.street}` as never)}: ${a.actor === 'hero' ? t('training.sandbox.actorHero') : t('training.sandbox.actorVillain')} ${a.label}`}</PokerNotation>
                  </Chip>
                ))}
              </div>
            )}

            <div className={styles.barRow}>
              <SegmentedControl
                ariaLabel={t('training.sandbox.rewindLabel')}
                options={streetOptions}
                value={street}
                onChange={(val) => sandbox.rewindToStreet(val as SandboxStreetId)}
              />
              <ChipButton selected={setupOpen} onToggle={() => setSetupOpen(!setupOpen)}>
                {t('training.sandbox.setup')}
              </ChipButton>
              <ChipButton selected={equityDrawerOpen} onToggle={() => setEquityDrawerOpen((prev) => !prev)}>
                {t('training.sandbox.equityBtn')}
              </ChipButton>
              <ChipButton
                selected={revealVillain}
                onToggle={() => {
                  sandbox.revealVillainSignal.value = !revealVillain;
                }}
              >
                {revealVillain ? t('training.sandbox.hideVillain') : t('training.sandbox.peekVillain')}
              </ChipButton>
            </div>

            {setupOpen && (
              <>
                <div className={styles.barRow}>
                  <span className={styles.cardEditLabel}>{t('training.sandbox.editCardsLabel')}</span>
                  {([0, 1] as const).map((slot) => (
                    <ChipButton
                      key={`hero-${slot}`}
                      selected={cardPickerTarget?.kind === 'hero' && cardPickerTarget.slot === slot}
                      onToggle={() => setCardPickerTarget({ kind: 'hero', slot })}
                    >
                      <PokerNotation>{formatCardGlyph(heroCards[slot])}</PokerNotation>
                    </ChipButton>
                  ))}
                  {visibleBoard.map((card, idx) => (
                    <ChipButton
                      key={`board-${idx}`}
                      selected={cardPickerTarget?.kind === 'board' && cardPickerTarget.slot === idx}
                      onToggle={() => setCardPickerTarget({ kind: 'board', slot: idx as 0 | 1 | 2 | 3 | 4 })}
                    >
                      <PokerNotation>{formatCardGlyph(card)}</PokerNotation>
                    </ChipButton>
                  ))}
                </div>
                <div className={styles.barRow}>
                  <SegmentedControl
                    ariaLabel={t('strategy.playbook.poolLabel')}
                    options={poolOptions}
                    value={poolStyle}
                    onChange={(val) => {
                      sandbox.poolStyleSignal.value = val as PreflopPoolStyle;
                    }}
                  />
                  <ChipButton
                    selected={sandbox.askFirstModeSignal.value}
                    onToggle={() => {
                      sandbox.askFirstModeSignal.value = !sandbox.askFirstModeSignal.value;
                    }}
                  >
                    {t('training.sandbox.askFirst')}
                  </ChipButton>
                </div>
              </>
            )}
          </div>
        </Panel>

        <div className={styles.colStack}>
          <Panel
            label={t('training.sandbox.teacherTitle')}
            title={
              coachVisible
                ? causal.bullets[0]
                  ? t(`training.sandbox.causal.${causal.bullets[0].id}.headline` as never, causal.bullets[0].params)
                  : (boardHand ?? t('training.sandbox.causal.none'))
                : t('training.sandbox.askFirst')
            }
            tier={{ tier: causal.tier }}
          >
            {!coachVisible ? (
              <div className={styles.wellCard}>
                <p className={styles.wellBody}>{t('training.sandbox.askPrompt')}</p>
              </div>
            ) : (
              <div className={styles.colStack}>
                <div className={styles.coachHeader}>
                  <Lamp mood="curious" size={44} />
                  <p className={styles.wellSub}>
                    <PokerNotation>{`${handClass} · ${sandbox.positionSignal.value} · ${formatNumber(sandbox.stackBbSignal.value)} BB`}</PokerNotation>
                  </p>
                </div>
                {boardHand && causal.bullets.length > 0 && <p className={styles.wellBody}>{boardHand}</p>}
                {causal.bullets.map((b) => (
                  <div key={b.id} className={styles.wellCard}>
                    <h4 className={styles.wellTitle}>
                      {t(`training.sandbox.causal.${b.id}.headline` as never, b.params)}
                    </h4>
                    <p className={styles.wellSub}>
                      {t(`training.sandbox.causal.${b.id}.detail` as never, b.params)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {coachVisible && (
            <Panel
              title={
                simResult
                  ? t('training.sandbox.simDisclaimer', {
                      trials: formatNumber(simResult.trials),
                      pool: localizedPoolLabel(poolStyle),
                    })
                  : t('training.sandbox.simTitle')
              }
              tier={{ tier: 'estimated', detail: t('training.sandbox.simTierDetail') }}
            >
              {simResult ? (
                <table className={styles.simTable}>
                  <thead>
                    <tr>
                      <th>{t('training.sandbox.simCol.line')}</th>
                      <th>{t('training.sandbox.simCol.foldPct')}</th>
                      <th>{t('training.sandbox.simCol.winPct')}</th>
                      <th>{t('training.sandbox.simCol.simNet')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {simResult.lines.map((line) => (
                      <tr key={line.lineId}>
                        <td>
                          <PokerNotation>
                            {t(`training.sandbox.simLine.${line.lineId}` as never, {
                              size: formatNumber(line.betSizeBb),
                            })}
                          </PokerNotation>
                        </td>
                        <td>{`${formatNumber(line.foldOutPct)}%`}</td>
                        <td>{`${formatNumber(line.showdownWinPct)}%`}</td>
                        <td>
                          <PokerNotation>
                            {`${line.simulatedNetBb >= 0 ? '+' : ''}${formatNumber(line.simulatedNetBb)} bb`}
                          </PokerNotation>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className={styles.colStack}>
                  <p className={styles.wellSub}>{t('training.sandbox.simEmptyHint')}</p>
                  <div className={styles.barRow}>
                    <Button variant="secondary" onClick={() => sandbox.runMonteCarloSimulation(1_500)}>
                      {t('training.sandbox.runSim')}
                    </Button>
                  </div>
                </div>
              )}
            </Panel>
          )}

          <Panel title={t('training.sandbox.keepTitle')}>
            <div className={styles.colStack}>
              <div className={styles.barRow}>
                <Button variant="secondary" onClick={() => void handleSaveToReview()}>
                  {t('training.sandbox.saveReview')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    const firstBullet = causal.bullets[0];
                    addPinnedNote({
                      title: `${handClass} · ${sandbox.positionSignal.value} (${formatNumber(sandbox.stackBbSignal.value)} BB)`,
                      body: firstBullet
                        ? t(`training.sandbox.causal.${firstBullet.id}.headline` as never, firstBullet.params)
                        : (boardHand ?? t('training.sandbox.causal.none')),
                      sourceRoom: 'sandbox',
                      handClass,
                    });
                    setNotice(t('pinboard.pinnedNotice'));
                  }}
                >
                  {t('pinboard.pinBtn')}
                </Button>
                {planAction && (
                  <Button variant="secondary" onClick={() => void handlePinRule(planAction)}>
                    {t('training.sandbox.pinRule')}
                  </Button>
                )}
              </div>
              {notice && <p className={styles.notice}>{notice}</p>}
            </div>
          </Panel>
        </div>
      </div>
      <CardPicker
        open={cardPickerTarget !== null}
        onClose={() => setCardPickerTarget(null)}
        title={
          cardPickerTarget?.kind === 'hero'
            ? t('training.sandbox.editHeroCard', { slot: cardPickerTarget.slot + 1 })
            : t('training.sandbox.editBoardCard', { slot: (cardPickerTarget?.slot ?? 0) + 1 })
        }
        deadCards={deadCardsForPicker}
        selectedCard={pickerSelectedCard}
        onSelectCard={(card) => {
          if (!card || !cardPickerTarget) return;
          if (cardPickerTarget.kind === 'hero') {
            sandbox.setHeroCard(cardPickerTarget.slot, card);
          } else {
            sandbox.setBoardCard(cardPickerTarget.slot, card);
          }
          setCardPickerTarget(null);
        }}
      />

      <InlineEquityDrawer
        open={equityDrawerOpen}
        onToggle={() => setEquityDrawerOpen((prev) => !prev)}
        onClose={() => setEquityDrawerOpen(false)}
        heroCards={heroCards}
        baseBoard={visibleBoard}
        revealedVillainCards={revealVillain ? villainCards : null}
        villainLabel={t('training.sandbox.villainSeat', { pool: localizedPoolLabel(poolStyle) })}
        defaultSource={revealVillain ? 'showed' : 'standard'}
        priceFacts={priceFacts}
      />
    </div>
  );
}
