import { shortcutsSignal } from '../../domain/appearance';
import { navigateTo } from '../../domain/shellState';
import { t } from '../../i18n';
import type { TourChoice, TourDefinition } from '../kit/tour/GuidedTour';

const welcome = () => t('tour.welcome.sectionWelcome');
const home = () => t('tour.welcome.sectionHome');
const around = () => t('tour.welcome.sectionAround');
const pick = () => t('tour.welcome.sectionPick');
const goHome = () => navigateTo('home');

/**
 * The first-run walkthrough: where things are, then a choice of feature tour.
 * `choices` is filled in by the tour registry so this file does not import it back.
 */
export function buildWelcomeTour(choices: () => readonly TourChoice[]): TourDefinition {
  return {
    id: 'welcome',
    finishLabel: () => t('tour.welcome.finish'),
    steps: [
      {
        section: welcome,
        targets: [],
        mood: 'celebrating',
        title: () => t('tour.welcome.hello.title'),
        say: () => t('tour.welcome.hello.say'),
        enter: goHome,
      },
      {
        section: welcome,
        targets: [],
        mood: 'speaking',
        title: () => t('tour.welcome.numbers.title'),
        say: () => t('tour.welcome.numbers.say'),
      },
      {
        section: home,
        targets: ['home-play'],
        mood: 'curious',
        title: () => t('tour.welcome.play.title'),
        say: () => t('tour.welcome.play.say'),
        enter: goHome,
      },
      {
        section: home,
        targets: ['home-hands'],
        mood: 'approving',
        title: () => t('tour.welcome.hands.title'),
        say: () => t('tour.welcome.hands.say'),
        enter: goHome,
      },
      {
        section: around,
        targets: ['search'],
        mood: 'speaking',
        title: () => t('tour.welcome.search.title'),
        say: () => t('tour.welcome.search.say', { key: shortcutsSignal.value.palette }),
      },
      {
        section: around,
        targets: ['dock', 'rail'],
        mood: 'curious',
        title: () => t('tour.welcome.dock.title'),
        say: () => t('tour.welcome.dock.say'),
      },
      {
        section: pick,
        targets: ['help'],
        mood: 'celebrating',
        title: () => t('tour.welcome.pick.title'),
        say: () => t('tour.welcome.pick.say'),
        choices,
      },
    ],
  };
}
