import {
  loadEquityStore,
  loadHandStore,
  loadStrategyStore,
  loadTrainingStore,
} from '../../domain/lazyStores';
import { startTour, type TourId } from '../../domain/onboarding/onboardingPrefs';
import { navigateTo, type RouteId } from '../../domain/shellState';
import { t } from '../../i18n';
import type { TourDefinition } from '../kit/tour/GuidedTour';
import { buildWelcomeTour } from './welcomeTour';

const dealSection = () => t('tour.deal.name');
const solveSection = () => t('tour.solve.name');
const recordSection = () => t('tour.record.name');
const equitySection = () => t('tour.equity.name');
const nightsSection = () => t('tour.nights.name');

/** A short example hand for the default seat (button): folds to your raise, the big blind calls, check, bet, call. */
const EXAMPLE_HAND_LINE = 'f f f r2.5 f c / Kh9s4d / x b4 c';

/** Opens the recorder in typed mode with the example line waiting to be applied. */
function loadExampleHand(): void {
  navigateTo('hand');
  void loadHandStore().then((rec) => {
    rec.resetHand();
    rec.setActiveSideTab('record');
    rec.setInputMode('shorthand');
    rec.setShorthandDraft(EXAMPLE_HAND_LINE);
  });
}

/** Opens Equity with a range typed in the add-player box. */
function loadEquityRange(): void {
  navigateTo('equity');
  void loadEquityStore().then((eq) => eq.setDraftInput('top 15%'));
}

/** Opens Play's solver table, where every hand is a spot from a real solve. */
function openSolverTable(): void {
  navigateTo('training');
  void loadTrainingStore().then((tr) => tr.hydrate().then(() => tr.setActiveView('solver_table')));
}

/** Opens the Solver workbench with a small river spot that solves in seconds. */
function loadRiverExample(): void {
  navigateTo('strategy');
  void loadStrategyStore().then((st) => {
    st.activeViewSignal.value = 'postflopLab';
    st.postflopLabTabSignal.value = 'workbench';
  });
  void import('../../domain/solver/solverStore').then(({ getSharedSolverStore }) => {
    const solver = getSharedSolverStore();
    solver.streetSignal.value = 'river';
    solver.boardSignal.value = ['Qc', '8h', '4d', '4s', '2c'];
    solver.oopRangeTextSignal.value = 'AQo, KQo, JJ, TT, 99';
    solver.ipRangeTextSignal.value = 'QQ, 88, AQs, KQs, JTs, 76s, 65s';
    solver.potBbSignal.value = 20;
    solver.effectiveStackBbSignal.value = 30;
  });
}

const DEAL_HAND_TOUR: TourDefinition = {
  id: 'deal-hand',
  steps: [
    {
      section: dealSection,
      targets: ['teacher'],
      mood: 'speaking',
      title: () => t('tour.deal.s1.title'),
      say: () => t('tour.deal.s1.say'),
      enter: openSolverTable,
    },
    {
      section: dealSection,
      targets: ['table-actions'],
      mood: 'curious',
      title: () => t('tour.deal.s2.title'),
      say: () => t('tour.deal.s2.say'),
      tryIt: () => t('tour.deal.s2.try'),
      waitFor: 'table.acted',
    },
    {
      section: dealSection,
      targets: ['table-verdict'],
      mood: 'thinking',
      needsResult: true,
      title: () => t('tour.deal.s3.title'),
      say: () => t('tour.deal.s3.say'),
    },
    {
      section: dealSection,
      targets: ['table-next'],
      mood: 'curious',
      needsResult: true,
      title: () => t('tour.deal.s4.title'),
      say: () => t('tour.deal.s4.say'),
      tryIt: () => t('tour.deal.s4.try', { button: t('strategy.solver.quiz.nextBtn') }),
      waitFor: 'table.next',
    },
    {
      section: dealSection,
      targets: ['table-mode'],
      mood: 'celebrating',
      title: () => t('tour.deal.s5.title'),
      say: () => t('tour.deal.s5.say'),
    },
  ],
};

const SOLVE_SPOT_TOUR: TourDefinition = {
  id: 'solve-spot',
  steps: [
    {
      section: solveSection,
      targets: ['solver-templates'],
      mood: 'speaking',
      title: () => t('tour.solve.s1.title'),
      say: () => t('tour.solve.s1.say'),
      enter: loadRiverExample,
    },
    {
      section: solveSection,
      targets: ['solver-solve'],
      mood: 'curious',
      title: () => t('tour.solve.s2.title'),
      say: () => t('tour.solve.s2.say'),
      tryIt: () => t('tour.solve.s2.try', { button: t('strategy.solver.solveBtn') }),
      waitFor: 'solver.solved',
    },
    {
      section: solveSection,
      targets: ['solver-result'],
      mood: 'thinking',
      needsResult: true,
      title: () => t('tour.solve.s3.title'),
      say: () => t('tour.solve.s3.say'),
    },
    {
      section: solveSection,
      targets: ['tier'],
      mood: 'thinking',
      title: () => t('tour.solve.s4.title'),
      say: () => t('tour.solve.s4.say'),
    },
    {
      section: solveSection,
      targets: ['teacher'],
      mood: 'celebrating',
      title: () => t('tour.solve.s5.title'),
      say: () => t('tour.solve.s5.say'),
    },
  ],
};

const RECORD_REVIEW_TOUR: TourDefinition = {
  id: 'record-review',
  steps: [
    {
      section: recordSection,
      targets: ['recorder-shorthand'],
      mood: 'speaking',
      title: () => t('tour.record.s1.title'),
      say: () => t('tour.record.s1.say'),
      enter: loadExampleHand,
    },
    {
      section: recordSection,
      targets: ['recorder-shorthand'],
      mood: 'curious',
      title: () => t('tour.record.s2.title'),
      say: () => t('tour.record.s2.say'),
      tryIt: () => t('tour.record.s2.try'),
      waitFor: 'recorder.applied',
    },
    {
      section: recordSection,
      targets: ['recorder-save'],
      mood: 'curious',
      needsResult: true,
      title: () => t('tour.record.s3.title'),
      say: () => t('tour.record.s3.say'),
      tryIt: () => t('tour.record.s3.try'),
      waitFor: 'recorder.saved',
    },
    {
      section: recordSection,
      targets: ['recorder-open-review'],
      mood: 'curious',
      needsResult: true,
      title: () => t('tour.record.s4.title'),
      say: () => t('tour.record.s4.say'),
      tryIt: () => t('tour.record.s4.try', { button: t('review.actions.openReview') }),
      waitFor: 'review.opened',
    },
    {
      section: recordSection,
      targets: ['review-table', 'panel'],
      mood: 'thinking',
      needsResult: true,
      title: () => t('tour.record.s5.title'),
      say: () => t('tour.record.s5.say'),
    },
    {
      section: recordSection,
      targets: ['teacher', 'tier'],
      mood: 'celebrating',
      needsResult: true,
      title: () => t('tour.record.s6.title'),
      say: () => t('tour.record.s6.say'),
    },
  ],
};

const EQUITY_TOUR: TourDefinition = {
  id: 'equity-ranges',
  steps: [
    {
      section: equitySection,
      targets: ['equity-rows'],
      mood: 'speaking',
      title: () => t('tour.equity.s1.title'),
      say: () => t('tour.equity.s1.say'),
      enter: loadEquityRange,
    },
    {
      section: equitySection,
      targets: ['equity-add'],
      mood: 'curious',
      title: () => t('tour.equity.s2.title'),
      say: () => t('tour.equity.s2.say'),
      tryIt: () => t('tour.equity.s2.try', { button: t('equity.input.addBtn') }),
      waitFor: 'equity.playerAdded',
    },
    {
      section: equitySection,
      targets: ['equity-rows'],
      mood: 'thinking',
      needsResult: true,
      title: () => t('tour.equity.s3.title'),
      say: () => t('tour.equity.s3.say'),
    },
    {
      section: equitySection,
      targets: ['equity-board'],
      mood: 'celebrating',
      title: () => t('tour.equity.s4.title'),
      say: () => t('tour.equity.s4.say'),
    },
  ],
};

const GAME_NIGHT_TOUR: TourDefinition = {
  id: 'game-night',
  steps: [
    {
      section: nightsSection,
      targets: ['nights-guide', 'nights-tabs'],
      mood: 'speaking',
      title: () => t('tour.nights.s1.title'),
      say: () => t('tour.nights.s1.say'),
      enter: () => navigateTo('nights'),
    },
    {
      section: nightsSection,
      targets: ['nights-tabs', 'subnav'],
      mood: 'thinking',
      title: () => t('tour.nights.s2.title'),
      say: () => t('tour.nights.s2.say'),
    },
    {
      section: nightsSection,
      targets: ['nights-tabs', 'subnav'],
      mood: 'thinking',
      title: () => t('tour.nights.s3.title'),
      say: () => t('tour.nights.s3.say'),
    },
    {
      section: nightsSection,
      targets: ['nights-new'],
      mood: 'celebrating',
      title: () => t('tour.nights.s4.title'),
      say: () => t('tour.nights.s4.say'),
      tryIt: () => t('tour.nights.s4.try', { button: t('nights.actions.newNight') }),
      waitFor: 'nights.createOpened',
    },
  ],
};

export const TOURS: Readonly<Record<TourId, TourDefinition>> = {
  welcome: buildWelcomeTour(() =>
    GUIDES.map((g) => ({ id: g.id, label: g.name(), detail: g.summary(), onSelect: () => startTour(g.id) })),
  ),
  'deal-hand': DEAL_HAND_TOUR,
  'solve-spot': SOLVE_SPOT_TOUR,
  'record-review': RECORD_REVIEW_TOUR,
  'equity-ranges': EQUITY_TOUR,
  'game-night': GAME_NIGHT_TOUR,
};

/** Feature tours a user can pick (the welcome tour is reached from Settings). */
export interface GuideEntry {
  readonly id: TourId;
  readonly route: RouteId;
  readonly name: () => string;
  readonly summary: () => string;
}

export const GUIDES: readonly GuideEntry[] = [
  { id: 'deal-hand', route: 'training', name: () => t('tour.deal.name'), summary: () => t('tour.deal.summary') },
  { id: 'solve-spot', route: 'strategy', name: () => t('tour.solve.name'), summary: () => t('tour.solve.summary') },
  { id: 'record-review', route: 'hand', name: () => t('tour.record.name'), summary: () => t('tour.record.summary') },
  { id: 'equity-ranges', route: 'equity', name: () => t('tour.equity.name'), summary: () => t('tour.equity.summary') },
  { id: 'game-night', route: 'nights', name: () => t('tour.nights.name'), summary: () => t('tour.nights.summary') },
];
