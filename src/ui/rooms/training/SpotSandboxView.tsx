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
      name: `Hero (${sandbox.positionSignal.value})`,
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
      name: `Villain (${poolStyle})`,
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
    { value: 'preflop', label: 'Preflop' },
    { value: 'flop', label: 'Flop' },
    { value: 'turn', label: 'Turn' },
    { value: 'river', label: 'River' },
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
                {p.label}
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
            <Chip>{gear.label}</Chip>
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
        <Panel label={t('training.sandbox.badge')} title={`Pot ${formatNumber(potBb)} bb`}>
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
                Check
              </Button>
              <Button variant="primary" onClick={() => sandbox.submitHeroAction('bet_33')}>
                Bet 33%
              </Button>
              <Button variant="secondary" onClick={() => sandbox.submitHeroAction('bet_75')}>
                Bet 75%
              </Button>
              <Button variant="secondary" onClick={() => sandbox.submitHeroAction('call')}>
                Call
              </Button>
              <Button variant="secondary" onClick={() => sandbox.submitHeroAction('fold')}>
                Fold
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
                {revealVillain ? 'Hide villain' : 'Peek villain'}
              </ChipButton>
            </div>

            {actions.length > 0 && (
              <div className={styles.actionLog}>
                {actions.map((a, i) => (
                  <Chip key={i}>
                    <PokerNotation>{`${a.street}: ${a.actor === 'hero' ? 'Hero' : 'Villain'} ${a.label}`}</PokerNotation>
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
            title={coachVisible ? causal.summary : t('training.sandbox.askFirst')}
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
                    <h4 className={styles.wellTitle}>{b.headline}</h4>
                    <p className={styles.wellSub}>{b.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {coachVisible && (
            <Panel
              label={t('training.sandbox.simTitle')}
              title={simResult ? simResult.disclaimer : t('training.sandbox.runSim')}
              tier={{ tier: 'estimated', detail: 'vs. opponent model' }}
            >
              {simResult ? (
                <table className={styles.simTable}>
                  <thead>
                    <tr>
                      <th>Line</th>
                      <th>Fold %</th>
                      <th>Win %</th>
                      <th>Sim Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {simResult.lines.map((line) => (
                      <tr key={line.lineId}>
                        <td>
                          <PokerNotation>
                            {line.lineId === 'check_call'
                              ? 'Check'
                              : line.lineId === 'bet_33'
                                ? `Bet 33% (${line.betSizeBb} bb)`
                                : `Bet 75% (${line.betSizeBb} bb)`}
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
                  <p className={styles.wellSub}>
                    Compare Check, Bet 33%, and Bet 75% across 1,500 seeded Monte Carlo runouts against the active table pool model.
                  </p>
                </div>
              )}
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
