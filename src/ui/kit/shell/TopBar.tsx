import { useEffect, useRef, useState } from 'preact/hooks';
import {
  confidenceLensSignal,
  langSignal,
  shortcutsSignal,
  updateAppearance,
} from '../../../domain/appearance';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  activeGameSettingsSignal,
  applyGamePreset,
  GAME_SETTINGS_PRESETS,
  savedGameProfilesSignal,
  saveCustomGameProfile,
} from '../../../domain/gameSettings';
import {
  checkDesktopUpdate,
  desktopCloseWindow,
  desktopMinimizeWindow,
  desktopToggleMaximizeWindow,
  installDesktopUpdate,
  isTauriDesktop,
} from '../../../domain/desktop/desktopBridge';
import {
  navigateTo,
  openPalette,
  settingsSectionSignal,
  toggleFocusMode,
  type RouteId,
} from '../../../domain/shellState';
import { loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { SearchIcon, SettingsIcon } from '../icons/Icons';
import styles from './TopBar.module.css';

interface TopBarProps {
  activeRoute: RouteId;
  focusMode: boolean;
  activeSectionLabel?: string;
  onSearchButtonRef?: (el: HTMLButtonElement | null) => void;
}

export function TopBar({ activeRoute, focusMode, activeSectionLabel, onSearchButtonRef }: TopBarProps) {
  const paletteShortcut = shortcutsSignal.value.palette.replace(/\+(?!$)/g, ' ');
  const roomTitle = t(`rooms.${activeRoute}.title`);
  const sectionLabel =
    activeSectionLabel ??
    (activeRoute === 'settings'
      ? t(`settings.tab.${settingsSectionSignal.value}`)
      : activeRoute === 'kit'
        ? t('rail.kitSheet')
        : t('rail.overview'));

  const breadcrumb = t('topbar.breadcrumb', { room: roomTitle, section: sectionLabel });
  const isSettings = activeRoute === 'settings';
  const isDesktop = isTauriDesktop();
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const profileWrapRef = useRef<HTMLDivElement | null>(null);

  const gs = activeGameSettingsSignal.value;
  const curLang = langSignal.value;
  const confidenceOn = confidenceLensSignal.value;
  const allGamePresets = [...GAME_SETTINGS_PRESETS, ...savedGameProfilesSignal.value];

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (profileWrapRef.current && !profileWrapRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [profileMenuOpen]);

  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void checkDesktopUpdate().then((info) => {
        if (!cancelled && info?.available && info.latestVersion) {
          setUpdateVersion(info.latestVersion);
        }
      });
    }, 4000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isDesktop]);

  return (
    <header
      className={styles.topBar}
      data-tauri-drag-region={isDesktop ? '' : undefined}
      onDblClick={(event) => {
        if (!isDesktop) return;
        if ((event.target as HTMLElement | null)?.closest('button')) return;
        void desktopToggleMaximizeWindow();
      }}
    >
      {/* Left Zone: Brass Spade Emblem + Riverline + Current Location Breadcrumb */}
      <div className={styles.leftZone}>
        <button
          type="button"
          className={styles.brandBtn}
          onClick={() => navigateTo('home')}
          aria-current={activeRoute === 'home' ? 'page' : undefined}
        >
          <span className={styles.logoMark} aria-hidden="true">
            <svg viewBox="0 0 24 24" className={styles.logoSvg}>
              <path
                d="M12 2.4C9.2 6.1 4.6 9.6 4.6 13.7c0 2.5 1.9 4.3 4.2 4.3 1.3 0 2.4-.6 3.2-1.6.8 1 1.9 1.6 3.2 1.6 2.3 0 4.2-1.8 4.2-4.3 0-4.1-4.6-7.6-7.4-11.3z"
                fill="currentColor"
              />
              <path
                d="M12 15.8v5.4M9.2 21.2h5.6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M7.6 13.3c1.6-1.1 3-1.1 4.4 0 1.4 1.1 2.8 1.1 4.4 0"
                fill="none"
                stroke="var(--accent)"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <span className={styles.brandName}>{t('app.name')}</span>
        </button>

        <span className={styles.breadcrumbChip} title={breadcrumb}>
          {breadcrumb}
        </span>
      </div>

      {/* Center Zone: Wider, Dead-Center Search Pill */}
      <div className={styles.centerZone}>
        <button
          ref={onSearchButtonRef}
          type="button"
          className={styles.searchPill}
          onClick={openPalette}
          aria-label={t('topbar.searchLabel')}
        >
          <span className={styles.searchLeft}>
            <SearchIcon size={15} />
            <span className={styles.searchText}>{t('topbar.searchButton')}</span>
          </span>
          <PokerNotation className={styles.kbd}>{paletteShortcut}</PokerNotation>
        </button>
      </div>

      {/* Right Zone: Update (if available) · Focus · Settings · Account Circle · Window Controls */}
      <div className={styles.rightZone}>
        {updateVersion && (
          <button
            type="button"
            className={`${styles.pill} ${styles.pillUpdate}`}
            disabled={installingUpdate}
            onClick={() => {
              setInstallingUpdate(true);
              void installDesktopUpdate().catch(() => {
                setInstallingUpdate(false);
              });
            }}
            title={`Install Riverline v${updateVersion} and restart`}
          >
            <span>
              {installingUpdate
                ? loc('Updating...', 'Обновление...', 'מעדכן...')
                : `${loc('Update', 'Обновить', 'עדכן')} v${updateVersion}`}
            </span>
          </button>
        )}

        <button
          type="button"
          className={focusMode ? `${styles.pill} ${styles.pillActive}` : styles.pill}
          onClick={toggleFocusMode}
          aria-pressed={focusMode}
        >
          <span>{focusMode ? t('topbar.focusExit') : t('topbar.focusEnter')}</span>
        </button>

        <button
          type="button"
          className={isSettings ? `${styles.pill} ${styles.pillActive}` : styles.pill}
          onClick={() => navigateTo('settings')}
          aria-current={isSettings ? 'page' : undefined}
        >
          <SettingsIcon size={15} />
          <span>{t('topbar.settings')}</span>
        </button>

        <div className={styles.presetWrap} ref={profileWrapRef}>
          <button
            type="button"
            className={profileMenuOpen ? `${styles.avatarBtn} ${styles.avatarBtnActive}` : styles.avatarBtn}
            onClick={() => setProfileMenuOpen((prev) => !prev)}
            aria-expanded={profileMenuOpen}
            aria-label={loc('Profile & quick settings', 'Профиль и быстрые настройки', 'פרופיל והגדרות מהירות')}
            title={`${gs.tableSize}-max · ${gs.defaultStackBb}bb`}
          >
            <svg viewBox="0 0 20 20" className={styles.avatarSvg} aria-hidden="true">
              <circle cx="10" cy="7.2" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path
                d="M4.2 16.6c1.2-2.7 3.3-4.1 5.8-4.1s4.6 1.4 5.8 4.1"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>

          {profileMenuOpen && (
            <div
              className={styles.presetMenu}
              role="menu"
              aria-label={loc('Profile & game presets', 'Профиль и пресеты игры', 'פרופיל והגדרות משחק')}
            >
              <div className={styles.profileHead}>
                <span className={styles.profileTitle}>{loc('Study Profile', 'Профиль игрока', 'פרופיל שחקן')}</span>
                <span className={styles.profileMeta} dir="ltr">{`${gs.tableSize}-max · ${gs.defaultStackBb}bb`}</span>
              </div>

              <div className={styles.presetHeader}>{loc('Global Game Presets', 'Пресеты стола', 'הגדרות משחק גלובליות')}</div>
              {allGamePresets.map((preset) => {
                const isCur = preset.profileId === gs.profileId;
                return (
                  <button
                    key={preset.profileId}
                    type="button"
                    role="menuitem"
                    className={
                      isCur
                        ? `${styles.presetItem} ${styles.presetItemActive}`
                        : styles.presetItem
                    }
                    onClick={() => {
                      playTableSound('confirm');
                      applyGamePreset(preset.profileId);
                      setProfileMenuOpen(false);
                    }}
                  >
                    <span className={styles.presetName}>{preset.name}</span>
                    <span className={styles.presetMeta} dir="ltr">
                      {`${preset.tableSize}p · ${preset.defaultStackBb}bb`}
                    </span>
                  </button>
                );
              })}

              <div className={styles.presetFooter}>
                <input
                  type="text"
                  className={styles.presetInput}
                  value={newPresetName}
                  placeholder={loc('Save current as...', 'Сохранить как...', 'שמור נוכחי בשם...')}
                  onInput={(e) => setNewPresetName((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newPresetName.trim()) {
                      saveCustomGameProfile(newPresetName.trim());
                      setNewPresetName('');
                      setProfileMenuOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.presetManageBtn}
                  onClick={() => {
                    if (newPresetName.trim()) {
                      saveCustomGameProfile(newPresetName.trim());
                      setNewPresetName('');
                      setProfileMenuOpen(false);
                    } else {
                      settingsSectionSignal.value = 'game';
                      navigateTo('settings');
                      setProfileMenuOpen(false);
                    }
                  }}
                >
                  {newPresetName.trim()
                    ? loc('Save', 'Сохр.', 'שמור')
                    : loc('Edit', 'Изм.', 'ערוך')}
                </button>
              </div>

              <div className={styles.profileDivider} />

              <div className={styles.quickRow}>
                <span className={styles.quickLabel}>{loc('Language', 'Язык', 'שפה')}</span>
                <div className={styles.langPills}>
                  {(['en', 'ru', 'he'] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={curLang === code ? `${styles.miniChip} ${styles.miniChipActive}` : styles.miniChip}
                      onClick={() => updateAppearance({ lang: code })}
                    >
                      {code.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.quickRow}>
                <span className={styles.quickLabel}>{t('topbar.confidenceLens')}</span>
                <button
                  type="button"
                  className={confidenceOn ? `${styles.miniChip} ${styles.miniChipActive}` : styles.miniChip}
                  aria-pressed={confidenceOn}
                  onClick={() => updateAppearance({ confidenceLens: !confidenceOn })}
                >
                  {confidenceOn ? loc('On', 'Вкл', 'פעיל') : loc('Hover', 'Наведение', 'ריחוף')}
                </button>
              </div>
            </div>
          )}
        </div>

        {isDesktop && (
          <div className={styles.windowControls} role="group" aria-label="Window controls">
            <button
              type="button"
              className={styles.winBtn}
              aria-label="Minimize window"
              onClick={() => void desktopMinimizeWindow()}
            >
              &#x2013;
            </button>
            <button
              type="button"
              className={styles.winBtn}
              aria-label="Maximize or restore window"
              onClick={() => void desktopToggleMaximizeWindow()}
            >
              &#x25A1;
            </button>
            <button
              type="button"
              className={`${styles.winBtn} ${styles.winBtnClose}`}
              aria-label="Close window"
              onClick={() => void desktopCloseWindow()}
            >
              &#x00D7;
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
