import './styles/fonts.css';
import '../tokens/tokens.css';
import './styles/base.css';

import { render } from 'preact';
import { effect } from '@preact/signals';
import { appearanceSignal, initAppearance, langSignal } from './domain/appearance';
import { preloadTableSounds } from './domain/audio/tableAudio';
import { resumeLastScreen } from './domain/desktop/resume';
import { syncRouteFromBrowserLocation } from './domain/shellState';
import { ensureLocaleLoaded } from './i18n';
import { App } from './App';

initAppearance();
syncRouteFromBrowserLocation();
resumeLastScreen();

const mountApp = () => {
  const mount = document.getElementById('app');
  if (mount) {
    render(<App />, mount);
  }
};

// Fetch the recorded foley clips only once sound effects are switched on.
effect(() => {
  if (appearanceSignal.value.soundEffects) void preloadTableSounds();
});

const startApp = () => {
  if (langSignal.value !== 'en') {
    void ensureLocaleLoaded(langSignal.value).finally(mountApp);
  } else {
    mountApp();
  }
};

const shouldLoadTestHook =
  import.meta.env.DEV ||
  window.location.search.length > 1 ||
  (typeof navigator !== 'undefined' && navigator.webdriver);

if (shouldLoadTestHook) {
  void import('./domain/testHook')
    .then(({ applyQueryOverrides, installTestHook }) => {
      applyQueryOverrides(window.location.search, window.location.pathname);
      installTestHook();
    })
    .finally(startApp);
} else {
  startApp();
}
