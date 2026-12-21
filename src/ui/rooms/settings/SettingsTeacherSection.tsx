import { useEffect, useState } from 'preact/hooks';
import { discoverySignal, setDiscoveryDotsEnabled } from '../../../domain/onboarding/discovery';
import {
  appearanceSignal,
  DAILY_STUDY_GOALS,
  TEACHER_DEPTH_IDS,
  TEACHER_VOICE_IDS,
  updateAppearance,
  type TeacherTypingSpeed,
} from '../../../domain/appearance';
import { formatNumber, loc, t } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { ChipButton } from '../../kit/choice/Choice';
import { TextField } from '../../kit/input/TextField';
import { Lamp } from '../../kit/lamp/Lamp';
import { Panel } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import styles from '../SettingsRoom.module.css';

const PREVIEW_CPS: Readonly<Record<TeacherTypingSpeed, number>> = {
  slow: 22,
  normal: 48,
  fast: 110,
  instant: 0,
};

export function SettingsTeacherSection() {
  const discovery = discoverySignal.value;
  const prefs = appearanceSignal.value;
  const sampleText =
    prefs.teacherVoice === 'gentle'
      ? t('settings.teacher.voiceGentleSample')
      : t('settings.teacher.voiceBluntSample');

  const [replayCount, setReplayCount] = useState(0);
  const [visibleChars, setVisibleChars] = useState(sampleText.length);

  const osReduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shouldCompleteImmediately =
    replayCount === 0 ||
    prefs.teacherTypingSpeed === 'instant' ||
    prefs.motion === 'reduced' ||
    osReduced;

  useEffect(() => {
    setReplayCount(0);
    setVisibleChars(sampleText.length);
  }, [sampleText]);

  useEffect(() => {
    if (shouldCompleteImmediately) {
      setVisibleChars(sampleText.length);
      return;
    }

    setVisibleChars(0);
    const cps = PREVIEW_CPS[prefs.teacherTypingSpeed];
    const intervalDelay = Math.max(8, Math.round(1000 / cps));
    const timer = window.setInterval(() => {
      setVisibleChars((prev) => {
        const next = Math.min(sampleText.length, prev + 1);
        if (next >= sampleText.length) {
          window.clearInterval(timer);
        }
        return next;
      });
    }, intervalDelay);

    return () => window.clearInterval(timer);
  }, [replayCount, sampleText, prefs.teacherTypingSpeed, shouldCompleteImmediately]);

  const isTyping = visibleChars < sampleText.length;
  const activeVoiceLabel =
    prefs.teacherVoice === 'blunt'
      ? t('settings.teacher.voiceBlunt')
      : t('settings.teacher.voiceGentle');
  const activeSpeedLabel = t(`settings.typing.${prefs.teacherTypingSpeed}`);
  const trimmedName = prefs.playerName.trim();
  const speakerLabel = trimmedName
    ? loc(
        `Riverline Coach · for ${trimmedName}`,
        `Тренер Riverline · для ${trimmedName}`,
        `המורה של Riverline · עבור ${trimmedName}`,
      )
    : loc('Riverline Coach', 'Тренер Riverline', 'המורה של Riverline');

  return (
    <div className={styles.stack}>
      <div
        className={styles.teacherHero}
        aria-label={loc('Live teacher preview', 'Предпросмотр учителя', 'תצוגה חיה של המורה')}
      >
        <div className={styles.teacherHeroHeader}>
          <div className={styles.eyebrow}>
            {loc('Live teacher preview', 'Предпросмотр учителя', 'תצוגה חיה של המורה')}
          </div>

          <div className={styles.previewMetaRow}>
            <span className={cx(styles.previewPill, styles.previewPillAccent)}>
              {activeVoiceLabel}
            </span>
            <span className={styles.previewPill}>{activeSpeedLabel}</span>
            <span className={styles.previewPill}>
              {prefs.showLamp
                ? loc('Lamp on', 'Лампа вкл.', 'מנורה פעילה')
                : loc('Lamp off', 'Лампа выкл.', 'מנורה כבויה')}
            </span>
            <Button
              variant="secondary"
              onClick={() => setReplayCount((count) => count + 1)}
            >
              {t('settings.typing.replay')}
            </Button>
          </div>
        </div>

        <div
          className={cx(
            styles.teacherHeroStage,
            !prefs.showLamp && styles.teacherHeroStageNoLamp,
          )}
        >
          {prefs.showLamp && (
            <div className={styles.teacherLampSlot}>
              <Lamp size={44} mood="speaking" />
            </div>
          )}

          <div className={styles.teacherQuoteBody}>
            <span className={styles.teacherQuoteSpeaker}>{speakerLabel}</span>
            <p className={styles.teacherQuoteText}>
              {sampleText.slice(0, visibleChars)}
              {isTyping && <span className={styles.teacherQuoteCursor} aria-hidden="true" />}
            </p>
          </div>
        </div>
      </div>

      <Panel as="div">
        <div className={styles.sectionFirst}>
          <div className={styles.sectionLabel}>{t('settings.profile.heading')}</div>
          <div className={styles.profileNameField}>
            <div className={styles.fieldLabel}>{t('settings.profile.nameLabel')}</div>
            <TextField
              value={prefs.playerName}
              ariaLabel={t('settings.profile.nameLabel')}
              placeholder={t('settings.profile.namePlaceholder')}
              ltrInput={false}
              onValueChange={(next) => updateAppearance({ playerName: next.slice(0, 24) })}
            />
          </div>
          <div className={styles.fieldLabel}>{t('settings.profile.goalLabel')}</div>
          <div
            className={styles.chipRow}
            role="group"
            aria-label={t('settings.profile.goalLabel')}
          >
            {DAILY_STUDY_GOALS.map((goal) => (
              <ChipButton
                key={goal}
                selected={prefs.dailyStudyGoal === goal}
                onToggle={() => updateAppearance({ dailyStudyGoal: goal })}
              >
                {t('settings.profile.goalOption', { count: formatNumber(goal) })}
              </ChipButton>
            ))}
          </div>
          <p className={styles.hint}>{t('settings.profile.goalHint')}</p>
        </div>
      </Panel>

      <Panel as="div">
        <div className={styles.sectionFirst}>
          <div className={styles.sectionLabel}>
            {loc('Lamp companion', 'Компаньон Лампа', 'מנורת המורה')}
          </div>
          <div className={styles.toggleRow}>
            <button
              type="button"
              aria-pressed={prefs.showLamp}
              className={cx(styles.toggleBtn, prefs.showLamp && styles.toggleBtnActive)}
              onClick={() => updateAppearance({ showLamp: !prefs.showLamp })}
            >
              <span>{t('settings.teacher.showLamp')}</span>
              <span
                className={cx(styles.toggleTrack, prefs.showLamp && styles.toggleTrackActive)}
                aria-hidden="true"
              >
                <span className={styles.toggleThumb} />
              </span>
            </button>
          </div>
          <p className={styles.hint}>{t('settings.teacher.showLampHint')}</p>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionLabel}>{t('settings.teacher.discoveryLabel')}</div>
          <div className={styles.toggleRow}>
            <button
              type="button"
              aria-pressed={discovery.enabled}
              className={cx(styles.toggleBtn, discovery.enabled && styles.toggleBtnActive)}
              onClick={() => setDiscoveryDotsEnabled(!discovery.enabled)}
            >
              <span>{t('settings.teacher.discoveryDots')}</span>
              <span
                className={cx(styles.toggleTrack, discovery.enabled && styles.toggleTrackActive)}
                aria-hidden="true"
              >
                <span className={styles.toggleThumb} />
              </span>
            </button>
          </div>
          <p className={styles.hint}>{t('settings.teacher.discoveryHint')}</p>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionLabel}>
            {loc('Review reflection', 'Рефлексия в разборе', 'חשיבה לפני פסק דין')}
          </div>
          <div className={styles.toggleRow}>
            <button
              type="button"
              aria-pressed={prefs.askBeforeVerdict}
              className={cx(
                styles.toggleBtn,
                prefs.askBeforeVerdict && styles.toggleBtnActive,
              )}
              onClick={() => updateAppearance({ askBeforeVerdict: !prefs.askBeforeVerdict })}
            >
              <span>{t('settings.teacher.askBeforeVerdict')}</span>
              <span
                className={cx(
                  styles.toggleTrack,
                  prefs.askBeforeVerdict && styles.toggleTrackActive,
                )}
                aria-hidden="true"
              >
                <span className={styles.toggleThumb} />
              </span>
            </button>
          </div>
          <p className={styles.hint}>{t('settings.teacher.askBeforeVerdictHint')}</p>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionLabel}>{t('settings.teacher.voiceLabel')}</div>
          <div
            className={styles.chipRow}
            role="group"
            aria-label={t('settings.teacher.voiceLabel')}
          >
            {TEACHER_VOICE_IDS.map((voiceId) => (
              <ChipButton
                key={voiceId}
                selected={prefs.teacherVoice === voiceId}
                onToggle={() => updateAppearance({ teacherVoice: voiceId })}
              >
                {voiceId === 'blunt'
                  ? t('settings.teacher.voiceBlunt')
                  : t('settings.teacher.voiceGentle')}
              </ChipButton>
            ))}
          </div>
          <p className={styles.hint}>{t('settings.teacher.voiceNote')}</p>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionLabel}>{t('settings.teacher.depthLabel')}</div>
          <div
            className={styles.chipRow}
            role="group"
            aria-label={t('settings.teacher.depthLabel')}
          >
            {TEACHER_DEPTH_IDS.map((depthId) => (
              <ChipButton
                key={depthId}
                selected={prefs.teacherDepth === depthId}
                onToggle={() => updateAppearance({ teacherDepth: depthId })}
              >
                {t(`settings.teacher.depth.${depthId}` as never)}
              </ChipButton>
            ))}
          </div>
          <p className={styles.hint}>{t('settings.teacher.depthHint')}</p>
        </div>
      </Panel>
    </div>
  );
}
