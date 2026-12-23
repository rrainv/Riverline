import { useEffect, useState } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  isTauriDesktop,
  startLanCompanion,
  stopLanCompanion,
  updateLanCompanion,
  type LanCompanionInfo,
} from '../../../domain/desktop/desktopBridge';
import type { NightsStore } from '../../../domain/nights';
import { loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { SegmentedControl } from '../../kit/choice/Choice';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { QrCodeSvg } from '../../kit/qr/QrCodeSvg';
import { cx } from '../../kit/state';
import styles from './BlindsClockPanel.module.css';

interface BlindLevel {
  readonly id: string;
  readonly label: string;
  readonly sb: number;
  readonly bb: number;
  readonly ante: number;
  readonly isBreak?: boolean;
  readonly minutes: number;
}

type PresetId = 'home_turbo' | 'home_standard' | 'deep_stack';

function buildLevels(preset: PresetId): readonly BlindLevel[] {
  const mins = preset === 'home_turbo' ? 12 : preset === 'home_standard' ? 15 : 20;
  const lvl = (n: number) => loc(`Level ${n}`, `Уровень ${n}`, `רמה ${n}`);
  const brk = () => loc(loc('Break', 'Перерыв', 'הפסקה'), 'Перерыв', 'הפסקה');
  return [
    { id: 'l1', label: lvl(1), sb: 100, bb: 200, ante: 200, minutes: mins },
    { id: 'l2', label: lvl(2), sb: 150, bb: 300, ante: 300, minutes: mins },
    { id: 'l3', label: lvl(3), sb: 200, bb: 400, ante: 400, minutes: mins },
    { id: 'l4', label: lvl(4), sb: 300, bb: 600, ante: 600, minutes: mins },
    { id: 'b1', label: brk(), sb: 0, bb: 0, ante: 0, isBreak: true, minutes: 10 },
    { id: 'l5', label: lvl(5), sb: 400, bb: 800, ante: 800, minutes: mins },
    { id: 'l6', label: lvl(6), sb: 500, bb: 1000, ante: 1000, minutes: mins },
    { id: 'l7', label: lvl(7), sb: 800, bb: 1600, ante: 1600, minutes: mins },
    { id: 'l8', label: lvl(8), sb: 1000, bb: 2000, ante: 2000, minutes: mins },
    { id: 'b2', label: brk(), sb: 0, bb: 0, ante: 0, isBreak: true, minutes: 10 },
    { id: 'l9', label: lvl(9), sb: 1500, bb: 3000, ante: 3000, minutes: mins },
    { id: 'l10', label: lvl(10), sb: 2000, bb: 4000, ante: 4000, minutes: mins },
  ];
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function BlindsClockPanel({
  store,
  secondary = false,
}: {
  readonly store?: NightsStore;
  /** Set where another panel already holds the view's one primary action. */
  readonly secondary?: boolean;
} = {}) {
  const [preset, setPreset] = useState<PresetId>('home_standard');
  const [lanInfo, setLanInfo] = useState<LanCompanionInfo | null>(null);
  const [lanMsg, setLanMsg] = useState<string | null>(null);
  const levels = buildLevels(preset);
  const [levelIndex, setLevelIndex] = useState(0);
  const current = levels[levelIndex] ?? levels[0]!;
  const next = levels[levelIndex + 1] ?? null;

  const [secondsLeft, setSecondsLeft] = useState(current.minutes * 60);
  const [running, setRunning] = useState(false);
  const [tvMode, setTvMode] = useState(false);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev > 1) return prev - 1;
        playTableSound('win');
        if (levelIndex < levels.length - 1) {
          const nextIdx = levelIndex + 1;
          setLevelIndex(nextIdx);
          return (levels[nextIdx]?.minutes ?? 15) * 60;
        }
        setRunning(false);
        return 0;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, levelIndex, levels]);

  useEffect(() => {
    if (!tvMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTvMode(false);
      if (e.key === ' ') {
        e.preventDefault();
        setRunning((r) => !r);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tvMode]);

  const selectPreset = (nextPreset: PresetId) => {
    setPreset(nextPreset);
    setRunning(false);
    setLevelIndex(0);
    const first = buildLevels(nextPreset)[0]!;
    setSecondsLeft(first.minutes * 60);
  };

  const jumpToLevel = (idx: number) => {
    const clamped = Math.max(0, Math.min(levels.length - 1, idx));
    setLevelIndex(clamped);
    setSecondsLeft((levels[clamped]?.minutes ?? 15) * 60);
  };

  const totalSec = Math.max(1, current.minutes * 60);
  const pctRemaining = Math.max(0, Math.min(100, (secondsLeft / totalSec) * 100));

  const buildLanSnapshotJson = (): string => {
    const night = store?.activeNightSignal.value;
    const acc = store?.activeAccountingSignal.value;
    const divisor = night?.session.currency.minorUnit === 2 ? 100 : 1;
    const payload = {
      title: night?.session.title ?? loc('Home game', 'Домашняя игра', 'משחק ביתי'),
      stakes: current.isBreak
        ? loc('Break', 'Перерыв', 'הפסקה')
        : loc(`Blinds ${current.sb}/${current.bb} (ante ${current.ante}) · ${formatClock(secondsLeft)}`, `Блайнды ${current.sb}/${current.bb} (анте ${current.ante}) · ${formatClock(secondsLeft)}`, `בליינדים ${current.sb}/${current.bb} (אנטה ${current.ante}) · ${formatClock(secondsLeft)}`),
      status: night?.session.status ?? 'active',
      unit: night?.session.currency.code ?? 'chips',
      players: (acc?.participantResults ?? []).map((row) => ({
        name: row.displayName,
        buyIn: Math.round((row.totalInMinor / divisor) * 100) / 100,
        cashOut: Math.round((row.totalOutMinor / divisor) * 100) / 100,
        net: Math.round((row.netMinor / divisor) * 100) / 100,
      })),
    };
    return JSON.stringify(payload);
  };

  // The companion page polls every 5 s; push at the same cadence so its clock does not freeze.
  const lanTick = Math.floor(secondsLeft / 5);
  useEffect(() => {
    if (!lanInfo?.running) return;
    void updateLanCompanion(buildLanSnapshotJson());
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- buildLanSnapshotJson reads the values listed here
  }, [lanInfo?.running, levelIndex, lanTick, store?.activeNightSignal.value, store?.activeAccountingSignal.value]);

  const face = (
    <div className={styles.clockFace}>
      <span className={styles.levelEyebrow}>
        {current.isBreak
          ? loc('Scheduled Break', 'Перерыв', 'הפסקה מתוכננת')
          : `${current.label} / ${levels.filter((l) => !l.isBreak).length}`}
      </span>
      <div className={cx(styles.timerDigits, secondsLeft <= 60 && styles.timerLow)}>
        <PokerNotation>{formatClock(secondsLeft)}</PokerNotation>
      </div>
      <div className={styles.blindsDisplay}>
        {current.isBreak ? (
          loc('Color up & take 10 minutes', 'Перерыв 10 минут', 'הפסקה ל-10 דקות')
        ) : (
          <PokerNotation>
            {`${current.sb} / ${current.bb} · BB Ante ${current.ante}`}
          </PokerNotation>
        )}
      </div>
      <div className={styles.progressTrack} aria-hidden="true">
        <div
          className={styles.progressFill}
          style={{ transform: `scaleX(${Math.max(0, Math.min(1, pctRemaining / 100))})` }}
        />
      </div>
      {next && (
        <p className={styles.nextLine}>
          {loc('Next:', 'Далее:', 'הבא:')}{' '}
          {next.isBreak ? (
            loc(`Break (${next.minutes}m)`, `Перерыв (${next.minutes} мин)`, `הפסקה (${next.minutes} דק׳)`)
          ) : (
            <PokerNotation>{`${next.sb} / ${next.bb} (ante ${next.ante})`}</PokerNotation>
          )}
        </p>
      )}
      <div className={styles.controls}>
        <Button variant="secondary" onClick={() => jumpToLevel(levelIndex - 1)} disabled={levelIndex === 0}>
          {loc('Prev level', 'Назад', 'שלב קודם')}
        </Button>
        <Button
          variant={secondary ? 'secondary' : 'primary'}
          onClick={() => {
            playTableSound('confirm');
            setRunning((r) => !r);
          }}
        >
          {running
            ? loc('Pause', 'Пауза', 'השהה')
            : loc('Start clock', 'Запустить', 'הפעל שעון')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setRunning(false);
            setSecondsLeft(current.minutes * 60);
          }}
        >
          {loc('Reset level', 'Сброс уровня', 'אפס שלב')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => jumpToLevel(levelIndex + 1)}
          disabled={levelIndex >= levels.length - 1}
        >
          {loc('Next level', 'Вперёд', 'שלב הבא')}
        </Button>
        <Button variant="secondary" onClick={() => setTvMode((v) => !v)}>
          {tvMode
            ? loc('Exit TV mode (Esc)', 'Выйти из ТВ-режима', 'צא ממצב מסך מלא')
            : loc('Full-screen TV mode', 'Полный экран (ТВ)', 'מצב מסך מלא')}
        </Button>
      </div>
    </div>
  );

  if (tvMode) {
    return (
      <div className={styles.tvMode} role="dialog" aria-label={loc('Tournament clock', 'Турнирный таймер', 'שעון טורניר')}>
        {face}
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <Panel
        label={loc('Home Tournament Timer', 'Турнирный таймер', 'שעון טורניר ביתי')}
        title={loc('Blinds & Ante Clock', 'Таймер блайндов и анте', 'שעון בליינדים ואנטה')}
      >
        <div className={styles.wrap}>
          <div className={styles.controls}>
            <SegmentedControl<PresetId>
              ariaLabel={loc('Blind structure speed', 'Скорость структуры', 'קצב המבנה')}
              value={preset}
              onChange={selectPreset}
              options={[
                { value: 'home_turbo', label: loc('Turbo (12m)', 'Турбо (12м)', 'טורבו (12 דק׳)') },
                { value: 'home_standard', label: loc('Standard (15m)', 'Стандарт (15м)', 'רגיל (15 דק׳)') },
                { value: 'deep_stack', label: loc('Deep (20m)', 'Глубокий (20м)', 'עמוק (20 דק׳)') },
              ]}
            />
            <Chip>{loc('Chimes on level change', 'Звук при смене уровня', 'צליל במעבר שלב')}</Chip>
          </div>

          {face}

          <PanelSection
            label={loc(
              'LAN Live Companion (Read-Only Wi-Fi Dashboard)',
              'Локальный LAN-компаньон (Wi-Fi табло)',
              'לוח שידור מקומי (Wi-Fi לקריאה בלבד)',
            )}
          >
            <div className={styles.controls}>
              {isTauriDesktop() ? (
                lanInfo?.running ? (
                  <>
                    <QrCodeSvg
                      value={lanInfo.url}
                      size={112}
                      ariaLabel={loc(
                        `Scan to open ${lanInfo.url}`,
                        `Сканируйте QR для открытия ${lanInfo.url}`,
                        `סרוק כדי לפתוח ${lanInfo.url}`,
                      )}
                    />
                    <Chip>
                      <PokerNotation>{lanInfo.url}</PokerNotation>
                    </Chip>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        void navigator.clipboard?.writeText?.(lanInfo.url)?.catch(() => {});
                        setLanMsg(loc('LAN URL copied', 'Ссылка скопирована', 'הקישור הועתק'));
                        window.setTimeout(() => setLanMsg(null), 2400);
                      }}
                    >
                      {lanMsg ?? loc('Copy Wi-Fi URL', 'Копировать ссылку', 'העתק כתובת')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        void stopLanCompanion().then(() => setLanInfo(null));
                      }}
                    >
                      {loc('Stop LAN host', 'Остановить LAN', 'עצור שידור מקומי')}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void startLanCompanion(buildLanSnapshotJson()).then((info) => {
                        if (info) setLanInfo(info);
                        else setLanMsg(loc('Could not start LAN host', 'Не удалось запустить LAN', 'לא ניתן להפעיל שידור מקומי'));
                      });
                    }}
                  >
                    {loc('Start read-only Wi-Fi page', 'Включить локальную Wi-Fi страницу', 'הפעל דף Wi-Fi מקומי')}
                  </Button>
                )
              ) : (
                <p className={styles.nextLine}>
                  {loc(
                    'Install the Riverline Desktop app to host a read-only local Wi-Fi ledger & clock page for phones at your table (zero cloud).',
                    'Установите настольную версию Riverline, чтобы открыть локальную Wi-Fi страницу счёта и таймера для игроков за столом.',
                    'התקן את אפליקציית שולחן העבודה של Riverline כדי לארח דף Wi-Fi מקומי לטלפונים סביב השולחן (ללא ענן).',
                  )}
                </p>
              )}
            </div>
          </PanelSection>

          <PanelSection label={loc('Structure schedule (click to jump)', 'Структура уровней', 'לוח שלבים')}>
            <div className={styles.scheduleList}>
              {levels.map((lvl, idx) => (
                <button
                  key={lvl.id}
                  type="button"
                  className={cx(styles.levelCard, idx === levelIndex && styles.levelCardActive)}
                  onClick={() => jumpToLevel(idx)}
                >
                  <strong>{lvl.label}</strong>
                  <span className={styles.levelCardMeta}>
                    {lvl.isBreak ? (
                      loc(`${lvl.minutes} min break`, `${lvl.minutes} мин перерыв`, `הפסקה ${lvl.minutes} דק׳`)
                    ) : (
                      <PokerNotation>{`${lvl.sb}/${lvl.bb} · A${lvl.ante} · ${lvl.minutes}m`}</PokerNotation>
                    )}
                  </span>
                </button>
              ))}
            </div>
          </PanelSection>
        </div>
      </Panel>
    </div>
  );
}
