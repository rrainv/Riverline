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
  settingsSectionSignal,
  type SettingsSectionId,
} from '../../domain/shellState';
import type { StudyRepository } from '../../domain/storage';
import pkg from '../../../package.json';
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

const SECTION_KEYWORDS: Readonly<Record<SettingsSectionId, readonly string[]>> = {
  appearance: [
    'theme',
    'accent',
    'color',
    'colour',
    'custom',
    'card',
    'deck',
    'felt',
    'font',
    'typography',
    'corner',
    'radius',
    'weight',
    'тема',
    'акцент',
    'цвет',
    'карты',
    'колода',
    'шрифт',
    'ערכת נושא',
    'צבע',
    'קלפים',
    'גופן',
  ],
  game: [
    'rules',
    'table',
    'stack',
    'rake',
    'ante',
    'pool',
    'preset',
    'profile',
    'range',
    'currency',
    'bb',
    'правила',
    'стек',
    'рейк',
    'анте',
    'диапазон',
    'חוקים',
    'רייק',
    'אנטה',
    'טווח',
  ],
  motion: [
    'pace',
    'reduced',
    'animation',
    'minimal',
    'sound',
    'audio',
    'typing',
    'speed',
    'темп',
    'анимация',
    'звук',
    'скорость',
    'תנועה',
    'צליל',
    'מהירות',
  ],
  teacher: [
    'lamp',
    'voice',
    'blunt',
    'gentle',
    'depth',
    'verdict',
    'profile',
    'name',
    'goal',
    'coach',
    'учитель',
    'лампа',
    'голос',
    'профиль',
    'מורה',
    'מנורה',
    'ламп',
    'לאמפ',
    'קול',
    'פרופיל',
  ],
  language: [
    'locale',
    'english',
    'russian',
    'hebrew',
    'rtl',
    'translation',
    'язык',
    'русский',
    'שפה',
    'עברית',
  ],
  shortcuts: [
    'keyboard',
    'hotkey',
    'keybind',
    'rebind',
    'fold',
    'call',
    'raise',
    'all-in',
    'palette',
    'клавиши',
    'горячие',
    'קיצורי מקלדת',
  ],
  data: [
    'backup',
    'export',
    'import',
    'json',
    'storage',
    'persist',
    'wipe',
    'delete',
    'erase',
    'sync',
    'onnx',
    'данные',
    'бэкап',
    'экспорт',
    'импорт',
    'נתונים',
    'גיבוי',
    'ייצוא',
  ],
  about: [
    'legal',
    'licence',
    'license',
    'rta',
    'policy',
    'notice',
    'version',
    'о программе',
    'лицензии',
    'אודות',
    'רישיונות',
  ],
};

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
  const roomRef = useRef<HTMLElement | null>(null);
  const didMountRef = useRef(false);
  const tabRefs = useRef(new Map<SettingsSectionId, HTMLButtonElement>());
  const isDesktop = isTauriDesktop();
  const [filterQuery, setFilterQuery] = useState('');
  const [caps, setCaps] = useState<NativeCapabilities | null>(null);
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdateInfo | null>(null);
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'installing' | 'uptodate' | 'error'>('idle');

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    if (
      typeof window !== 'undefined' &&
      typeof window.scrollTo === 'function' &&
      !(typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
    ) {
      window.scrollTo({ top: 0 });
    }
    let node: HTMLElement | null = roomRef.current?.parentElement ?? null;
    while (node) {
      if (node.scrollTop > 0) {
        node.scrollTop = 0;
      }
      node = node.parentElement;
    }
    if (typeof document !== 'undefined') {
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  }, [currentSection]);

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

  const normalizedQuery = filterQuery.trim().toLowerCase();
  const matchesFilter = (sectionId: SettingsSectionId): boolean => {
    if (!normalizedQuery) return true;
    const title = t(`settings.tab.${sectionId}`).toLowerCase();
    if (title.includes(normalizedQuery) || sectionId.includes(normalizedQuery)) {
      return true;
    }
    return SECTION_KEYWORDS[sectionId].some((kw) => kw.includes(normalizedQuery));
  };

  const visibleWorkspace = WORKSPACE_SECTIONS.filter(matchesFilter);
  const visibleSystem = SYSTEM_SECTIONS.filter(matchesFilter);
  const visibleSections: readonly SettingsSectionId[] = [...visibleWorkspace, ...visibleSystem];

  const handleTabKeyDown = (event: KeyboardEvent, index: number) => {
    if (visibleSections.length === 0) return;
    const isRtl =
      typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + (isRtl && event.key === 'ArrowRight' ? -1 : 1) + visibleSections.length) % visibleSections.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index + (isRtl && event.key === 'ArrowLeft' ? 1 : -1) + visibleSections.length) % visibleSections.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = visibleSections.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = visibleSections[nextIndex]!;
    selectSection(target);
    tabRefs.current.get(target)?.focus();
  };

  const renderSidebarButton = (sectionId: SettingsSectionId) => {
    const index = visibleSections.indexOf(sectionId);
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

  const filterPlaceholder = loc('Filter settings...', 'Фильтр настроек...', 'סינון הגדרות...');

  return (
    <section ref={roomRef} className={styles.room} aria-labelledby="settings-heading">
      <div className={styles.studioLayout}>
        <aside className={styles.sidebar}>
          <div className={styles.sidebarHeader}>
            <div className={styles.eyebrow}>{t('rooms.settings.title')}</div>
            <h1 id="settings-heading" className={styles.sidebarTitle}>
              {t(`settings.tab.${currentSection}`)}
            </h1>
          </div>

          <div className={styles.sidebarSearchWrap}>
            <svg viewBox="0 0 16 16" className={styles.sidebarSearchIcon} aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="M10.4 10.4L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              value={filterQuery}
              placeholder={filterPlaceholder}
              aria-label={filterPlaceholder}
              className={styles.sidebarSearchInput}
              onInput={(e) => setFilterQuery(e.currentTarget.value)}
            />
            {filterQuery.length > 0 && (
              <button
                type="button"
                className={styles.sidebarSearchClear}
                aria-label={loc('Clear filter', 'Очистить фильтр', 'נקה סינון')}
                onClick={() => setFilterQuery('')}
              >
                ×
              </button>
            )}
          </div>

          <div
            className={styles.sidebarNav}
            role="tablist"
            aria-orientation="vertical"
            aria-label={t('rooms.settings.title')}
          >
            {visibleWorkspace.length > 0 && (
              <>
                <div className={styles.navGroupLabel}>{loc('Workspace', 'Пространство', 'סביבת עבודה')}</div>
                {visibleWorkspace.map(renderSidebarButton)}
              </>
            )}

            {visibleSystem.length > 0 && (
              <>
                <div className={styles.navGroupLabel}>{loc('System', 'Система', 'מערכת')}</div>
                {visibleSystem.map(renderSidebarButton)}
              </>
            )}

            {visibleSections.length === 0 && (
              <div className={styles.sidebarEmpty}>
                <p className={styles.hint}>
                  {loc('No matching settings', 'Нет подходящих разделов', 'לא נמצאו הגדרות מתאימות')}
                </p>
                <Button variant="secondary" onClick={() => setFilterQuery('')}>
                  {loc('Clear filter', 'Сбросить фильтр', 'נקה סינון')}
                </Button>
              </div>
            )}
          </div>

          <div className={styles.desktopCard}>
            <div className={styles.desktopCardHeader}>
              <span className={styles.sectionLabel}>
                {isDesktop
                  ? loc('Riverline Desktop', 'Riverline Desktop', 'Riverline שולחן עבודה')
                  : loc('Riverline Web', 'Riverline Web', 'Riverline ווב')}
              </span>
              <span className={styles.versionBadge} dir="ltr">
                {`v${caps?.appVersion ?? pkg.version}`}
              </span>
            </div>
            <p className={styles.desktopMeta}>
              {isDesktop && caps
                ? `${loc(`Solver on ${caps.cpuThreads} threads`, `Солвер: потоков ${caps.cpuThreads}`, `סולבר: ${caps.cpuThreads} תהליכונים`)}${caps.loadedOnnxModel ? ` · ${loc('flop network ready', 'сеть для флопа готова', 'רשת הפלופ מוכנה')}` : ''}`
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
