import { useState } from 'preact/hooks';
import { appearanceSignal } from '../../../domain/appearance';
import { getDiagnosticEvents } from '../../../domain/diagnostics/flightRecorder';
import { getNativeCapabilities, isTauriDesktop } from '../../../domain/desktop/desktopBridge';
import {
  getRecommendedThreadCount,
  loadSolverThreadCap,
  saveSolverThreadCap,
  type SolverThreadMode,
} from '../../../domain/solver/solverThreadPrefs';
import { activeRouteSignal } from '../../../domain/shellState';
import { loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { SegmentedControl } from '../../kit/choice/Choice';
import { Panel } from '../../kit/panel/Panel';
import {
  openBeginnerWalkthrough,
  openWelcomeSetup,
} from '../../../domain/onboarding/onboardingPrefs';
import styles from '../SettingsRoom.module.css';

interface LicenceRow {
  readonly pkg: string;
  readonly version: string;
  readonly purpose: string;
  readonly licence: string;
}

const THIRD_PARTY_LICENCES: readonly LicenceRow[] = [
  {
    pkg: 'preact',
    version: '10.29.8',
    purpose: 'UI component runtime',
    licence: 'MIT',
  },
  {
    pkg: '@preact/signals',
    version: '2.11.4',
    purpose: 'Reactive signal state (with @preact/signals-core@1.14.5)',
    licence: 'MIT',
  },
  {
    pkg: '@fontsource-variable/inter',
    version: '5.3.0',
    purpose: 'Local Inter variable font files',
    licence: 'OFL-1.1',
  },
  {
    pkg: '@fontsource-variable/rubik',
    version: '5.3.0',
    purpose: 'Local Rubik variable font files',
    licence: 'OFL-1.1',
  },
  {
    pkg: 'vite',
    version: '6.4.6',
    purpose: 'Build tool and dev/preview server',
    licence: 'MIT',
  },
  {
    pkg: '@preact/preset-vite',
    version: '2.10.6',
    purpose: 'Preact JSX transform for Vite',
    licence: 'MIT',
  },
  {
    pkg: 'typescript',
    version: '5.9.3',
    purpose: 'Strict TypeScript type checker',
    licence: 'Apache-2.0',
  },
  {
    pkg: 'vitest',
    version: '3.2.7',
    purpose: 'Unit and behaviour test runner',
    licence: 'MIT',
  },
  {
    pkg: 'jsdom',
    version: '26.1.0',
    purpose: 'DOM, localStorage, and History/URL environment for Vitest',
    licence: 'MIT',
  },
  {
    pkg: 'playwright',
    version: '1.65.1',
    purpose: 'Headless Chromium runner for layout and theme audits',
    licence: 'Apache-2.0',
  },
  {
    pkg: 'Kenney Casino Audio (kenney.nl/assets/casino-audio)',
    version: '1.1',
    purpose: 'Recorded card, chip, fold and confirm sounds',
    licence: 'CC0-1.0',
  },
  {
    pkg: 'Kenney Impact Sounds (kenney.nl/assets/impact-sounds)',
    version: '1.0',
    purpose: 'Recorded check knock, warning thump and bell sounds',
    licence: 'CC0-1.0',
  },
];

export function SettingsAboutSection() {
  const [diagStatus, setDiagStatus] = useState<string | null>(null);
  const [threadCap, setThreadCap] = useState<SolverThreadMode>(() => loadSolverThreadCap());
  const hwThreads = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const recommendedThreads = getRecommendedThreadCount(hwThreads);

  const handleCopyDiagnostics = async () => {
    const caps = isTauriDesktop() ? await getNativeCapabilities() : null;
    const app = appearanceSignal.value;
    const bundle = {
      app: 'Riverline',
      runtime: isTauriDesktop() ? 'desktop-tauri' : 'web-browser',
      appVersion: caps?.appVersion ?? 'web',
      cpuThreads: caps?.cpuThreads ?? (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : null),
      loadedOnnxModel: caps?.loadedOnnxModel ?? null,
      route: activeRouteSignal.value,
      theme: app.theme,
      lang: app.lang,
      motion: app.motion,
      viewport:
        typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'unknown',
      flightRecorderEvents: getDiagnosticEvents().slice(-60),
      timestampUtc: new Date().toISOString(),
    };
    const text = JSON.stringify(bundle, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setDiagStatus(
        loc(
          'Diagnostics bundle copied to clipboard.',
          'Диагностический отчёт скопирован в буфер обмена.',
          'דוח האבחון הועתק ללוח.',
        ),
      );
    } catch {
      setDiagStatus(text);
    }
  };

  return (
    <div className={styles.stack}>
      <Panel
        as="div"
        title={loc('Offline Diagnostics & Bug Report', 'Офлайн-диагностика и баг-репорт', 'אבחון אופליין ודיווח תקלה')}
      >
        <p className={styles.bodyText}>
          {loc(
            'Copy a clean snapshot of your version, runtime mode, solver capabilities, theme, and viewport to attach to bug reports.',
            'Скопируйте снимок версии, режима запуска, возможностей солвера, темы и разрешения экрана для отчёта об ошибке.',
            'העתק צילום מצב נקי של הגרסה, מצב ההרצה, יכולות הפותר, ערכת הנושא וגודל המסך לצירוף לדיווח תקלה.',
          )}
        </p>
        <div className={styles.actionsRow}>
          <Button variant="secondary" onClick={() => void handleCopyDiagnostics()}>
            {loc('Copy diagnostics bundle', 'Скопировать отчёт', 'העתק דוח אבחון')}
          </Button>
          <Button variant="primary" onClick={() => openBeginnerWalkthrough()}>
            {loc('Start beginner walkthrough', 'Запустить обучающий тур', 'התחל סיור למתחילים')}
          </Button>
          <Button variant="secondary" onClick={() => openWelcomeSetup()}>
            {loc('Reopen welcome setup', 'Открыть экран приветствия', 'פתח שוב את מסך הפתיחה')}
          </Button>
          {diagStatus && <span className={styles.bodyText}>{diagStatus}</span>}
        </div>
      </Panel>

      <Panel
        as="div"
        title={loc('Solver Thread-Pool Cap', 'Лимит потоков солвера', 'מגבלת תהליכוני פותר')}
      >
        <p className={styles.bodyText}>
          {loc(
            `Keep UI motion smooth during heavy solves. Auto uses cores minus 2 (${recommendedThreads} of ${hwThreads} logical cores).`,
            `Сохраняет плавность интерфейса при тяжёлых расчётах. Авто использует ядра − 2 (${recommendedThreads} из ${hwThreads}).`,
            `שומר על ממשק חלק בזמן פתרון כבד. אוטומטי משתמש בליבות פחות 2 (${recommendedThreads} מתוך ${hwThreads}).`,
          )}
        </p>
        <SegmentedControl<string>
          ariaLabel={loc('Solver thread cap', 'Лимит потоков солвера', 'מגבלת תהליכונים')}
          value={String(threadCap)}
          onChange={(val) => {
            const next: SolverThreadMode = val === 'auto' ? 'auto' : Number.parseInt(val, 10);
            setThreadCap(next);
            saveSolverThreadCap(next);
          }}
          options={[
            { value: 'auto', label: loc(`Auto (${recommendedThreads})`, `Авто (${recommendedThreads})`, `אוטומטי (${recommendedThreads})`) },
            { value: '2', label: '2' },
            { value: '4', label: '4' },
            { value: '8', label: '8' },
            { value: String(hwThreads), label: loc(`Max (${hwThreads})`, `Макс (${hwThreads})`, `מקס (${hwThreads})`) },
          ]}
        />
      </Panel>

      <div className={styles.grid}>
        <Panel as="div" title={t('settings.about.studyTitle')}>
          <p className={styles.bodyText}>{t('settings.about.studyBody')}</p>
        </Panel>

        <Panel as="div" title={t('settings.about.rtaTitle')}>
          <p className={styles.bodyText}>{t('settings.about.rtaBody')}</p>
        </Panel>
      </div>

      <Panel as="div" title={t('settings.about.audioTitle')}>
        <p className={styles.bodyText}>{t('settings.about.audioBody')}</p>
      </Panel>

      <Panel as="div" title={t('settings.about.licencesTitle')}>
        <div className={styles.tableWrap}>
          <table className={styles.licenceTable}>
            <thead>
              <tr>
                <th scope="col">{t('settings.about.licencesColPkg')}</th>
                <th scope="col">{t('settings.about.licencesColPurpose')}</th>
                <th scope="col">{t('settings.about.licencesColLicence')}</th>
              </tr>
            </thead>
            <tbody>
              {THIRD_PARTY_LICENCES.map((row) => (
                <tr key={row.pkg}>
                  <td className={styles.pkgCell}>
                    <PokerNotation>{`${row.pkg}@${row.version}`}</PokerNotation>
                  </td>
                  <td className={styles.purposeCell}>{row.purpose}</td>
                  <td className={styles.licenceCell}>
                    <PokerNotation>{row.licence}</PokerNotation>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
