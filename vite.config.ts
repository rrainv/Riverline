import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [preact()],
  server: {
    watch: {
      ignored: [
        '**/.venv/**',
        '**/data/**',
        '**/models/**',
        '**/crates/**',
        '**/src-tauri/**',
        '**/.tmp/**',
        '**/.claude/**',
        '**/dist/**',
        '**/target/**',
        '**/docs/**',
      ],
    },
  },
  optimizeDeps: {
    entries: ['index.html'],
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('/node_modules/')) {
            return 'vendor';
          }
          if (norm.includes('/src/i18n/locales/en.ts')) {
            return 'i18n-en';
          }
          if (norm.includes('/src/i18n/locales/ru.ts')) {
            return 'i18n-ru';
          }
          if (norm.includes('/src/i18n/locales/he.ts')) {
            return 'i18n-he';
          }
          if (norm.includes('/src/i18n/locales/')) {
            return 'i18n-locales';
          }
          if (
            norm.includes('/engine/') ||
            norm.includes('/src/engine-api/') ||
            norm.includes('/src/domain/desktop/desktopBridge.ts')
          ) {
            return 'engine-core';
          }
          if (norm.includes('/src/ui/kit/sheet/') || norm.endsWith('.sheet.tsx')) {
            return 'kit-sheet';
          }
          if (
            norm.includes('/src/domain/appearance.ts') ||
            norm.includes('/src/domain/audio/tableAudio.ts') ||
            norm.includes('/src/domain/gameSettings/') ||
            norm.includes('/src/domain/shellState.ts') ||
            norm.includes('/src/i18n/')
          ) {
            return 'core-runtime';
          }
          if (norm.includes('/src/ui/kit/')) {
            return 'ui-kit';
          }
          if (norm.includes('/src/domain/storage/')) {
            return 'domain-core';
          }
          if (norm.includes('/src/domain/lazyStores.ts')) {
            return 'domain-lazy';
          }
          if (
            norm.includes('/src/domain/review/myPlayAnalytics.ts') ||
            norm.includes('/src/domain/review/reviewHelpers.ts') ||
            norm.includes('/src/domain/strategy/postflopPlaybook.ts') ||
            norm.includes('/src/domain/equity/rangeBreakdown.ts')
          ) {
            return 'domain-core';
          }
          if (norm.includes('/src/domain/equity/')) {
            return 'store-equity';
          }
          if (norm.includes('/src/domain/hand/') || norm.includes('/src/domain/clipboard/')) {
            return 'store-hand';
          }
          if (norm.includes('/src/domain/review/')) {
            return 'store-review';
          }
          if (norm.includes('/src/domain/strategy/')) {
            return 'store-strategy';
          }
          if (norm.includes('/src/domain/training/')) {
            return 'store-training';
          }
          if (norm.includes('/src/domain/nights/')) {
            return 'store-nights';
          }
          if (norm.includes('/src/domain/learn/')) {
            return 'store-learn';
          }
          if (norm.includes('/src/domain/home/')) {
            return 'store-home';
          }
          if (norm.includes('/src/domain/testHook.ts')) {
            return 'domain-testhook';
          }
          if (norm.includes('/src/domain/')) {
            return 'domain-core';
          }
          if (norm.includes('/src/ui/rooms/equity/')) {
            return 'room-equity';
          }
          if (norm.includes('/src/ui/rooms/hand/')) {
            return 'room-hand';
          }
          if (norm.includes('/src/ui/rooms/review/')) {
            return 'room-review';
          }
          if (norm.includes('/src/ui/rooms/strategy/')) {
            return 'room-strategy';
          }
          if (norm.includes('/src/ui/rooms/training/')) {
            return 'room-training';
          }
          if (norm.includes('/src/ui/rooms/nights/')) {
            return 'room-nights';
          }
          if (norm.includes('/src/ui/rooms/learn/')) {
            return 'room-learn';
          }
          if (norm.includes('/src/ui/rooms/home/')) {
            return 'room-home';
          }
          if (norm.includes('/src/ui/rooms/settings/') || norm.includes('/src/ui/rooms/SettingsRoom')) {
            return 'room-settings';
          }
          if (norm.includes('/src/ui/rooms/')) {
            return 'ui-rooms';
          }
          return undefined;
        },
      },
    },
  },
  css: {
    modules: {
      localsConvention: 'camelCase',
    },
  },
  test: {
    environmentOptions: {
      jsdom: {
        url: 'http://localhost/',
      },
    },
    setupFiles: ['./src/test/setup.ts'],
    css: true,
    // Node's built-in localStorage would shadow jsdom's in the test workers.
    execArgv: ['--no-experimental-webstorage'],
    // Building a fake browser is most of a test run, so only component tests get one. A plain `.ts`
    // test that needs it says so with `// @vitest-environment jsdom` at the top.
    projects: [
      { extends: true, test: { name: 'logic', environment: 'node', include: ['src/**/*.test.ts', 'engine/**/*.test.ts'] } },
      { extends: true, test: { name: 'screens', environment: 'jsdom', include: ['src/**/*.test.tsx'] } },
    ],
  },
});
