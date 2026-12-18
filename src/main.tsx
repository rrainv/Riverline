import './styles/fonts.css';
import '../tokens/tokens.css';
import './styles/base.css';

import { render } from 'preact';
import { effect } from '@preact/signals';
import { appearanceSignal, initAppearance, langSignal } from './domain/appearance';
import { preloadTableSounds } from './domain/audio/tableAudio';
import { applyQueryOverrides, installTestHook } from './domain/testHook';
import { ensureLocaleLoaded } from './i18n';
import { App } from './App';

initAppearance();
applyQueryOverrides(window.location.search, window.location.pathname);
installTestHook();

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

if (langSignal.value !== 'en') {
  void ensureLocaleLoaded(langSignal.value).finally(mountApp);
} else {
  mountApp();
}
