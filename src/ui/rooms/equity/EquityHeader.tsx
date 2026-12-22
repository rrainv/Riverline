import {
  DEFAULT_INTERACTIVE_SAMPLES,
  REFINED_INTERACTIVE_SAMPLES,
} from '../../../domain/equity';
import {
  parsePlayerHandInput,
} from '../../../domain/shorthand';
import { navigateTo } from '../../../domain/shellState';
import { getSharedEngineClient } from '../../../engine-api';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { TierBadge } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import styles from './EquityRoom.module.css';
import { type EquityRoomModel } from './equityRoomModel';

/** Title and the room's actions. */
export function EquityHeader({ model }: { model: EquityRoomModel }) {
  const { effBoard, players, equitySnap, refined, customDeadCards, potBeforeBetBb, remainingStackBb, canEvaluate, methodTier, methodDetail, handleSave, presetsOpen, setPresetsOpen, savedConfirmed, store, onDrillMatchup, onSolveSpot, returnLabel, onReturnToOrigin } = model;
  return (
    <>
      <header className={styles.roomHeader}>
        <div className={styles.headingGroup}>
          <h1 id="equity-room-heading" className={styles.roomTitle}>
            {t('equity.title')}
          </h1>
          <p className={styles.roomSubtitle}>{t('equity.subtitle')}</p>
        </div>

        <div className={styles.headerControls}>
          <TierBadge tier={methodTier} detail={methodDetail} />
          <p className={styles.notEv}>
            <PokerTerm term="equity">{t('equity.notEv')}</PokerTerm>
          </p>
          <div className={styles.headerActions}>
            {returnLabel && onReturnToOrigin && (
              <Button variant="secondary" onClick={onReturnToOrigin}>
                {t('equity.actions.backToOrigin', { room: returnLabel })}
              </Button>
            )}
            {onDrillMatchup && (
              <Button variant="secondary" onClick={onDrillMatchup}>
                {t('equity.actions.drillThis')}
              </Button>
            )}
            {(() => {
              const p0 = players[0];
              if (!p0) return null;
              const p0Parsed = parsePlayerHandInput(p0.rawInput, { engine: getSharedEngineClient() });
              if (!p0Parsed.ok || p0Parsed.kind !== 'exact') return null;
              const heroPair: readonly [string, string] = [p0Parsed.cards[0]!, p0Parsed.cards[1]!];
              return (
                <Button
                  variant="secondary"
                  onClick={() => {
                    void import('../../../domain/training').then((m) => {
                      m.queueSandboxSpot({
                        heroCards: heroPair,
                        board: [...effBoard],
                        potBb: potBeforeBetBb,
                        stackBb: remainingStackBb,
                      });
                      m.getSharedTrainingStore().setActiveView('sandbox');
                      navigateTo('training');
                    });
                  }}
                >
                  {t('training.sandbox.openFromBridge')}
                </Button>
              );
            })()}
            {onSolveSpot && (effBoard.length === 4 || effBoard.length === 5) && players.length >= 2 && (
              <Button
                variant="secondary"
                onClick={() => {
                  const p0 = players[0]!;
                  const p1 = players[1]!;
                  onSolveSpot({
                    sourceRoomLabel: t('rooms.equity.nav'),
                    board: [...effBoard],
                    deadCards: [...customDeadCards],
                    oopRangeText: p0.rawInput || 'any',
                    ipRangeText: p1.rawInput || 'any',
                    potBb: potBeforeBetBb,
                    effectiveStackBb: remainingStackBb,
                    summaryLine: `Board ${effBoard.join(' ')} · Pot ${potBeforeBetBb} bb · Stack ${remainingStackBb} bb · ${p0.rawInput} vs ${p1.rawInput}`,
                  });
                }}
              >
                {t('strategy.solver.solveSpotBtn')}
              </Button>
            )}
            {canEvaluate && equitySnap.method === 'estimated' && (
              <Button variant="secondary" onClick={() => store.setRefinedSamples(!refined)}>
                {refined
                  ? t('equity.refined', { count: formatNumber(REFINED_INTERACTIVE_SAMPLES) })
                  : `${t('equity.refine')} (${formatNumber(DEFAULT_INTERACTIVE_SAMPLES)})`}
              </Button>
            )}
            <Button variant="secondary" confirmed={savedConfirmed} onClick={() => void handleSave()}>
              {savedConfirmed ? t('equity.savedNotice') : t('equity.saveMatchup')}
            </Button>
            <ChipButton
              selected={presetsOpen}
              onToggle={() => setPresetsOpen((prev) => !prev)}
            >
              {loc('Presets', 'Пресеты', 'פריסטים')}
            </ChipButton>
            {presetsOpen && (
              <>
                <ChipButton
                  selected={false}
                  onToggle={() => {
                    store.loadExternalMatchup({
                      board: [],
                      players: [
                        { label: 'Hero', rawInput: 'AsAh', isHero: true },
                        { label: 'Villain', rawInput: 'KsKh', isHero: false },
                      ],
                    });
                  }}
                >
                  <PokerNotation>AA vs KK</PokerNotation>
                </ChipButton>
                <ChipButton
                  selected={false}
                  onToggle={() => {
                    store.loadExternalMatchup({
                      board: [],
                      players: [
                        { label: 'Hero', rawInput: 'AsKs', isHero: true },
                        { label: 'Villain', rawInput: 'QcQd', isHero: false },
                      ],
                    });
                  }}
                >
                  <PokerNotation>AKs vs QQ</PokerNotation>
                </ChipButton>
                <ChipButton
                  selected={false}
                  onToggle={() => {
                    store.loadExternalMatchup({
                      board: ['Ks', '8h', '4h'],
                      players: [
                        { label: 'Hero', rawInput: 'AhJh', isHero: true },
                        { label: 'Villain', rawInput: 'KdQd', isHero: false },
                      ],
                    });
                  }}
                >
                  <PokerNotation>FD vs TP</PokerNotation>
                </ChipButton>
              </>
            )}
          </div>
        </div>
      </header>
    </>
  );
}
