import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import type { NightsStore } from '../../../domain/nights';
import { HOLDEM_DECK, minorToMajorNumber } from '../../../engine-api';
import { formatNumber, loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { CardPicker } from '../../kit/playing-card/CardPicker';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { TextField } from '../../kit/input/TextField';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { NightsEmptyState } from './NightsEmptyState';
import styles from './NightsDealerView.module.css';

interface NightsDealerViewProps {
  readonly store: NightsStore;
}

type DealerStreet = 'preflop' | 'flop' | 'turn' | 'river';
type DealerActionKind = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in';

interface DealerActionEntry {
  readonly id: string;
  readonly street: DealerStreet;
  readonly playerId: string;
  readonly playerName: string;
  readonly kind: DealerActionKind;
  readonly amount: number;
  readonly prevStack: number;
  readonly prevPot: number;
  readonly prevStreetBet: number;
  readonly prevHighBet: number;
  readonly prevFolded: boolean;
  readonly prevAllIn: boolean;
  readonly prevSeatIndex: number;
}

export function NightsDealerView({ store }: NightsDealerViewProps) {
  const night = store.activeNightSignal.value;
  const acc = store.activeAccountingSignal.value;

  const activeParticipants = useMemo(() => {
    if (!night || !acc) return [];
    return acc.participantResults.filter((p) => p.status !== 'cashed_out');
  }, [night, acc]);

  const currency = night?.session.currency;
  const unitLabel = currency?.unitPreset === 'ils' ? '₪' : '';
  const unitSuffix = currency?.unitPreset === 'ils' ? '' : ' chips';

  const fmtAmt = (val: number) =>
    `${unitLabel}${formatNumber(Math.round(val * 100) / 100)}${unitSuffix}`;

  // Dealer table state
  const [handNumber, setHandNumber] = useState(1);
  const [street, setStreet] = useState<DealerStreet>('preflop');
  const [dealerIdx, setDealerIdx] = useState(0);
  const [actingIdx, setActingIdx] = useState(0);
  const [sbAmt, setSbAmt] = useState(1);
  const [bbAmt, setBbAmt] = useState(2);
  const [anteAmt, setAnteAmt] = useState(0);
  const [pot, setPot] = useState(0);
  const [highBet, setHighBet] = useState(0);
  const [betDraft, setBetDraft] = useState('6');
  const [board, setBoard] = useState<(string | null)[]>([null, null, null, null, null]);
  const [pickerSlot, setPickerSlot] = useState<number | null>(null);
  const [stacks, setStacks] = useState<Record<string, number>>({});
  const [streetBets, setStreetBets] = useState<Record<string, number>>({});
  const [foldedIds, setFoldedIds] = useState<ReadonlySet<string>>(new Set());
  const [allInIds, setAllInIds] = useState<ReadonlySet<string>>(new Set());
  const [actions, setActions] = useState<DealerActionEntry[]>([]);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  // Decision Shot Clock state
  const [clockBaseSec, setClockBaseSec] = useState<30 | 60>(30);
  const [clockRemainingSec, setClockRemainingSec] = useState(30);
  const [clockRunning, setClockRunning] = useState(false);
  const warnedFiveRef = useRef(false);
  const warnedZeroRef = useRef(false);

  // Initialize live stacks from ledger buy-ins whenever participants appear
  useEffect(() => {
    if (!currency || activeParticipants.length === 0) return;
    setStacks((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const p of activeParticipants) {
        if (next[p.playerId] === undefined) {
          next[p.playerId] = Math.max(0, minorToMajorNumber(p.totalInMinor, currency.minorUnit));
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeParticipants, currency]);

  // Shot clock ticker
  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => {
      setClockRemainingSec((prev) => {
        const next = Math.max(0, prev - 1);
        if (next === 5 && !warnedFiveRef.current) {
          warnedFiveRef.current = true;
          playTableSound('warn');
        }
        if (next === 0 && !warnedZeroRef.current) {
          warnedZeroRef.current = true;
          playTableSound('warn');
          setClockRunning(false);
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [clockRunning]);

  const resetShotClock = (base: 30 | 60 = clockBaseSec, keepRunning = false) => {
    setClockBaseSec(base);
    setClockRemainingSec(base);
    setClockRunning(keepRunning);
    warnedFiveRef.current = false;
    warnedZeroRef.current = false;
  };

  if (!night || !acc || !currency) {
    return <NightsEmptyState store={store} />;
  }

  const count = activeParticipants.length;
  const safeDealer = count > 0 ? dealerIdx % count : 0;
  const sbIdx = count >= 2 ? (count === 2 ? safeDealer : (safeDealer + 1) % count) : -1;
  const bbIdx = count >= 2 ? (count === 2 ? (safeDealer + 1) % count : (safeDealer + 2) % count) : -1;
  const safeActing = count > 0 ? actingIdx % count : 0;
  const actingPlayer = activeParticipants[safeActing] ?? null;

  const findNextActive = (fromIdx: number, foldedSet: ReadonlySet<string>, allInSet: ReadonlySet<string>) => {
    if (count === 0) return 0;
    for (let step = 1; step <= count; step++) {
      const idx = (fromIdx + step) % count;
      const p = activeParticipants[idx];
      if (p && !foldedSet.has(p.playerId) && !allInSet.has(p.playerId)) {
        return idx;
      }
    }
    return fromIdx;
  };

  const adjustStack = (playerId: string, delta: number) => {
    setStacks((prev) => ({
      ...prev,
      [playerId]: Math.max(0, Math.round(((prev[playerId] ?? 0) + delta) * 100) / 100),
    }));
  };

  const handleQuickRebuy = async (playerId: string) => {
    const defaultRebuy = Math.max(1, minorToMajorNumber(currency.defaultBuyInMinor, currency.minorUnit));
    const ok = await store.addRebuy(playerId, defaultRebuy, 'rebuy');
    if (ok) {
      adjustStack(playerId, defaultRebuy);
      playTableSound('chip');
    }
  };

  const recordAction = (kind: DealerActionKind, customAmount?: number) => {
    if (!actingPlayer) return;
    const pid = actingPlayer.playerId;
    const prevStack = stacks[pid] ?? 0;
    const prevStreetBet = streetBets[pid] ?? 0;

    let pay = 0;
    let nextHighBet = highBet;
    let isAllIn = allInIds.has(pid);
    let isFold = foldedIds.has(pid);

    if (kind === 'fold') {
      isFold = true;
      playTableSound('fold');
    } else if (kind === 'check') {
      playTableSound('check');
    } else if (kind === 'call') {
      const toCall = Math.max(0, highBet - prevStreetBet);
      pay = Math.min(prevStack, toCall);
      if (pay >= prevStack && prevStack > 0) isAllIn = true;
      playTableSound('chip');
    } else if (kind === 'all_in') {
      pay = prevStack;
      isAllIn = true;
      nextHighBet = Math.max(highBet, prevStreetBet + pay);
      playTableSound('chip');
    } else {
      const targetTo = Math.max(highBet + bbAmt, customAmount ?? (Number(betDraft) || bbAmt * 2));
      const deltaNeeded = Math.max(0, targetTo - prevStreetBet);
      pay = Math.min(prevStack, deltaNeeded);
      if (pay >= prevStack && prevStack > 0) isAllIn = true;
      nextHighBet = Math.max(highBet, prevStreetBet + pay);
      playTableSound('chip');
    }

    const entry: DealerActionEntry = {
      id: `${Date.now()}-${actions.length}`,
      street,
      playerId: pid,
      playerName: actingPlayer.displayName,
      kind,
      amount: kind === 'bet' || kind === 'raise' || kind === 'all_in' ? prevStreetBet + pay : pay,
      prevStack,
      prevPot: pot,
      prevStreetBet,
      prevHighBet: highBet,
      prevFolded: foldedIds.has(pid),
      prevAllIn: allInIds.has(pid),
      prevSeatIndex: safeActing,
    };

    const nextFolded = new Set(foldedIds);
    if (isFold) nextFolded.add(pid);
    const nextAllIn = new Set(allInIds);
    if (isAllIn) nextAllIn.add(pid);

    setActions((prev) => [...prev, entry]);
    setStacks((prev) => ({ ...prev, [pid]: Math.max(0, Math.round((prevStack - pay) * 100) / 100) }));
    setStreetBets((prev) => ({ ...prev, [pid]: Math.round((prevStreetBet + pay) * 100) / 100 }));
    setPot((prev) => Math.round((prev + pay) * 100) / 100);
    setHighBet(nextHighBet);
    setFoldedIds(nextFolded);
    setAllInIds(nextAllIn);
    setActingIdx(findNextActive(safeActing, nextFolded, nextAllIn));
    resetShotClock(clockBaseSec, false);
  };

  const handleUndo = () => {
    if (actions.length === 0) return;
    const last = actions[actions.length - 1]!;
    setActions((prev) => prev.slice(0, -1));
    setStacks((prev) => ({ ...prev, [last.playerId]: last.prevStack }));
    setStreetBets((prev) => ({ ...prev, [last.playerId]: last.prevStreetBet }));
    setPot(last.prevPot);
    setHighBet(last.prevHighBet);
    setStreet(last.street);
    setActingIdx(last.prevSeatIndex);
    setFoldedIds((prev) => {
      const next = new Set(prev);
      if (last.prevFolded) next.add(last.playerId);
      else next.delete(last.playerId);
      return next;
    });
    setAllInIds((prev) => {
      const next = new Set(prev);
      if (last.prevAllIn) next.add(last.playerId);
      else next.delete(last.playerId);
      return next;
    });
  };

  const handleStreetChange = (nextStreet: DealerStreet) => {
    setStreet(nextStreet);
    setStreetBets({});
    setHighBet(0);
    resetShotClock(clockBaseSec, false);
    if (count >= 2) {
      const postflopStart = (safeDealer + 1) % count;
      setActingIdx(findNextActive((postflopStart - 1 + count) % count, foldedIds, allInIds));
    }
  };

  const handlePostBlinds = () => {
    if (count < 2) return;
    let added = 0;
    const nextStacks = { ...stacks };
    const nextBets = { ...streetBets };
    if (anteAmt > 0) {
      for (const p of activeParticipants) {
        const pay = Math.min(nextStacks[p.playerId] ?? 0, anteAmt);
        nextStacks[p.playerId] = Math.round(((nextStacks[p.playerId] ?? 0) - pay) * 100) / 100;
        added += pay;
      }
    }
    const sbPlayer = activeParticipants[sbIdx];
    const bbPlayer = activeParticipants[bbIdx];
    if (sbPlayer) {
      const pay = Math.min(nextStacks[sbPlayer.playerId] ?? 0, sbAmt);
      nextStacks[sbPlayer.playerId] = Math.round(((nextStacks[sbPlayer.playerId] ?? 0) - pay) * 100) / 100;
      nextBets[sbPlayer.playerId] = Math.round(((nextBets[sbPlayer.playerId] ?? 0) + pay) * 100) / 100;
      added += pay;
    }
    if (bbPlayer) {
      const pay = Math.min(nextStacks[bbPlayer.playerId] ?? 0, bbAmt);
      nextStacks[bbPlayer.playerId] = Math.round(((nextStacks[bbPlayer.playerId] ?? 0) - pay) * 100) / 100;
      nextBets[bbPlayer.playerId] = Math.round(((nextBets[bbPlayer.playerId] ?? 0) + pay) * 100) / 100;
      added += pay;
    }
    setStacks(nextStacks);
    setStreetBets(nextBets);
    setPot((prev) => Math.round((prev + added) * 100) / 100);
    setHighBet(bbAmt);
    setActingIdx(count >= 3 ? (bbIdx + 1) % count : safeDealer);
    playTableSound('chip');
  };

  const handleAwardPot = (winnerId: string) => {
    if (pot <= 0) return;
    adjustStack(winnerId, pot);
    setPot(0);
    playTableSound('win');
  };

  const handleNextHand = () => {
    setHandNumber((n) => n + 1);
    setDealerIdx((d) => (count > 0 ? (d + 1) % count : 0));
    setStreet('preflop');
    setPot(0);
    setHighBet(0);
    setStreetBets({});
    setFoldedIds(new Set());
    setAllInIds(new Set());
    setActions([]);
    setBoard([null, null, null, null, null]);
    setPickerSlot(null);
    resetShotClock(clockBaseSec, false);
    playTableSound('card');
  };

  const handleDealRandomBoard = () => {
    const used = new Set(board.filter((c): c is string => Boolean(c)));
    const pool = HOLDEM_DECK.filter((c) => !used.has(c));
    const pick = () => {
      const i = Math.floor(Math.random() * pool.length);
      return pool.splice(i, 1)[0] ?? null;
    };
    const next = [...board];
    if (!next[0] || !next[1] || !next[2]) {
      next[0] = next[0] ?? pick();
      next[1] = next[1] ?? pick();
      next[2] = next[2] ?? pick();
      setStreet('flop');
    } else if (!next[3]) {
      next[3] = pick();
      setStreet('turn');
    } else if (!next[4]) {
      next[4] = pick();
      setStreet('river');
    }
    setBoard(next);
    playTableSound('card');
  };

  const handleSaveHandNote = async () => {
    const boardStr = board.filter(Boolean).join(' ') || 'preflop';
    const actStr = actions
      .map((a) => `${a.street[0]?.toUpperCase()}:${a.playerName} ${a.kind}${a.amount > 0 ? ` ${a.amount}` : ''}`)
      .join(', ');
    const line = `Dealer Hand #${handNumber} (${sbAmt}/${bbAmt}) [${boardStr}] Pot ${fmtAmt(pot)} · ${actStr || 'no actions'}`;
    const existing = (night.sessionNote ?? '').trim();
    const nextNote = existing ? `${existing}\n${line}` : line;
    await store.updateActiveNightNote(nextNote);
    setSaveStatus(loc('Saved to night notes', 'Сохранено в заметки вечера', 'נשמר בהערות הערב'));
    window.setTimeout(() => setSaveStatus(null), 2600);
  };

  const clockStage: 'green' | 'amber' | 'red' =
    clockRemainingSec > 20 ? 'green' : clockRemainingSec > 10 ? 'amber' : 'red';
  const clockPct = Math.max(0, Math.min(100, Math.round((clockRemainingSec / Math.max(1, clockBaseSec)) * 100)));
  const disabledCardSet = new Set(board.filter((c): c is string => Boolean(c)));
  const toCallAmt = actingPlayer ? Math.max(0, highBet - (streetBets[actingPlayer.playerId] ?? 0)) : 0;

  const topSeats = count > 3 ? activeParticipants.slice(0, Math.ceil(count / 2)) : activeParticipants;
  const bottomSeats = count > 3 ? activeParticipants.slice(Math.ceil(count / 2)) : [];

  const renderSeatPod = (p: (typeof activeParticipants)[number], idx: number) => {
    const isDealer = idx === safeDealer;
    const isSb = idx === sbIdx;
    const isBb = idx === bbIdx;
    const isActing = idx === safeActing;
    const isFolded = foldedIds.has(p.playerId);
    const isAllIn = allInIds.has(p.playerId);
    const liveStack = stacks[p.playerId] ?? 0;
    const committed = streetBets[p.playerId] ?? 0;
    return (
      <div
        key={p.playerId}
        className={cx(
          styles.seatCard,
          isActing && styles.seatCardActive,
          isFolded && styles.seatCardFolded,
        )}
        role="button"
        tabIndex={0}
        onClick={() => setActingIdx(idx)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setActingIdx(idx);
          }
        }}
      >
        <div className={styles.seatTop}>
          <div className={styles.seatNameRow}>
            {isDealer && <span className={cx(styles.posBadge, styles.posDealer)}>D</span>}
            {!isDealer && isSb && <span className={styles.posBadge}>SB</span>}
            {isBb && <span className={styles.posBadge}>BB</span>}
            <span className={styles.seatName}>{p.displayName}</span>
          </div>
          <span className={styles.seatStack}>
            <PokerNotation>{fmtAmt(liveStack)}</PokerNotation>
          </span>
        </div>
        <div className={styles.seatMetaRow}>
          <div className={styles.seatBadges}>
            {isActing && !isFolded && (
              <span className={styles.actingPill}>{loc('To act', 'Ход', 'תור')}</span>
            )}
            {isFolded && <Chip>{loc('Folded', 'Фолд', 'קיפל')}</Chip>}
            {isAllIn && <Chip>{loc('All-in', 'Олл-ин', 'אול-אין')}</Chip>}
            {committed > 0 && (
              <Chip>
                <PokerNotation>{`${loc('In', 'Вложил', 'בקופה')} ${fmtAmt(committed)}`}</PokerNotation>
              </Chip>
            )}
          </div>
          <div className={styles.seatAdjustRow} onClick={(e) => e.stopPropagation()}>
            <button type="button" className={styles.miniBtn} onClick={() => adjustStack(p.playerId, -10)}>
              -10
            </button>
            <button type="button" className={styles.miniBtn} onClick={() => adjustStack(p.playerId, 10)}>
              +10
            </button>
            <button type="button" className={styles.miniBtn} onClick={() => adjustStack(p.playerId, 50)}>
              +50
            </button>
            <button
              type="button"
              className={styles.miniBtn}
              onClick={() => void handleQuickRebuy(p.playerId)}
            >
              {loc('+ Rebuy', '+ Ребай', '+ קנייה')}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className={styles.tablet}>
      {/* Top Dealer HUD & 3-Stage Color-Coded Shot Clock */}
      <div className={styles.hudBar}>
        <div className={styles.hudLeft}>
          <span className={styles.nightTitleBadge}>{night.session.title}</span>
          <span className={styles.handPill}>
            <PokerNotation>{`${loc('Hand', 'Раздача', 'יד')} #${handNumber}`}</PokerNotation>
          </span>
          <div className={styles.blindsStrip}>
            {[
              [0.5, 1, 0],
              [1, 2, 0],
              [2, 5, 0],
              [5, 10, 1],
            ].map(([sb, bb, ante]) => (
              <ChipButton
                key={`${sb}-${bb}-${ante}`}
                selected={sbAmt === sb && bbAmt === bb && anteAmt === ante}
                onToggle={() => {
                  setSbAmt(sb!);
                  setBbAmt(bb!);
                  setAnteAmt(ante!);
                }}
              >
                <PokerNotation>{`${sb}/${bb}${ante! > 0 ? ` A${ante}` : ''}`}</PokerNotation>
              </ChipButton>
            ))}
          </div>
          <ChipButton selected={false} onToggle={handlePostBlinds}>
            <PokerNotation>{`${loc('Post', 'Пост', 'פרסם')} ${sbAmt}/${bbAmt}${anteAmt > 0 ? ` A${anteAmt}` : ''}`}</PokerNotation>
          </ChipButton>
        </div>

        {/* Decision Shot Clock (Green >20s, Amber 10-20s, Red 0-10s) */}
        <div className={styles.clockCluster}>
          <div
            className={cx(
              styles.clockPod,
              clockStage === 'green' && styles.clockPodGreen,
              clockStage === 'amber' && styles.clockPodAmber,
              clockStage === 'red' && styles.clockPodRed,
            )}
            data-clock-stage={clockStage}
          >
            <span
              className={cx(
                styles.clockDigits,
                clockStage === 'green' && styles.clockDigitsGreen,
                clockStage === 'amber' && styles.clockDigitsAmber,
                clockStage === 'red' && styles.clockDigitsRed,
              )}
            >
              <PokerNotation>{`${clockRemainingSec}s`}</PokerNotation>
            </span>
            <div className={styles.clockTrackWrap}>
              <span className={styles.clockStageLabel}>
                {clockStage === 'red'
                  ? loc('Time warning', 'Мало времени', 'זמן נגמר')
                  : clockStage === 'amber'
                    ? loc('Decision clock', 'Таймер хода', 'שעון החלטה')
                    : loc('Shot clock', 'Шот-клок', 'שעון תור')}
              </span>
              <div className={styles.clockBar} aria-hidden="true">
                <div
                  className={cx(
                    styles.clockFill,
                    clockStage === 'green' && styles.clockFillGreen,
                    clockStage === 'amber' && styles.clockFillAmber,
                    clockStage === 'red' && styles.clockFillRed,
                  )}
                  style={{ inlineSize: `${clockPct}%` }}
                />
              </div>
            </div>
            <button type="button" className={styles.miniBtn} onClick={() => resetShotClock(30, false)}>
              30s
            </button>
            <button type="button" className={styles.miniBtn} onClick={() => resetShotClock(60, false)}>
              60s
            </button>
            <Button
              variant={clockRunning ? 'secondary' : 'primary'}
              onClick={() => setClockRunning((r) => !r)}
            >
              {clockRunning
                ? loc('Pause', 'Пауза', 'השהה')
                : loc('Start clock', 'Старт', 'הפעל שעון')}
            </Button>
            <button
              type="button"
              className={styles.miniBtn}
              onClick={() => setClockRemainingSec((s) => s + 30)}
            >
              +30s
            </button>
            <button
              type="button"
              className={styles.miniBtn}
              onClick={() => resetShotClock(clockBaseSec, false)}
            >
              {loc('Reset', 'Сброс', 'אפס')}
            </button>
          </div>
          <Button variant="primary" onClick={handleNextHand}>
            {loc('Next hand (Rotate D)', 'Следующая (сдвиг D)', 'יד הבאה (סובב D)')}
          </Button>
        </div>
      </div>

      {/* Real-Table Dealer Canvas: Perimeter Seats + Center Oval Felt */}
      <div className={styles.tableCanvas}>
        {count === 0 ? (
          <div className={styles.padHeader}>
            <p className={styles.muted}>
              {loc(
                'No active players seated yet. Add players in Ledger to start dealing.',
                'За столом пока нет активных игроков. Добавьте их во вкладке «Учёт».',
                'אין שחקנים פעילים בשולחן עדיין. הוסף שחקנים בלשונית קופה.',
              )}
            </p>
            <Button variant="secondary" onClick={() => store.setActiveTab('ledger')}>
              {loc('Open Ledger', 'Открыть Учёт', 'פתח קופה')}
            </Button>
          </div>
        ) : (
          <div className={styles.seatRow}>
            {topSeats.map((p, i) => renderSeatPod(p, i))}
          </div>
        )}

        {/* Center Felt Oval: Pot, Street & Community Board */}
        <div className={styles.feltCenter}>
          <div className={styles.potBlock}>
            <span className={styles.potEyebrow}>{loc('Live Pot', 'Банк', 'קופה חיה')}</span>
            <span className={styles.potAmount}>
              <PokerNotation>{fmtAmt(pot)}</PokerNotation>
            </span>
          </div>

          <div className={styles.boardCenter}>
            <div className={styles.boardSlots} dir="ltr">
              {board.map((card, i) => (
                <button
                  key={`dealer-slot-${i}`}
                  type="button"
                  className={styles.boardSlotBtn}
                  aria-label={loc(`Board card ${i + 1}`, `Карта борда ${i + 1}`, `קלף לוח ${i + 1}`)}
                  onClick={() => setPickerSlot(pickerSlot === i ? null : i)}
                >
                  <PlayingCard
                    card={card ?? undefined}
                    state={card ? 'face' : 'back'}
                    size="small"
                  />
                </button>
              ))}
            </div>
            <div className={styles.boardControls}>
              <SegmentedControl<DealerStreet>
                ariaLabel={loc('Dealer street', 'Стрит дилера', 'רחוב דילר')}
                value={street}
                onChange={handleStreetChange}
                options={[
                  { value: 'preflop', label: loc('Preflop', 'Префлоп', 'פרה-פלופ') },
                  { value: 'flop', label: loc('Flop', 'Флоп', 'פלופ') },
                  { value: 'turn', label: loc('Turn', 'Тёрн', 'טרן') },
                  { value: 'river', label: loc('River', 'Ривер', 'ריבר') },
                ]}
              />
              <Button variant="secondary" onClick={handleDealRandomBoard}>
                {loc('Deal next street', 'Раздать стрит', 'חלק רחוב')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setBoard([null, null, null, null, null]);
                  setPickerSlot(null);
                }}
              >
                {loc('Clear', 'Очистить', 'נקה')}
              </Button>
            </div>
          </div>
        </div>

        {bottomSeats.length > 0 && (
          <div className={styles.seatRow}>
            {bottomSeats.map((p, i) => renderSeatPod(p, topSeats.length + i))}
          </div>
        )}

        {pickerSlot !== null && (
          <CardPicker
            open
            title={loc(
              `Pick board card ${pickerSlot + 1}`,
              `Выбор карты борда ${pickerSlot + 1}`,
              `בחר קלף לוח ${pickerSlot + 1}`,
            )}
            deadCards={disabledCardSet}
            selectedCard={board[pickerSlot] ?? null}
            onSelectCard={(c) => {
              setBoard((prev) => {
                const next = [...prev];
                next[pickerSlot] = c;
                return next;
              });
              setPickerSlot(null);
              if (c) playTableSound('card');
            }}
            onClose={() => setPickerSlot(null)}
          />
        )}
      </div>

      {/* Bottom Dealer Action Console: Decision Pad + Live Tape */}
      <div className={styles.consoleGrid}>
        <div className={styles.padCard}>
          <div className={styles.padHeader}>
            <span className={styles.padTitle}>
              {actingPlayer
                ? loc(
                    `To act: ${actingPlayer.displayName}`,
                    `Ход: ${actingPlayer.displayName}`,
                    `תור: ${actingPlayer.displayName}`,
                  )
                : loc('Waiting for players', 'Ожидание игроков', 'ממתין לשחקנים')}
            </span>
            {actingPlayer && (
              <span className={styles.padSub}>
                <PokerNotation>
                  {`${loc('Stack', 'Стек', 'ערימה')}: ${fmtAmt(stacks[actingPlayer.playerId] ?? 0)}`}
                </PokerNotation>
              </span>
            )}
          </div>

          <div className={styles.actionGrid}>
            <Button
              variant="secondary"
              disabled={!actingPlayer}
              onClick={() => recordAction('fold')}
            >
              {loc('Fold', 'Фолд', 'קיפול')}
            </Button>
            <Button
              variant="secondary"
              disabled={!actingPlayer || toCallAmt > 0}
              onClick={() => recordAction('check')}
            >
              {loc('Check', 'Чек', 'צ׳ק')}
            </Button>
            <Button
              variant="secondary"
              disabled={!actingPlayer || toCallAmt <= 0}
              onClick={() => recordAction('call')}
            >
              {toCallAmt > 0
                ? `${loc('Call', 'Колл', 'קול')} ${fmtAmt(toCallAmt)}`
                : loc('Call', 'Колл', 'קול')}
            </Button>
          </div>

          <div className={styles.presetRow}>
            {[
              { label: '2× BB', val: bbAmt * 2 },
              { label: '3× BB', val: bbAmt * 3 },
              { label: '½ Pot', val: Math.max(bbAmt, Math.round(pot * 0.5)) },
              { label: 'Pot', val: Math.max(bbAmt, Math.round(pot)) },
            ].map((preset) => (
              <ChipButton
                key={preset.label}
                selected={Number(betDraft) === preset.val}
                onToggle={() => setBetDraft(String(preset.val))}
              >
                <PokerNotation>{`${preset.label} (${fmtAmt(preset.val)})`}</PokerNotation>
              </ChipButton>
            ))}
          </div>

          <div className={styles.betRow}>
            <div className={styles.amountInputWrap}>
              <TextField
                ariaLabel={loc('Bet or raise to amount', 'Размер ставки или рейза', 'סכום הימור או רייז')}
                value={betDraft}
                ltrInput
                onValueChange={setBetDraft}
              />
            </div>
            <Button
              variant="primary"
              disabled={!actingPlayer}
              onClick={() => recordAction(highBet > 0 ? 'raise' : 'bet')}
            >
              {highBet > 0
                ? loc('Raise to', 'Рейз до', 'רייז ל-')
                : loc('Bet', 'Бет', 'הימר')}
            </Button>
            <Button
              variant="secondary"
              disabled={!actingPlayer}
              onClick={() => recordAction('all_in')}
            >
              {loc('All-in', 'Олл-ин', 'אול-אין')}
            </Button>
          </div>
        </div>

        <div className={styles.padCard}>
          <div className={styles.padHeader}>
            <span className={styles.padTitle}>{loc('Action log', 'Лента действий', 'יומן מהלכים')}</span>
            <span className={styles.padSub}>
              {loc(
                `${actions.length} action${actions.length === 1 ? '' : 's'}`,
                `Действий: ${actions.length}`,
                `${actions.length} מהלכים`,
              )}
            </span>
          </div>

          <div className={styles.tapeList}>
            {actions.length === 0 ? (
              <p className={styles.muted}>
                {loc(
                  'No actions logged on this hand yet.',
                  'В этой раздаче ещё нет действий.',
                  'עדיין לא נרשמו פעולות ביד זו.',
                )}
              </p>
            ) : (
              actions.map((a) => (
                <div key={a.id} className={styles.tapeRow}>
                  <span>{`${a.street.toUpperCase()} · ${a.playerName}`}</span>
                  <span className={styles.tapeAction}>
                    <PokerNotation>
                      {`${a.kind}${a.amount > 0 ? ` ${fmtAmt(a.amount)}` : ''}`}
                    </PokerNotation>
                  </span>
                </div>
              ))
            )}
          </div>

          <div className={styles.footerRow}>
            <div className={styles.awardRow}>
              <Button variant="secondary" disabled={actions.length === 0} onClick={handleUndo}>
                {loc('Undo', 'Отменить', 'בטל')}
              </Button>
              {pot > 0 &&
                activeParticipants
                  .filter((p) => !foldedIds.has(p.playerId))
                  .slice(0, 4)
                  .map((p) => (
                    <Button
                      key={`award-${p.playerId}`}
                      variant="secondary"
                      onClick={() => handleAwardPot(p.playerId)}
                    >
                      {loc(`Award ${p.displayName}`, `Банк → ${p.displayName}`, `הענק ל-${p.displayName}`)}
                    </Button>
                  ))}
            </div>
            <Button variant="secondary" onClick={() => void handleSaveHandNote()}>
              {loc('Save hand to Night', 'Сохранить в вечер', 'שמור יד לערב')}
            </Button>
          </div>
          {saveStatus && <p className={styles.statusMsg}>{saveStatus}</p>}
        </div>
      </div>
    </div>
  );
}
