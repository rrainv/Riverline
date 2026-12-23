import { useEffect, useRef, useState } from 'preact/hooks';
import {
  appearanceSignal,
  confidenceLensSignal,
  langSignal,
  shortcutsSignal,
  updateAppearance,
} from '../../../domain/appearance';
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
import { getStudyStorageHealth } from '../../../domain/storage';
import {
  openBeginnerWalkthrough,
  openWelcomeSetup,
} from '../../../domain/onboarding/onboardingPrefs';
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
  const roomTitle =
    activeRoute === 'hand' || activeRoute === 'kit'
      ? t(`rooms.${activeRoute}.title`)
      : t(`rooms.${activeRoute}.nav`);
  const sectionLabel =
    activeSectionLabel ??
    (activeRoute === 'settings'
      ? t(`settings.tab.${settingsSectionSignal.value}`)
      : activeRoute === 'kit'
        ? t('rail.kitSheet')
        : t('rail.overview'));

  const normRoom = roomTitle.trim().toLowerCase();
  const normSection = sectionLabel.trim().toLowerCase();
  const sectionWords = normSection.split(/\s+/).filter(Boolean);
  const isRedundantSection =
    normSection.length === 0 ||
    normSection === normRoom ||
    normRoom.includes(normSection) ||
    (sectionWords.length > 0 && sectionWords.every((w) => normRoom.includes(w)));
  const breadcrumb = isRedundantSection
    ? roomTitle
    : t('topbar.breadcrumb', { room: roomTitle, section: sectionLabel });
  const isSettings = activeRoute === 'settings';
  const isDesktop = isTauriDesktop();

  // The window and tab title follow the room, so history and the taskbar read clearly.
  useEffect(() => {
    if (typeof document !== 'undefined') document.title = `${breadcrumb} · Riverline`;
  }, [breadcrumb]);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState(() => appearanceSignal.value.playerName);
  const accountWrapRef = useRef<HTMLDivElement | null>(null);

  const prefs = appearanceSignal.value;
  const curLang = langSignal.value;
  const confidenceOn = confidenceLensSignal.value;
  const storageHealth = getStudyStorageHealth();
  const displayName = prefs.playerName.trim();
  const initials = displayName ? displayName.slice(0, 1).toUpperCase() : null;

  useEffect(() => {
    setNameDraft(prefs.playerName);
  }, [prefs.playerName]);

  useEffect(() => {
    if (!accountOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (accountWrapRef.current && !accountWrapRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, [accountOpen]);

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

  const commitName = () => {
    const trimmed = nameDraft.trim();
    if (trimmed !== prefs.playerName) {
      updateAppearance({ playerName: trimmed });
    }
  };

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
          data-tour="search"
          onClick={() => openPalette()}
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
            title={loc(`Install Riverline ${updateVersion} and restart`, `Установить Riverline ${updateVersion} и перезапустить`, `התקן את Riverline ${updateVersion} והפעל מחדש`)}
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
          className={styles.pill}
          data-tour="help"
          onClick={() => openPalette(t('tour.paletteQuery'))}
          aria-label={t('topbar.helpLabel')}
        >
          <span>{t('topbar.help')}</span>
        </button>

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

        <div className={styles.accountWrap} ref={accountWrapRef}>
          <button
            type="button"
            className={accountOpen ? `${styles.avatarBtn} ${styles.avatarBtnActive}` : styles.avatarBtn}
            onClick={() => setAccountOpen((prev) => !prev)}
            data-tour="account"
            aria-expanded={accountOpen}
            aria-label={loc('Account & sync', 'Аккаунт и синхронизация', 'חשבון וסנכרון')}
            title={displayName || loc('Local Account', 'Локальный аккаунт', 'חשבון מקומי')}
          >
            {initials ? (
              <span className={styles.avatarInitial}>{initials}</span>
            ) : (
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
            )}
          </button>

          {accountOpen && (
            <div
              className={styles.accountMenu}
              role="menu"
              aria-label={loc('Account menu', 'Меню аккаунта', 'תפריט חשבון')}
            >
              <div className={styles.accountHead}>
                <div className={styles.accountBadge} aria-hidden="true">
                  {initials ?? 'R'}
                </div>
                <div className={styles.accountIdentity}>
                  <span className={styles.accountName}>
                    {displayName || loc('Local Study Account', 'Локальный аккаунт', 'חשבון מקומי')}
                  </span>
                  <span className={styles.accountStatus}>
                    <span
                      className={
                        storageHealth === 'degraded' ? styles.statusDotWarn : styles.statusDotOk
                      }
                      aria-hidden="true"
                    />
                    {storageHealth === 'degraded'
                      ? loc('Storage degraded', 'Сбой хранилища', 'אחסון מוגבל')
                      : isDesktop
                        ? loc('Local DB · Desktop Sync', 'Локальная БД · Синхронизация', 'מסד מקומי · סנכרון')
                        : loc('Local IndexedDB · Connected', 'Локальная БД · Подключена', 'מסד נתונים מקומי · מחובר')}
                  </span>
                </div>
              </div>

              <div className={styles.accountField}>
                <label className={styles.accountFieldLabel} htmlFor="topbar-account-name">
                  {loc('Display name', 'Имя игрока', 'שם תצוגה')}
                </label>
                <div className={styles.accountNameRow}>
                  <input
                    id="topbar-account-name"
                    type="text"
                    className={styles.accountInput}
                    value={nameDraft}
                    placeholder={loc('Your name...', 'Ваше имя...', 'השם שלך...')}
                    onInput={(e) => setNameDraft((e.target as HTMLInputElement).value)}
                    onBlur={commitName}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitName();
                        setAccountOpen(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className={styles.accountSaveBtn}
                    onClick={() => {
                      commitName();
                    }}
                  >
                    {loc('Save', 'Сохр.', 'שמור')}
                  </button>
                </div>
              </div>

              <div className={styles.accountDivider} />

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

              <div className={styles.accountDivider} />

              <button
                type="button"
                role="menuitem"
                className={styles.accountActionRow}
                onClick={() => {
                  setAccountOpen(false);
                  openBeginnerWalkthrough();
                }}
              >
                <span>{loc('Beginner walkthrough', 'Обучающий тур', 'סיור מודרך למתחילים')}</span>
                <span className={styles.accountArrow} aria-hidden="true">›</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.accountActionRow}
                onClick={() => {
                  setAccountOpen(false);
                  openWelcomeSetup();
                }}
              >
                <span>{loc('Reopen welcome setup', 'Открыть экран приветствия', 'פתח שוב את מסך הפתיחה')}</span>
                <span className={styles.accountArrow} aria-hidden="true">›</span>
              </button>

              <div className={styles.accountDivider} />

              <button
                type="button"
                role="menuitem"
                className={styles.accountActionRow}
                onClick={() => {
                  settingsSectionSignal.value = 'data';
                  navigateTo('settings');
                  setAccountOpen(false);
                }}
              >
                <span>{loc('Database, Backup & Sync', 'База данных, бэкап и синхронизация', 'מסד נתונים, גיבוי וסנכרון')}</span>
                <span className={styles.accountArrow} aria-hidden="true">›</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.accountActionRow}
                onClick={() => {
                  settingsSectionSignal.value = 'game';
                  navigateTo('settings');
                  setAccountOpen(false);
                }}
              >
                <span>{loc('Game Rules & Saved Ranges', 'Правила стола и диапазоны', 'חוקי משחק וטווחים שמורים')}</span>
                <span className={styles.accountArrow} aria-hidden="true">›</span>
              </button>
            </div>
          )}
        </div>

        {isDesktop && (
          <div className={styles.windowControls} role="group" aria-label={loc('Window', 'Окно', 'חלון')}>
            <button
              type="button"
              className={styles.winBtn}
              aria-label={loc('Minimize', 'Свернуть', 'מזער')}
              onClick={() => void desktopMinimizeWindow()}
            >
              &#x2013;
            </button>
            <button
              type="button"
              className={styles.winBtn}
              aria-label={loc('Maximize or restore', 'Развернуть или восстановить', 'הגדל או שחזר')}
              onClick={() => void desktopToggleMaximizeWindow()}
            >
              &#x25A1;
            </button>
            <button
              type="button"
              className={`${styles.winBtn} ${styles.winBtnClose}`}
              aria-label={loc('Close', 'Закрыть', 'סגור')}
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
