import { loadStrategyStore, loadTrainingStore } from '../../domain/lazyStores';
import type { TourId } from '../../domain/onboarding/onboardingPrefs';
import { navigateTo, type RouteId } from '../../domain/shellState';
import { t } from '../../i18n';
import type { TourDefinition } from '../kit/tour/GuidedTour';
import { WELCOME_TOUR } from './welcomeTour';

const dealSection = () => t('tour.deal.name');
const solveSection = () => t('tour.solve.name');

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
      title: () => t('tour.deal.s3.title'),
      say: () => t('tour.deal.s3.say'),
    },
    {
      section: dealSection,
      targets: ['table-next'],
      mood: 'curious',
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

export const TOURS: Readonly<Record<TourId, TourDefinition>> = {
  welcome: WELCOME_TOUR,
  'deal-hand': DEAL_HAND_TOUR,
  'solve-spot': SOLVE_SPOT_TOUR,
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
];
