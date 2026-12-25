import { useEffect, useRef, useState } from 'preact/hooks';
import {
  matchesShortcutEvent,
  minimalCardsSignal,
  motionSignal,
  shortcutsSignal,
} from '../../../domain/appearance';
import type { DuelActionBubble, TrainingStore } from '../../../domain/training';
import {
  BOSS_RUSH_STAGES,
  bossRushProgressSignal,
  recordBossMatchResult,
} from '../../../domain/training/bossRushStore';
import { langSignal } from '../../../domain/appearance';
import { playTableSound } from '../../../domain/audio/tableAudio';
import { biggestPotHand } from '../../../domain/training/duelReport';
import { duelNote } from '../../../domain/training/teacherJudge';
import type { DuelBotStyleId, HandCategory } from '../../../engine-api';
import { formatNumber, loc, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip, Kbd } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { EquityList, EquityRow } from '../../kit/equity-row/EquityRow';
import { ModeTile } from '../../kit/mode-tile/ModeTile';
import { FeltTable, type TableCardSpec, type TableSeat } from '../../kit/felt-table/FeltTable';
import { HistoryRail, type HistoryStreetGroup } from '../../kit/history-rail/HistoryRail';
import { TeacherStrip } from '../../kit/teacher-strip/TeacherStrip';
import {
  OptionTickets,
  type LadderSizeOption,
  type OptionTicketItem,
} from '../../kit/option-tickets/OptionTickets';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { InlineEquityDrawer } from '../equity/InlineEquityDrawer';
import { formatCardGlyph, formatCategoryLabel } from '../equity/equityFormatters';
import styles from './TrainingRoom.module.css';

interface DuelMotionSnapshot {
  readonly handKey: string;
  readonly board: readonly string[];
  readonly street: string;
  readonly potMilliBb: number;
  readonly actionCount: number;
  readonly isSettled: boolean;
  readonly heroFolded: boolean;
  readonly astraFolded: boolean;
  readonly astraRevealed: boolean;
  readonly contributingSeatIds: readonly string[];
  readonly activeNonFoldedSeatIds: readonly string[];
}

interface DuelMotionTracker {
  lastSig: string | null;
  prev: DuelMotionSnapshot | null;
  dealHero: boolean;
  dealBoardFrom: number;
  heroFoldAnim: boolean;
  astraFoldAnim: boolean;
  astraFlipAnim: boolean;
  chipTrigger: number;
  chipSeats: readonly string[];
}

interface HeadsUpDuelViewProps {
  readonly store: TrainingStore;
  /** Opens Review, on one hand of the match when its id is given. */
  readonly onOpenReview?: (handId?: string) => void;
}

export function formatDuelBubble(bubble: DuelActionBubble | null) {
  if (!bubble) return undefined;
  const labelKey =
    bubble.type === 'fold'
      ? 'training.duel.fold'
      : bubble.type === 'check'
        ? 'training.duel.check'
        : bubble.type === 'call'
          ? 'training.duel.call'
          : bubble.type === 'bet'
            ? 'training.duel.bet'
            : bubble.type === 'raise'
              ? 'training.duel.raiseTo'
              : 'training.duel.allIn';
  const label = t(labelKey);
  if (
    bubble.amountBb !== null &&
    (bubble.type === 'bet' || bubble.type === 'raise' || bubble.type === 'all_in')
  ) {
    return (
      <>
        {label}{' '}
        <PokerNotation>
          {bubble.amountBb} {t('training.duel.unitBb')}
        </PokerNotation>
      </>
    );
  }
  return label;
}

/** How far each style moves from the balanced bot: it rates every hand a notch up or down. */
const DUEL_STYLES = [
  { style: 'balanced', suit: '\u2660', raises: 'same', calls: 'same' },
  { style: 'loose_aggressive', suit: '\u2665', raises: 'more', calls: 'more' },
  { style: 'tight_aggressive', suit: '\u2663', raises: 'less', calls: 'less' },
] as const;

/** One card per opponent; picking a card deals the first hand. */
function DuelOpponentPicker({ store }: { readonly store: TrainingStore }) {
  const level = {
    same: loc('Baseline', 'Базово', 'בסיס'),
    more: loc('More often', 'Чаще', 'יותר'),
    less: loc('Less often', 'Реже', 'פחות'),
  };
  const about = {
    balanced: loc(
      'Plays its hand strength and the price it is offered.',
      'Играет от силы руки и предложенной цены.',
      'משחק לפי חוזק היד והמחיר שמוצע לו.',
    ),
    loose_aggressive: loc(
      'Rates every hand a notch stronger, so it keeps the pressure on.',
      'Оценивает каждую руку на ступень сильнее и постоянно давит.',
      'מעריך כל יד כחזקה יותר בדרגה, ולכן לוחץ כל הזמן.',
    ),
    tight_aggressive: loc(
      'Rates every hand a notch weaker, so its bets carry more.',
      'Оценивает каждую руку на ступень слабее, и его ставки весомее.',
      'מעריך כל יד כחלשה יותר בדרגה, ולכן להימורים שלו יש משקל.',
    ),
  };
  return (
    <div className={`${styles.column} ${styles.screen}`}>
      <p className={styles.promptText}>{t('training.setup.duelIntro')}</p>
      <div className={styles.choiceGrid}>
        {DUEL_STYLES.map((opponent) => (
          <ModeTile
            key={opponent.style}
            icon={<span aria-hidden="true">{opponent.suit}</span>}
            title={t(`training.duel.style.${opponent.style}`)}
            sub={about[opponent.style]}
            onOpen={() => {
              void store.startHeadsUpDuel(undefined, opponent.style);
            }}
            visual={
              <ul className={styles.roster}>
                {([
                  [loc('Raises and bets', 'Рейзы и ставки', 'העלאות והימורים'), opponent.raises],
                  [loc('Calls', 'Коллы', 'קריאות'), opponent.calls],
                ] as const).map(([name, value]) => (
                  <li key={name}>
                    <strong>{name}</strong>
                    <span>{level[value]}</span>
                  </li>
                ))}
              </ul>
            }
          />
        ))}
      </div>
      <p className={styles.metaNote}>
        {loc(
          'These opponents follow fixed rules. They are not a solver.',
          'Соперники играют по фиксированным правилам. Это не солвер.',
          'היריבים פועלים לפי כללים קבועים. זה לא סולבר.',
        )}
      </p>
    </div>
  );
}

export function HeadsUpDuelView({ store, onOpenReview }: HeadsUpDuelViewProps) {
  const live = store.duelStateSignal.value;
  const [equityOverlayOpen, setEquityOverlayOpen] = useState(false);
  const [inspectedHandNumber, setInspectedHandNumber] = useState<number | null>(null);
  const [tiltDismissedAtHand, setTiltDismissedAtHand] = useState<number | null>(null);
  const motionRef = useRef<DuelMotionTracker>({
    lastSig: null,
    prev: null,
    dealHero: false,
    dealBoardFrom: 0,
    heroFoldAnim: false,
    astraFoldAnim: false,
    astraFlipAnim: false,
    chipTrigger: 0,
    chipSeats: [],
  });

  const activeBossId = bossRushProgressSignal.value.activeBossId;
  const activeBossSpec = activeBossId
    ? BOSS_RUSH_STAGES.find((b) => b.id === activeBossId) ?? null
    : null;

  useEffect(() => {
    if (!live?.finishedMatch || !activeBossId) return;
    if (live.heroCumulativeNetBb > 0) {
      recordBossMatchResult(activeBossId, live.heroCumulativeNetBb);
    }
  }, [live?.finishedMatch, live?.heroCumulativeNetBb, activeBossId]);

  const duelTerminalKey =
    live && live.pokerState.terminal.isTerminal
      ? `${live.handNumber}:${live.pokerState.terminal.winnerPlayerIds.join(',')}`
      : null;

  useEffect(() => {
    if (!duelTerminalKey || !live) return;
    if (live.pokerState.terminal.winnerPlayerIds.includes('hero')) {
      playTableSound('win');
    } else {
      playTableSound('warn');
    }
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed on duelTerminalKey: one sound per finished hand
  }, [duelTerminalKey]);

  const canDealNext = Boolean(
    live && live.pokerState.terminal.isTerminal && live.handNumber < live.totalHands,
  );
  useEffect(() => {
    if (!canDealNext) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      void store.dealNextDuelHand();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canDealNext, store]);

  const canHeroActInDuel = Boolean(
    live &&
      !live.finishedMatch &&
      !live.pokerState.terminal.isTerminal &&
      !live.astraThinking &&
      live.pokerState.actingPlayerId === 'hero' &&
      live.legalSpec,
  );
  useEffect(() => {
    if (!canHeroActInDuel || !live?.legalSpec) return;
    const legalSpec = live.legalSpec;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (document.querySelector('[data-shortcut-capture="true"]')) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      const activeShortcuts = shortcutsSignal.value;
      const availableOrder: Array<'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in'> = [];
      if (legalSpec.fold.available) availableOrder.push('fold');
      if (legalSpec.check.available) availableOrder.push('check');
      if (legalSpec.call.available) availableOrder.push('call');
      if (legalSpec.bet.available) availableOrder.push('bet');
      if (legalSpec.raise.available) availableOrder.push('raise');
      if (!legalSpec.bet.available && !legalSpec.raise.available && legalSpec.allIn.available) {
        availableOrder.push('all_in');
      }

      if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const curSel = store.duelSelectedTicketSignal.value;
        if (curSel) {
          event.preventDefault();
          playTableSound(curSel === 'fold' ? 'fold' : curSel === 'check' ? 'check' : 'chip');
          void store.confirmDuelAction();
        }
        return;
      }

      if (/^[1-4]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const idx = Number(event.key) - 1;
        const picked = availableOrder[idx];
        if (picked) {
          event.preventDefault();
          store.selectDuelTicket(picked);
        }
        return;
      }

      if (matchesShortcutEvent(event, activeShortcuts.fold) && legalSpec.fold.available) {
        event.preventDefault();
        store.selectDuelTicket('fold');
      } else if (matchesShortcutEvent(event, activeShortcuts.call) && (legalSpec.call.available || legalSpec.check.available)) {
        event.preventDefault();
        store.selectDuelTicket(legalSpec.call.available ? 'call' : 'check');
      } else if (matchesShortcutEvent(event, activeShortcuts.raise) && (legalSpec.raise.available || legalSpec.bet.available)) {
        event.preventDefault();
        store.selectDuelTicket(legalSpec.raise.available ? 'raise' : 'bet');
      } else if (matchesShortcutEvent(event, activeShortcuts.allIn) && legalSpec.allIn.available) {
        event.preventDefault();
        if (legalSpec.bet.available || legalSpec.raise.available) {
          store.selectDuelTicket(legalSpec.bet.available ? 'bet' : 'raise');
          store.selectDuelSize('allin');
        } else {
          store.selectDuelTicket('all_in');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canHeroActInDuel, live?.legalSpec, store]);

  if (!live) return <DuelOpponentPicker store={store} />;

  const allowCardMotion = motionSignal.value !== 'reduced' && !minimalCardsSignal.value;
  const shortcuts = shortcutsSignal.value;

  const selectedTicket = store.duelSelectedTicketSignal.value;
  const selectedSizeId = store.duelSelectedSizeIdSignal.value;

  const heroPlayer = live.pokerState.players.find((p) => p.playerId === 'hero')!;
  const astraPlayer = live.pokerState.players.find((p) => p.playerId === 'astra')!;

  const curContributingSeats = live.pokerState.players
    .filter((p) => p.streetContributionMilliBb > 0)
    .map((p) => p.playerId);
  const curActiveSeats = live.pokerState.players
    .filter((p) => !p.folded)
    .map((p) => p.playerId);

  const curMotionSnapshot: DuelMotionSnapshot = {
    handKey: `${live.sessionSeed}-${live.handNumber}`,
    board: [...live.pokerState.board],
    street: live.pokerState.street,
    potMilliBb: live.pokerState.potMilliBb,
    actionCount: live.pokerState.actionHistory.length,
    isSettled: live.pokerState.terminal.isTerminal,
    heroFolded: heroPlayer.folded,
    astraFolded: astraPlayer.folded,
    astraRevealed: Boolean(live.revealedAstraCards),
    contributingSeatIds: curContributingSeats,
    activeNonFoldedSeatIds: curActiveSeats,
  };

  const curMotionSig = [
    curMotionSnapshot.handKey,
    live.heroCards.join(','),
    curMotionSnapshot.board.join(','),
    curMotionSnapshot.street,
    curMotionSnapshot.potMilliBb,
    curMotionSnapshot.actionCount,
    curMotionSnapshot.isSettled ? 1 : 0,
    curMotionSnapshot.heroFolded ? 1 : 0,
    curMotionSnapshot.astraFolded ? 1 : 0,
    live.revealedAstraCards ? live.revealedAstraCards.join(',') : '',
    curContributingSeats.join(','),
  ].join('|');

  if (!allowCardMotion) {
    motionRef.current.dealHero = false;
    motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
    motionRef.current.heroFoldAnim = false;
    motionRef.current.astraFoldAnim = false;
    motionRef.current.astraFlipAnim = false;
    motionRef.current.lastSig = curMotionSig;
    motionRef.current.prev = curMotionSnapshot;
  } else if (motionRef.current.lastSig !== curMotionSig) {
    const prev = motionRef.current.prev;
    if (!prev || prev.handKey !== curMotionSnapshot.handKey) {
      motionRef.current.dealHero =
        curMotionSnapshot.board.length === 0 && !curMotionSnapshot.isSettled;
      motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
      motionRef.current.heroFoldAnim = false;
      motionRef.current.astraFoldAnim = false;
      motionRef.current.astraFlipAnim = false;
    } else {
      motionRef.current.dealHero =
        motionRef.current.dealHero &&
        curMotionSnapshot.board.length === 0 &&
        !curMotionSnapshot.isSettled &&
        live.heroBubble === null;
      if (curMotionSnapshot.board.length > prev.board.length) {
        motionRef.current.dealBoardFrom = prev.board.length;
      } else if (curMotionSnapshot.board.length < prev.board.length) {
        motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
      }
      motionRef.current.heroFoldAnim = curMotionSnapshot.heroFolded && !prev.heroFolded;
      motionRef.current.astraFoldAnim = curMotionSnapshot.astraFolded && !prev.astraFolded;
      motionRef.current.astraFlipAnim = curMotionSnapshot.astraRevealed && !prev.astraRevealed;

      const streetChanged = prev.street !== curMotionSnapshot.street;
      const settledNow = !prev.isSettled && curMotionSnapshot.isSettled;
      if (
        (streetChanged || settledNow) &&
        (prev.contributingSeatIds.length > 0 || curMotionSnapshot.potMilliBb > prev.potMilliBb)
      ) {
        motionRef.current.chipTrigger += 1;
        motionRef.current.chipSeats =
          prev.contributingSeatIds.length > 0
            ? [...prev.contributingSeatIds]
            : [...curMotionSnapshot.activeNonFoldedSeatIds];
      }
    }
    motionRef.current.lastSig = curMotionSig;
    motionRef.current.prev = curMotionSnapshot;
  }

  const activeMotion = motionRef.current;

  const heroStackBb = Math.round((heroPlayer.currentStackMilliBb / 1000) * 10) / 10;
  const astraStackBb = Math.round((astraPlayer.currentStackMilliBb / 1000) * 10) / 10;
  const rawPotMilliBb = live.pokerState.terminal.isTerminal
    ? live.pokerState.players.reduce((sum, p) => sum + p.totalPotContributionMilliBb, 0)
    : live.pokerState.potMilliBb;
  const potBb = Math.round((rawPotMilliBb / 1000) * 10) / 10;
  // One note a hand, about a decision worth it; the strip at the top carries it.
  const teacherNote = live.pokerState.terminal.isTerminal
    ? duelNote(
        live.pokerState,
        [live.heroCards[0], live.heroCards[1]],
        langSignal.value,
      )
    : null;

  const isShowdown =
    live.pokerState.terminal.isTerminal && live.pokerState.terminal.reason === 'showdown';
  const winningCardSet = new Set<string>();
  if (isShowdown && live.pokerState.showdown.handRanksByPlayer) {
    for (const wId of live.pokerState.terminal.winnerPlayerIds) {
      const rank = live.pokerState.showdown.handRanksByPlayer[wId];
      if (rank) {
        for (const c of rank.bestFiveCards) winningCardSet.add(c);
      }
    }
  }
  const heroIsWinner = isShowdown && live.pokerState.terminal.winnerPlayerIds.includes('hero');
  const astraIsWinner = isShowdown && live.pokerState.terminal.winnerPlayerIds.includes('astra');
  const showdownResultText = isShowdown
    ? live.pokerState.terminal.winnerPlayerIds
        .map((wId) => {
          const who = wId === 'hero' ? t('training.duel.heroName') : t('training.duel.astraName');
          const cat = live.pokerState.showdown.handRanksByPlayer?.[wId]?.category;
          return cat ? `${who} (${formatCategoryLabel(cat as HandCategory)})` : who;
        })
        .join(', ')
    : undefined;

  const heroSeatCards: TableCardSpec[] | undefined = !heroPlayer.folded
    ? [
        {
          card: live.heroCards[0],
          state: 'face',
          winning: heroIsWinner && winningCardSet.has(live.heroCards[0]),
          motion: 'none',
        },
        {
          card: live.heroCards[1],
          state: 'face',
          winning: heroIsWinner && winningCardSet.has(live.heroCards[1]),
          motion: 'none',
        },
      ]
    : allowCardMotion && activeMotion.heroFoldAnim
      ? [
          { card: live.heroCards[0], state: 'face', motion: 'fold' },
          { card: live.heroCards[1], state: 'face', motion: 'fold' },
        ]
      : undefined;

  const astraSeatCards: TableCardSpec[] | undefined = !astraPlayer.folded
    ? live.revealedAstraCards
      ? [
          {
            card: live.revealedAstraCards[0],
            winning: astraIsWinner && winningCardSet.has(live.revealedAstraCards[0]),
            motion: allowCardMotion && activeMotion.astraFlipAnim ? 'flip' : 'none',
          },
          {
            card: live.revealedAstraCards[1],
            winning: astraIsWinner && winningCardSet.has(live.revealedAstraCards[1]),
            motion: allowCardMotion && activeMotion.astraFlipAnim ? 'flip' : 'none',
          },
        ]
      : [{ state: 'back' }, { state: 'back' }]
    : allowCardMotion && activeMotion.astraFoldAnim
      ? [
          { state: 'back', motion: 'fold' },
          { state: 'back', motion: 'fold' },
        ]
      : undefined;

  const seats: TableSeat[] = [
    {
      id: 'hero',
      name: t('training.duel.heroName'),
      stack: `${formatNumber(heroStackBb, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bb`,
      styleLine: live.heroIsButton ? t('training.duel.btnTag') : t('training.duel.bbTag'),
      emblem: 'hero',
      isHero: true,
      isDealer: live.heroIsButton,
      folded: heroPlayer.folded,
      cards: heroSeatCards,
      actionBubble: formatDuelBubble(live.heroBubble),
    },
    {
      id: 'astra',
      name: t('training.duel.astraName'),
      stack: `${formatNumber(astraStackBb, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bb`,
      styleLine: `${live.heroIsButton ? t('training.duel.bbTag') : t('training.duel.btnTag')} · ${t(`training.duel.style.${live.botStyle}`)}`,
      emblem: 'orbits',
      isDealer: !live.heroIsButton,
      folded: astraPlayer.folded,
      thinking: live.astraThinking,
      cards: astraSeatCards,
      actionBubble: live.astraThinking
        ? t('training.duel.thinking')
        : formatDuelBubble(live.astraBubble),
    },
  ];

  const boardCards: TableCardSpec[] = live.pokerState.board.map((card, idx) => ({
    card,
    winning: isShowdown && winningCardSet.has(card),
    motion: allowCardMotion && idx >= activeMotion.dealBoardFrom ? 'deal' : 'none',
  }));

  const sizes: LadderSizeOption[] = live.sizePresets.map((preset) => {
    const rawLabel = preset.labelKey ? t(preset.labelKey) : preset.pctLabel;
    const displayAmount = `${preset.amountBb} bb`;
    return {
      id: preset.id,
      label: rawLabel && rawLabel !== displayAmount ? rawLabel : undefined,
      displayAmount,
      value: preset.amountBb,
      adjustable: preset.adjustable,
      step: 0.5,
      min: preset.amountBb > 0 ? 1 : 0.5,
      max: 100,
      costDetail: t('training.duel.costDetail', {
        call: preset.costLineValues.callBb,
        pot: preset.costLineValues.potIfCalledBb,
        behind: preset.costLineValues.behindBb,
        spr: preset.costLineValues.spr,
      }),
    };
  });

  const activePreset =
    live.sizePresets.find((s) => s.id === selectedSizeId) ?? live.sizePresets[1] ?? live.sizePresets[0] ?? null;

  const legal = live.legalSpec;
  const isHeroTurn =
    !live.finishedMatch &&
    !live.pokerState.terminal.isTerminal &&
    !live.astraThinking &&
    live.pokerState.actingPlayerId === 'hero' &&
    legal !== null;

  // Sizes answer "how much", so they wait until a bet or raise is picked.
  const sizing =
    isHeroTurn && selectedTicket !== null && ['bet', 'raise', 'all_in'].includes(selectedTicket);

  const tickets: OptionTicketItem[] = isHeroTurn && legal
    ? [
        ...(legal.fold.available
          ? [{ id: 'fold', shortcut: shortcuts.fold, label: t('training.duel.fold') }]
          : []),
        ...(legal.check.available
          ? [{ id: 'check', shortcut: shortcuts.call, label: t('training.duel.check') }]
          : []),
        ...(legal.call.available
          ? [
              {
                id: 'call',
                shortcut: shortcuts.call,
                label: t('training.duel.call'),
                amount: `${Math.round((legal.call.commitMilliBb / 1000) * 10) / 10} bb`,
              },
            ]
          : []),
        ...(legal.bet.available
          ? [
              {
                id: 'bet',
                shortcut: shortcuts.raise,
                label: t('training.duel.bet'),
                amount: activePreset ? `${activePreset.amountBb} bb` : undefined,
              },
            ]
          : legal.raise.available
            ? [
                {
                  id: 'raise',
                  shortcut: shortcuts.raise,
                  label: t('training.duel.raiseTo'),
                  amount: activePreset ? `${activePreset.amountBb} bb` : undefined,
                },
              ]
            : legal.allIn.available
              ? [
                  {
                    id: 'all_in',
                    shortcut: shortcuts.allIn,
                    label: t('training.duel.allIn'),
                    amount: `${Math.round(((legal.allIn.amountToMilliBb ?? 0) / 1000) * 10) / 10} bb`,
                  },
                ]
              : []),
      ]
    : [];

  const streetOrder = ['preflop', 'flop', 'turn', 'river'] as const;
  const historyGroups: HistoryStreetGroup[] = [];
  for (const street of streetOrder) {
    const rows = live.historyItems.filter((item) => item.street === street);
    if (rows.length === 0) continue;
    historyGroups.push({
      id: street,
      streetLabel: t(`recorder.street.${street}`),
      rows: rows.map((item) => ({
        id: item.id,
        actor:
          item.actor === 'hero'
            ? t('training.duel.heroName')
            : item.actor === 'astra'
              ? t('training.duel.astraName')
              : t('training.duel.potLabel', { pot: item.potBb ?? potBb }),
        isHero: item.actor === 'hero',
        action: item.cards ? (
          <PokerNotation>{item.cards.map(formatCardGlyph).join(' ')}</PokerNotation>
        ) : (
          tNodes(item.textKey as 'training.duel.action_fold', {
            amount: <PokerNotation>{item.amountBb ?? 0}</PokerNotation>,
          })
        ),
      })),
    });
  }

  const signedNet =
    live.heroCumulativeNetBb > 0
      ? `+${live.heroCumulativeNetBb}`
      : `${live.heroCumulativeNetBb}`;

  const topKeyMoments = live.finishedMatch
    ? [...live.completedHands]
        .sort((a, b) => Math.abs(b.netBb) - Math.abs(a.netBb))
        .slice(0, 3)
    : [];

  const inspectedHand =
    live.completedHands.find((h) => h.handNumber === inspectedHandNumber) ??
    (live.finishedMatch ? (live.completedHands[0] ?? null) : null);
  const activeInspectedHandNumber = inspectedHand?.handNumber ?? null;

  const recentThreeLost =
    live.completedHands.length >= 3 &&
    live.completedHands.slice(-3).every((h) => h.netBb < 0) &&
    tiltDismissedAtHand !== live.completedHands.length;

  return (
    <div className={styles.column}>
      <div className={styles.duelTopRow}>
        <div className={styles.duelBadges}>
          {activeBossSpec && (
            <Chip>
              {loc(
                `Boss Stage ${activeBossSpec.stage}: ${activeBossSpec.name}`,
                `Босс ${activeBossSpec.stage}: ${activeBossSpec.name}`,
                `בוס שלב ${activeBossSpec.stage}: ${activeBossSpec.name}`,
              )}
            </Chip>
          )}
          <Chip>
            {tNodes('training.duel.handBadge', {
              hand: <PokerNotation>{live.handNumber}</PokerNotation>,
              total: <PokerNotation>{live.totalHands}</PokerNotation>,
            })}
          </Chip>
          <Chip>
            {tNodes('training.duel.netBadge', {
              net: <PokerNotation>{signedNet}</PokerNotation>,
            })}
          </Chip>
          {live.isTournament && (
            <Chip>
              {t('training.tourney.badge', {
                stack: formatNumber(live.startingStackBb ?? 30),
                level: formatNumber(live.tournamentLevel ?? 1),
              })}
            </Chip>
          )}
        </div>

        <div className={styles.actionRow}>
          <SegmentedControl<DuelBotStyleId>
            ariaLabel={t('training.duel.style.label')}
            value={live.botStyle}
            onChange={(nextStyle) => {
              if (nextStyle !== live.botStyle) {
                void store.startHeadsUpDuel(live.sessionSeed + 101, nextStyle);
              }
            }}
            options={[
              { value: 'balanced', label: t('training.duel.style.balanced') },
              { value: 'loose_aggressive', label: t('training.duel.style.loose_aggressive') },
              { value: 'tight_aggressive', label: t('training.duel.style.tight_aggressive') },
            ]}
          />
          <ChipButton
            selected={live.readTableOpen}
            onToggle={() => store.toggleReadTable()}
          >
            {t('training.duel.readTableBtn')}
          </ChipButton>
          <ChipButton
            selected={equityOverlayOpen}
            onToggle={() => setEquityOverlayOpen((prev) => !prev)}
          >
            {t('equityOverlay.trigger')} <Kbd>{shortcuts.inlineEquity}</Kbd>
          </ChipButton>
          <Button
            variant="secondary"
            onClick={() => {
              void store.startHeadsUpDuel(live.sessionSeed + 101, live.botStyle);
            }}
          >
            {t('training.duel.newDuelBtn')}
          </Button>
        </div>
      </div>

      <div className={styles.mainGrid}>
        <div className={styles.column}>
          <FeltTable
            compact
            pot={potBb}
            activeSeatId={
              live.finishedMatch || live.pokerState.terminal.isTerminal
                ? undefined
                : (live.pokerState.actingPlayerId ?? undefined)
            }
            board={boardCards}
            seats={seats}
            showdownResult={showdownResultText}
            chipsToPotTrigger={allowCardMotion ? activeMotion.chipTrigger : 0}
            chipsToPotSeats={[...activeMotion.chipSeats]}
          />

          {!live.finishedMatch && !live.pokerState.terminal.isTerminal ? (
            <Panel title={t('training.duel.heading')} tier={{ tier: 'exact', detail: t('tier.detail.priceOnly') }}>
              <div className={styles.spotSummary}>
                <OptionTickets
                  tickets={
                    isHeroTurn
                      ? tickets
                      : tickets.length > 0
                        ? tickets.map((tk) => ({ ...tk, disabled: true }))
                        : [
                            { id: 'fold', shortcut: shortcuts.fold, label: t('training.duel.fold'), disabled: true },
                            { id: 'check', shortcut: shortcuts.call, label: t('training.duel.check'), disabled: true },
                            { id: 'raise', shortcut: shortcuts.raise, label: t('training.duel.raiseTo'), disabled: true },
                          ]
                  }
                  selectedTicketId={isHeroTurn ? (selectedTicket ?? undefined) : undefined}
                  onSelectTicket={(id) => {
                    if (!isHeroTurn) return;
                    store.selectDuelTicket(id as 'fold' | 'check' | 'call' | 'bet' | 'raise');
                  }}
                  ladderLabel={t('training.duel.ladderLabel')}
                  sizes={sizing ? sizes : []}
                  selectedSizeId={isHeroTurn ? (selectedSizeId ?? undefined) : undefined}
                  onSelectSize={(sizeId) => {
                    if (!isHeroTurn) return;
                    store.selectDuelSize(sizeId);
                    const nextTicket = legal?.bet.available
                      ? 'bet'
                      : legal?.raise.available
                        ? 'raise'
                        : 'all_in';
                    store.selectDuelTicket(nextTicket);
                  }}
                  onAdjustSize={(sizeId, val) => {
                    if (!isHeroTurn) return;
                    store.adjustDuelSize(sizeId, val);
                    const nextTicket = legal?.bet.available
                      ? 'bet'
                      : legal?.raise.available
                        ? 'raise'
                        : 'all_in';
                    store.selectDuelTicket(nextTicket);
                  }}
                  onResetSizes={() => store.resetDuelSizes()}
                  confirmLabel={t('training.duel.confirmAction')}
                  hint={!isHeroTurn ? t('training.duel.thinking') : undefined}
                  onConfirm={() => {
                    if (!isHeroTurn) return;
                    playTableSound(
                      selectedTicket === 'fold'
                        ? 'fold'
                        : selectedTicket === 'check'
                          ? 'check'
                          : 'chip',
                    );
                    void store.confirmDuelAction();
                  }}
                  confirmDisabled={!isHeroTurn || !selectedTicket}
                />

                {sizing && activePreset ? (
                  <p className={styles.duelPriceLine}>
                    {tNodes('training.duel.selectedPriceLine', {
                      call: <PokerNotation>{activePreset.costLineValues.callBb}</PokerNotation>,
                      pot: <PokerNotation>{activePreset.costLineValues.potIfCalledBb}</PokerNotation>,
                      behind: <PokerNotation>{activePreset.costLineValues.behindBb}</PokerNotation>,
                      odds: <PokerNotation>{activePreset.costLineValues.oddsPct}</PokerNotation>,
                    })}
                  </p>
                ) : null}
              </div>
            </Panel>
          ) : live.finishedMatch ? (
            <Panel title={t('training.duel.summaryTitle')}>
              <div className={styles.spotSummary}>
                <p className={styles.summaryText}>
                  {tNodes('training.duel.summaryBody', {
                    hands: <PokerNotation>{live.completedHands.length}</PokerNotation>,
                    net: <PokerNotation>{signedNet}</PokerNotation>,
                  })}
                </p>
                <p className={styles.planBody}>{t('training.duel.report.varianceNote')}</p>

                {live.completedHands.length > 0 ? (
                  <PanelSection label={t('training.duel.report.handStripHeading')}>
                    {(() => {
                      const biggest = live.completedHands.reduce((best, cand) => {
                        const bestAbs = Math.abs(best.netBb);
                        const candAbs = Math.abs(cand.netBb);
                        if (candAbs > bestAbs) return cand;
                        if (candAbs === bestAbs && cand.netBb < best.netBb) return cand;
                        return best;
                      }, live.completedHands[0]!);
                      const signedBiggest =
                        biggest.netBb > 0 ? `+${biggest.netBb}` : String(biggest.netBb);
                      let wins = 0;
                      let curStreak = 0;
                      let bestStreak = 0;
                      for (const h of live.completedHands) {
                        if (h.netBb > 0) {
                          wins += 1;
                          curStreak += 1;
                          if (curStreak > bestStreak) bestStreak = curStreak;
                        } else if (h.netBb < 0) {
                          curStreak = 0;
                        }
                      }
                      return (
                        <div className={styles.actionRow}>
                          <Chip>{t('training.duel.report.won', { wins, total: live.completedHands.length })}</Chip>
                          {bestStreak >= 2 && <Chip>{t('training.duel.report.bestStreak', { count: bestStreak })}</Chip>}
                          <Button
                            variant="secondary"
                            onClick={() => setInspectedHandNumber(biggest.handNumber)}
                          >
                            {t('training.duel.report.biggestSpotBtn', {
                              hand: biggest.handNumber,
                              net: signedBiggest,
                            })}
                          </Button>
                          {onOpenReview && (
                            <Button
                              variant="primary"
                              onClick={() => {
                                const { handId } = biggestPotHand(live.completedHands) ?? biggest;
                                void store.saveDuelHandsToReview().then(() => onOpenReview(handId));
                              }}
                            >
                              {loc('Review biggest pot', 'Разобрать самый большой банк', 'סקור את הקופה הגדולה')}
                            </Button>
                          )}
                        </div>
                      );
                    })()}
                    <div className={styles.handLogStrip}>
                      {live.completedHands.map((hand) => (
                        <button
                          key={hand.handId}
                          type="button"
                          className={
                            activeInspectedHandNumber === hand.handNumber
                              ? `${styles.handLogBtn} ${styles.handLogBtnActive}`
                              : styles.handLogBtn
                          }
                          aria-pressed={activeInspectedHandNumber === hand.handNumber}
                          onClick={() => setInspectedHandNumber(hand.handNumber)}
                        >
                          <PokerNotation>#{hand.handNumber}</PokerNotation>
                          <PokerNotation>{hand.heroCards.map(formatCardGlyph).join('')}</PokerNotation>
                          <PokerNotation>
                            {hand.netBb > 0 ? '+' + hand.netBb : hand.netBb} bb
                          </PokerNotation>
                        </button>
                      ))}
                    </div>

                    {inspectedHand ? (
                      <div className={styles.inspectedHandCard}>
                        <div className={styles.inspectedHeader}>
                          <p className={styles.planTitle}>
                            {tNodes('training.duel.report.inspectHeading', {
                              hand: <PokerNotation>{inspectedHand.handNumber}</PokerNotation>,
                            })}
                          </p>
                          <span className={styles.momentNetBadge}>
                            <PokerNotation>
                              {inspectedHand.netBb > 0
                                ? '+' + inspectedHand.netBb
                                : inspectedHand.netBb}{' '}
                              bb
                            </PokerNotation>
                          </span>
                        </div>
                        <p className={styles.spotMeta}>
                          {tNodes('training.duel.report.momentLine', {
                            hand: <PokerNotation>{inspectedHand.handNumber}</PokerNotation>,
                            street: t(`recorder.street.${inspectedHand.endedAtStreet}`),
                            heroCards: (
                              <PokerNotation>
                                {inspectedHand.heroCards.map(formatCardGlyph).join(' ')}
                              </PokerNotation>
                            ),
                            astraCards: (
                              <PokerNotation>
                                {inspectedHand.savedPayload.pokerState.terminal.reason === 'showdown'
                                  ? inspectedHand.astraCards.map(formatCardGlyph).join(' ')
                                  : '??'}
                              </PokerNotation>
                            ),
                          })}
                        </p>
                        {inspectedHand.savedPayload.pokerState.board.length > 0 ? (
                          <p className={styles.planBody}>
                            <PokerNotation>
                              {inspectedHand.savedPayload.pokerState.board
                                .map(formatCardGlyph)
                                .join(' ')}
                            </PokerNotation>
                          </p>
                        ) : null}
                        {inspectedHand.savedPayload.shorthandLine ? (
                          <p className={styles.shorthandLine}>
                            <PokerNotation>{inspectedHand.savedPayload.shorthandLine}</PokerNotation>
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </PanelSection>
                ) : null}

                {topKeyMoments.length > 0 ? (
                  <PanelSection label={t('training.duel.report.keyMomentsHeading')}>
                    <ul className={styles.keyMomentList}>
                      {topKeyMoments.map((m) => (
                        <li key={m.handId} className={styles.keyMomentRow}>
                          <span className={styles.leakLabel}>
                            {tNodes('training.duel.report.momentLine', {
                              hand: <PokerNotation>{m.handNumber}</PokerNotation>,
                              street: t(`recorder.street.${m.endedAtStreet}`),
                              heroCards: (
                                <PokerNotation>
                                  {m.heroCards.map(formatCardGlyph).join(' ')}
                                </PokerNotation>
                              ),
                              astraCards: (
                                <PokerNotation>
                                  {m.savedPayload.pokerState.terminal.reason === 'showdown'
                                    ? m.astraCards.map(formatCardGlyph).join(' ')
                                    : '??'}
                                </PokerNotation>
                              ),
                            })}
                          </span>
                          <span className={styles.momentNetBadge}>
                            <PokerNotation>
                              {m.netBb > 0 ? '+' + m.netBb : m.netBb} bb
                            </PokerNotation>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </PanelSection>
                ) : null}

                <PanelSection label={t('training.duel.report.tendenciesHeading')}>
                  <div className={styles.readTableCard}>
                    <p className={styles.planBody}>
                      {t('training.duel.readTableSample', {
                        vpip: live.botStats.vpipHands,
                        pfr: live.botStats.pfrHands,
                        cbet: live.botStats.cbetHands,
                        cbetOpps: live.botStats.cbetOpps,
                        folds: live.botStats.foldToBetCount,
                        facing: live.botStats.facingBetCount,
                        hands: live.botStats.handsPlayed,
                      })}
                    </p>
                  </div>
                </PanelSection>

                <div className={styles.actionRow}>
                  <Button
                    variant="primary"
                    disabled={live.savedToReviewCount > 0}
                    onClick={() => {
                      void store.saveDuelHandsToReview();
                    }}
                  >
                    {live.savedToReviewCount > 0
                      ? t('training.duel.savedToReview', { count: live.savedToReviewCount })
                      : t('training.duel.saveToReview')}
                  </Button>
                  {onOpenReview ? (
                    <Button variant="secondary" onClick={() => onOpenReview()}>
                      {t('training.duel.openInReview')}
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void store.startHeadsUpDuel(live.sessionSeed + 99, live.botStyle);
                    }}
                  >
                    {t('training.duel.playAgain')}
                  </Button>
                </div>
              </div>
            </Panel>
          ) : live.pokerState.terminal.isTerminal ? (
            <Panel
              title={t('training.duel.heading')}
              tier={
                live.handEquity
                  ? { tier: live.handEquity.method === 'exact' ? 'exact' : 'estimated' }
                  : undefined
              }
            >
              <div className={styles.spotSummary}>
                <p className={styles.summaryText}>
                  {(live.lastHandNetBb ?? 0) > 0
                    ? t('training.duel.handOverWin', { net: live.lastHandNetBb ?? 0 })
                    : (live.lastHandNetBb ?? 0) < 0
                      ? t('training.duel.handOverLoss', { net: live.lastHandNetBb ?? 0 })
                      : t('training.duel.handOverTie')}
                  {showdownResultText ? ` · ${showdownResultText}` : ''}
                </p>
                <div className={styles.actionRow}>
                  <Button
                    variant="primary"
                    onClick={() => {
                      playTableSound('card');
                      void store.dealNextDuelHand();
                    }}
                  >
                    {t('training.duel.dealNextHand', {
                      next: live.handNumber + 1,
                      total: live.totalHands,
                    })}
                  </Button>
                  <Button
                    variant="secondary"
                    loading={live.equityLoading}
                    onClick={() => {
                      void store.computeDuelHandEquity();
                    }}
                  >
                    {t('training.duel.showEquityBtn')}
                  </Button>
                </div>

                {live.handEquity ? (
                  <PanelSection
                    label={tNodes('training.duel.equityTitle', {
                      cards: <PokerNotation>{live.heroCards.map(formatCardGlyph).join(' ')}</PokerNotation>,
                      street: t(`recorder.street.${live.pokerState.street}`),
                    })}
                  >
                    <EquityList rowKeys={live.handEquity.players.map((p) => p.id)}>
                      {live.handEquity.players.map((pl) => (
                        <EquityRow
                          key={pl.id}
                          id={pl.id}
                          who={
                            pl.id === 'hero'
                              ? t('training.duel.heroName')
                              : t('training.duel.anyTwoLabel')
                          }
                          isHero={pl.id === 'hero'}
                          cards={
                            pl.id === 'hero'
                              ? [{ card: live.heroCards[0] }, { card: live.heroCards[1] }]
                              : [{ state: 'back' }, { state: 'back' }]
                          }
                          rangeLabel={pl.id === 'hero' ? undefined : 'any'}
                          barTone={pl.id === 'hero' ? 'accent' : 'brass'}
                          equityPct={Math.round(pl.equity * 1000) / 10}
                        />
                      ))}
                    </EquityList>
                    <p className={styles.planBody}>{t('training.duel.equityNote')}</p>
                  </PanelSection>
                ) : null}
              </div>
            </Panel>
          ) : null}
        </div>

        <div className={styles.column}>
          {recentThreeLost && !live.finishedMatch && (
            <TeacherStrip
              mood="curious"
              accent="coral"
              eyebrow={loc('Tilt Guard', 'Контроль тильта', 'שומר טילט')}
              message={loc(
                '3 tough hands in a row. Take a breath or inspect one of the hands below before dealing the next.',
                '3 тяжёлые раздачи подряд. Сделайте паузу или посмотрите раздачи ниже перед следующей.',
                '3 ידיים קשות ברצף. קח נשימה או בדוק יד קודמת למטה לפני היד הבאה.',
              )}
              action={{
                label: loc('Got it', 'Понятно', 'הבנתי'),
                onClick: () => setTiltDismissedAtHand(live.completedHands.length),
              }}
              compact
            />
          )}
          <TeacherStrip
            mood={
              live.pokerState.terminal.isTerminal
                ? heroPlayer.folded
                  ? 'stern'
                  : 'approving'
                : live.botStyle === 'loose_aggressive'
                  ? 'curious'
                  : 'speaking'
            }
            accent={
              live.pokerState.terminal.isTerminal
                ? heroPlayer.folded
                  ? 'coral'
                  : 'emerald'
                : 'brass'
            }
            eyebrow={loc('Duel Coach', 'Тренер · Дуэль', 'מאמן · דו-קרב')}
            message={
              live.finishedMatch
                ? loc(
                    `Match complete (${signedNet} net across ${live.totalHands} hands). Inspect your key spots or launch a rematch.`,
                    `Матч завершён (${signedNet} за ${live.totalHands} раздач). Разберите ключевые споты или начните реванш.`,
                    `המשחק הסתיים (${signedNet} נטו על פני ${live.totalHands} ידיים). בדוק את הידיים המרכזיות או התחל משחק חדש.`,
                  )
                : live.pokerState.terminal.isTerminal
                ? (teacherNote ??
                  loc(
                    `Hand ${live.handNumber} done.`,
                    `Раздача ${live.handNumber} сыграна.`,
                    `יד ${live.handNumber} הסתיימה.`,
                  ))
                : live.botStyle === 'loose_aggressive'
                  ? loc('Astra is pressing this match.', 'В этом матче Астра давит.', 'אסטרה לוחצת במשחק הזה.')
                  : live.botStyle === 'tight_aggressive'
                    ? loc('Astra is playing tight.', 'Астра играет тайтово.', 'אסטרה משחקת הדוק.')
                    : loc('Astra is playing its balanced style.', 'Астра играет сбалансированно.', 'אסטרה משחקת בסגנון מאוזן.')
            }
            compact
          />
          {live.readTableOpen ? (
            <div className={styles.readTableCard}>
              <p className={styles.planTitle}>
                {t('training.duel.readTableTitle', { hands: live.botStats.handsPlayed })}
              </p>
              <p className={styles.planBody}>
                {t('training.duel.readTableSample', {
                  vpip: live.botStats.vpipHands,
                  pfr: live.botStats.pfrHands,
                  cbet: live.botStats.cbetHands,
                  cbetOpps: live.botStats.cbetOpps,
                  folds: live.botStats.foldToBetCount,
                  facing: live.botStats.facingBetCount,
                  hands: live.botStats.handsPlayed,
                })}
              </p>
            </div>
          ) : null}
          <Panel title={t('training.duel.historyHeading')}>
            {historyGroups.length > 0 ? (
              <HistoryRail
                groups={historyGroups}
                ariaLabel={t('training.duel.historyHeading')}
              />
            ) : (
              <div className={styles.colStack}>
                <p className={styles.planBody}>
                  {loc(
                    `Hand ${live.handNumber} of ${live.totalHands} · 100 bb effective · Blinds 0.5 / 1 bb. Actions appear here as soon as you or Astra act.`,
                    `Раздача ${live.handNumber} из ${live.totalHands} · стек 100 bb · блайнды 0.5 / 1 bb. Действия появятся здесь после первого хода.`,
                    `יד ${live.handNumber} מתוך ${live.totalHands} · ערימה 100 bb · בליינדים 0.5 / 1 bb. מהלכים יופיעו כאן מיד לאחר הפעולה הראשונה.`,
                  )}
                </p>
                <div className={styles.duelBadges}>
                  <Chip>
                    <Kbd>{shortcuts.fold}</Kbd> {t('training.duel.fold')}
                  </Chip>
                  <Chip>
                    <Kbd>{shortcuts.call}</Kbd> {t('training.duel.call')}
                  </Chip>
                  <Chip>
                    <Kbd>{shortcuts.raise}</Kbd> {t('training.duel.raiseTo')}
                  </Chip>
                  <Chip>
                    <Kbd>{shortcuts.inlineEquity}</Kbd> {t('equityOverlay.trigger')}
                  </Chip>
                </div>
              </div>
            )}
          </Panel>
          {!live.finishedMatch && live.completedHands.length > 0 && (
            <Panel title={t('training.duel.report.handStripHeading')}>
              <div className={styles.handLogStrip}>
                {live.completedHands.map((hand) => (
                  <button
                    key={hand.handId}
                    type="button"
                    className={
                      activeInspectedHandNumber === hand.handNumber
                        ? `${styles.handLogBtn} ${styles.handLogBtnActive}`
                        : styles.handLogBtn
                    }
                    aria-pressed={activeInspectedHandNumber === hand.handNumber}
                    onClick={() =>
                      setInspectedHandNumber((prev) =>
                        prev === hand.handNumber ? null : hand.handNumber,
                      )
                    }
                  >
                    <PokerNotation>#{hand.handNumber}</PokerNotation>
                    <PokerNotation>{hand.heroCards.map(formatCardGlyph).join('')}</PokerNotation>
                    <PokerNotation>
                      {hand.netBb > 0 ? `+${hand.netBb}` : hand.netBb} bb
                    </PokerNotation>
                  </button>
                ))}
              </div>
              {inspectedHand ? (
                <div className={styles.inspectedHandCard}>
                  <div className={styles.inspectedHeader}>
                    <p className={styles.planTitle}>
                      {tNodes('training.duel.report.inspectHeading', {
                        hand: <PokerNotation>{inspectedHand.handNumber}</PokerNotation>,
                      })}
                    </p>
                    <span className={styles.momentNetBadge}>
                      <PokerNotation>
                        {inspectedHand.netBb > 0 ? `+${inspectedHand.netBb}` : inspectedHand.netBb} bb
                      </PokerNotation>
                    </span>
                  </div>
                  <p className={styles.spotMeta}>
                    {tNodes('training.duel.report.momentLine', {
                      hand: <PokerNotation>{inspectedHand.handNumber}</PokerNotation>,
                      street: t(`recorder.street.${inspectedHand.endedAtStreet}`),
                      heroCards: (
                        <PokerNotation>
                          {inspectedHand.heroCards.map(formatCardGlyph).join(' ')}
                        </PokerNotation>
                      ),
                      astraCards: (
                        <PokerNotation>
                          {inspectedHand.savedPayload.pokerState.terminal.reason === 'showdown'
                            ? inspectedHand.astraCards.map(formatCardGlyph).join(' ')
                            : '??'}
                        </PokerNotation>
                      ),
                    })}
                  </p>
                  {inspectedHand.savedPayload.pokerState.board.length > 0 ? (
                    <p className={styles.planBody}>
                      <PokerNotation>
                        {inspectedHand.savedPayload.pokerState.board.map(formatCardGlyph).join(' ')}
                      </PokerNotation>
                    </p>
                  ) : null}
                </div>
              ) : null}
            </Panel>
          )}
        </div>
      </div>

      <InlineEquityDrawer
        open={equityOverlayOpen}
        onToggle={() => setEquityOverlayOpen((prev) => !prev)}
        onClose={() => setEquityOverlayOpen(false)}
        heroCards={live.heroCards}
        baseBoard={live.pokerState.board}
        revealedVillainCards={live.revealedAstraCards}
        villainLabel={t('training.duel.astraName')}
        defaultSource="any"
        priceFacts={
          live.callEconomics &&
          live.callEconomics.callCommitmentMilliBb > 0 &&
          live.callEconomics.requiredRawEquity !== null
            ? {
                requiredPct: Math.round(live.callEconomics.requiredRawEquity * 1000) / 10,
                callLabel: `${formatNumber(
                  Math.round((live.callEconomics.callCommitmentMilliBb / 1000) * 10) / 10,
                  { maximumFractionDigits: 1 },
                )} ${t('training.duel.unitBb')}`,
                potLabel: `${formatNumber(
                  Math.round((live.callEconomics.actorContestablePotAfterCallMilliBb / 1000) * 10) / 10,
                  { maximumFractionDigits: 1 },
                )} ${t('training.duel.unitBb')}`,
              }
            : null
        }
      />
    </div>
  );
}
