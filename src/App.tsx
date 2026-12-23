import { useEffect, useState } from 'preact/hooks';
import { langSignal, THEME_IDS, updateAppearance } from './domain/appearance';
import { detectSmartPaste, type SmartPasteDetection } from './domain/clipboard/smartPaste';
import { recordDiagnostic, startFrameStallMonitor } from './domain/diagnostics/flightRecorder';
import type { PostflopLabTabId } from './domain/strategy';
import {
  activeTourSignal,
  closeWelcomeSetup,
  endTour,
  openBeginnerWalkthrough,
  startTour,
  tourEventSignal,
  welcomeOpenSignal,
} from './domain/onboarding/onboardingPrefs';
import { GUIDES, TOURS } from './ui/tours/featureTours';
import {
  activeGameSettingsSignal,
  isTournamentGameSettings,
  updateGameSettings,
} from './domain/gameSettings';
import { getSharedHomeStore } from './domain/home';
import { NIGHTS_TAB_IDS } from './domain/nights/types';
import type { ExternalSolverSpotInput } from './domain/solver';
import {
  lazyStoreVersionSignal,
  loadEquityStore,
  loadHandStore,
  loadLearnStore,
  loadNightsStore,
  loadReviewStore,
  loadStrategyStore,
  loadTrainingStore,
  peekEquityStore,
  peekHandStore,
  peekLearnStore,
  peekNightsStore,
  peekReviewStore,
  peekStrategyStore,
  peekTrainingStore,
} from './domain/lazyStores';
import { getStudyStorageHealth } from './domain/storage';
import { allVillainProfilesSignal } from './domain/profiles/villainProfiles';
import {
  activeRouteSignal,
  navigateTo,
  paletteOpenSignal,
  returnContextSignal,
  SETTINGS_SECTION_IDS,
  settingsSectionSignal,
  setReturnContext,
  syncRouteFromBrowserLocation,
  toggleFocusMode,
} from './domain/shellState';
import {
  CARD_RANKS,
  deriveStackGear,
  getSharedEngineClient,
  LEARN_CONCEPT_IDS,
  STRATEGY_FAMILIES,
  STRATEGY_STACK_DEPTHS,
  type StrategyFamilyId,
  type StrategyStackDepthBb,
  type TrainingDrillTarget,
  type ParsedSpotIntent,
} from './engine-api';
import { CATALOGUES, formatNumber, loc, t } from './i18n';
import { RoomErrorBoundary } from './ui/kit/error-boundary/RoomErrorBoundary';
import { WelcomeModal } from './ui/kit/onboarding/WelcomeModal';
import type { CommandPaletteItem } from './ui/kit/overlay/CommandPalette';
import { Toast } from './ui/kit/overlay/Overlay';
import { GuidedTour } from './ui/kit/tour/GuidedTour';
import { AppShell } from './ui/kit/shell/AppShell';
import shellStyles from './ui/kit/shell/AppShell.module.css';
import type { SideRailSectionItem } from './ui/kit/shell/SideRail';
import { createLazyComponent } from './ui/kit/lazy';
import { HomeRoom } from './ui/rooms/home';

const KitSheet = createLazyComponent(() =>
  import('./ui/kit/sheet/KitSheet').then((m) => m.KitSheet),
);
const EquityRoom = createLazyComponent(() =>
  import('./ui/rooms/equity').then((m) => m.EquityRoom),
);
const HandRoom = createLazyComponent(() =>
  import('./ui/rooms/hand').then((m) => m.HandRoom),
);
const LearnRoom = createLazyComponent(() =>
  import('./ui/rooms/learn').then((m) => m.LearnRoom),
);
const NightsRoom = createLazyComponent(() =>
  import('./ui/rooms/nights').then((m) => m.NightsRoom),
);
const ReviewRoom = createLazyComponent(() =>
  import('./ui/rooms/review').then((m) => m.ReviewRoom),
);
const SettingsRoom = createLazyComponent(() =>
  import('./ui/rooms/SettingsRoom').then((m) => m.SettingsRoom),
);
const StrategyRoom = createLazyComponent(() =>
  import('./ui/rooms/strategy').then((m) => m.StrategyRoom),
);
const TrainingRoom = createLazyComponent(() =>
  import('./ui/rooms/training').then((m) => m.TrainingRoom),
);

export function App() {
  const route = activeRouteSignal.value;
  // Subscribe to language and lazy-store readiness at top level so rooms re-render cleanly.
  void langSignal.value;
  void lazyStoreVersionSignal.value;
  const [pasteHint, setPasteHint] = useState<SmartPasteDetection | null>(null);
  const welcomeOpen = welcomeOpenSignal.value;
  const activeTour = activeTourSignal.value;

  useEffect(() => {
    const stopFrameMonitor = startFrameStallMonitor();
    const isEditableTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      // Undo / Redo in Equity
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        if (activeRouteSignal.value === 'equity') {
          const eq = peekEquityStore();
          if (eq) {
            const did = e.shiftKey ? eq.redo() : eq.undo();
            if (did) e.preventDefault();
          }
        }
        return;
      }
      // 1-6 quick room jump when no modifier keys are held
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !paletteOpenSignal.value) {
        if (
          e.defaultPrevented ||
          activeRouteSignal.value === 'training' ||
          document.querySelector('[role="dialog"]')
        ) {
          return;
        }
        const dockMap: Record<string, 'home' | 'training' | 'strategy' | 'review' | 'nights' | 'learn'> = {
          '1': 'home',
          '2': 'training',
          '3': 'strategy',
          '4': 'review',
          '5': 'nights',
          '6': 'learn',
        };
        const target = dockMap[e.key];
        if (target && target !== activeRouteSignal.value) {
          e.preventDefault();
          navigateTo(target);
        }
      }
    };

    const onGlobalPaste = (e: ClipboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const text = e.clipboardData?.getData('text/plain');
      if (!text) return;
      const detected = detectSmartPaste(text);
      if (detected) {
        recordDiagnostic('paste', `Smart paste detected: ${detected.kind}`);
        setPasteHint(detected);
      }
    };

    window.addEventListener('keydown', onGlobalKeyDown);
    window.addEventListener('paste', onGlobalPaste);
    return () => {
      stopFrameMonitor();
      window.removeEventListener('keydown', onGlobalKeyDown);
      window.removeEventListener('paste', onGlobalPaste);
    };
  }, []);

  useEffect(() => {
    if (!pasteHint) return;
    const timer = window.setTimeout(() => setPasteHint(null), 9000);
    return () => window.clearTimeout(timer);
  }, [pasteHint]);

  useEffect(() => {
    const onPopState = () => {
      syncRouteFromBrowserLocation();
    };
    window.addEventListener('popstate', onPopState);
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      }
    );
    let wave1Id: number | null = null;
    let wave2Id: number | null = null;
    let cancelled = false;

    const scheduleIdle = (cb: () => void, timeout: number): number =>
      ric.requestIdleCallback
        ? ric.requestIdleCallback(cb, { timeout })
        : window.setTimeout(cb, timeout);

    const cancelIdle = (id: number | null) => {
      if (id === null) return;
      if (ric.cancelIdleCallback) ric.cancelIdleCallback(id);
      else window.clearTimeout(id);
    };

    wave1Id = scheduleIdle(() => {
      if (cancelled) return;
      // Pre-warm the background engine worker before the user clicks Equity or Solver.
      getSharedEngineClient();
      StrategyRoom.preload();
      TrainingRoom.preload();
      ReviewRoom.preload();
      EquityRoom.preload();
      void loadStrategyStore();
      void loadEquityStore();
      wave2Id = scheduleIdle(() => {
        if (cancelled) return;
        HandRoom.preload();
        NightsRoom.preload();
        LearnRoom.preload();
        SettingsRoom.preload();
        void loadTrainingStore();
        void loadReviewStore();
        void loadHandStore();
      }, 1600);
    }, 800);

    return () => {
      cancelled = true;
      window.removeEventListener('popstate', onPopState);
      cancelIdle(wave1Id);
      cancelIdle(wave2Id);
    };
  }, []);

  const homeStore = route === 'home' ? getSharedHomeStore() : null;
  const equityStore = route === 'equity' ? peekEquityStore() : null;
  const handStore = route === 'hand' ? peekHandStore() : null;
  const reviewStore = route === 'review' ? peekReviewStore() : null;
  const strategyStore = route === 'strategy' ? peekStrategyStore() : null;
  const trainingStore = route === 'training' ? peekTrainingStore() : null;
  const nightsStore = route === 'nights' ? peekNightsStore() : null;
  const learnStore = route === 'learn' ? peekLearnStore() : null;

  const paletteOpen = paletteOpenSignal.value;
  const returnCtx = returnContextSignal.value;

  useEffect(() => {
    if (route === 'home') {
      void getSharedHomeStore().hydrate();
    } else if (route === 'equity') {
      void loadEquityStore();
    } else if (route === 'hand') {
      void loadHandStore();
    } else if (route === 'review') {
      void loadReviewStore();
    } else if (route === 'strategy') {
      void loadStrategyStore().then((s) => s.hydrate());
    } else if (route === 'training') {
      void loadTrainingStore().then((s) => s.hydrate());
    } else if (route === 'nights') {
      void loadNightsStore().then((s) => s.hydrate());
    } else if (route === 'learn') {
      void loadLearnStore().then((s) => s.hydrate());
    }
  }, [route]);

  useEffect(() => {
    if (!paletteOpen) return;
    void loadReviewStore().then((s) => s.refreshSavedLibrary());
    void loadEquityStore().then((s) => s.refreshSavedMatchups());
    void loadNightsStore().then((s) => s.hydrate());
  }, [paletteOpen]);

  const paletteItems: readonly CommandPaletteItem[] | undefined = paletteOpen
    ? (() => {
        const revForPalette = reviewStore ?? peekReviewStore();
        const eqForPalette = equityStore ?? peekEquityStore();
        const niForPalette = nightsStore ?? peekNightsStore();
        const handItems: CommandPaletteItem[] = (revForPalette?.savedHandsSignal.value ?? [])
          .filter((rec) => !rec.archived)
          .map((rec) => ({
            id: `hand:${rec.objectId}`,
            group: 'hands',
            label: rec.factTitle,
            hint: t('palette.hint.hand'),
            searchIndex: [
              rec.factTitle,
              rec.payload.shorthandLine,
              rec.payload.heroPositionLabel,
              rec.payload.handNote ?? '',
              ...rec.payload.heroNotes.map((n) => n.customText ?? ''),
              ...rec.tags,
            ]
              .join(' ')
              .toLowerCase(),
            iconRoute: 'review',
            onSelect: () => {
              navigateTo('review');
              void loadReviewStore().then((rev) => {
                rev.openSavedHand(rec);
                rev.setActiveSideTab('review');
              });
            },
          }));
        const conceptItems: CommandPaletteItem[] = LEARN_CONCEPT_IDS.map((conceptId) => ({
          id: `concept:${conceptId}`,
          group: 'concepts',
          label: t(`learn.concept.${conceptId}.name`),
          hint: t('palette.hint.concept'),
          searchIndex: [
            conceptId,
            CATALOGUES.en?.[`learn.concept.${conceptId}.name`],
            CATALOGUES.ru?.[`learn.concept.${conceptId}.name`],
            CATALOGUES.he?.[`learn.concept.${conceptId}.name`],
            CATALOGUES.en?.[`learn.concept.${conceptId}.term`],
            CATALOGUES.ru?.[`learn.concept.${conceptId}.term`],
            CATALOGUES.he?.[`learn.concept.${conceptId}.term`],
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
          iconRoute: 'learn',
          onSelect: () => {
            navigateTo('learn');
            void loadLearnStore().then((ln) => {
              ln.selectConcept(conceptId);
              ln.setActiveSection('path');
            });
          },
        }));
        const nightItems: CommandPaletteItem[] = (niForPalette?.sessionsSignal.value ?? []).map(
          (night) => ({
            id: `night:${night.session.sessionId}`,
            group: 'nights',
            label: night.session.title,
            hint: t('palette.hint.night'),
            searchIndex: [night.session.title, night.sessionNote ?? ''].join(' ').toLowerCase(),
            iconRoute: 'nights',
            onSelect: () => {
              navigateTo('nights');
              void loadNightsStore().then((ni) => {
                ni.selectNight(night.session.sessionId);
                ni.setActiveTab('ledger');
              });
            },
          }),
        );
        const settingsItems: CommandPaletteItem[] = SETTINGS_SECTION_IDS.map((sectionId) => ({
          id: `settings:${sectionId}`,
          group: 'rooms',
          label: `${t('rooms.settings.title')} · ${t(`settings.tab.${sectionId}`)}`,
          hint: t('palette.hint.settings'),
          searchIndex: [
            'settings',
            sectionId,
            CATALOGUES.en?.[`settings.tab.${sectionId}`],
            CATALOGUES.ru?.[`settings.tab.${sectionId}`],
            CATALOGUES.he?.[`settings.tab.${sectionId}`],
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
          iconRoute: 'settings',
          onSelect: () => {
            settingsSectionSignal.value = sectionId;
            navigateTo('settings');
          },
        }));
        const quickActionItems: CommandPaletteItem[] = [
          {
            id: 'action:new-hand',
            group: 'rooms',
            label: t('recorder.actions.newHand'),
            hint: t('rooms.hand.nav'),
            searchIndex: `new hand record ${CATALOGUES.en?.['recorder.actions.newHand'] ?? ''} ${CATALOGUES.ru?.['recorder.actions.newHand'] ?? ''} ${CATALOGUES.he?.['recorder.actions.newHand'] ?? ''}`.toLowerCase(),
            iconRoute: 'hand',
            onSelect: () => {
              navigateTo('hand');
              void loadHandStore().then((rec) => {
                rec.resetHand();
                rec.setActiveSideTab('record');
              });
            },
          },
          {
            id: 'action:new-night',
            group: 'rooms',
            label: t('nights.actions.newNight'),
            hint: t('rooms.nights.nav'),
            searchIndex: `new night game night ${CATALOGUES.en?.['nights.actions.newNight'] ?? ''} ${CATALOGUES.ru?.['nights.actions.newNight'] ?? ''} ${CATALOGUES.he?.['nights.actions.newNight'] ?? ''}`.toLowerCase(),
            iconRoute: 'nights',
            onSelect: () => {
              navigateTo('nights');
              void loadNightsStore().then((ni) => ni.hydrate().then(() => ni.setCreateModalOpen(true)));
            },
          },
          {
            id: 'action:random-matchup',
            group: 'rooms',
            label: t('equity.random.matchup'),
            hint: t('rooms.equity.nav'),
            searchIndex: `new matchup random equity ${CATALOGUES.en?.['equity.random.matchup'] ?? ''} ${CATALOGUES.ru?.['equity.random.matchup'] ?? ''} ${CATALOGUES.he?.['equity.random.matchup'] ?? ''}`.toLowerCase(),
            iconRoute: 'equity',
            onSelect: () => {
              navigateTo('equity');
              void loadEquityStore().then((eq) => {
                eq.activeSideTabSignal.value = 'matchup';
                eq.randomizeMatchup();
              });
            },
          },
          {
            id: 'action:quick-drill',
            group: 'rooms',
            label: t('training.hub.seat.drillTitle'),
            hint: t('rooms.training.nav'),
            searchIndex: `quick drill training spot ${CATALOGUES.en?.['training.hub.seat.drillTitle'] ?? ''} ${CATALOGUES.ru?.['training.hub.seat.drillTitle'] ?? ''} ${CATALOGUES.he?.['training.hub.seat.drillTitle'] ?? ''}`.toLowerCase(),
            iconRoute: 'training',
            onSelect: () => {
              navigateTo('training');
              void loadTrainingStore().then((tr) => tr.hydrate().then(() => tr.openQuickDrill()));
            },
          },
          {
            id: 'action:heads-up-duel',
            group: 'rooms',
            label: t('training.hub.seat.duelTitle'),
            hint: t('rooms.training.nav'),
            searchIndex: `heads up duel astra bot ${CATALOGUES.en?.['training.hub.seat.duelTitle'] ?? ''} ${CATALOGUES.ru?.['training.hub.seat.duelTitle'] ?? ''} ${CATALOGUES.he?.['training.hub.seat.duelTitle'] ?? ''}`.toLowerCase(),
            iconRoute: 'training',
            onSelect: () => {
              navigateTo('training');
              void loadTrainingStore().then((tr) => tr.hydrate().then(() => tr.startHeadsUpDuel()));
            },
          },
          {
            id: 'action:play-vs-solver',
            group: 'rooms',
            label: t('training.rail.solverTable'),
            hint: t('rooms.training.nav'),
            searchIndex: 'play vs solver dcfr gto live hand table солвер סולבר',
            iconRoute: 'training',
            onSelect: () => {
              navigateTo('training');
              void loadTrainingStore().then((tr) => tr.hydrate().then(() => tr.setActiveView('solver_table')));
            },
          },
          {
            id: 'action:solve-a72r',
            group: 'rooms',
            label: loc('Solve A-7-2r (BTN vs BB)', 'Рассчитать A-7-2r (BTN vs BB)', 'פתור A-7-2r (BTN מול BB)'),
            hint: t('rooms.strategy.nav'),
            searchIndex: 'solve a72r a-7-2r a-7-2 btn vs bb flop cbet solver gto dcfr солвер סולבר',
            iconRoute: 'strategy',
            onSelect: () => {
              navigateTo('strategy');
              void loadStrategyStore().then((s) => {
                s.setActiveView('postflopLab');
              });
              void import('./domain/solver').then(({ getSharedSolverStore }) => {
                const solver = getSharedSolverStore();
                solver.streetSignal.value = 'flop';
                solver.boardSignal.value = ['As', '7d', '2c'];
                solver.oopRangeTextSignal.value =
                  'A9s-A2s, KJs-K9s, QJs-Q9s, JTs-J9s, T9s, 98s, 87s, 76s, 77-22, ATo-A8o, KQo-KJo';
                solver.ipRangeTextSignal.value =
                  'AA-22, AKs-A2s, KQs-K7s, QJs-Q8s, JTs-J8s, T9s-T8s, 98s, 87s, 76s, AKo-A9o, KQo-KTo, QJo';
                solver.potBbSignal.value = 6.5;
                solver.effectiveStackBbSignal.value = 96;
              });
            },
          },
          {
            id: 'action:leak-lab',
            group: 'rooms',
            label: loc('Open Leak Lab', 'Открыть лабораторию ликов', 'פתח מעבדת דליפות'),
            hint: t('rooms.training.nav'),
            searchIndex: 'leak lab drill gaps mistakes лики דליפות',
            iconRoute: 'training',
            onSelect: () => {
              navigateTo('training');
              void loadTrainingStore().then((tr) => tr.hydrate().then(() => tr.setActiveView('leak_lab')));
            },
          },
          {
            id: 'action:toggle-focus',
            group: 'rooms',
            label: t('topbar.focusEnter'),
            hint: t('settings.shortcut.focus'),
            searchIndex: `focus mode zen hide dock ${CATALOGUES.en?.['topbar.focusEnter'] ?? ''} ${CATALOGUES.ru?.['topbar.focusEnter'] ?? ''} ${CATALOGUES.he?.['topbar.focusEnter'] ?? ''}`.toLowerCase(),
            onSelect: () => {
              toggleFocusMode();
            },
          },
        ];
        const matchupItems: CommandPaletteItem[] = (eqForPalette?.savedMatchupsSignal.value ?? []).map(
          (m) => ({
            id: `matchup:${m.objectId}`,
            group: 'matchups',
            label: m.factTitle,
            hint: t('palette.hint.matchup'),
            searchIndex: [
              m.factTitle,
              m.payload.board.join(' '),
              ...m.payload.players.map((p) => p.rawInput),
            ]
              .join(' ')
              .toLowerCase(),
            iconRoute: 'equity',
            onSelect: () => {
              navigateTo('equity');
              void loadEquityStore().then((eq) => {
                eq.loadSavedMatchup(m);
                eq.activeSideTabSignal.value = 'matchup';
              });
            },
          }),
        );
        const themeItems: CommandPaletteItem[] = THEME_IDS.map((themeId) => ({
          id: `theme:${themeId}`,
          group: 'rooms',
          label: `${t('settings.themes.label')} · ${t(`settings.themes.${themeId}`)}`,
          hint: t('palette.hint.settings'),
          searchIndex: [
            'theme',
            themeId,
            CATALOGUES.en?.[`settings.themes.${themeId}`],
            CATALOGUES.ru?.[`settings.themes.${themeId}`],
            CATALOGUES.he?.[`settings.themes.${themeId}`],
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
          iconRoute: 'settings',
          onSelect: () => {
            updateAppearance({ theme: themeId });
          },
        }));
        const tourWords = ['tour', 'guide', 'help', 'show me', CATALOGUES.en?.['tour.paletteQuery'], CATALOGUES.ru?.['tour.paletteQuery'], CATALOGUES.he?.['tour.paletteQuery'], CATALOGUES.ru?.['topbar.help'], CATALOGUES.he?.['topbar.help']].join(' ');
        const guideItems: CommandPaletteItem[] = [...GUIDES]
          .sort((a, b) => Number(b.route === route) - Number(a.route === route))
          .map((g) => ({
            id: `tour:${g.id}`,
            group: 'guides',
            label: g.name(),
            hint: t('tour.paletteHint'),
            searchIndex: `${g.name()} ${g.summary()} ${tourWords}`.toLowerCase(),
            iconRoute: g.route,
            onSelect: () => startTour(g.id),
          }));
        return [...quickActionItems, ...guideItems, ...themeItems, ...settingsItems, ...handItems, ...matchupItems, ...conceptItems, ...nightItems];
      })()
    : undefined;

  // The Postflop Lab's three parts are tabs in this one strip, so the room has a
  // single navigation level instead of a strip plus an inner switch.
  const labTab = (
    id: PostflopLabTabId,
    label: string,
    onEquity: boolean,
  ): SideRailSectionItem => ({
    id: `postflopLab_${id}`,
    label,
    active:
      !onEquity &&
      strategyStore?.activeViewSignal.value === 'postflopLab' &&
      strategyStore.postflopLabTabSignal.value === id,
    onSelect: () => {
      if (onEquity) navigateTo('strategy');
      void loadStrategyStore().then((st) => {
        st.postflopLabTabSignal.value = id;
        st.setActiveView('postflopLab');
      });
    },
  });

  const buildSolverSections = (onEquity: boolean): readonly SideRailSectionItem[] => [
    labTab('workbench', t('strategy.side.postflopLab'), onEquity),
    labTab('playbook', loc('Postflop playbook', 'Постфлоп-плейбук', 'ספר משחק פוסטפלופ'), onEquity),
    labTab('icm_mw', loc('ICM & multiway', 'ICM и мультивей', 'ICM ומולטיוויי'), onEquity),
    {
      id: 'equity_matchup',
      label: t('rooms.equity.nav'),
      active: onEquity,
      onSelect: () => {
        if (!onEquity) navigateTo('equity');
        void loadEquityStore().then((eq) => {
          eq.activeSideTabSignal.value = 'matchup';
        });
      },
    },
    {
      id: 'spotMap',
      label: t('strategy.side.spotMap'),
      active: !onEquity && strategyStore?.activeViewSignal.value === 'spotMap',
      onSelect: () => {
        if (onEquity) navigateTo('strategy');
        void loadStrategyStore().then((st) => st.setActiveView('spotMap'));
      },
    },
    {
      id: 'toolsHub',
      label: loc('More tools', 'Ещё инструменты', 'עוד כלים'),
      badge: 6,
      active:
        !onEquity &&
        strategyStore !== null &&
        strategyStore.activeViewSignal.value !== 'postflopLab' &&
        strategyStore.activeViewSignal.value !== 'spotMap',
      onSelect: () => {
        if (onEquity) navigateTo('strategy');
        void loadStrategyStore().then((st) => st.setActiveView('toolsHub'));
      },
    },
  ];

  const buildReviewSections = (onHand: boolean): readonly SideRailSectionItem[] => {
    const savedCount =
      (onHand ? handStore?.savedHandsSignal.value.length : reviewStore?.savedHandsSignal.value.length) ||
      undefined;
    return [
      {
        id: 'review',
        label: t('review.side.review'),
        active: !onHand && reviewStore?.activeSideTabSignal.value === 'review',
        onSelect: () => {
          if (onHand) navigateTo('review');
          void loadReviewStore().then((rev) => rev.setActiveSideTab('review'));
        },
      },
      {
        id: 'record',
        label: t('recorder.side.record'),
        active: onHand && handStore?.activeSideTabSignal.value === 'record',
        onSelect: () => {
          if (!onHand) navigateTo('hand');
          void loadHandStore().then((h) => h.setActiveSideTab('record'));
        },
      },
      {
        id: 'saved',
        label: t('review.side.saved'),
        badge: savedCount,
        active: !onHand && reviewStore?.activeSideTabSignal.value === 'saved',
        onSelect: () => {
          if (onHand) navigateTo('review');
          void loadReviewStore().then((rev) => {
            rev.setActiveSideTab('saved');
            return rev.refreshSavedLibrary();
          });
        },
      },
      {
        id: 'myPlay',
        label: t('review.side.myPlay'),
        active: !onHand && reviewStore?.activeSideTabSignal.value === 'myPlay',
        onSelect: () => {
          if (onHand) navigateTo('review');
          void loadReviewStore().then((rev) => {
            rev.setActiveSideTab('myPlay');
            return rev.refreshSavedLibrary();
          });
        },
      },
    ];
  };

  const sideSections: readonly SideRailSectionItem[] | undefined = equityStore
    ? buildSolverSections(true)
    : handStore
      ? buildReviewSections(true)
      : reviewStore
        ? buildReviewSections(false)
        : strategyStore
          ? buildSolverSections(false)
          : trainingStore
            ? [
                {
                  id: 'hub',
                  label: loc('Play hub', 'Лобби игры', 'לובי משחק'),
                  active:
                    trainingStore.activeViewSignal.value === 'hub' ||
                    trainingStore.activeViewSignal.value === 'sandbox' ||
                    trainingStore.activeViewSignal.value === 'gauntlet' ||
                    trainingStore.activeViewSignal.value === 'orbit' ||
                    trainingStore.activeViewSignal.value === 'leak_lab' ||
                    trainingStore.activeViewSignal.value === 'limp_lab' ||
                    trainingStore.activeViewSignal.value === 'hand_reading',
                  onSelect: () => {
                    trainingStore.setActiveView('hub');
                  },
                },
                {
                  id: 'solver_table',
                  label: t('training.rail.solverTable'),
                  active: trainingStore.activeViewSignal.value === 'solver_table',
                  onSelect: () => {
                    trainingStore.setActiveView('solver_table');
                  },
                },
                {
                  id: 'duel',
                  label: t('training.rail.duel'),
                  active: trainingStore.activeViewSignal.value === 'duel',
                  onSelect: () => {
                    trainingStore.setActiveView('duel');
                  },
                },
                {
                  id: 'drill',
                  label: t('training.rail.drill'),
                  active: trainingStore.activeViewSignal.value === 'drill',
                  onSelect: () => {
                    if (trainingStore.drillExerciseSignal.value) {
                      trainingStore.setActiveView('drill');
                    } else {
                      void trainingStore.openQuickDrill();
                    }
                  },
                },
              ]
            : nightsStore
              ? NIGHTS_TAB_IDS.map((tabId) => ({
                  id: tabId,
                  label:
                    tabId === 'ledger'
                      ? t('nights.rail.ledger')
                      : tabId === 'dealer'
                        ? loc('Dealer', 'Дилер', 'דילר')
                        : tabId === 'hands'
                          ? t('nights.rail.hands')
                          : tabId === 'settle'
                            ? t('nights.rail.settle')
                            : tabId === 'past'
                              ? t('nights.rail.past')
                              : loc('Blinds & QR', 'Таймер и QR', 'שעון ו-QR'),
                  badge:
                    tabId === 'hands'
                      ? nightsStore.activeNightSignal.value?.linkedHands.length || undefined
                      : tabId === 'past'
                        ? nightsStore.sessionsSignal.value.filter(
                            (s) => s.session.status === 'completed',
                          ).length || undefined
                        : undefined,
                  active: nightsStore.activeTabSignal.value === tabId,
                  onSelect: () => {
                    nightsStore.setActiveTab(tabId);
                  },
                }))
              : learnStore
                ? [
                    {
                      id: 'path',
                      label: t('learn.rail.path'),
                      active: learnStore.activeSectionSignal.value === 'path',
                      onSelect: () => {
                        learnStore.setActiveSection('path');
                      },
                    },
                    {
                      id: 'glossary',
                      label: t('learn.rail.glossary'),
                      active: learnStore.activeSectionSignal.value === 'glossary',
                      onSelect: () => {
                        learnStore.setActiveSection('glossary');
                      },
                    },
                    {
                      id: 'weaknesses',
                      label: t('learn.rail.weaknesses'),
                      active: learnStore.activeSectionSignal.value === 'weaknesses',
                      onSelect: () => {
                        learnStore.setActiveSection('weaknesses');
                      },
                    },
                  ]
                : undefined;

  const storageHealth = getStudyStorageHealth();

  const gameSettings = activeGameSettingsSignal.value;
  const tourneyMode = isTournamentGameSettings(gameSettings);
  const tourneyGear = tourneyMode ? deriveStackGear(gameSettings.defaultStackBb) : null;
  const renderTourneyStrip = () =>
    tourneyMode && tourneyGear ? (
      <>
        <span className={shellStyles.pocketHint}>
          {`${t('rail.pocket.tourneyGear', { bb: formatNumber(gameSettings.defaultStackBb) })} · ${t(`strategy.playbook.tab.${tourneyGear.id}` as never)}`}
        </span>
        <div className={shellStyles.pocketChipRow}>
          <button
            type="button"
            className={shellStyles.pocketChipBtn}
            onClick={() => {
              updateGameSettings({
                profileId: gameSettings.profileId,
                defaultStackBb: Math.max(10, Math.round(gameSettings.defaultStackBb - 5)),
              });
            }}
          >
            {t('rail.pocket.stackDown')}
          </button>
          <button
            type="button"
            className={shellStyles.pocketChipBtn}
            onClick={() => {
              updateGameSettings({
                profileId: gameSettings.profileId,
                defaultStackBb: Math.min(200, Math.round(gameSettings.defaultStackBb + 5)),
              });
            }}
          >
            {t('rail.pocket.stackUp')}
          </button>
        </div>
      </>
    ) : null;

  const railPocket = (() => {
    if (homeStore) {
      const m = homeStore.studyMomentumSignal.value;
      return {
        title: t('home.momentum.heading'),
        content: (
          <>
            <span className={shellStyles.pocketStat}>
              {t('home.momentum.levelRank', {
                level: formatNumber(m.level),
                rank: t(`home.momentum.rank.${m.rankTier}`),
              })}
            </span>
            <span className={shellStyles.pocketHint}>
              {t('home.momentum.todayGoal', {
                today: formatNumber(m.todayUnits),
                goal: formatNumber(m.dailyGoal),
              })}
            </span>
          </>
        ),
      };
    }
    if (trainingStore) {
      const ds = trainingStore.drillSessionStatsSignal.value;
      const duel = trainingStore.duelStateSignal.value;
      return {
        title: t('rail.pocket.context.training'),
        content: duel && trainingStore.activeViewSignal.value === 'duel' ? (
          <span className={shellStyles.pocketStat}>
            {t('training.duel.handBadge', {
              hand: formatNumber(duel.handNumber),
              total: formatNumber(duel.totalHands),
            })}
          </span>
        ) : (
          <>
            <span className={shellStyles.pocketStat}>
              {t('training.drill.sessionProgress', {
                aligned: formatNumber(ds.baselineAlignedCount),
                total: formatNumber(ds.answeredCount),
              })}
            </span>
            <span className={shellStyles.pocketHint}>
              {t('training.drill.reportDueRevisits', {
                count: formatNumber(trainingStore.missedDrillQueueSignal.value.length),
              })}
            </span>
            {renderTourneyStrip()}
          </>
        ),
      };
    }
    if (equityStore) {
      const profiles = allVillainProfilesSignal.value.slice(0, 4);
      const firstVillain = equityStore.playersSignal.value.find((p) => !p.isHero);
      return {
        title: t('rail.pocket.context.equity'),
        content: (
          <>
            <div className={shellStyles.pocketChipRow}>
              {profiles.map((prof) => (
                <button
                  key={prof.id}
                  type="button"
                  className={shellStyles.pocketChipBtn}
                  onClick={() => {
                    if (firstVillain) {
                      equityStore.updatePlayerInput(firstVillain.id, prof.rangeText);
                    }
                  }}
                >
                  <bdi>{prof.name}</bdi>
                </button>
              ))}
            </div>
            {renderTourneyStrip()}
          </>
        ),
      };
    }
    if (strategyStore) {
      const ts = strategyStore.tableSizeSignal.value;
      const bb = strategyStore.stackDepthBbSignal.value;
      return {
        title: t('rail.pocket.context.strategy'),
        content: (
          <>
            <span className={shellStyles.pocketStat}>
              {`${ts}-max · ${bb} bb`}
            </span>
            {renderTourneyStrip()}
            <div className={shellStyles.pocketChipRow}>
              <button
                type="button"
                className={shellStyles.pocketChipBtn}
                onClick={() => strategyStore.setActiveView('rangeWalk')}
              >
                {t('strategy.side.rangeWalk')}
              </button>
              <button
                type="button"
                className={shellStyles.pocketChipBtn}
                onClick={() => strategyStore.setActiveView('commitment')}
              >
                {t('strategy.side.commitment')}
              </button>
            </div>
          </>
        ),
      };
    }
    if (handStore || reviewStore) {
      return {
        title: t('rail.pocket.context.shorthand'),
        content: (
          <span className={shellStyles.pocketHint} dir="ltr">
            r2.5 · c · x · f · ai · / flop
          </span>
        ),
      };
    }
    if (nightsStore) {
      const active = nightsStore.activeNightSignal.value;
      return active
        ? {
            title: t('rail.pocket.context.nights'),
            content: (
              <span className={shellStyles.pocketStat}>
                {active.session.title} ({formatNumber(active.session.participants.length)})
              </span>
            ),
          }
        : undefined;
    }
    if (learnStore) {
      const done = LEARN_CONCEPT_IDS.filter(
        (id) => learnStore.understoodMapSignal.value[id],
      ).length;
      return {
        title: t('rail.pocket.context.learn'),
        content: (
          <span className={shellStyles.pocketStat}>
            {t('learn.path.progress', {
              done: formatNumber(done),
              total: formatNumber(LEARN_CONCEPT_IDS.length),
            })}
          </span>
        ),
      };
    }
    return undefined;
  })();

  const applySpotIntent = (intent: ParsedSpotIntent) => {
    if (intent.kind === 'equity_matchup') {
      navigateTo('equity');
      void loadEquityStore().then((eq) => {
        eq.activeSideTabSignal.value = 'matchup';
        eq.loadExternalMatchup({
          board: [...intent.board],
          players: [
            { label: 'Hero', rawInput: intent.hero, isHero: true },
            ...intent.villains.map((v, i) => ({
              label: `Villain ${i + 1}`,
              rawInput: v,
              isHero: false,
            })),
          ],
        });
      });
      return;
    }

    navigateTo('strategy');
    if (intent.kind === 'solver_spot') {
      const board = intent.board.slice(0, 5);
      const potBb = intent.potBb && intent.potBb >= 1 ? intent.potBb : 10;
      const effectiveStackBb = intent.stackBb && intent.stackBb >= 1 ? intent.stackBb : 50;
      void import('./domain/solver').then(({ getSharedSolverStore }) => {
        getSharedSolverStore().loadExternalSpot({
          sourceRoomLabel:
            intent.ipPos && intent.oopPos
              ? `${intent.ipPos} vs ${intent.oopPos}`
              : t('rooms.strategy.nav'),
          board,
          oopRangeText: 'QQ, JJ, TT, AQs, AJs, KQs, QJs, 98s',
          ipRangeText: 'AA, KK, AKs, AQs, KQs, QJs, JTs, 98s',
          potBb,
          effectiveStackBb,
          summaryLine: intent.rawQuery,
        });
      });
      void loadStrategyStore().then((st) => st.hydrate().then(() => st.setActiveView('postflopLab')));
    } else if (intent.kind === 'pushfold_spot') {
      void loadStrategyStore().then((st) => st.hydrate().then(() => st.setActiveView('pushFoldIcm')));
    } else {
      void loadStrategyStore().then((st) =>
        st.hydrate().then(() => st.setActiveView('multiwayPostflop')),
      );
    }
  };

  return (
    <>
    <AppShell
      sideSections={sideSections}
      paletteItems={paletteItems}
      onSelectSpotIntent={applySpotIntent}
      railPocket={railPocket}
    >
      {storageHealth === 'degraded' && (
        <div role="status" className="storage-degraded-banner">
          {t('storage.degradedBanner')}
        </div>
      )}
      <RoomErrorBoundary roomKey={route} onGoHome={() => navigateTo('home')}>
      {route === 'home' && homeStore ? (
        <HomeRoom
          store={homeStore}
          onOpenTraining={(mode, leak) => {
            navigateTo('training');
            void loadTrainingStore().then((tr) =>
              tr.hydrate().then(() => {
                if (mode === 'leak_lab' && leak) {
                  return tr.openLeakLab({
                    key: `${leak.position}:${leak.familyId}`,
                    position: leak.position,
                    familyId: leak.familyId,
                    deltaPoints: null,
                    userCombos: 0,
                    baselineCombos: null,
                    drillCount: 0,
                  });
                }
                if (mode === 'sandbox') {
                  tr.setActiveView('sandbox');
                  return;
                }
                if (mode === 'gauntlet') {
                  tr.setActiveView('gauntlet');
                  return;
                }
                if (mode === 'pokerdle') {
                  tr.setActiveView('pokerdle');
                  return;
                }
                if (mode === 'solver_table') {
                  tr.setActiveView('solver_table');
                  return;
                }
                if (mode === 'quick_drill') return tr.openQuickDrill();
                if (mode === 'revisit') return tr.openQuickDrill().then(() => tr.retryMissedSpot());
                if (mode === 'duel') return tr.startHeadsUpDuel();
                tr.setActiveView('hub');
              }),
            );
          }}
          onOpenStrategy={(view, spot) => {
            navigateTo('strategy');
            void loadStrategyStore().then((st) =>
              st.hydrate().then(() => {
                if (view === 'builder' && spot) {
                  st.openSpotInBuilder(spot.rowId, spot.position);
                } else {
                  st.setActiveView(view);
                  if (spot?.leakCellKey) {
                    st.selectedLeakCellKeySignal.value = spot.leakCellKey;
                  }
                }
              }),
            );
          }}
          onSolveSpot={(input) => {
            void import('./domain/solver').then(({ getSharedSolverStore }) => getSharedSolverStore().loadExternalSpot(input));
            navigateTo('strategy');
            void loadStrategyStore().then((st) => st.hydrate().then(() => st.setActiveView('postflopLab')));
          }}
          onCheckHands={() => {
            navigateTo('review');
            void loadReviewStore().then(async (rev) => {
              rev.setSavedTagFilter('all');
              rev.setActiveSideTab('saved');
              await rev.refreshSavedLibrary();
              const { getSharedHandCheck } = await import('./domain/review/handCheck');
              const check = getSharedHandCheck();
              if (check.state.value.status !== 'running') await check.start(rev.savedHandsSignal.value);
            });
          }}
          onOpenReview={(handObjectId, filterTag) => {
            navigateTo('review');
            void loadReviewStore().then((rev) => {
              const record = handObjectId
                ? homeStore.savedHandsSignal.value.find((h) => h.objectId === handObjectId)
                : undefined;
              if (record) {
                rev.setSavedTagFilter('all');
                rev.openSavedHand(record);
                rev.setActiveSideTab('review');
              } else {
                rev.setSavedTagFilter(filterTag ?? 'all');
                rev.setActiveSideTab('saved');
              }
              return rev.refreshSavedLibrary();
            });
          }}
          onOpenHandRecorder={() => {
            navigateTo('hand');
            void loadHandStore().then((rec) => {
              rec.resetHand();
              rec.setActiveSideTab('record');
            });
          }}
          onOpenEquity={(matchupId, regular) => {
            navigateTo('equity');
            void loadEquityStore().then((eq) => {
              if (regular) {
                eq.loadExternalMatchup({
                  board: [],
                  players: [
                    { label: 'Hero', isHero: true, rawInput: 'AsKs' },
                    { label: regular.name, isHero: false, rawInput: regular.rangeText },
                  ],
                });
              } else {
                const record = matchupId
                  ? homeStore.savedMatchupsSignal.value.find((m) => m.objectId === matchupId)
                  : undefined;
                if (record) {
                  eq.loadSavedMatchup(record);
                }
              }
              eq.activeSideTabSignal.value = 'matchup';
              return eq.refreshSavedMatchups();
            });
          }}
          onOpenNights={(sessionId, tab) => {
            navigateTo('nights');
            void loadNightsStore().then((ni) =>
              ni.hydrate().then(() => {
                if (sessionId) ni.selectNight(sessionId);
                if (tab) ni.setActiveTab(tab);
              }),
            );
          }}
          onOpenLearn={() => navigateTo('learn')}
        />
      ) : route === 'settings' ? (
        <SettingsRoom
          activeSection={settingsSectionSignal.value}
          onSectionChange={(sec) => {
            settingsSectionSignal.value = sec;
          }}
        />
      ) : route === 'hand' && handStore ? (
        <HandRoom
          store={handStore}
          onReturnToNight={(nightSessionId) => {
            navigateTo('nights');
            void loadNightsStore().then((ni) =>
              ni.hydrate().then(() => {
                ni.selectNight(nightSessionId);
                ni.setActiveTab('hands');
              }),
            );
          }}
          onOpenInEquity={(input) => {
            setReturnContext({
              fromRoute: 'hand',
              label: t('rooms.hand.nav'),
              onReturn: () => navigateTo('hand'),
            });
            navigateTo('equity', { preserveReturn: true });
            void loadEquityStore().then((eq) => eq.loadExternalMatchup(input));
          }}
        />
      ) : route === 'review' && reviewStore ? (
        <ReviewRoom
          store={reviewStore}
          onOpenInEquity={(input) => {
            setReturnContext({
              fromRoute: 'review',
              label: t('rooms.review.nav'),
              onReturn: () => navigateTo('review'),
            });
            navigateTo('equity', { preserveReturn: true });
            void loadEquityStore().then((eq) => eq.loadExternalMatchup(input));
          }}
          onSolveSpot={(input: ExternalSolverSpotInput) => {
            setReturnContext({
              fromRoute: 'review',
              label: t('rooms.review.nav'),
              onReturn: () => navigateTo('review'),
            });
            void import('./domain/solver').then(({ getSharedSolverStore }) => {
              getSharedSolverStore().loadExternalSpot(input);
            });
            navigateTo('strategy', { preserveReturn: true });
            void loadStrategyStore().then((st) => st.hydrate().then(() => st.setActiveView('postflopLab')));
          }}
          onPlayAgain={() => {
            navigateTo('training');
            void loadTrainingStore().then((tr) => tr.hydrate().then(() => tr.setActiveView('duel')));
          }}
          onDrillDecision={({ position, heroCards }) => {
            const rec = reviewStore.activeRecordSignal.value;
            const tableSize = rec.payload.seatCount === 8 ? 8 : 6;
            const closestStack = (STRATEGY_STACK_DEPTHS as readonly StrategyStackDepthBb[]).reduce<StrategyStackDepthBb>(
              (best: StrategyStackDepthBb, cand: StrategyStackDepthBb) =>
                Math.abs(cand - rec.payload.startingStackBb) <
                Math.abs(best - rec.payload.startingStackBb)
                  ? cand
                  : best,
              STRATEGY_STACK_DEPTHS[0] ?? 100,
            );
            const r0 = heroCards[0]?.[0]?.toUpperCase() ?? '';
            const r1 = heroCards[1]?.[0]?.toUpperCase() ?? '';
            const i0 = CARD_RANKS.indexOf(r0);
            const i1 = CARD_RANKS.indexOf(r1);
            const handClass =
              i0 >= 0 && i1 >= 0
                ? i0 === i1
                  ? `${r0}${r1}`
                  : i0 > i1
                    ? `${r0}${r1}${heroCards[0]?.[1] === heroCards[1]?.[1] ? 's' : 'o'}`
                    : `${r1}${r0}${heroCards[0]?.[1] === heroCards[1]?.[1] ? 's' : 'o'}`
                : null;
            const familyId: StrategyFamilyId | null = handClass
              ? (STRATEGY_FAMILIES.find((f) =>
                  f.hands.some((h) => h.handClass === handClass),
                )?.id ?? null)
              : null;
            const preflopRaisesBeforeHero = (() => {
              let raises = 0;
              for (const act of rec.payload.recordedActions) {
                if (act.street !== 'preflop') break;
                if (act.isHero) break;
                if (act.type === 'raise' || act.type === 'bet' || act.type === 'all_in') {
                  raises += 1;
                }
              }
              return raises;
            })();
            const target: TrainingDrillTarget =
              preflopRaisesBeforeHero === 0
                ? 'preflop_rfi'
                : preflopRaisesBeforeHero === 1
                  ? 'preflop_facing_open'
                  : 'preflop_facing_3bet';
            navigateTo('training');
            void loadTrainingStore().then((tr) =>
              tr
                .hydrate()
                .then(() =>
                  tr.setDrillFilters({
                    tableSize,
                    stackDepthBb: closestStack,
                    target,
                    focusPosition: position,
                    focusFamilyId: familyId,
                  }),
                )
                .then(() =>
                  tr.openQuickDrill({
                    focusPosition: position,
                    focusFamilyId: familyId,
                    target,
                  }),
                ),
            );
          }}
        />
      ) : route === 'equity' && equityStore ? (
        <EquityRoom
          store={equityStore}
          returnLabel={returnCtx ? t(`rooms.${returnCtx.fromRoute}.nav`) : undefined}
          onReturnToOrigin={returnCtx?.onReturn}
          onDrillMatchup={() => {
            navigateTo('training');
            void loadTrainingStore().then((tr) => tr.hydrate().then(() => tr.openQuickDrill()));
          }}
          onSolveSpot={(input: ExternalSolverSpotInput) => {
            setReturnContext({
              fromRoute: 'equity',
              label: t('rooms.equity.nav'),
              onReturn: () => navigateTo('equity'),
            });
            void import('./domain/solver').then(({ getSharedSolverStore }) => {
              getSharedSolverStore().loadExternalSpot(input);
            });
            navigateTo('strategy', { preserveReturn: true });
            void loadStrategyStore().then((st) => st.hydrate().then(() => st.setActiveView('postflopLab')));
          }}
        />
      ) : route === 'strategy' && strategyStore ? (
        <StrategyRoom
          store={strategyStore}
          onDrillSpot={({ position, familyId }) => {
            navigateTo('training');
            void loadTrainingStore().then((tr) =>
              tr.hydrate().then(() =>
                tr.openLeakLab({
                  key: `${position}:${familyId}`,
                  position,
                  familyId,
                  deltaPoints: null,
                  userCombos: 0,
                  baselineCombos: null,
                  drillCount: 0,
                }),
              ),
            );
          }}
          onDrillTexture={(texture) => {
            navigateTo('training');
            void loadTrainingStore().then((tr) =>
              tr.hydrate().then(() =>
                tr
                  .setDrillFilters({ target: 'postflop_texture', boardTextureFilter: texture })
                  .then(() => tr.openQuickDrill({ target: 'postflop_texture' })),
              ),
            );
          }}
        />
      ) : route === 'training' && trainingStore ? (
        <TrainingRoom
          store={trainingStore}
          onOpenReview={() => {
            navigateTo('review');
            void loadReviewStore().then((rev) => {
              rev.setActiveSideTab('saved');
              return rev.refreshSavedLibrary();
            });
          }}
          onOpenPlan={() => {
            navigateTo('strategy');
            void loadStrategyStore().then((st) => st.hydrate().then(() => st.setActiveView('spotMap')));
          }}
        />
      ) : route === 'nights' && nightsStore ? (
        <NightsRoom
          store={nightsStore}
          hideTabStrip
          onRecordFullHand={(
            nightSessionId,
            unitPreset,
            seatCount,
            nightTitle,
            heroCards,
            heroSeatIndex,
            startingStackBb,
          ) => {
            navigateTo('hand');
            void loadHandStore().then((rec) =>
              rec.configureFromNight({
                nightSessionId,
                nightTitle: nightTitle ?? '',
                unitPreset,
                seatCount: seatCount ?? 6,
                heroCards,
                heroSeatIndex,
                startingStackBb,
              }),
            );
          }}
          onOpenHandInReview={(handObjectId) => {
            const record = nightsStore.savedHandsByIdSignal.value[handObjectId];
            navigateTo('review');
            void loadReviewStore().then((rev) => {
              if (record) {
                rev.openSavedHand(record);
              } else {
                rev.setActiveSideTab('saved');
                void rev.refreshSavedLibrary();
              }
            });
          }}
        />
      ) : route === 'learn' && learnStore ? (
        <LearnRoom
          store={learnStore}
          onNavigateRoom={(target) => {
            navigateTo(target);
          }}
          onSolveSpot={(input: ExternalSolverSpotInput) => {
            setReturnContext({
              fromRoute: 'learn',
              label: t('rooms.learn.nav'),
              onReturn: () => navigateTo('learn'),
            });
            void import('./domain/solver').then(({ getSharedSolverStore }) => {
              getSharedSolverStore().loadExternalSpot(input);
            });
            navigateTo('strategy', { preserveReturn: true });
            void loadStrategyStore().then((st) => st.hydrate().then(() => st.setActiveView('postflopLab')));
          }}
          onOpenTourney={() => {
            navigateTo('strategy');
            void loadStrategyStore().then((st) => st.hydrate().then(() => st.setActiveView('playbook')));
          }}
        />
      ) : route === 'kit' ? (
        <KitSheet />
      ) : (
        <section aria-busy="true" />
      )}
      </RoomErrorBoundary>
    </AppShell>
    <Toast
        open={pasteHint !== null}
        message={
          pasteHint?.kind === 'hand_history'
            ? loc(
                `Hand history detected (${pasteHint.summary})`,
                `Распознана история раздачи (${pasteHint.summary})`,
                `זוהתה היסטוריית יד (${pasteHint.summary})`,
              )
            : pasteHint?.kind === 'spot_intent'
              ? loc(
                  `Spot detected: ${pasteHint.intent.rawQuery}`,
                  `Распознан спот: ${pasteHint.intent.rawQuery}`,
                  `זוהה ספוט: ${pasteHint.intent.rawQuery}`,
                )
              : ''
        }
        actionLabel={
          pasteHint?.kind === 'hand_history'
            ? loc('Open in Review', 'Открыть в разборе', 'פתח בסקירה')
            : pasteHint?.kind === 'spot_intent' && pasteHint.intent.kind === 'equity_matchup'
              ? loc('Open in Equity', 'Открыть в эквити', 'פתח באקוויטי')
              : loc('Open in Solver', 'Открыть в солвере', 'פתח בסולבר')
        }
        onAction={() => {
          const current = pasteHint;
          setPasteHint(null);
          if (!current) return;
          if (current.kind === 'hand_history') {
            navigateTo('review');
            void loadReviewStore().then((rev) => {
              rev.setActiveSideTab('saved');
              void rev.refreshSavedLibrary();
            });
          } else {
            applySpotIntent(current.intent);
          }
        }}
        onDismiss={() => setPasteHint(null)}
      />
      <WelcomeModal
        open={welcomeOpen}
        onFinish={({ goal, startTour }) => {
          closeWelcomeSetup();
          if (startTour) {
            openBeginnerWalkthrough();
            return;
          }
          if (goal === 'nights') navigateTo('nights');
          else if (goal === 'solver') navigateTo('strategy');
          else if (goal === 'study') navigateTo('training');
        }}
        onCustomizeTheme={() => {
          closeWelcomeSetup();
          settingsSectionSignal.value = 'appearance';
          navigateTo('settings');
        }}
      />
      <GuidedTour
        tour={activeTour ? TOURS[activeTour] : null}
        event={tourEventSignal.value}
        onClose={endTour}
      />
    </>
  );
}
