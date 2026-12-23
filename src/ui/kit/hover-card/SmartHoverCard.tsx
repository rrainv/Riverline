import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { loc } from '../../../i18n';
import { cx } from '../state';
import { Portal } from '../overlay/Portal';
import type { BoardTextureTagId } from '../../../domain/equity/boardTexture';
import { BOARD_TEXTURE_GLOSSARY, POKER_GLOSSARY, type PokerTermId } from './pokerGlossary';
import styles from './SmartHoverCard.module.css';

export interface SmartHoverTab {
  readonly id: string;
  readonly label: string;
  readonly content: ComponentChildren;
}

export interface SmartHoverCardProps {
  readonly trigger: ComponentChildren;
  readonly title: string;
  readonly tabs: readonly SmartHoverTab[];
  readonly align?: 'start' | 'end';
}

/**
 * Multi-tab inline hover & click-to-pin glass popover.
 * Hover-intent delay prevents accidental flicker; hovering the popout keeps it open
 * so users can switch tabs (Meaning / Math & Confidence / At the Table) effortlessly.
 */
export function SmartHoverCard({ trigger, title, tabs, align = 'start' }: SmartHoverCardProps) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [activeTabId, setActiveTabId] = useState<string>(tabs[0]?.id ?? '');
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const isOpen = hovered || pinned;

  useLayoutEffect(() => {
    if (!isOpen || !wrapRef.current || typeof window === 'undefined') {
      setPos(null);
      return;
    }
    const computePos = () => {
      const anchor = wrapRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const popW = popRef.current?.offsetWidth || Math.min(320, window.innerWidth * 0.86);
      const popH = popRef.current?.offsetHeight || 168;
      const margin = 12;
      const dockClearance = 88;
      const gap = 10;

      let left = align === 'end' ? rect.right - popW : rect.left;
      left = Math.max(margin, Math.min(left, window.innerWidth - popW - margin));

      let top = rect.bottom + gap;
      if (top + popH > window.innerHeight - dockClearance && rect.top - gap - popH >= margin) {
        top = rect.top - gap - popH;
      } else {
        top = Math.max(margin, Math.min(top, window.innerHeight - popH - margin));
      }
      setPos({ left, top });
    };
    computePos();
    window.addEventListener('resize', computePos);
    window.addEventListener('scroll', computePos, true);
    return () => {
      window.removeEventListener('resize', computePos);
      window.removeEventListener('scroll', computePos, true);
    };
  }, [isOpen, align, activeTabId]);

  useEffect(() => {
    if (!pinned) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        (!popRef.current || !popRef.current.contains(target))
      ) {
        setPinned(false);
        setHovered(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHovered(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [pinned]);

  useEffect(() => {
    return () => {
      if (openTimerRef.current) window.clearTimeout(openTimerRef.current);
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const handleEnter = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!hovered && !openTimerRef.current) {
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        setHovered(true);
      }, 120);
    }
  };

  const handleLeave = () => {
    if (openTimerRef.current) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    closeTimerRef.current = window.setTimeout(() => setHovered(false), 180);
  };

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  return (
    <span
      ref={wrapRef}
      className={styles.anchor}
      // Moving, not entering: a layout change under a resting mouse also counts as entering.
      onMouseMove={handleEnter}
      onMouseLeave={handleLeave}
    >
      <span
        className={styles.trigger}
        data-inline-term=""
        tabIndex={0}
        role="button"
        aria-expanded={isOpen}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((p) => !p);
        }}
        onFocus={() => setHovered(true)}
        onBlur={() => {
          if (!pinned) setHovered(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setPinned((p) => !p);
          } else if (e.key === 'Escape') {
            setPinned(false);
            setHovered(false);
          }
        }}
      >
        {trigger}
      </span>

      {isOpen && activeTab && (
        <Portal>
        <div
          ref={popRef}
          className={styles.popover}
          style={pos ? { left: `${pos.left}px`, top: `${pos.top}px` } : { visibility: 'hidden' }}
          role="dialog"
          aria-label={title}
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={styles.header}>
            <span className={styles.title}>{title}</span>
            <span className={styles.pinHint}>
              {pinned
                ? loc('Pinned · Esc', 'Закреплено', 'נעוץ · Esc')
                : loc('Click to pin', 'Клик: закрепить', 'לחץ לנעיצה')}
            </span>
          </div>
          {tabs.length > 1 && (
            <div className={styles.tabBar} role="tablist">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={tab.id === activeTab.id}
                  className={cx(styles.tabBtn, tab.id === activeTab.id && styles.tabBtnActive)}
                  onClick={() => setActiveTabId(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
          <p className={styles.body}>{activeTab.content}</p>
        </div>
        </Portal>
      )}
    </span>
  );
}

/** Convenience inline wrapper for any glossary poker term. */
export function PokerTerm({
  term,
  children,
  align = 'start',
}: {
  readonly term: PokerTermId;
  readonly children: ComponentChildren;
  readonly align?: 'start' | 'end';
}) {
  const entry = POKER_GLOSSARY[term];
  return (
    <SmartHoverCard
      trigger={children}
      title={entry.title()}
      align={align}
      tabs={entry.tabs.map((tb) => ({
        id: tb.id,
        label: tb.label(),
        content: tb.body(),
      }))}
    />
  );
}

/** Convenience inline wrapper for any board texture tag chip. */
export function BoardTextureTerm({
  tag,
  children,
  align = 'start',
}: {
  readonly tag: BoardTextureTagId;
  readonly children: ComponentChildren;
  readonly align?: 'start' | 'end';
}) {
  const entry = BOARD_TEXTURE_GLOSSARY[tag];
  return (
    <SmartHoverCard
      trigger={children}
      title={entry.title()}
      align={align}
      tabs={entry.tabs.map((tb) => ({
        id: tb.id,
        label: tb.label(),
        content: tb.body(),
      }))}
    />
  );
}
