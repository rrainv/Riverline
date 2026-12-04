import { useMemo, useState } from 'preact/hooks';
import type { PreflopPoolStyle } from '../../../engine-api';
import {
  createSandboxStore,
  SANDBOX_PRESETS,
  type SandboxStreetId,
} from '../../../domain/training/sandboxStore';
import { getSharedStrategyStore } from '../../../domain/strategy';
import { formatNumber, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FeltTable, type TableCardSpec, type TableSeat } from '../../kit/felt-table/FeltTable';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel } from '../../kit/panel/Panel';
import styles from './SpotSandboxView.module.css';

function localizedPoolLabel(pool: PreflopPoolStyle): string {
  if (pool === 'loose_calling') return t('settings.game.pool.looseCalling');
  if (pool === 'tight_passive') return t('settings.game.pool.tightPassive');
  return t('settings.game.pool.standard');
}

export function SpotSandboxView() {
  const sandbox = useMemo(() => createSandboxStore(), []);
  const [notice, setNotice] = useState<string | null>(null);

  const heroCards = sandbox.heroCardsSignal.value;
  const villainCards = sandbox.villainCardsSignal.value;
  const visibleBoard = sandbox.visibleBoardSignal.value;
  const street = sandbox.streetSignal.value;
  const potBb = sandbox.currentPotBbSignal.value;
  const heroStack = sandbox.heroRemainingStackBbSignal.value;
  const villainStack = sandbox.villainRemainingStackBbSignal.value;
  const poolStyle = sandbox.poolStyleSignal.value;
  const gear = sandbox.stackGearSignal.value;
  const actions = sandbox.actionsSignal.value;
  const causal = sandbox.causalReportSignal.value;
  const simResult = sandbox.simResultSignal.value;
  const coachVisible = sandbox.coachVisibleSignal.value;
  const revealVillain = sandbox.revealVillainSignal.value;
  const handClass = sandbox.heroHandClassSignal.value;

  const lastHeroAct = [...actions].reverse().find((a) => a.actor === 'hero');
  const lastVillainAct = [...actions].reverse().find((a) => a.actor === 'villain');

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

  const handlePinRule = async () => {
    const strategyStore = getSharedStrategyStore();
    await strategyStore.hydrate();
    const pos = sandbox.positionSignal.value === 'BB' ? 'BTN' : sandbox.positionSignal.value;
    const action = lastHeroAct?.label === 'Fold' ? 'fold' : 'raise';
    await strategyStore.pinHandRule({
      rowId: 'first_in',
      position: pos,
      handClass,
      action,
    });
    setNotice(t('training.sandbox.pinnedNotice', { hand: handClass, action }));
  };

  return (
    <div className={styles.sandbox}>
      <Panel
        label={t('training.sandbox.eyebrow')}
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
            <Button variant="secondary" onClick={() => sandbox.randomizeSpot()}>
              {t('training.sandbox.randomize')}
            </Button>
          </div>

          <div className={styles.barRow}>
            <SegmentedControl
              ariaLabel={t('training.sandbox.rewindLabel')}
              options={streetOptions}
              value={street}
              onChange={(val) => sandbox.rewindToStreet(val as SandboxStreetId)}
            />
            <SegmentedControl
              ariaLabel={t('strategy.playbook.poolLabel')}
              options={poolOptions}
              value={poolStyle}
              onChange={(val) => {
                sandbox.poolStyleSignal.value = val as PreflopPoolStyle;
              }}
            />
            <Chip>{t(`strategy.playbook.tab.${gear.id}` as never)}</Chip>
            <ChipButton
              selected={sandbox.askFirstModeSignal.value}
              onToggle={() => {
                sandbox.askFirstModeSignal.value = !sandbox.askFirstModeSignal.value;
              }}
            >
              {sandbox.askFirstModeSignal.value
                ? t('training.sandbox.askFirst')
                : t('training.sandbox.showCoach')}
            </ChipButton>
          </div>
        </div>
      </Panel>

      <div className={styles.splitGrid}>
        <Panel
          label={t('training.sandbox.badge')}
          title={t('training.sandbox.potTitle', { pot: formatNumber(potBb) })}
        >
          <div className={styles.colStack}>
            <FeltTable
              mode="hand"
              ariaLabel={t('training.sandbox.title')}
              seats={tableSeats}
              board={boardCards}
              pot={potBb}
              potUnit="bb"
            />

            <div className={styles.barRow}>
              <Button variant="secondary" onClick={() => sandbox.submitHeroAction('check')}>
                {t('training.sandbox.action.check')}
              </Button>
              <Button variant="primary" onClick={() => sandbox.submitHeroAction('bet_33')}>
                {t('training.sandbox.action.bet33')}
              </Button>
              <Button variant="secondary" onClick={() => sandbox.submitHeroAction('bet_75')}>
                {t('training.sandbox.action.bet75')}
              </Button>
              <Button variant="secondary" onClick={() => sandbox.submitHeroAction('call')}>
                {t('training.sandbox.action.call')}
              </Button>
              <Button variant="secondary" onClick={() => sandbox.submitHeroAction('fold')}>
                {t('training.sandbox.action.fold')}
              </Button>
              <Button variant="secondary" onClick={() => sandbox.stepVillainBot()}>
                {t('training.sandbox.stepBot')}
              </Button>
              <ChipButton
                selected={revealVillain}
                onToggle={() => {
                  sandbox.revealVillainSignal.value = !revealVillain;
                }}
              >
                {revealVillain
                  ? t('training.sandbox.hideVillain')
                  : t('training.sandbox.peekVillain')}
              </ChipButton>
            </div>

            {actions.length > 0 && (
              <div className={styles.actionLog}>
                {actions.map((a, i) => (
                  <Chip key={i}>
                    <PokerNotation>{`${t(`training.sandbox.street.${a.street}` as never)}: ${a.actor === 'hero' ? t('training.sandbox.actorHero') : t('training.sandbox.actorVillain')} ${a.label}`}</PokerNotation>
                  </Chip>
                ))}
              </div>
            )}

            <div className={styles.barRow}>
              <Button variant="secondary" onClick={() => void handlePinRule()}>
                {t('training.sandbox.pinRule')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  sandbox.runMonteCarloSimulation(1_500);
                }}
              >
                {t('training.sandbox.runSim')}
              </Button>
            </div>
            {notice && <p className={styles.notice}>{notice}</p>}
          </div>
        </Panel>

        <div className={styles.colStack}>
          <Panel
            label={t('training.sandbox.teacherTitle')}
            title={
              coachVisible
                ? causal.bullets[0]
                  ? t(`training.sandbox.causal.${causal.bullets[0].id}.headline` as never, causal.bullets[0].params)
                  : causal.summary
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
              label={t('training.sandbox.simTitle')}
              title={
                simResult
                  ? t('training.sandbox.simDisclaimer', {
                      trials: formatNumber(simResult.trials),
                      pool: localizedPoolLabel(poolStyle),
                    })
                  : t('training.sandbox.runSim')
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
                <div className={styles.wellCard}>
                  <p className={styles.wellSub}>{t('training.sandbox.simEmptyHint')}</p>
                </div>
              )}
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
