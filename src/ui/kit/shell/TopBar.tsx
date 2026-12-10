import { useEffect, useState } from 'preact/hooks';
import { confidenceLensSignal, shortcutsSignal, updateAppearance } from '../../../domain/appearance';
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
import { t } from '../../../i18n';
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
            <span>{installingUpdate ? 'Updating...' : `Update v${updateVersion}`}</span>
          </button>
        )}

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
