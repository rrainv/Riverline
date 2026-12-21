import type { ComponentChildren } from 'preact';
import { isUnvisited, markVisited } from '../../../domain/onboarding/discovery';
import { NewDot } from '../new-dot/NewDot';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  langSignal,
  matchesShortcutEvent,
  sessionPadVersionSignal,
  shortcutsSignal,
} from '../../../domain/appearance';
import { loc, t } from '../../../i18n';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  activeRouteSignal,
  closePalette,
  focusModeSignal,
  getDockRoomId,
  navigateTo,
  openPalette,
  paletteQuerySignal,
  paletteOpenSignal,
  railCollapsedSignal,
  SESSION_PAD_STORAGE_KEY,
  toggleFocusMode,
  type RouteId,
} from '../../../domain/shellState';
import { CommandPalette, type CommandPaletteItem } from '../overlay/CommandPalette';
import type { ParsedSpotIntent } from '../../../engine-api';
import { useEscapeLayer } from '../overlay/Overlay';
import { ShortcutSheet } from '../shortcut-sheet/ShortcutSheet';
import { FloatingDock } from './FloatingDock';
import { SideRail, type SideRailSectionItem } from './SideRail';
import { TopBar } from './TopBar';
import styles from './AppShell.module.css';

function isEditableTarget(node: EventTarget | null): boolean {
  if (!(node instanceof Element)) return false;
  const tag = node.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (node instanceof HTMLElement && node.isContentEditable) return true;
  return Boolean(node.closest('[contenteditable="true"], [contenteditable=""]'));
}

function readInitialSessionPad(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(SESSION_PAD_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const FLOW_ROUTE_CONFIG: Partial<
  Record<
    RouteId,
    {
      readonly step: 1 | 2 | 3 | 4;
      readonly tipKey:
        | 'flow.tip.home'
        | 'flow.tip.learn'
        | 'flow.tip.hand'
        | 'flow.tip.nights'
        | 'flow.tip.equity'
        | 'flow.tip.strategy'
        | 'flow.tip.review'
        | 'flow.tip.training';
      readonly nextRoute: RouteId;
      readonly nextKey:
        | 'flow.next.learn'
        | 'flow.next.hand'
        | 'flow.next.equity'
        | 'flow.next.strategy'
        | 'flow.next.review'
        | 'flow.next.training';
    }
  >
> = {
  learn: { step: 1, tipKey: 'flow.tip.learn', nextRoute: 'hand', nextKey: 'flow.next.hand' },
  hand: { step: 1, tipKey: 'flow.tip.hand', nextRoute: 'equity', nextKey: 'flow.next.equity' },
  nights: { step: 1, tipKey: 'flow.tip.nights', nextRoute: 'review', nextKey: 'flow.next.review' },
  equity: { step: 2, tipKey: 'flow.tip.equity', nextRoute: 'strategy', nextKey: 'flow.next.strategy' },
  strategy: { step: 2, tipKey: 'flow.tip.strategy', nextRoute: 'review', nextKey: 'flow.next.review' },
  review: { step: 3, tipKey: 'flow.tip.review', nextRoute: 'training', nextKey: 'flow.next.training' },
  training: { step: 4, tipKey: 'flow.tip.training', nextRoute: 'review', nextKey: 'flow.next.review' },
};

const FLOW_BAR_HIDDEN_KEY = 'riverline.flow-bar-hidden.v1';

export interface AppShellProps {
  children: ComponentChildren;
  sideSections?: readonly SideRailSectionItem[];
  paletteItems?: readonly CommandPaletteItem[];
  onSelectSpotIntent?: (intent: ParsedSpotIntent) => void;
  railPocket?: {
    readonly title: string;
    readonly content: ComponentChildren;
  };
}

export function AppShell({
  children,
  sideSections,
  paletteItems,
  onSelectSpotIntent,
  railPocket,
}: AppShellProps) {
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const routeScrollTopRef = useRef<Partial<Record<RouteId, number>>>({});
  const activeRoute = activeRouteSignal.value;

  useEffect(() => {
    const el = mainScrollRef.current;
    if (!el) return;
    const saved = routeScrollTopRef.current[activeRoute] ?? 0;
    // Rooms load lazily, so keep re-applying the saved position while the room
    // grows, until it fits or the user scrolls themselves.
    let restoring = saved > 0;
    const restore = () => {
      if (!restoring) return;
      el.scrollTop = saved;
      if (Math.abs(el.scrollTop - saved) < 2) restoring = false;
    };
    restore();
    const grow = typeof ResizeObserver === 'function' ? new ResizeObserver(restore) : null;
    if (grow) {
      for (const child of Array.from(el.children)) grow.observe(child);
    }
    const stopRestoring = () => {
      restoring = false;
    };
    const onScroll = () => {
      // Only scrolls we did not cause ourselves are remembered.
      if (!restoring) routeScrollTopRef.current[activeRoute] = el.scrollTop;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', stopRestoring, { passive: true });
    el.addEventListener('pointerdown', stopRestoring, { passive: true });
    el.addEventListener('keydown', stopRestoring);
    return () => {
      // No save here: by now the old element may be detached and read 0.
      grow?.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', stopRestoring);
      el.removeEventListener('pointerdown', stopRestoring);
      el.removeEventListener('keydown', stopRestoring);
    };
  }, [activeRoute]);
  const railCollapsed = railCollapsedSignal.value;
  const focusMode = focusModeSignal.value;
  const paletteOpen = paletteOpenSignal.value;
  const searchButtonRef = useRef<HTMLButtonElement | null>(null);
  const shortcutsButtonRef = useRef<HTMLButtonElement | null>(null);
  const [padNotes, setPadNotes] = useState<string>(readInitialSessionPad);
  const padVersion = sessionPadVersionSignal.value;
  useEffect(() => {
    setPadNotes(readInitialSessionPad());
  }, [padVersion]);
  const [timerRunning, setTimerRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pocketMode, setPocketMode] = useState<'context' | 'pad'>('context');
  const [flowHidden, setFlowHidden] = useState(() => {
    try {
      return typeof window === 'undefined' || window.localStorage.getItem(FLOW_BAR_HIDDEN_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const flowConfig = !focusMode ? FLOW_ROUTE_CONFIG[activeRoute] : undefined;

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const handlePadChange = (next: string) => {
    setPadNotes(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(SESSION_PAD_STORAGE_KEY, next);
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  useEscapeLayer(focusMode && !shortcutsOpen, () => {
    focusModeSignal.value = false;
  });
  useEscapeLayer(shortcutsOpen, () => {
    setShortcutsOpen(false);
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }

      if (document.querySelector('[data-shortcut-capture="true"]')) {
        return;
      }

      const shortcuts = shortcutsSignal.value;

      if (matchesShortcutEvent(event, shortcuts.palette)) {
        event.preventDefault();
        if (paletteOpenSignal.value) {
          closePalette();
        } else {
          openPalette();
        }
        return;
      }

      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
        return;
      }

      if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setShortcutsOpen((prev) => {
          if (prev) return false;
          return !document.querySelector('[role="dialog"]');
        });
        return;
      }

      if (document.querySelector('[role="dialog"]')) {
        return;
      }

      if (matchesShortcutEvent(event, shortcuts.focus)) {
        event.preventDefault();
        toggleFocusMode();
        return;
      }

      if (matchesShortcutEvent(event, shortcuts.settings)) {
        event.preventDefault();
        navigateTo('settings');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const hasMultipleSections = Boolean(sideSections && sideSections.length > 1);
  const showVerticalRail = !focusMode && !railCollapsed;

  const workspaceClass = !showVerticalRail
    ? `${styles.workspace} ${focusMode ? styles.workspaceFocus : styles.workspaceCollapsed}`
    : styles.workspace;

  const activeSection = sideSections?.find((s) => s.active);
  const activeSectionLabel = activeSection?.label;
  const activeSectionId = activeSection?.id ?? null;

  const subNavTabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [subNavPill, setSubNavPill] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    visible: boolean;
  }>({ left: 0, top: 0, width: 0, height: 0, visible: false });

  const measureSubNavPill = () => {
    if (!activeSectionId || !railCollapsed || focusMode || !hasMultipleSections) {
      setSubNavPill((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const el = subNavTabRefs.current[activeSectionId];
    if (!el) return;
    setSubNavPill({
      left: el.offsetLeft,
      top: el.offsetTop,
      width: el.offsetWidth,
      height: el.offsetHeight,
      visible: true,
    });
  };

  const lang = langSignal.value;
  useLayoutEffect(measureSubNavPill, [activeRoute, activeSectionId, railCollapsed, focusMode, hasMultipleSections, lang]);
  // Opening a room or tab clears its never-opened dot.
  useEffect(() => {
    markVisited(activeRoute);
    const dockRoom = getDockRoomId(activeRoute);
    if (dockRoom) markVisited(dockRoom);
    if (activeSectionId) markVisited(`${activeRoute}:${activeSectionId}`);
  }, [activeRoute, activeSectionId]);
  useEffect(() => {
    window.addEventListener('resize', measureSubNavPill);
    return () => window.removeEventListener('resize', measureSubNavPill);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- listener re-bound whenever the measured inputs change
  }, [activeRoute, activeSectionId, railCollapsed, focusMode, hasMultipleSections, lang]);

  return (
    <div className={styles.shell}>
      <TopBar
        activeRoute={activeRoute}
        focusMode={focusMode}
        activeSectionLabel={activeSectionLabel}
        onSearchButtonRef={(el) => {
          searchButtonRef.current = el;
        }}
      />

      <div className={workspaceClass}>
        {showVerticalRail && (
          <div className={styles.railColumn}>
            <SideRail
              activeRoute={activeRoute}
              collapsed={false}
              sections={sideSections}
              onCollapse={() => {
                railCollapsedSignal.value = true;
              }}
            />
          {!railCollapsed && (!sideSections || sideSections.length <= 12) && (
            <div
              className={styles.cornerCard}
              aria-label={
                railPocket && pocketMode === 'context' ? railPocket.title : t('rail.pocket.title')
              }
            >
              <div className={styles.cornerHeader}>
                <div className={styles.cornerTitle}>
                  {railPocket && pocketMode === 'context'
                    ? railPocket.title
                    : t('rail.pocket.title')}
                </div>
                {railPocket ? (
                  <div className={styles.cornerModeSwitch} role="group" aria-label={t('rail.pocket.title')}>
                    <button
                      type="button"
                      className={
                        pocketMode === 'context'
                          ? `${styles.cornerModeBtn} ${styles.cornerModeBtnActive}`
                          : styles.cornerModeBtn
                      }
                      aria-pressed={pocketMode === 'context'}
                      onClick={() => setPocketMode('context')}
                    >
                      {t('rail.pocket.modeGuide')}
                    </button>
                    <button
                      type="button"
                      className={
                        pocketMode === 'pad'
                          ? `${styles.cornerModeBtn} ${styles.cornerModeBtnActive}`
                          : styles.cornerModeBtn
                      }
                      aria-pressed={pocketMode === 'pad'}
                      onClick={() => setPocketMode('pad')}
                    >
                      {t('rail.pocket.modePad')}
                    </button>
                  </div>
                ) : null}
              </div>

              {railPocket && pocketMode === 'context' ? (
                <div className={styles.cornerContextBody}>{railPocket.content}</div>
              ) : (
                <>
                  <div className={styles.cornerTimerRow}>
                    <div className={styles.cornerTimerGroup}>
                      <button
                        type="button"
                        className={
                          timerRunning
                            ? `${styles.cornerTimerBtn} ${styles.cornerTimerRunning}`
                            : styles.cornerTimerBtn
                        }
                        aria-pressed={timerRunning ? 'true' : 'false'}
                        aria-label={
                          timerRunning ? t('rail.pocket.timerPause') : t('rail.pocket.timerStart')
                        }
                        onClick={() => setTimerRunning((prev) => !prev)}
                        dir="ltr"
                        tabIndex={focusMode ? -1 : undefined}
                      >
                        {formatTimer(elapsedSec)}
                      </button>
                      <button
                        type="button"
                        className={
                          elapsedSec > 0 && !timerRunning
                            ? styles.cornerResetBtn
                            : `${styles.cornerResetBtn} ${styles.cornerResetHidden}`
                        }
                        aria-label={t('rail.pocket.timerReset')}
                        aria-hidden={!(elapsedSec > 0 && !timerRunning) || undefined}
                        tabIndex={elapsedSec > 0 && !timerRunning && !focusMode ? undefined : -1}
                        onClick={() => setElapsedSec(0)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    className={styles.cornerTextarea}
                    value={padNotes}
                    placeholder={t('rail.pocket.placeholder')}
                    aria-label={t('rail.pocket.title')}
                    tabIndex={focusMode ? -1 : undefined}
                    onInput={(e) => handlePadChange((e.target as HTMLTextAreaElement).value)}
                  />
                </>
              )}

              <button
                ref={shortcutsButtonRef}
                type="button"
                className={styles.cornerKeysBtn}
                tabIndex={focusMode ? -1 : undefined}
                onClick={() => setShortcutsOpen(true)}
              >
                {t('rail.pocket.keys')}
              </button>
            </div>
          )}
          </div>
        )}

        <main
          ref={mainScrollRef}
          key={getDockRoomId(activeRoute) ?? activeRoute}
          className={styles.main}
          tabindex={-1}
        >
          {!focusMode && railCollapsed && hasMultipleSections && sideSections && (
            <div className={styles.subNavWrap}>
              <nav className={styles.subNavBar} aria-label={t('rail.title')} data-tour="subnav">
                <div className={styles.subNavTabs}>
                  {subNavPill.visible && (
                    <span
                      className={styles.subNavSlider}
                      style={{
                        transform: `translate(${subNavPill.left}px, ${subNavPill.top}px)`,
                        width: `${subNavPill.width}px`,
                        height: `${subNavPill.height}px`,
                      }}
                      aria-hidden="true"
                    />
                  )}
                  {sideSections.map((section) => (
                    <button
                      key={section.id}
                      ref={(el) => {
                        subNavTabRefs.current[section.id] = el;
                      }}
                      type="button"
                      className={
                        section.active
                          ? `${styles.subNavTab} ${styles.subNavTabActive}`
                          : styles.subNavTab
                      }
                      aria-current={section.active ? 'page' : undefined}
                      onClick={() => {
                        playTableSound('confirm');
                        section.onSelect();
                      }}
                    >
                      <span
                        className={
                          section.active
                            ? `${styles.subNavDot} ${styles.subNavDotActive}`
                            : styles.subNavDot
                        }
                        aria-hidden="true"
                      />
                      <span>{section.label}</span>
                      {!section.active && isUnvisited(`${activeRoute}:${section.id}`) && <NewDot />}
                      {section.badge !== undefined && (
                        <span className={styles.subNavBadge}>{section.badge}</span>
                      )}
                    </button>
                  ))}
                </div>
                <span className={styles.subNavDivider} aria-hidden="true" />
                <button
                  type="button"
                  className={styles.subNavRailBtn}
                  onClick={() => {
                    playTableSound('confirm');
                    railCollapsedSignal.value = false;
                  }}
                  title={loc('Open the sidebar: session pad, timer and shortcuts', 'Открыть панель: блокнот сессии, таймер и сочетания клавиш', 'פתח את הסרגל: מחברת סשן, טיימר וקיצורים')}
                >
                  {t('rail.pocket.title')}
                </button>
              </nav>
            </div>
          )}
          {flowConfig && !flowHidden && (
            <div className={styles.flowStrip} role="region" aria-label={t('flow.ariaLabel')}>
              <div className={styles.flowStripLeft}>
                <span className={styles.flowStepBadge}>
                  {t('flow.stepLabel', { step: flowConfig.step })}
                </span>
                <p className={styles.flowTipText}>{t(flowConfig.tipKey)}</p>
              </div>
              <div className={styles.flowStripActions}>
                <button
                  type="button"
                  className={styles.flowNextBtn}
                  onClick={() => navigateTo(flowConfig.nextRoute)}
                >
                  {t(flowConfig.nextKey)}
                </button>
                <button
                  type="button"
                  className={styles.flowHideBtn}
                  onClick={() => {
                    setFlowHidden(true);
                    try {
                      window.localStorage.setItem(FLOW_BAR_HIDDEN_KEY, '1');
                    } catch {
                      // Ignore storage errors
                    }
                  }}
                >
                  {t('flow.hide')}
                </button>
              </div>
            </div>
          )}
          <div className={styles.stage}>{children}</div>
        </main>
      </div>

      <FloatingDock activeRoute={activeRoute} focusMode={focusMode} />

      <CommandPalette
        open={paletteOpen}
        activeRoute={activeRoute}
        returnFocusTo={searchButtonRef.current}
        initialQuery={paletteQuerySignal.value}
        extraItems={paletteItems}
        onSelectSpotIntent={onSelectSpotIntent}
      />

      <ShortcutSheet
        open={shortcutsOpen}
        activeRoute={activeRoute}
        returnFocusTo={shortcutsButtonRef.current}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}
