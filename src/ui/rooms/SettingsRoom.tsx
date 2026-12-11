import { useEffect, useRef, useState } from 'preact/hooks';
import { langSignal } from '../../domain/appearance';
import {
  checkDesktopUpdate,
  getNativeCapabilities,
  installDesktopUpdate,
  isTauriDesktop,
  type DesktopUpdateInfo,
  type NativeCapabilities,
} from '../../domain/desktop/desktopBridge';
import {
  SETTINGS_SECTION_IDS,
  settingsSectionSignal,
  type SettingsSectionId,
} from '../../domain/shellState';
import type { StudyRepository } from '../../domain/storage';
import { loc, t } from '../../i18n';
import { Button } from '../kit/button/Button';
import { cx } from '../kit/state';
import {
  SettingsAboutSection,
  SettingsAppearanceSection,
  SettingsDataSection,
  SettingsGameSection,
  SettingsLanguageSection,
  SettingsMotionSection,
  SettingsShortcutsSection,
  SettingsTeacherSection,
} from './settings';
import styles from './SettingsRoom.module.css';

export interface SettingsRoomProps {
  activeSection?: SettingsSectionId;
  onSectionChange?: (section: SettingsSectionId) => void;
  repository?: StudyRepository;
}

const WORKSPACE_SECTIONS: readonly SettingsSectionId[] = [
  'appearance',
  'game',
  'motion',
  'teacher',
];

const SYSTEM_SECTIONS: readonly SettingsSectionId[] = [
  'language',
  'shortcuts',
  'data',
  'about',
];

function SectionIcon({ id }: { readonly id: SettingsSectionId }) {
  switch (id) {
    case 'appearance':
      return (
        <svg viewBox="0 0 16 16" className={styles.navIcon} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M8 2.5A5.5 5.5 0 0 1 8 13.5Z" fill="currentColor" opacity="0.55" />
        </svg>
      );
    case 'game':
      return (
        <svg viewBox="0 0 16 16" className={styles.navIcon} aria-hidden="true">
          <rect x="2" y="3.5" width="12" height="9" rx="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="6" cy="8" r="1.2" fill="currentColor" />
          <circle cx="10" cy="8" r="1.2" fill="currentColor" />
        </svg>
      );
    case 'motion':
      return (
        <svg viewBox="0 0 16 16" className={styles.navIcon} aria-hidden="true">
          <path d="M2.5 11.5C5 11.5 5.5 4.5 8 4.5C10.5 4.5 11 11.5 13.5 11.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'teacher':
      return (
        <svg viewBox="0 0 16 16" className={styles.navIcon} aria-hidden="true">
          <circle cx="8" cy="7" r="4" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M6.2 12.5h3.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'language':
      return (
        <svg viewBox="0 0 16 16" className={styles.navIcon} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M2.8 8h10.4M8 2.5c1.8 2 1.8 9 0 11M8 2.5c-1.8 2-1.8 9 0 11" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
    case 'shortcuts':
      return (
        <svg viewBox="0 0 16 16" className={styles.navIcon} aria-hidden="true">
          <rect x="2" y="4" width="12" height="8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M4.5 7h1.5M7.3 7h1.4M10 7h1.5M5.2 9.5h5.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case 'data':
      return (
        <svg viewBox="0 0 16 16" className={styles.navIcon} aria-hidden="true">
          <ellipse cx="8" cy="4.2" rx="5" ry="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M3 4.2v7.6c0 1.1 2.2 2 5 2s5-.9 5-2V4.2M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'about':
      return (
        <svg viewBox="0 0 16 16" className={styles.navIcon} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M8 7.2v3.6M8 5.2v.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
}

export function SettingsRoom({
  activeSection,
  onSectionChange,
  repository,
}: SettingsRoomProps) {
  void langSignal.value;
  const currentSection = activeSection ?? settingsSectionSignal.value;
  const tabRefs = useRef(new Map<SettingsSectionId, HTMLButtonElement>());
  const isDesktop = isTauriDesktop();
  const [caps, setCaps] = useState<NativeCapabilities | null>(null);
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdateInfo | null>(null);
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'installing' | 'uptodate' | 'error'>('idle');

  useEffect(() => {
    if (!isDesktop) return;
    let alive = true;
    void getNativeCapabilities().then((res) => {
      if (alive) setCaps(res);
    });
    return () => {
      alive = false;
    };
  }, [isDesktop]);

  const handleCheckUpdate = async () => {
    if (!isDesktop) return;
    setUpdateStatus('checking');
    const info = await checkDesktopUpdate();
    if (!info) {
      setUpdateStatus('error');
      return;
    }
    setUpdateInfo(info);
    setUpdateStatus(info.available ? 'idle' : 'uptodate');
  };

  const handleInstallUpdate = async () => {
    if (!isDesktop) return;
    setUpdateStatus('installing');
    try {
      await installDesktopUpdate();
    } catch {
      setUpdateStatus('error');
    }
  };

  const selectSection = (sectionId: SettingsSectionId) => {
    if (activeSection === undefined) {
      settingsSectionSignal.value = sectionId;
    }
    onSectionChange?.(sectionId);
  };

  const handleTabKeyDown = (event: KeyboardEvent, index: number) => {
    const isRtl =
      typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + (isRtl && event.key === 'ArrowRight' ? -1 : 1) + SETTINGS_SECTION_IDS.length) % SETTINGS_SECTION_IDS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index + (isRtl && event.key === 'ArrowLeft' ? 1 : -1) + SETTINGS_SECTION_IDS.length) % SETTINGS_SECTION_IDS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = SETTINGS_SECTION_IDS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = SETTINGS_SECTION_IDS[nextIndex]!;
    selectSection(target);
    tabRefs.current.get(target)?.focus();
  };

  const renderSidebarButton = (sectionId: SettingsSectionId) => {
    const index = SETTINGS_SECTION_IDS.indexOf(sectionId);
    const selected = currentSection === sectionId;
    return (
      <button
        key={sectionId}
        ref={(el) => {
          if (el) tabRefs.current.set(sectionId, el);
          else tabRefs.current.delete(sectionId);
        }}
        type="button"
        role="tab"
        id={`settings-tab-${sectionId}`}
        aria-selected={selected}
        aria-controls={`settings-panel-${sectionId}`}
        className={cx(styles.sidebarTab, selected && styles.sidebarTabActive)}
        onClick={() => selectSection(sectionId)}
        onKeyDown={(e) => handleTabKeyDown(e, index)}
      >
        <SectionIcon id={sectionId} />
        <span>{t(`settings.tab.${sectionId}`)}</span>
      </button>
    );
  };

  return (
    <section className={styles.room} aria-labelledby="settings-heading">
      <div className={styles.studioLayout}>
        <aside className={styles.sidebar}>
          <div className={styles.sidebarHeader}>
            <div className={styles.eyebrow}>{t('rooms.settings.title')}</div>
            <h1 id="settings-heading" className={styles.sidebarTitle}>
              {t(`settings.tab.${currentSection}`)}
            </h1>
          </div>

          <div
            className={styles.sidebarNav}
            role="tablist"
            aria-orientation="vertical"
            aria-label={t('rooms.settings.title')}
          >
            <div className={styles.navGroupLabel}>{loc('Workspace', 'Пространство', 'סביבת עבודה')}</div>
            {WORKSPACE_SECTIONS.map(renderSidebarButton)}

            <div className={styles.navGroupLabel}>{loc('System', 'Система', 'מערכת')}</div>
            {SYSTEM_SECTIONS.map(renderSidebarButton)}
          </div>

          <div className={styles.desktopCard}>
            <div className={styles.desktopCardHeader}>
              <span className={styles.sectionLabel}>
                {isDesktop
                  ? loc('Riverline Desktop', 'Riverline Desktop', 'Riverline שולחן עבודה')
                  : loc('Riverline Web', 'Riverline Web', 'Riverline ווב')}
              </span>
              <span className={styles.versionBadge} dir="ltr">
                {caps?.appVersion ? `v${caps.appVersion}` : 'v0.2.8'}
              </span>
            </div>
            <p className={styles.desktopMeta}>
              {isDesktop && caps
                ? `${loc('Rust native', 'Rust нативный', 'Rust מקומי')} · ${caps.cpuThreads}T${caps.loadedOnnxModel ? ` · ${caps.loadedOnnxModel}` : ''}`
                : loc('Browser preview mode', 'Режим браузера', 'מצב תצוגת דפדפן')}
            </p>
            {isDesktop && (
              <div className={styles.desktopActions}>
                {updateInfo?.available && updateInfo.latestVersion ? (
                  <Button
                    variant="primary"
                    disabled={updateStatus === 'installing'}
                    onClick={() => void handleInstallUpdate()}
                  >
                    {updateStatus === 'installing'
                      ? loc('Installing...', 'Установка...', 'מתקין...')
                      : `${loc('Install', 'Установить', 'התקן')} v${updateInfo.latestVersion}`}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={updateStatus === 'checking'}
                    onClick={() => void handleCheckUpdate()}
                  >
                    {updateStatus === 'checking'
                      ? loc('Checking...', 'Проверка...', 'בודק...')
                      : updateStatus === 'uptodate'
                        ? loc('Up to date', 'Актуальная версия', 'מעודכן')
                        : updateStatus === 'error'
                          ? loc('Retry update check', 'Повторить проверку', 'נסה שוב')
                          : loc('Check for updates', 'Проверить обновления', 'בדוק עדכונים')}
                  </Button>
                )}
              </div>
            )}
          </div>
        </aside>

        <div
          role="tabpanel"
          id={`settings-panel-${currentSection}`}
          aria-labelledby={`settings-tab-${currentSection}`}
          className={styles.sectionBody}
        >
          {currentSection === 'appearance' ? (
            <SettingsAppearanceSection />
          ) : currentSection === 'game' ? (
            <SettingsGameSection />
          ) : currentSection === 'motion' ? (
            <SettingsMotionSection />
          ) : currentSection === 'teacher' ? (
            <SettingsTeacherSection />
          ) : currentSection === 'language' ? (
            <SettingsLanguageSection />
          ) : currentSection === 'shortcuts' ? (
            <SettingsShortcutsSection />
          ) : currentSection === 'data' ? (
            <SettingsDataSection repository={repository} />
          ) : (
            <SettingsAboutSection />
          )}
        </div>
      </div>
    </section>
  );
}
