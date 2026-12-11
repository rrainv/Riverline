import { useEffect, useRef, useState } from 'preact/hooks';
import { confidenceLensSignal, shortcutsSignal, updateAppearance } from '../../../domain/appearance';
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
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const presetWrapRef = useRef<HTMLDivElement | null>(null);

  const gs = activeGameSettingsSignal.value;
  const allGamePresets = [...GAME_SETTINGS_PRESETS, ...savedGameProfilesSignal.value];

  useEffect(() => {
    if (!presetMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (presetWrapRef.current && !presetWrapRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [presetMenuOpen]);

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
      <button
        type="button"
        className={styles.brandBtn}
        onClick={() => navigateTo('home')}
        aria-current={activeRoute === 'home' ? 'page' : undefined}
      >
        <span className={styles.logoMark} aria-hidden="true">
          R
        </span>
        <span className={styles.brandName}>{t('app.name')}</span>
      </button>

      <div className={styles.controls}>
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

        <div className={styles.presetWrap} ref={presetWrapRef}>
          <button
            type="button"
            className={presetMenuOpen ? `${styles.pill} ${styles.pillActive}` : styles.pill}
            onClick={() => setPresetMenuOpen((prev) => !prev)}
            aria-expanded={presetMenuOpen}
            title="Switch global game preset across all rooms"
          >
            <span dir="ltr">{`${gs.tableSize}-max · ${gs.defaultStackBb}bb`}</span>
          </button>
          {presetMenuOpen && (
            <div className={styles.presetMenu} role="menu" aria-label={loc('Game presets', 'Пресеты игры', 'הגדרות משחק')}>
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
                      setPresetMenuOpen(false);
                    }}
                  >
                    <span className={styles.presetName}>{preset.name}</span>
                    <span className={styles.presetMeta}>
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
                  placeholder="Save current as..."
                  onInput={(e) => setNewPresetName((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newPresetName.trim()) {
                      saveCustomGameProfile(newPresetName.trim());
                      setNewPresetName('');
                      setPresetMenuOpen(false);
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
                      setPresetMenuOpen(false);
                    } else {
                      settingsSectionSignal.value = 'game';
                      navigateTo('settings');
                      setPresetMenuOpen(false);
                    }
                  }}
                >
                  {newPresetName.trim() ? 'Save' : 'Edit'}
                </button>
              </div>
            </div>
          )}
        </div>

        <span className={styles.breadcrumbChip} title={breadcrumb}>
          {breadcrumb}
        </span>

        <button
          ref={onSearchButtonRef}
          type="button"
          className={styles.pill}
          onClick={openPalette}
          aria-label={t('topbar.searchLabel')}
        >
          <SearchIcon size={15} />
          <span>{t('topbar.searchButton')}</span>
          <PokerNotation className={styles.kbd}>{paletteShortcut}</PokerNotation>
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

        <button
          type="button"
          className={
            confidenceLensSignal.value ? `${styles.pill} ${styles.pillActive}` : styles.pill
          }
          onClick={() => updateAppearance({ confidenceLens: !confidenceLensSignal.value })}
          aria-pressed={confidenceLensSignal.value}
          title={t('topbar.confidenceLensHint')}
        >
          <span>{t('topbar.confidenceLens')}</span>
        </button>

        <button
          type="button"
          className={focusMode ? `${styles.pill} ${styles.pillActive}` : styles.pill}
          onClick={toggleFocusMode}
          aria-pressed={focusMode}
        >
          <span>{focusMode ? t('topbar.focusExit') : t('topbar.focusEnter')}</span>
        </button>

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
