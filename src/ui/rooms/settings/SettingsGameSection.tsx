import { useState } from 'preact/hooks';
import {
  activeGameSettingsSignal,
  applyGamePreset,
  deleteCustomGameProfile,
  GAME_SETTINGS_PRESETS,
  resetGameSettings,
  saveCustomGameProfile,
  savedGameProfilesSignal,
  updateGameSettings,
  type GameAnteMode,
  type GameCurrencyUnit,
} from '../../../domain/gameSettings';
import {
  allVillainProfilesSignal,
  deleteVillainProfile,
  saveVillainProfile,
} from '../../../domain/profiles/villainProfiles';
import type { PreflopPoolStyle } from '../../../engine-api';
import { loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { TextField } from '../../kit/input/TextField';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { Stepper } from '../../kit/stepper/Stepper';
import styles from '../SettingsRoom.module.css';

export function SettingsGameSection() {
  const active = activeGameSettingsSignal.value;
  const customProfiles = savedGameProfilesSignal.value;
  const allRanges = allVillainProfilesSignal.value;
  const [profileName, setProfileName] = useState('');
  const [rangeName, setRangeName] = useState('');
  const [rangeSyntax, setRangeSyntax] = useState('');

  return (
    <div className={styles.stack}>
      <Panel
        title={t('settings.game.heading')}
        label={t('settings.tab.game')}
      >
        <p className={styles.hint}>{t('settings.game.subtitle')}</p>

        <PanelSection label={t('settings.game.presetsLabel')}>
          <div className={styles.chipRow}>
            {GAME_SETTINGS_PRESETS.map((preset) => (
              <ChipButton
                key={preset.profileId}
                selected={active.profileId === preset.profileId}
                onToggle={() => applyGamePreset(preset.profileId)}
              >
                {t(`settings.game.preset.${preset.profileId}` as never)}
              </ChipButton>
            ))}
            <Button variant="secondary" onClick={() => resetGameSettings()}>
              {loc('Reset defaults', 'Сбросить правила', 'איפוס ברירות מחדל')}
            </Button>
          </div>
        </PanelSection>

        <PanelSection label={t('settings.game.tableLabel')}>
          <div className={styles.chipRow}>
            <Stepper
              label={t('settings.game.tableSize')}
              ariaLabel={t('settings.game.tableSize')}
              value={active.tableSize}
              onChange={(v) => updateGameSettings({ tableSize: v })}
              min={2}
              max={10}
              step={1}
            />
            <Stepper
              label={t('settings.game.defaultStack')}
              ariaLabel={t('settings.game.defaultStack')}
              value={active.defaultStackBb}
              onChange={(v) => updateGameSettings({ defaultStackBb: v })}
              min={10}
              max={300}
              step={5}
              unit="bb"
            />
            <SegmentedControl<GameCurrencyUnit>
              ariaLabel={t('settings.game.currencyUnit')}
              value={active.currencyUnit}
              onChange={(u) => updateGameSettings({ currencyUnit: u })}
              options={[
                { value: 'bb', label: 'bb' },
                { value: '₪', label: '₪' },
                { value: '$', label: '$' },
                { value: '€', label: '€' },
              ]}
            />
          </div>
        </PanelSection>

        <PanelSection label={t('settings.game.rakeAndAntesLabel')}>
          <div className={styles.chipRow}>
            <Stepper
              label={t('settings.game.rakePct')}
              ariaLabel={t('settings.game.rakePct')}
              value={active.rakePct}
              onChange={(v) => updateGameSettings({ rakePct: v })}
              min={0}
              max={15}
              step={0.5}
              unit="%"
            />
            <Stepper
              label={t('settings.game.rakeCap')}
              ariaLabel={t('settings.game.rakeCap')}
              value={active.rakeCapBb}
              onChange={(v) => updateGameSettings({ rakeCapBb: v })}
              min={0}
              max={20}
              step={0.5}
              unit="bb"
            />
            <SegmentedControl<GameAnteMode>
              ariaLabel={t('settings.game.anteMode')}
              value={active.anteMode}
              onChange={(m) => updateGameSettings({ anteMode: m, anteBb: m === 'none' ? 0 : 1 })}
              options={[
                { value: 'none', label: t('settings.game.ante.none') },
                { value: 'bb_ante', label: t('settings.game.ante.bbAnte') },
                { value: 'per_seat', label: t('settings.game.ante.perSeat') },
              ]}
            />
          </div>
        </PanelSection>

        <PanelSection label={t('settings.game.poolLabel')}>
          <div className={styles.fitControl}>
            <SegmentedControl<PreflopPoolStyle>
              ariaLabel={t('settings.game.poolLabel')}
              value={active.poolStyle}
              onChange={(p) => updateGameSettings({ poolStyle: p })}
              options={[
                { value: 'standard', label: t('settings.game.pool.standard') },
                { value: 'loose_calling', label: t('settings.game.pool.looseCalling') },
                { value: 'tight_passive', label: t('settings.game.pool.tightPassive') },
              ]}
            />
          </div>
        </PanelSection>

        <PanelSection label={t('settings.game.customProfilesLabel')}>
          <div className={styles.chipRow}>
            <TextField
              value={profileName}
              ariaLabel={t('settings.game.profileNameAria')}
              placeholder={t('settings.game.profileNamePlaceholder')}
              onValueChange={setProfileName}
            />
            <Button
              variant="primary"
              onClick={() => {
                saveCustomGameProfile(profileName);
                setProfileName('');
              }}
            >
              {t('settings.game.saveProfileBtn')}
            </Button>
          </div>
          {customProfiles.length > 0 && (
            <div className={styles.chipRow}>
              {customProfiles.map((prof) => (
                <div key={prof.profileId} className={styles.chipRow}>
                  <ChipButton
                    selected={active.profileId === prof.profileId}
                    onToggle={() => applyGamePreset(prof.profileId)}
                  >
                    <PokerNotation>
                      {`${prof.name} · ${prof.tableSize}p · ${prof.defaultStackBb}bb · ${prof.rakePct}%`}
                    </PokerNotation>
                  </ChipButton>
                  <Button
                    variant="secondary"
                    onClick={() => deleteCustomGameProfile(prof.profileId)}
                  >
                    ×
                  </Button>
                </div>
              ))}
            </div>
          )}
        </PanelSection>
      </Panel>

      <Panel
        title={loc('Saved ranges', 'Сохранённые диапазоны', 'טווחים שמורים')}
        label={loc('Solver, Review & Equity', 'Солвер, Разбор и Эквити', 'סולבר, סקירה ואקוויטי')}
      >
        <p className={styles.hint}>
          {loc(
            'Create reusable villain or hero range presets available across Solver, Review, and Equity.',
            'Создавайте пресеты диапазонов оппонента или героя для Солвера, Разбора и Эквити.',
            'צור תבניות טווח קבועות ליריב או לגיבור לשימוש בסולבר, בסקירה ובאקוויטי.',
          )}
        </p>
        <div className={styles.chipRow}>
          <TextField
            value={rangeName}
            ariaLabel={loc('Range preset name', 'Название диапазона', 'שם תבנית טווח')}
            placeholder={loc('Preset name (e.g. Friday 3-bet)', 'Название (напр. 3-бет пятницы)', 'שם תבנית (למשל 3-בט שישי)')}
            onValueChange={setRangeName}
          />
          <TextField
            value={rangeSyntax}
            ariaLabel={loc('Range syntax', 'Синтаксис диапазона', 'תחביר טווח')}
            placeholder="QQ+, AKs, AKo, A5s-A2s"
            onValueChange={setRangeSyntax}
          />
          <Button
            variant="primary"
            disabled={!rangeName.trim() || !rangeSyntax.trim()}
            onClick={() => {
              const saved = saveVillainProfile(rangeName, rangeSyntax);
              if (saved) {
                setRangeName('');
                setRangeSyntax('');
              }
            }}
          >
            {loc('Save range', 'Сохранить диапазон', 'שמור טווח')}
          </Button>
        </div>

        <div className={styles.rangePresetList}>
          {allRanges.map((prof) => (
            <div key={prof.id} className={styles.rangePresetRow}>
              <div className={styles.rangePresetInfo}>
                <span className={styles.rangePresetName}>{prof.name}</span>
                <span className={styles.rangePresetSyntax} dir="ltr">{prof.rangeText}</span>
              </div>
              {prof.builtIn ? (
                <span className={styles.hint}>{loc('Built-in', 'Встроенный', 'מובנה')}</span>
              ) : (
                <Button
                  variant="secondary"
                  onClick={() => deleteVillainProfile(prof.id)}
                >
                  {loc('Delete', 'Удалить', 'מחק')}
                </Button>
              )}
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
