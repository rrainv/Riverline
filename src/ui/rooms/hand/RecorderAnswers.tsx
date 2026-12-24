import { useEffect, useState } from 'preact/hooks';
import { handAnswersSignal, updateAppearance } from '../../../domain/appearance';
import type { HandRecorderStore } from '../../../domain/hand';
import { createHandAnswers, SETTLE_MS, type AnsweredDecision, type HandAnswers } from '../../../domain/review/handAnswers';
import { handClassOfCards } from '../../../engine-api';
import { formatNumber, t } from '../../../i18n';
import { TierBadge } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { EquityList, EquityRow } from '../../kit/equity-row/EquityRow';
import { Panel } from '../../kit/panel/Panel';
import { MultiwayBaselineSection } from '../review/MultiwayBaselineSection';
import { PreflopBaselineSection } from '../review/PreflopBaselineSection';
import { formatStreetName } from '../review/reviewFormatters';
import { StreetBaselineSection } from '../review/StreetBaselineSection';
import styles from './HandRoom.module.css';

/** The switch for answers and, when it is on, the answer to the player's own latest decision. */
export function RecorderAnswers({ store }: { store: HandRecorderStore }) {
  const on = handAnswersSignal.value;
  return (
    <Panel ariaLabel={t('recorder.answers.aria')}>
      <div className={styles.answersBar}>
        <ChipButton selected={on} onToggle={(next) => updateAppearance({ handAnswers: next })}>
          {t('recorder.answers.toggle')}
        </ChipButton>
        <p className={styles.helperText}>{t('recorder.answers.purpose')}</p>
      </div>
      {on && <LiveAnswers store={store} />}
    </Panel>
  );
}

/** Mounted only while answers are on and the room is open, so nothing is solved for nobody. */
function LiveAnswers({ store }: { store: HandRecorderStore }) {
  const [answers, setAnswers] = useState<HandAnswers | null>(null);
  useEffect(() => {
    const live = createHandAnswers(store);
    setAnswers(live);
    return () => live.dispose();
  }, [store]);
  const current = answers?.current.value;
  const busy = answers?.street.value.status === 'loading' || answers?.equity.value?.isLoading === true;
  return (
    <section className={styles.answersBody} aria-busy={busy}>
      {answers && current ? (
        <>
          <DecisionPicker answers={answers} current={current} />
          <DecisionAnswer answers={answers} current={current} store={store} />
        </>
      ) : (
        <p className={styles.helperText}>{t('recorder.answers.waiting')}</p>
      )}
    </section>
  );
}

interface AnswerProps {
  readonly answers: HandAnswers;
  readonly current: AnsweredDecision;
}

function DecisionPicker({ answers, current }: AnswerProps) {
  const all = answers.decisions.value;
  if (all.length < 2) return null;
  return (
    <div className={styles.reasonChips} role="group" aria-label={t('recorder.answers.decisionsAria')}>
      {all.map((item, i) => {
        const sameStreet = all.filter((d) => d.decision.street === item.decision.street);
        const street = formatStreetName(item.decision.street);
        return (
          <ChipButton key={i} selected={item.key === current.key} onToggle={() => answers.look(item.key)}>
            {sameStreet.length > 1
              ? t('recorder.answers.decision', { street, count: formatNumber(sameStreet.indexOf(item) + 1) })
              : street}
          </ChipButton>
        );
      })}
    </div>
  );
}

function DecisionAnswer({ answers, current, store }: AnswerProps & { readonly store: HandRecorderStore }) {
  const { preflopVerdict, multiwaySpot, showMultiway } = answers.baselines.value;
  const { decision, pending } = current;
  const { payload } = current.snap.record;
  return (
    <>
      {preflopVerdict && <PreflopBaselineSection verdict={preflopVerdict} pending={pending} wipeKey={decision.actionMeta.seq} />}
      {multiwaySpot && showMultiway && (
        <MultiwayBaselineSection
          spot={multiwaySpot}
          decision={decision.actionMeta}
          engine={store.engine}
          heroPlayerId={payload.heroPlayerId}
          heroCards={payload.heroCards}
          requiredEquityPct={decision.requiredEquityPct}
          onType={answers.setOpponentType}
          pending={pending}
          settleMs={SETTLE_MS}
        />
      )}
      {decision.street !== 'preflop' && !showMultiway && (
        <StreetBaselineSection
          street={decision.street}
          state={answers.street.value}
          handClass={handClassOfCards(payload.heroCards) ?? ''}
          onRun={answers.solve}
          onCancel={answers.cancel}
          pending={pending}
          wipeKey={decision.actionMeta.seq}
        />
      )}
      <PriceAndEquity answers={answers} current={current} />
    </>
  );
}

/** What is still known where no baseline answers: the price, and the hand against an assumed range. */
function PriceAndEquity({ answers, current }: AnswerProps) {
  const equity = answers.equity.value;
  if (!equity || (equity.requiredEquityPct === null && equity.heroEquityPct === null)) return null;
  const heading = t('recorder.answers.equityHeading');
  return (
    <>
      <div className={styles.modeBar}>
        <span className={styles.microLabel}>{heading}</span>
        {equity.heroEquityPct !== null && <TierBadge tier="estimated" detail={t('review.decision.tierAssumptionDetail')} />}
      </div>
      <EquityList ariaLabel={heading} rowKeys={['needed', 'hero']}>
        {equity.requiredEquityPct !== null && (
          <EquityRow
            id="needed"
            density="dense"
            who={t('recorder.answers.needed')}
            whoMeta={t('review.decision.neededMeta')}
            hideCards
            barTone="brass"
            equityPct={equity.requiredEquityPct}
          />
        )}
        {equity.heroEquityPct !== null && (
          <EquityRow
            id="hero"
            density="dense"
            who={t('recorder.answers.yourHand')}
            whoMeta={t('review.decision.hadRangeMeta', { range: t('review.decision.rangeStandard') })}
            isHero
            cards={current.snap.record.payload.heroCards.map((card) => ({ card, state: 'face' as const }))}
            barTone="accent"
            equityPct={equity.heroEquityPct}
          />
        )}
      </EquityList>
    </>
  );
}
