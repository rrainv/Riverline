import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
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
  const [indicator, setIndicator] = useState<{ x: number; visible: boolean }>({
    x: 0,
    visible: false,
  });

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
  useLayoutEffect(measureIndicator, [activeDockRoom, lang]);
  useEffect(() => {
    window.addEventListener('resize', measureIndicator);
    return () => window.removeEventListener('resize', measureIndicator);
  }, [activeDockRoom, lang]);

  return (
    <>
      <nav
        className={focusMode ? `${styles.dock} ${styles.dockHidden}` : styles.dock}
        aria-label={t('dock.ariaLabel')}
        aria-hidden={focusMode || undefined}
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
              tabIndex={focusMode ? -1 : undefined}
            >
              <RouteIcon route={roomId} size={22} />
              <span>{t(`rooms.${roomId}.nav`)}</span>
            </button>
          );
        })}
      </nav>

      <button
        type="button"
        className={
          focusMode
            ? styles.restorePill
            : `${styles.restorePill} ${styles.restorePillHidden}`
        }
        onClick={toggleFocusMode}
        aria-hidden={!focusMode || undefined}
        tabIndex={focusMode ? undefined : -1}
      >
        {t('topbar.focusExit')}
      </button>
    </>
  );
}
