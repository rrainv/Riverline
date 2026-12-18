import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  decodeQuantizedFreqPct,
  getSharedEngineClient,
  type QuantizedFlopSubsetBundle,
} from '../../../engine-api';
import { parsePlayerHandInput } from '../../../domain/shorthand';
import type { StrategyStore } from '../../../domain/strategy';
import { loadCanonicalFlopSubsetPack } from '../../../domain/strategy/flopPackLoader';
import {
  computeTextureSubsetReport,
  TEXTURE_SUBSET_PRESETS,
  type TexturePresetId,
} from '../../../domain/strategy/textureSubset';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { TextField } from '../../kit/input/TextField';
import { Panel } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import styles from './StrategyRoom.module.css';

type SortKey = 'topPairPlus' | 'twoPairPlus' | 'draws' | 'continue';

interface TextureSubsetViewProps {
  readonly store: StrategyStore;
}

export function TextureSubsetView({ store }: TextureSubsetViewProps) {
  const engine = getSharedEngineClient();
  const [activePreset, setActivePreset] = useState<TexturePresetId>('btn_open');
  const [rangeInput, setRangeInput] = useState<string>(TEXTURE_SUBSET_PRESETS.btn_open);
  const [sortBy, setSortBy] = useState<SortKey>('continue');
  const [hotFilter, setHotFilter] = useState<'all' | 'hot' | 'cold'>('all');
  const [flopPack, setFlopPack] = useState<QuantizedFlopSubsetBundle | null>(null);
  const [selectedGeometryId, setSelectedGeometryId] = useState<string>('tourney_btn_vs_bb_25bb_bba');
  const pendingRange = store.pendingTextureSubsetRangeSignal.value;

  useEffect(() => {
    let active = true;
    void loadCanonicalFlopSubsetPack().then((bundle) => {
      if (active && bundle) setFlopPack(bundle);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!pendingRange) return;
    setRangeInput(pendingRange);
    store.pendingTextureSubsetRangeSignal.value = null;
  }, [pendingRange, store]);

  const parsed = useMemo(
    () => parsePlayerHandInput(rangeInput, { engine }),
    [rangeInput, engine],
  );

  const rows = useMemo(() => {
    if (!parsed.ok || parsed.kind !== 'range') return [];
    const base = computeTextureSubsetReport(parsed.weightedRange).filter((r) => {
      if (hotFilter === 'hot') return r.continuePct >= 55;
      if (hotFilter === 'cold') return r.continuePct < 45;
      return true;
    });
    return [...base].sort((a, b) => {
      if (sortBy === 'topPairPlus') return b.topPairPlusPct - a.topPairPlusPct;
      if (sortBy === 'twoPairPlus') return b.twoPairPlusPct - a.twoPairPlusPct;
      if (sortBy === 'draws') return b.drawsPct - a.drawsPct;
      return b.continuePct - a.continuePct;
    });
  }, [parsed, sortBy, hotFilter]);

  const activeGeometry = useMemo(
    () => flopPack?.geometries.find((g) => g.geometryId === selectedGeometryId) ?? flopPack?.geometries[0] ?? null,
    [flopPack, selectedGeometryId],
  );

  return (
    <div className={styles.colStack}>
    <Panel
      label={t('strategy.subset.eyebrow')}
      title={t('strategy.subset.heading')}
      tier={{ tier: 'exact', detail: t('tier.detail.knownCards') }}
    >
      <div className={styles.betweenRow}>
        <div className={styles.chipGroup}>
          {(['btn_open', 'co_open', 'utg_open', 'bb_defend'] as const).map((preset) => (
            <ChipButton
              key={preset}
              selected={activePreset === preset}
              onToggle={() => {
                setActivePreset(preset);
                setRangeInput(TEXTURE_SUBSET_PRESETS[preset]);
              }}
            >
              {t(`strategy.subset.preset.${preset}` as never)}
            </ChipButton>
          ))}
        </div>
        <div className={styles.chipGroup}>
          {(
            [
              ['all', loc('All flops', 'Все флопы', 'כל הפלופים')],
              ['hot', loc('Hot (≥55% cont)', 'Горячие (≥55%)', 'חמים (≥55%)')],
              ['cold', loc('Cold (<45% cont)', 'Холодные (<45%)', 'קרים (<45%)')],
            ] as const
          ).map(([fid, label]) => (
            <ChipButton
              key={fid}
              selected={hotFilter === fid}
              onToggle={() => setHotFilter(fid)}
            >
              {label}
            </ChipButton>
          ))}
        </div>
        <div className={styles.chipGroup}>
          {(['continue', 'topPairPlus', 'twoPairPlus', 'draws'] as const).map((key) => (
            <ChipButton
              key={key}
              selected={sortBy === key}
              onToggle={() => setSortBy(key)}
            >
              {t(`strategy.subset.sort.${key}` as never)}
            </ChipButton>
          ))}
        </div>
      </div>

      <TextField
        value={rangeInput}
        onValueChange={setRangeInput}
        ariaLabel={t('strategy.subset.rangeAria')}
        placeholder="22+, A2s+, KQo..."
        error={!parsed.ok ? t('equity.input.placeholder') : undefined}
        ltrInput
      />

      {rows.length > 0 && (
        <div className={styles.subsetTable} role="table" aria-label={t('strategy.subset.heading')}>
          <div className={styles.subsetHeaderRow} role="row">
            <span role="columnheader">{t('strategy.subset.col.board')}</span>
            <span role="columnheader">{t('strategy.subset.col.twoPairPlus')}</span>
            <span role="columnheader">{t('strategy.subset.col.topPairPlus')}</span>
            <span role="columnheader">{t('strategy.subset.col.draws')}</span>
            <span role="columnheader">{t('strategy.subset.col.continue')}</span>
            <span role="columnheader" />
          </div>
          {rows.map((row) => (
            <div key={row.flop.id} className={styles.subsetRow} role="row">
              <span className={styles.subsetBoardCell} role="cell">
                <span className={styles.subsetCardsRow}>
                  {row.flop.cards.map((card) => (
                    <PlayingCard key={card} card={card} size="mini" />
                  ))}
                </span>
                <span className={styles.subsetTag}>
                  {t(`strategy.subset.tag.${row.flop.textureTag}` as never)}
                </span>
              </span>
              <span role="cell">
                <PokerNotation>{`${formatNumber(row.twoPairPlusPct)}%`}</PokerNotation>
              </span>
              <span role="cell">
                <PokerNotation>{`${formatNumber(row.topPairPlusPct)}%`}</PokerNotation>
              </span>
              <span role="cell">
                <PokerNotation>{`${formatNumber(row.drawsPct)}%`}</PokerNotation>
              </span>
              <span role="cell">
                <PokerNotation>{`${formatNumber(row.continuePct)}%`}</PokerNotation>{' '}
                <Chip>
                  {row.continuePct >= 55
                    ? loc('Hot', 'Хит', 'חם')
                    : row.continuePct < 45
                      ? loc('Cold', 'Мимо', 'קר')
                      : loc('Mid', 'Средн', 'בינוני')}
                </Chip>
              </span>
              <span role="cell">
                <Button
                  variant="secondary"
                  onClick={() => store.openRangeWalkWithSeed(rangeInput, row.flop.cards)}
                >
                  {t('strategy.subset.walkBtn')}
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}
    </Panel>

    {activeGeometry && (
      <Panel
        label={activeGeometry.abstractionLabel}
        title={activeGeometry.label}
        tier={{ tier: 'verified', detail: t('strategy.subset.pack.tierDetail') }}
      >
        <div className={styles.colStack}>
          <div className={styles.chipGroup}>
            {flopPack!.geometries.map((geo) => (
              <ChipButton
                key={geo.geometryId}
                selected={geo.geometryId === activeGeometry.geometryId}
                onToggle={() => setSelectedGeometryId(geo.geometryId)}
              >
                {geo.label}
              </ChipButton>
            ))}
          </div>
          <div className={styles.subsetTable} role="table" aria-label={activeGeometry.label}>
            <div className={styles.subsetHeaderRow} role="row">
              <span role="columnheader">{t('strategy.subset.col.board')}</span>
              <span role="columnheader">{t('strategy.subset.pack.col.oopEv')}</span>
              <span role="columnheader">{t('strategy.subset.pack.col.ipEv')}</span>
              <span role="columnheader">{t('strategy.subset.pack.col.explPct')}</span>
              <span role="columnheader">{t('strategy.subset.pack.col.oopMix')}</span>
              <span role="columnheader" />
            </div>
            {activeGeometry.flops.map((frow) => (
              <div key={frow.flopId} className={styles.subsetRow} role="row">
                <span className={styles.subsetBoardCell} role="cell">
                  <span className={styles.subsetCardsRow}>
                    {frow.cards.map((card) => (
                      <PlayingCard key={card} card={card} size="mini" />
                    ))}
                  </span>
                </span>
                <span role="cell">
                  <PokerNotation>{`${formatNumber(frow.oopEvBb)} bb`}</PokerNotation>
                </span>
                <span role="cell">
                  <PokerNotation>{`${formatNumber(frow.ipEvBb)} bb`}</PokerNotation>
                </span>
                <span role="cell">
                  <PokerNotation>{`${formatNumber(frow.exploitabilityPctPot)}%`}</PokerNotation>
                </span>
                <span role="cell">
                  <PokerNotation>
                    {frow.oopActions
                      .map((a) => `${a.label} ${formatNumber(decodeQuantizedFreqPct(a.qFreq))}%`)
                      .join(' · ')}
                  </PokerNotation>
                </span>
                <span role="cell">
                  <Button
                    variant="secondary"
                    onClick={() => store.openRangeWalkWithSeed(rangeInput, frow.cards)}
                  >
                    {t('strategy.subset.walkBtn')}
                  </Button>
                </span>
              </div>
            ))}
          </div>
        </div>
      </Panel>
    )}
    </div>
  );
}
