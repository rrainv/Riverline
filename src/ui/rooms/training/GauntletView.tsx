import { useEffect, useMemo, useState } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  createGauntletStore,
  decodeGauntletChallenge,
  encodeGauntletChallenge,
} from '../../../domain/training/gauntletStore';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { TextField } from '../../kit/input/TextField';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import styles from './SpotSandboxView.module.css';
import room from './TrainingRoom.module.css';

export function GauntletView({ onBack }: { readonly onBack?: () => void } = {}) {
  const store = useMemo(() => createGauntletStore(1), []);
  const [challengeNotice, setChallengeNotice] = useState<string | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinDraft, setJoinDraft] = useState('');

  const spots = store.spotsSignal.value;
  const idx = store.currentIndexSignal.value;
  const spot = store.currentSpotSignal.value;
  const answer = store.currentAnswerSignal.value;
  const isComplete = store.isCompleteSignal.value;
  const alignedCount = store.alignedCountSignal.value;
  const activeChallenge = store.challengeSignal.value;
  const allAnswers = store.answersSignal.value;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (document.querySelector('[role="dialog"]')) return;
      const curSpot = store.currentSpotSignal.value;
      const curAns = store.currentAnswerSignal.value;
      if (store.isCompleteSignal.value || !curSpot) return;
      if (!curAns) {
        const num = Number.parseInt(e.key, 10);
        if (num >= 1 && num <= curSpot.options.length) {
          e.preventDefault();
          playTableSound('confirm');
          store.submitAnswer(curSpot.options[num - 1]!.id);
        }
      } else if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        playTableSound('card');
        if (store.currentIndexSignal.value < store.spotsSignal.value.length - 1) {
          store.nextSpot();
        } else {
          store.startNewRun();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store]);

  const copyChallengeCode = (includeScore: boolean) => {
    const code = encodeGauntletChallenge(
      store.seedSignal.value,
      includeScore ? alignedCount : undefined,
    );
    try {
      void navigator.clipboard?.writeText(code)?.catch(() => {});
      setChallengeNotice(`Copied ${code}`);
      window.setTimeout(() => setChallengeNotice(null), 2600);
    } catch {
      setChallengeNotice(code);
    }
  };

  const applyChallengeCode = () => {
    const parsed = decodeGauntletChallenge(joinDraft);
    if (!parsed) {
      setChallengeNotice('Invalid code (expected RLG1:...)');
      return;
    }
    playTableSound('card');
    store.loadChallenge(parsed);
    setJoinOpen(false);
    setJoinDraft('');
    setChallengeNotice(
      parsed.challengerScore !== null
        ? `Challenge loaded: beat ${parsed.challengerScore}/${parsed.totalSpots}`
        : `Challenge #${parsed.seed} loaded`,
    );
    window.setTimeout(() => setChallengeNotice(null), 3000);
  };

  if (isComplete) {
    const friendVerdict =
      activeChallenge && activeChallenge.challengerScore !== null
        ? alignedCount > activeChallenge.challengerScore
          ? `You beat the friend challenge (${alignedCount}/${spots.length} vs ${activeChallenge.challengerScore}/${spots.length})!`
          : alignedCount === activeChallenge.challengerScore
            ? `Tied the friend challenge (${alignedCount}/${spots.length}).`
            : `Friend still leads (${alignedCount}/${spots.length} vs ${activeChallenge.challengerScore}/${spots.length}).`
        : null;

    return (
      <div className={`${styles.sandbox} ${room.screen} ${room.screenNarrow}`}>
        <Panel
          label={t('training.gauntlet.eyebrow')}
          title={t('training.gauntlet.completeTitle', {
            aligned: formatNumber(alignedCount),
            total: formatNumber(spots.length),
          })}
        >
          <div className={styles.colStack}>
            <div className={styles.coachHeader}>
              <Lamp mood={alignedCount >= 4 ? 'approving' : 'curious'} size={44} />
              <p className={styles.wellBody}>
                {friendVerdict ?? t('training.gauntlet.completeBody')}
              </p>
            </div>
            <div className={styles.colStack}>
              {spots.map((sp) => {
                const rec = allAnswers.find((a) => a.spotIndex === sp.index);
                const chosenOpt = sp.options.find((o) => o.id === rec?.chosenId);
                const bestOpt = sp.options.find((o) => o.id === sp.correctOptionId);
                return (
                  <div key={sp.index} className={styles.wellCard}>
                    <div className={styles.barRow}>
                      <Chip>
                        <PokerNotation>#{sp.index + 1}</PokerNotation>
                      </Chip>
                      <Chip>
                        <PokerNotation>{sp.handClass}</PokerNotation>
                      </Chip>
                      {sp.board.length > 0 && (
                        <Chip>
                          <PokerNotation>{sp.board.join(' ')}</PokerNotation>
                        </Chip>
                      )}
                      <Chip>
                        {rec?.isCorrect
                          ? loc('Aligned', 'Совпало', 'תואם')
                          : loc('Missed', 'Промах', 'החמצה')}
                      </Chip>
                    </div>
                    <p className={styles.wellSub}>
                      {loc('You picked:', 'Вы выбрали:', 'בחרת:')}{' '}
                      <strong>{chosenOpt ? t(chosenOpt.labelKey as never) : '-'}</strong>
                      {' · '}
                      {loc('Baseline:', 'База:', 'בסיס:')}{' '}
                      <strong>{bestOpt ? t(bestOpt.labelKey as never) : '-'}</strong>
                    </p>
                    <p className={styles.wellSub}>
                      {t(sp.debriefKey as never, sp.debriefParams)}
                    </p>
                  </div>
                );
              })}
            </div>
            <div className={styles.barRow}>
              {onBack && (
                <Button variant="secondary" onClick={onBack}>
                  {loc('← Back to Play', '← Назад в Игру', 'חזרה למשחק →')}
                </Button>
              )}
              <Button
                variant="primary"
                onClick={() => {
                  playTableSound('card');
                  store.startNewRun();
                }}
              >
                {t('training.gauntlet.newRunBtn')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  playTableSound('confirm');
                  copyChallengeCode(true);
                }}
              >
                {challengeNotice ?? 'Challenge a friend'}
              </Button>
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  if (!spot) return null;

  return (
    <div className={`${styles.sandbox} ${room.screen} ${room.screenNarrow}`}>
      <Panel
        label={t('training.gauntlet.progress', {
          current: formatNumber(idx + 1),
          total: formatNumber(spots.length),
        })}
        title={t('training.gauntlet.title')}
        tier={{ tier: spot.tier }}
      >
        <div className={styles.colStack}>
          <div className={styles.barRow}>
            {onBack && (
              <Button variant="secondary" onClick={onBack}>
                {loc('← Back', '← Назад', 'חזרה →')}
              </Button>
            )}
            <Chip>
              <PokerNotation>{spot.handClass}</PokerNotation>
            </Chip>
            {activeChallenge && (
              <Chip>
                {activeChallenge.challengerScore !== null
                  ? `Friend Challenge · Beat ${activeChallenge.challengerScore}/${activeChallenge.totalSpots}`
                  : `Friend Challenge #${activeChallenge.seed}`}
              </Chip>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                playTableSound('confirm');
                copyChallengeCode(false);
              }}
            >
              {challengeNotice ?? 'Share code'}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setJoinOpen((prev) => !prev);
                setJoinDraft('');
              }}
            >
              {joinOpen ? 'Cancel' : 'Enter code'}
            </Button>
          </div>

          {joinOpen && (
            <div className={styles.barRow}>
              <TextField
                ariaLabel="Friend gauntlet challenge code"
                value={joinDraft}
                placeholder="Paste RLG1:42:4"
                ltrInput
                onValueChange={setJoinDraft}
              />
              <Button variant="primary" onClick={applyChallengeCode}>
                Play challenge
              </Button>
            </div>
          )}

          <FactTileRow>
            <FactTile label={loc('Spot', 'Спот', 'ספוט')} value={idx + 1} decimals={0} unit={`/ ${spots.length}`} instant />
            <FactTile label={loc('Matched', 'Совпало', 'תואם')} value={alignedCount} decimals={0} instant />
          </FactTileRow>
          {spot.board.length > 0 && (
            <div className={styles.barRow} dir="ltr">
              {spot.board.map((card) => (
                <PlayingCard key={card} card={card} size="small" />
              ))}
            </div>
          )}
          <p className={styles.wellBody}>{t(spot.promptKey as never, spot.promptParams)}</p>

          <div className={styles.barRow}>
            {spot.options.map((opt) => (
              <Button
                key={opt.id}
                variant={
                  answer
                    ? opt.id === spot.correctOptionId
                      ? 'primary'
                      : 'secondary'
                    : 'secondary'
                }
                disabled={Boolean(answer)}
                onClick={() => {
                  playTableSound('confirm');
                  store.submitAnswer(opt.id);
                }}
              >
                {t(opt.labelKey as never)}
              </Button>
            ))}
          </div>

          {answer && (
            <div className={styles.wellCard}>
              <h4 className={styles.wellTitle}>
                {answer.isCorrect
                  ? t('training.gauntlet.alignedLabel')
                  : t('training.gauntlet.reviewLabel')}
              </h4>
              <p className={styles.wellSub}>
                {t(spot.debriefKey as never, spot.debriefParams)}
              </p>
              <div className={styles.barRow}>
                {idx < spots.length - 1 ? (
                  <Button
                    variant="primary"
                    onClick={() => {
                      playTableSound('card');
                      store.nextSpot();
                    }}
                  >
                    {t('training.gauntlet.nextBtn')}
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => store.startNewRun()}>
                    {t('training.gauntlet.newRunBtn')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
