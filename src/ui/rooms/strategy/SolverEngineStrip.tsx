import {
  isTauriDesktop,
} from '../../../domain/desktop/desktopBridge';
import { loc } from '../../../i18n';
import styles from './StrategyRoom.module.css';
import { type PostflopSolverModel } from './postflopSolverModel';

/** Which solver engine is in use, and the way into the model settings. */
export function SolverEngineStrip({ model }: { model: PostflopSolverModel }) {
  const { subTab, nativeThreads, loadedOnnxPath, loadedOnnxMeta, rlmPanelOpen, setRlmPanelOpen, setModelBrowserOpen } = model;
  return (
    <>
      {subTab === 'workbench' && (
      <div className={styles.solverTopStrip}>
        <div className={styles.solverEngineStatus}>
          <span className={styles.engineDotLive} aria-hidden="true" />
          <span className={styles.engineStatusLabel} dir="ltr">
            {nativeThreads
              ? `Rust Native · ${nativeThreads}T`
              : loc('Browser engine', 'Движок в браузере', 'מנוע דפדפן')}
          </span>
          <span className={styles.engineSep} aria-hidden="true">·</span>
          <span
            className={loadedOnnxPath ? styles.neuralBadgeReady : styles.neuralBadgeStandby}
            dir="ltr"
          >
            {loadedOnnxPath
              ? loadedOnnxMeta
                ? loc(
                    `Neural Flop: Estimated (${loadedOnnxMeta.abstraction})`,
                    `Нейро-флоп: Оценка (${loadedOnnxMeta.abstraction})`,
                    `פלופ נוירלי: הערכה (${loadedOnnxMeta.abstraction})`,
                  )
                : loc(
                    'Neural Flop: Uncharacterized (dev)',
                    'Нейро-флоп: Без метаданных (dev)',
                    'פלופ נוירלי: ללא מטא-דאטה (dev)',
                  )
              : loc('Neural Flop: Standby', 'Нейро-флоп: Ожидание', 'פלופ נוירלי: המתנה')}
          </span>
          <button
            type="button"
            className={styles.rlmToggleBtn}
            onClick={() => setModelBrowserOpen(true)}
          >
            {loc('Model Library', 'Библиотека моделей', 'ספריית מודלים')}
          </button>
          {isTauriDesktop() && (
            <button
              type="button"
              className={styles.rlmToggleBtn}
              onClick={() => setRlmPanelOpen((v) => !v)}
            >
              {rlmPanelOpen
                ? loc('Close .rlm', 'Скрыть .rlm', 'סגור .rlm')
                : loc('Load .rlm model', 'Загрузить .rlm', 'טען מודל .rlm')}
            </button>
          )}
        </div>

      </div>
      )}
    </>
  );
}
