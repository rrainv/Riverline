import type { ComponentChildren } from 'preact';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { appearanceSignal } from '../../../domain/appearance';
import {
  ALL_ROUTE_IDS,
  closePalette,
  navigateTo,
  ROUTE_PATHS,
  type RouteId,
} from '../../../domain/shellState';
import { CATALOGUES, loc, t } from '../../../i18n';
import { parseSpotFromText, type ParsedSpotIntent } from '../../../engine-api';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { RouteIcon, SearchIcon } from '../icons/Icons';
import shimmer from '../shimmer/shimmer.module.css';
import { cx } from '../state';
import { trapFocusKeyDown, useEscapeLayer, useModalFocus } from './Overlay';
import { Portal } from './Portal';
import styles from './CommandPalette.module.css';

export type CommandPaletteGroup =
  | 'recent'
  | 'spot'
  | 'rooms'
  | 'hands'
  | 'matchups'
  | 'concepts'
  | 'nights'
  | 'guides';

export interface CommandPaletteItem {
  readonly id: string;
  readonly group: CommandPaletteGroup;
  readonly label: string;
  readonly hint?: string;
  readonly searchIndex: string;
  readonly iconRoute?: RouteId;
  readonly onSelect: () => void;
}

const GROUP_ORDER: readonly CommandPaletteGroup[] = [
  'spot',
  'recent',
  'rooms',
  'hands',
  'matchups',
  'concepts',
  'nights',
  'guides',
];

function renderHighlightedLabel(label: string, rawQuery: string): ComponentChildren {
  const q = rawQuery.trim();
  if (!q) return label;
  const lowerLabel = label.toLowerCase();
  const lowerQ = q.toLowerCase();
  const idx = lowerLabel.indexOf(lowerQ);
  if (idx === -1) return label;
  const parts: ComponentChildren[] = [];
  let cursor = 0;
  let pos = idx;
  while (pos !== -1) {
    if (pos > cursor) {
      parts.push(label.slice(cursor, pos));
    }
    parts.push(
      <mark key={pos} className={styles.matchMark}>
        {label.slice(pos, pos + q.length)}
      </mark>,
    );
    cursor = pos + q.length;
    pos = lowerLabel.indexOf(lowerQ, cursor);
  }
  if (cursor < label.length) {
    parts.push(label.slice(cursor));
  }
  return parts;
}

export interface CommandPaletteProps {
  open: boolean;
  activeRoute: RouteId;
  returnFocusTo?: HTMLElement | null;
  loading?: boolean;
  inlinePreview?: boolean;
  initialQuery?: string;
  extraItems?: readonly CommandPaletteItem[];
  onSelectSpotIntent?: (intent: ParsedSpotIntent) => void;
}

export function CommandPalette({
  open,
  activeRoute,
  returnFocusTo,
  loading = false,
  inlinePreview = false,
  initialQuery = '',
  extraItems,
  onSelectSpotIntent,
}: CommandPaletteProps) {
  const [query, setQuery] = useState(initialQuery);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recentIds, setRecentIds] = useState<readonly string[]>([]);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);
  const prevInitialQueryRef = useRef(initialQuery);
  const listId = useId();
  const lang = appearanceSignal.value.lang;

  const showDevKit =
    activeRoute === 'kit' ||
    (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('kit'));

  const baseItems: readonly CommandPaletteItem[] = useMemo(
    () =>
      ALL_ROUTE_IDS.filter((id) => id !== 'kit' || showDevKit).map((id) => ({
        id,
        group: 'rooms' as const,
        label:
          id === 'hand' || id === 'kit'
            ? t(`rooms.${id}.title`, undefined, lang)
            : t(`rooms.${id}.nav`, undefined, lang),
        iconRoute: id,
        onSelect: () => navigateTo(id),
        searchIndex: [
          id,
          ROUTE_PATHS[id],
          CATALOGUES.en?.[`rooms.${id}.nav`],
          CATALOGUES.ru?.[`rooms.${id}.nav`],
          CATALOGUES.he?.[`rooms.${id}.nav`],
          CATALOGUES.en?.[`rooms.${id}.title`],
          CATALOGUES.ru?.[`rooms.${id}.title`],
          CATALOGUES.he?.[`rooms.${id}.title`],
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      })),
    [lang, showDevKit],
  );

  const items = useMemo(
    () => (extraItems && extraItems.length > 0 ? [...baseItems, ...extraItems] : baseItems),
    [baseItems, extraItems],
  );

  const { sections, filtered } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? items.filter((item) => item.searchIndex.toLowerCase().includes(q))
      : items;

    const spotIntent = q ? parseSpotFromText(query) : null;
    const spotItems: CommandPaletteItem[] = [];
    if (spotIntent) {
      const dispatchIntent = () => {
        if (onSelectSpotIntent) {
          onSelectSpotIntent(spotIntent);
        } else {
          navigateTo(spotIntent.kind === 'equity_matchup' ? 'equity' : 'strategy');
        }
      };
      if (spotIntent.kind === 'solver_spot') {
        spotItems.push({
          id: `spot-intent-solver-${spotIntent.board.join('')}`,
          group: 'spot',
          label: loc(
            `Open DCFR Solver: ${spotIntent.board.join(' ')}${spotIntent.stackBb ? ` · ${spotIntent.stackBb} bb` : ''}`,
            `Открыть DCFR солвер: ${spotIntent.board.join(' ')}${spotIntent.stackBb ? ` · ${spotIntent.stackBb} bb` : ''}`,
            `פתח סולבר DCFR: ${spotIntent.board.join(' ')}${spotIntent.stackBb ? ` · ${spotIntent.stackBb} bb` : ''}`,
            lang,
          ),
          hint: [spotIntent.ipPos, spotIntent.oopPos].filter(Boolean).join(' vs ') || undefined,
          searchIndex: q,
          iconRoute: 'strategy',
          onSelect: dispatchIntent,
        });
      } else if (spotIntent.kind === 'pushfold_spot') {
        spotItems.push({
          id: `spot-intent-pf-${spotIntent.stackBb}`,
          group: 'spot',
          label: loc(
            `Open Push / Fold & ICM (${spotIntent.stackBb} bb${spotIntent.position ? ` ${spotIntent.position}` : ''})`,
            `Открыть Пуш/Фолд и ICM (${spotIntent.stackBb} bb${spotIntent.position ? ` ${spotIntent.position}` : ''})`,
            `פתח פוש/פולד ו-ICM (${spotIntent.stackBb} bb${spotIntent.position ? ` ${spotIntent.position}` : ''})`,
            lang,
          ),
          hint: spotIntent.hand ?? undefined,
          searchIndex: q,
          iconRoute: 'strategy',
          onSelect: dispatchIntent,
        });
      } else if (spotIntent.kind === 'multiway_spot') {
        spotItems.push({
          id: 'spot-intent-mw',
          group: 'spot',
          label: loc(
            `Open Multiway Postflop: ${spotIntent.hero} vs ${spotIntent.opponents.join(' vs ')}`,
            `Открыть мультипот: ${spotIntent.hero} vs ${spotIntent.opponents.join(' vs ')}`,
            `פתח מולטיווי: ${spotIntent.hero} מול ${spotIntent.opponents.join(' מול ')}`,
            lang,
          ),
          hint: spotIntent.board.join(' '),
          searchIndex: q,
          iconRoute: 'strategy',
          onSelect: dispatchIntent,
        });
      } else {
        spotItems.push({
          id: 'spot-intent-eq',
          group: 'spot',
          label: loc(
            `Open Equity: ${spotIntent.hero} vs ${spotIntent.villains.join(' vs ')}`,
            `Открыть эквити: ${spotIntent.hero} vs ${spotIntent.villains.join(' vs ')}`,
            `פתח אקוויטי: ${spotIntent.hero} מול ${spotIntent.villains.join(' מול ')}`,
            lang,
          ),
          hint: spotIntent.board.length > 0 ? spotIntent.board.join(' ') : undefined,
          searchIndex: q,
          iconRoute: 'equity',
          onSelect: dispatchIntent,
        });
      }
    }

    const byGroup = new Map<CommandPaletteGroup, CommandPaletteItem[]>();
    for (const group of GROUP_ORDER) {
      byGroup.set(group, []);
    }
    for (const item of spotItems) {
      byGroup.get(item.group)?.push(item);
    }
    const recentIdSet = new Set(recentIds);
    if (recentIds.length > 0) {
      const matchedById = new Map(matched.map((item) => [item.id, item]));
      for (const rid of recentIds) {
        const found = matchedById.get(rid);
        if (found) {
          byGroup.get('recent')?.push(found);
        }
      }
    }
    for (const item of matched) {
      if (recentIdSet.has(item.id)) continue;
      byGroup.get(item.group)?.push(item);
    }

    const grouped: Array<{
      group: CommandPaletteGroup;
      items: readonly CommandPaletteItem[];
      startIndex: number;
    }> = [];
    const flat: CommandPaletteItem[] = [];

    for (const group of GROUP_ORDER) {
      const groupItems = byGroup.get(group);
      if (!groupItems || groupItems.length === 0) continue;
      grouped.push({ group, items: groupItems, startIndex: flat.length });
      flat.push(...groupItems);
    }

    return { sections: grouped, filtered: flat };
  }, [items, query, recentIds, onSelectSpotIntent, lang]);

  useLayoutEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      prevInitialQueryRef.current = initialQuery;
      setQuery(initialQuery);
      setSelectedIndex(0);
      if (!inlinePreview) {
        inputRef.current?.focus({ preventScroll: true });
      }
    } else if (open && prevInitialQueryRef.current !== initialQuery) {
      prevInitialQueryRef.current = initialQuery;
      setQuery(initialQuery);
      setSelectedIndex(0);
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
    }
  }, [open, initialQuery, inlinePreview]);

  useEscapeLayer(open && !inlinePreview, closePalette);
  useModalFocus(open && !inlinePreview, dialogRef, inputRef, returnFocusTo);

  if (!open) return null;

  const activeIndex = selectedIndex >= filtered.length ? 0 : selectedIndex;

  const selectItem = (item: CommandPaletteItem) => {
    if (item.group !== 'spot') {
      setRecentIds((prev) => [item.id, ...prev.filter((id) => id !== item.id)].slice(0, 3));
    }
    item.onSelect();
    if (!inlinePreview) {
      closePalette();
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!inlinePreview) {
      trapFocusKeyDown(event, dialogRef.current);
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((prev) => ((prev >= filtered.length ? 0 : prev) + 1) % filtered.length);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex(
          (prev) => ((prev >= filtered.length ? 0 : prev) - 1 + filtered.length) % filtered.length,
        );
      }
    } else if (event.key === 'Enter') {
      const target = filtered[activeIndex];
      if (target) {
        event.preventDefault();
        selectItem(target);
      }
    }
  };

  return (
    <Portal disabled={inlinePreview}>
    <div
      className={cx(styles.backdrop, inlinePreview && styles.backdropInline)}
      role="dialog"
      aria-modal={inlinePreview ? undefined : 'true'}
      aria-label={t('topbar.searchLabel')}
      aria-busy={loading ? 'true' : undefined}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        className={styles.scrim}
        onClick={closePalette}
        aria-label={t('palette.close')}
        tabIndex={-1}
      />

      <div ref={dialogRef} className={styles.dialog}>
        <div className={styles.searchRow}>
          <SearchIcon size={15} />
          <input
            ref={inputRef}
            type="text"
            className={styles.input}
            value={query}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setSelectedIndex(0);
            }}
            placeholder={t('palette.placeholder')}
            aria-label={t('palette.inputLabel')}
          />
          <span className={styles.countChip} aria-live="polite">
            {t('palette.resultCount', { count: filtered.length })}
          </span>
          <PokerNotation className={styles.kbd}>Esc</PokerNotation>
        </div>

        <div className={styles.list} role="listbox" aria-label={t('palette.inputLabel')}>
          {loading ? (
            <div className={styles.skeletonList} aria-hidden="true">
              <span className={cx(shimmer.shimmer, styles.skeletonRow)} />
              <span className={cx(shimmer.shimmer, styles.skeletonRow)} />
              <span className={cx(shimmer.shimmer, styles.skeletonRow)} />
            </div>
          ) : filtered.length === 0 ? (
            <div className={styles.empty}>{t('palette.empty')}</div>
          ) : (
            sections.map((section) => {
              const headingId = `${listId}-group-${section.group}`;
              return (
                <div
                  key={section.group}
                  className={styles.group}
                  role="group"
                  aria-labelledby={headingId}
                >
                  <div id={headingId} className={styles.groupLabel}>
                    {section.group === 'spot'
                      ? loc('Open spot', 'Открыть спот', 'פתח ספוט', lang)
                      : section.group === 'recent'
                        ? loc('Recent', 'Недавние', 'אחרונים', lang)
                        : t(`palette.group.${section.group}`, undefined, lang)}
                  </div>
                  {section.items.map((item, localIdx) => {
                    const idx = section.startIndex + localIdx;
                    const isSelected = idx === activeIndex;
                    return (
                      <button
                        key={`${item.group}:${item.id}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={cx(styles.resultBtn, isSelected && styles.resultBtnSelected)}
                        onClick={() => selectItem(item)}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onFocus={() => setSelectedIndex(idx)}
                      >
                        <span className={styles.resultMain}>
                          {item.iconRoute && (
                            <RouteIcon route={item.iconRoute} size={18} className={styles.resultIcon} />
                          )}
                          <span className={styles.resultLabel}>
                            {renderHighlightedLabel(item.label, query)}
                          </span>
                        </span>
                        {item.hint && (
                          <PokerNotation className={styles.resultHint}>{item.hint}</PokerNotation>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <div className={styles.footer} aria-hidden="true">
          <span className={styles.footerItem}>
            <PokerNotation className={styles.kbd}>↑↓</PokerNotation>
            <span>{loc('Navigate', 'Выбор', 'ניווט', lang)}</span>
          </span>
          <span className={styles.footerItem}>
            <PokerNotation className={styles.kbd}>↵</PokerNotation>
            <span>{loc('Open', 'Открыть', 'פתח', lang)}</span>
          </span>
          <span className={styles.footerItem}>
            <PokerNotation className={styles.kbd}>Esc</PokerNotation>
            <span>{loc('Close', 'Закрыть', 'סגור', lang)}</span>
          </span>
        </div>
      </div>
    </div>
    </Portal>
  );
}
