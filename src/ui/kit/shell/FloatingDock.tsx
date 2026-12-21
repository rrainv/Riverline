import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isUnvisited } from '../../../domain/onboarding/discovery';
import { NewDot } from '../new-dot/NewDot';
import {
  DOCK_ROOM_IDS,
  getDockRoomId,
  navigateTo,
  toggleFocusMode,
  type RoomId,
  type RouteId,
} from '../../../domain/shellState';
import { langSignal } from '../../../domain/appearance';
import { t } from '../../../i18n';
import { RouteIcon } from '../icons/Icons';
import styles from './FloatingDock.module.css';

interface FloatingDockProps {
  activeRoute: RouteId;
  focusMode: boolean;
}

export function FloatingDock({ activeRoute, focusMode }: FloatingDockProps) {
  const activeDockRoom = getDockRoomId(activeRoute);
  const itemRefs = useRef<Partial<Record<RoomId, HTMLButtonElement | null>>>({});
  const [focusRevealed, setFocusRevealed] = useState(false);
  const [indicator, setIndicator] = useState<{ x: number; visible: boolean }>({
    x: 0,
    visible: false,
  });

  useEffect(() => {
    if (!focusMode) {
      setFocusRevealed(false);
    }
  }, [focusMode]);

  const dockVisible = !focusMode || focusRevealed;

  const measureIndicator = () => {
    if (!activeDockRoom) {
      setIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const btn = itemRefs.current[activeDockRoom];
    if (!btn) return;
    const center = btn.offsetLeft + btn.offsetWidth / 2;
    setIndicator({ x: center, visible: true });
  };

  const lang = langSignal.value;
  useLayoutEffect(measureIndicator, [activeDockRoom, lang, focusMode, focusRevealed]);
  useEffect(() => {
    window.addEventListener('resize', measureIndicator);
    return () => window.removeEventListener('resize', measureIndicator);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- listener re-bound whenever the measured inputs change
  }, [activeDockRoom, lang, focusMode, focusRevealed]);

  return (
    <>
      {focusMode && !focusRevealed && (
        <div
          className={styles.revealZone}
          onPointerEnter={() => setFocusRevealed(true)}
          aria-hidden="true"
        >
          <span className={styles.revealHandle} />
        </div>
      )}

      <div
        data-floating-dock="true"
        className={
          focusMode && focusRevealed
            ? `${styles.dockHost} ${styles.dockHostRevealed}`
            : styles.dockHost
        }
        onPointerEnter={focusMode ? () => setFocusRevealed(true) : undefined}
        onPointerLeave={focusMode ? () => setFocusRevealed(false) : undefined}
        onFocus={focusMode ? () => setFocusRevealed(true) : undefined}
        onBlur={
          focusMode
            ? (e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setFocusRevealed(false);
                }
              }
            : undefined
        }
      >
        <button
          type="button"
          className={
            focusMode && focusRevealed
              ? styles.restorePill
              : `${styles.restorePill} ${styles.restorePillHidden}`
          }
          onClick={() => {
            setFocusRevealed(false);
            toggleFocusMode();
          }}
          aria-hidden={!(focusMode && focusRevealed) || undefined}
          tabIndex={focusMode && focusRevealed ? undefined : -1}
        >
          {t('topbar.focusExit')}
        </button>

        <nav
          className={dockVisible ? styles.dock : `${styles.dock} ${styles.dockHidden}`}
          aria-label={t('dock.ariaLabel')}
          data-tour="dock"
          aria-hidden={!dockVisible || undefined}
        >
          <span
            className={
              indicator.visible
                ? `${styles.dockIndicator} ${styles.dockIndicatorVisible}`
                : styles.dockIndicator
            }
            style={{ transform: `translateX(${indicator.x}px) translateX(-50%)` }}
            aria-hidden="true"
          />
          {DOCK_ROOM_IDS.map((roomId) => {
            const isActive = activeDockRoom === roomId;
            return (
              <button
                key={roomId}
                ref={(el) => {
                  itemRefs.current[roomId] = el;
                }}
                type="button"
                className={isActive ? `${styles.navItem} ${styles.navItemActive}` : styles.navItem}
                onClick={() => navigateTo(roomId)}
                aria-current={isActive ? 'page' : undefined}
                tabIndex={dockVisible ? undefined : -1}
              >
                <RouteIcon route={roomId} size={22} />
                <span>{t(`rooms.${roomId}.nav`)}</span>
                {!isActive && isUnvisited(roomId) && <NewDot />}
              </button>
            );
          })}
        </nav>
      </div>
    </>
  );
}
