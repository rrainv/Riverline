import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../../i18n';
import { renderColorizedCards } from '../../../i18n/PokerNotation';
import { Button } from '../button/Button';
import { Lamp, type LampMood } from '../lamp/Lamp';
import { Portal } from '../overlay/Portal';
import { useEscapeLayer } from '../overlay/Overlay';
import { cx, motionIsInstant, readDurationMs } from '../state';
import styles from './GuidedTour.module.css';

/**
 * One thing the Lamp points at and talks about. A step names `data-tour`
 * anchors on real interface elements, in order of preference; when none is on
 * screen the card sits centred and the Lamp still speaks.
 */
export interface TourStep {
  /** Section name: the card's eyebrow; consecutive steps with one name form a chapter. */
  readonly section: () => string;
  readonly targets: readonly string[];
  readonly mood: LampMood;
  readonly title: () => string;
  /** What the Lamp says, typed out word by word. */
  readonly say: () => string;
  /** The instruction under the text. On a step with `waitFor` it says what to do. */
  readonly tryIt?: () => string;
  /** A tour event name: the step waits for the user to do it, then moves on. */
  readonly waitFor?: string;
  /** The step talks about what an earlier waited-for action produced; skipping that action skips it too. */
  readonly needsResult?: boolean;
  /** Runs whenever the step opens (navigation, loading the example). */
  readonly enter?: () => void;
  /** Options shown under the text (for example, which tour to take next). */
  readonly choices?: () => readonly TourChoice[];
}

export interface TourChoice {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly onSelect: () => void;
}

export interface TourDefinition {
  readonly id: string;
  readonly steps: readonly TourStep[];
  /** Label of the last step's button; defaults to "Done". */
  readonly finishLabel?: () => string;
}

export interface TourEventLike {
  readonly name: string;
  readonly seq: number;
}

export interface GuidedTourProps {
  /** The tour to run, or null when none is open. */
  readonly tour: TourDefinition | null;
  /** The last action a room reported; a waiting step advances when it matches. */
  readonly event: TourEventLike | null;
  readonly onClose: () => void;
}

interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface Section {
  readonly name: () => string;
  readonly first: number;
  readonly count: number;
}

function sectionsOf(steps: readonly TourStep[]): Section[] {
  const out: Section[] = [];
  steps.forEach((step, i) => {
    const prev = out[out.length - 1];
    if (prev && steps[prev.first]!.section === step.section) {
      out[out.length - 1] = { ...prev, count: prev.count + 1 };
    } else {
      out.push({ name: step.section, first: i, count: 1 });
    }
  });
  return out;
}

const SPOT_PAD = 8;
const EDGE = 6;
/** Frames to keep looking for a target that a room renders a little later. */
const FIND_FRAMES = 60;

function isShown(el: Element): boolean {
  if (el.closest('[aria-hidden="true"]')) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0;
}

function findTarget(names: readonly string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const name of names) {
    const all = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`));
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.width >= 16 && r.height >= 16 && isShown(el)) return el;
    }
  }
  return null;
}

function rectOf(el: HTMLElement): Rect {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const r = el.getBoundingClientRect();
  const left = Math.max(EDGE, Math.round(r.left - SPOT_PAD));
  const top = Math.max(EDGE, Math.round(r.top - SPOT_PAD));
  const right = Math.min(vw - EDGE, Math.round(r.right + SPOT_PAD));
  const bottom = Math.min(vh - EDGE, Math.round(r.bottom + SPOT_PAD));
  return { left, top, width: Math.max(16, right - left), height: Math.max(16, bottom - top) };
}

function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (!a || !b) return a === b;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

/** Docks the card beside the target: below, above, inline-end, inline-start, then a corner. */
function placeCard(target: Rect | null, cardW: number, cardH: number): { left: number; top: number } | null {
  if (!target) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 16;
  const gap = 18;
  const below = vh - margin - (target.top + target.height + gap);
  const above = target.top - gap - margin;
  const right = vw - margin - (target.left + target.width + gap);
  const leftSpace = target.left - gap - margin;
  let left: number;
  let top: number;
  if (below >= cardH) {
    top = target.top + target.height + gap;
    left = target.left + target.width / 2 - cardW / 2;
  } else if (above >= cardH) {
    top = target.top - gap - cardH;
    left = target.left + target.width / 2 - cardW / 2;
  } else if (right >= cardW) {
    left = target.left + target.width + gap;
    top = target.top + target.height / 2 - cardH / 2;
  } else if (leftSpace >= cardW) {
    left = target.left - gap - cardW;
    top = target.top + target.height / 2 - cardH / 2;
  } else {
    left = vw - cardW - margin * 2;
    top = vh - cardH - margin * 2;
  }
  left = Math.max(margin, Math.min(left, vw - cardW - margin));
  top = Math.max(margin, Math.min(top, vh - cardH - margin));
  return { left: Math.round(left), top: Math.round(top) };
}

/** Evenodd path: the whole screen minus a rounded hole, so clicks pass through the hole. */
function scrimPath(vw: number, vh: number, hole: Rect | null, radius: number): string {
  const outer = `M0 0H${vw}V${vh}H0Z`;
  if (!hole) return outer;
  const { left: x, top: y, width: w, height: h } = hole;
  const r = Math.min(radius, w / 2, h / 2);
  return (
    `${outer}M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}` +
    `V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}` +
    `A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
  );
}

/** Reveals the Lamp's line word by word; instant under reduced motion. */
function useTypedText(text: string, key: number): { shown: string; done: boolean; finish: () => void } {
  const [count, setCount] = useState(0);
  const words = text.split(' ');
  const timer = useRef(0);
  useEffect(() => {
    if (motionIsInstant()) {
      setCount(words.length);
      return;
    }
    setCount(0);
    const perWord = Math.max(16, readDurationMs('--dur-1') / 4);
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      setCount(n);
      if (n >= words.length) window.clearInterval(id);
    }, perWord);
    timer.current = id;
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, key]);
  const done = count >= words.length;
  return {
    shown: done ? text : words.slice(0, count).join(' '),
    done,
    finish: () => {
      // The timer must stop too, or its next tick hides the text again.
      window.clearInterval(timer.current);
      setCount(words.length);
    },
  };
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}


export function GuidedTour({ tour, event, onClose }: GuidedTourProps) {
  const open = tour !== null;
  const steps = tour?.steps ?? [];
  const [idx, setIdx] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardPos, setCardPos] = useState<{ left: number; top: number } | null>(null);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const enteredSeqRef = useRef(0);
  const titleId = useId();

  useEffect(() => {
    setIdx(0);
  }, [tour]);

  const step: TourStep | undefined = steps[idx] ?? steps[0];
  const sections = sectionsOf(steps);
  const sectionIdx = Math.max(
    0,
    sections.findIndex((s) => idx >= s.first && idx < s.first + s.count),
  );
  const section = sections[sectionIdx];
  const isLast = idx === steps.length - 1;
  const waiting = Boolean(step?.waitFor);
  const typed = useTypedText(open && step ? step.say() : '', idx);

  /** Moves on; leaving a waiting step undone also passes over the steps about its result. */
  const next = () => {
    if (!typed.done) {
      typed.finish();
      return;
    }
    let to = idx + 1;
    if (waiting) while (steps[to]?.needsResult) to += 1;
    if (to >= steps.length) onClose();
    else setIdx(to);
  };
  const back = () => setIdx((i) => Math.max(0, i - 1));

  // Entering a step: run its setup and remember which events came before it.
  useEffect(() => {
    if (!open || !step) return;
    enteredSeqRef.current = event?.seq ?? 0;
    step.enter?.();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs once per step, not per event
  }, [open, idx, tour]);

  // A waiting step moves on as soon as the room reports the action it asked for.
  useEffect(() => {
    if (!open || !step?.waitFor || !event) return;
    if (event.seq <= enteredSeqRef.current || event.name !== step.waitFor) return;
    enteredSeqRef.current = event.seq;
    if (isLast) onClose();
    else setIdx((i) => i + 1);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed on the event; the step is read fresh
  }, [event]);

  // Find the target (rooms render a few frames after navigation), bring it into
  // view, then follow it through scroll and resize.
  useLayoutEffect(() => {
    if (!open || !step) {
      setRect(null);
      setCardPos(null);
      return;
    }
    let frame = 0;
    let raf = 0;
    let el: HTMLElement | null = null;
    let scrolled = false;
    setRect(null);

    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      if (el && !el.isConnected) el = findTarget(step.targets);
      const nextRect = el ? rectOf(el) : null;
      setRect((prev) => (sameRect(prev, nextRect) ? prev : nextRect));
      const cw = cardRef.current?.offsetWidth ?? 420;
      const ch = cardRef.current?.offsetHeight ?? 280;
      setCardPos(placeCard(nextRect, cw, ch));
    };

    const seek = () => {
      el = step.targets.length > 0 ? findTarget(step.targets) : null;
      if (el && !scrolled) {
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > window.innerHeight) {
          // A target taller than the screen shows its top, where its heading and summary are.
          const tall = r.height > window.innerHeight * 0.7;
          el.scrollIntoView({ block: tall ? 'start' : 'center', inline: 'nearest' });
        }
        scrolled = true;
      }
      measure();
      frame += 1;
      if (!el && step.targets.length > 0 && frame < FIND_FRAMES) {
        raf = requestAnimationFrame(seek);
      }
    };
    raf = requestAnimationFrame(seek);

    // Waiting steps follow the room as it re-renders (a control can move or appear).
    const follow = waiting ? window.setInterval(measure, 250) : 0;
    const onMove = () => measure();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      cancelAnimationFrame(raf);
      if (follow) window.clearInterval(follow);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, idx, step, waiting]);

  // Re-place the card once the typed text has grown it.
  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    setCardPos(placeCard(rect, cardRef.current.offsetWidth, cardRef.current.offsetHeight));
  }, [open, rect, typed.done]);

  // A dialog opened during the tour closes first.
  useEscapeLayer(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTypingTarget(e.target)) return;
      const rtl = document.documentElement.dir === 'rtl';
      if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
        e.preventDefault();
        next();
      } else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open || !step || !section) return null;

  const radius = 12;
  const tryIt = step.tryIt?.();
  const multiSection = sections.length > 1;
  const countInSection = multiSection ? section.count : steps.length;
  const posInSection = multiSection ? idx - section.first : idx;

  return (
    <Portal>
      <div className={styles.layer} role="dialog" aria-modal="false" aria-labelledby={titleId}>
        <svg className={styles.scrimSvg} aria-hidden="true">
          <path
            key={`scrim-${idx}`}
            className={styles.scrimFill}
            fill-rule="evenodd"
            d={scrimPath(viewport.w, viewport.h, rect, radius)}
          />
        </svg>

        {rect && (
          <div
            key={`ring-${idx}`}
            className={cx(styles.ring, waiting && styles.ringWaiting)}
            aria-hidden="true"
            style={{
              left: `${rect.left}px`,
              top: `${rect.top}px`,
              inlineSize: `${rect.width}px`,
              blockSize: `${rect.height}px`,
            }}
          >
            <span className={styles.ringGlow} />
          </div>
        )}

        <div
          ref={cardRef}
          key={`card-${idx}`}
          className={cx(styles.card, !cardPos && styles.cardCentered)}
          style={cardPos ? { left: `${cardPos.left}px`, top: `${cardPos.top}px` } : undefined}
        >
          <div className={styles.header}>
            <div className={styles.stepMeta}>
              <span className={styles.eyebrow}>{section.name()}</span>
              {countInSection > 1 && (
                <bdi dir="ltr" className={styles.beatCount}>{`${posInSection + 1} / ${countInSection}`}</bdi>
              )}
            </div>
            <Button variant="secondary" onClick={onClose}>
              {t('tour.ui.end')}
            </Button>
          </div>

          <div className={styles.speaker}>
            <span className={cx(styles.lampWrap, !typed.done && styles.lampTalking)} aria-hidden="true">
              <Lamp size={44} mood={typed.done ? step.mood : 'speaking'} decorative />
            </span>
            <div className={styles.bubble}>
              <h2 id={titleId} className={styles.title}>
                {step.title()}
              </h2>
              <p className={styles.say} aria-live="polite">
                {renderColorizedCards(typed.shown)}
                {!typed.done && <span className={styles.caret} aria-hidden="true" />}
              </p>
            </div>
          </div>

          {step.choices && typed.done && (
            <div className={styles.choices} role="group" aria-label={step.title()}>
              {step.choices().map((choice) => (
                <button key={choice.id} type="button" className={styles.choice} onClick={choice.onSelect}>
                  <span className={styles.choiceLabel}>{choice.label}</span>
                  {choice.detail && <span className={styles.choiceDetail}>{choice.detail}</span>}
                </button>
              ))}
            </div>
          )}

          {tryIt && typed.done && (
            <p className={cx(styles.tryIt, waiting && styles.tryItWaiting)} aria-live="polite">
              {tryIt}
            </p>
          )}

          <div className={styles.footer}>
            {multiSection ? (
              <div className={styles.chapters} role="group" aria-label={t('tour.ui.sections')}>
                {sections.map((s, si) => (
                  <button
                    key={si}
                    type="button"
                    aria-current={si === sectionIdx ? 'step' : undefined}
                    aria-label={s.name()}
                    title={s.name()}
                    className={styles.chapterBtn}
                    onClick={() => setIdx(s.first)}
                  >
                    <span
                      className={cx(
                        styles.chapterDot,
                        si < sectionIdx && styles.chapterDotDone,
                        si === sectionIdx && styles.chapterDotActive,
                      )}
                    />
                  </button>
                ))}
              </div>
            ) : (
              <span />
            )}
            <div className={styles.actions}>
              {idx > 0 && (
                <Button variant="secondary" onClick={back}>
                  {t('tour.ui.back')}
                </Button>
              )}
              {waiting && typed.done ? (
                <Button variant="secondary" onClick={next}>
                  {isLast ? t('tour.ui.done') : t('tour.ui.skipStep')}
                </Button>
              ) : (
                <Button variant="primary" onClick={next}>
                  {!typed.done
                    ? t('tour.ui.showAll')
                    : isLast
                      ? (tour?.finishLabel?.() ?? t('tour.ui.done'))
                      : t('tour.ui.next')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}
