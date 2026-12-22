import {
  isTauriDesktop,
  loadDesktopTurnModel,
} from '../../../domain/desktop/desktopBridge';
import {
  clearSavedModelPrefs,
  saveLastModelPrefs,
} from '../../../domain/solver/solverModelPrefs';
import { loc } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { TextField } from '../../kit/input/TextField';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import styles from './StrategyRoom.module.css';
import { type PostflopSolverModel } from './postflopSolverModel';

/** Loading a private leaf model (desktop only). */
export function SolverModelPanel({ model }: { model: PostflopSolverModel }) {
  const { setLoadedOnnxPath, loadedOnnxMeta, setLoadedOnnxMeta, rlmPanelOpen, rlmPathDraft, setRlmPathDraft, hasSavedModelPref, setHasSavedModelPref, rlmKeyDraft, setRlmKeyDraft, rlmStatusMsg, setRlmStatusMsg, rlmLoading, setRlmLoading } = model;
  return (
    <>
      {rlmPanelOpen && isTauriDesktop() && (
        <Panel
          label={loc('Encrypted Neural Turn Oracle (.rlm)', 'Зашифрованный нейро-оракул (.rlm)', 'אורקל נוירלי מוצפן (.rlm)')}
          title={loc('Load Private .rlm / .onnx Model', 'Загрузить приватную модель .rlm / .onnx', 'טען מודל פרטי .rlm / .onnx')}
        >
          <div className={styles.rlmGrid}>
            <TextField
              value={rlmPathDraft}
              onValueChange={setRlmPathDraft}
              placeholder="C:\Projects\Riverline\models\riverline_turn_v1.rlm"
              ariaLabel={loc('Model file path', 'Путь к файлу модели', 'נתיב קובץ המודל')}
              ltrInput
            />
            <TextField
              value={rlmKeyDraft}
              onValueChange={setRlmKeyDraft}
              placeholder={loc('Optional 64-hex AES key (for .rlm)', 'Опционально: 64-hex ключ AES (для .rlm)', 'אופציונלי: מפתח AES 64-hex (ל-.rlm)')}
              ariaLabel={loc('AES-256-GCM hex key', 'Ключ AES-256-GCM', 'מפתח AES-256-GCM')}
              ltrInput
            />
            <Button
              variant="primary"
              disabled={rlmLoading || !rlmPathDraft.trim()}
              onClick={() => {
                setRlmLoading(true);
                setRlmStatusMsg(null);
                const cleanPath = rlmPathDraft.trim().replace(/^["']|["']$/g, '');
                void loadDesktopTurnModel(cleanPath, rlmKeyDraft.trim() || undefined)
                  .then((res) => {
                    if (res?.loadedModelPath) {
                      setLoadedOnnxPath(res.loadedModelPath);
                      setLoadedOnnxMeta(res.metadata ?? null);
                      saveLastModelPrefs(cleanPath, true);
                      setHasSavedModelPref(true);
                      const m = res.metadata;
                      setRlmStatusMsg(
                        m
                          ? loc(
                              `Loaded RLM2 in memory (${m.abstraction}, ${m.trainSpots.toLocaleString()} spots, SPR ${m.trainedSprMin}..${m.trainedSprMax}${m.valWMaePct != null ? `, val ${m.valWMaePct.toFixed(2)}% pot` : ''}). Trust: Estimated.`,
                              `Загружено RLM2 в память (${m.abstraction}, ${m.trainSpots.toLocaleString()} спотов, SPR ${m.trainedSprMin}..${m.trainedSprMax}). Статус: Оценка.`,
                              `נטען RLM2 לזיכרון (${m.abstraction}, ${m.trainSpots.toLocaleString()} ספוטים, SPR ${m.trainedSprMin}..${m.trainedSprMax}). אמון: הערכה.`,
                            )
                          : loc(
                              `Loaded in memory (${res.inputDim}→${res.outputDim}). No RLM2 manifest: badged Uncharacterized (dev only).`,
                              `Загружено в память (${res.inputDim}→${res.outputDim}). Нет манифеста RLM2: статус без метаданных (только dev).`,
                              `נטען לזיכרון (${res.inputDim}→${res.outputDim}). ללא מניפסט RLM2: ללא מטא-דאטה (פיתוח בלבד).`,
                            ),
                      );
                    } else {
                      setRlmStatusMsg(
                        loc(
                          'Model file could not be loaded. Check the path and hex key.',
                          'Не удалось загрузить модель. Проверьте путь и ключ.',
                          'טעינת המודל נכשלה. בדוק את הנתיב והמפתח.',
                        ),
                      );
                    }
                  })
                  .catch((err: unknown) => {
                    setRlmStatusMsg(String(err));
                  })
                  .finally(() => {
                    setRlmLoading(false);
                  });
              }}
            >
              {rlmLoading
                ? loc('Loading...', 'Загрузка...', 'טוען...')
                : loc('Verify & Load', 'Проверить и загрузить', 'אמת וטען')}
            </Button>
          </div>
          {rlmStatusMsg && <p className={styles.panelDesc}>{rlmStatusMsg}</p>}
          {loadedOnnxMeta && (
            <PanelSection label={loc('Model health', 'Состояние модели', 'בריאות המודל')}>
              <FactTileRow columns={4}>
                <FactTile
                  label={loc('Abstraction', 'Абстракция', 'אבסטרקציה')}
                  value={loadedOnnxMeta.trainSpots}
                  decimals={0}
                  unit={loadedOnnxMeta.abstraction}
                  instant
                />
                <FactTile
                  label={loc('Trained SPR box', 'Диапазон SPR', 'טווח SPR')}
                  value={loadedOnnxMeta.trainedSprMax}
                  decimals={1}
                  unit={`(${loadedOnnxMeta.trainedSprMin}..${loadedOnnxMeta.trainedSprMax})`}
                  instant
                />
                <FactTile
                  label={loc('Val error', 'Ошибка val', 'שגיאת אימות')}
                  value={loadedOnnxMeta.valWMaePct ?? 0}
                  decimals={2}
                  unit="% pot"
                  instant
                />
                <FactTile
                  label={loc('OOD gate', 'Порог OOD', 'סף OOD')}
                  value={loadedOnnxMeta.oodThreshold ?? 0}
                  decimals={1}
                  unit={`pot ${loadedOnnxMeta.trainedPotMin}..${loadedOnnxMeta.trainedPotMax}`}
                  instant
                />
              </FactTileRow>
            </PanelSection>
          )}
          {hasSavedModelPref && (
            <div className={styles.chipGroup}>
              <Chip>{loc('Auto-load saved', 'Автозагрузка сохранена', 'טעינה אוטומטית שמורה')}</Chip>
              <Button
                variant="secondary"
                onClick={() => {
                  clearSavedModelPrefs();
                  setHasSavedModelPref(false);
                }}
              >
                {loc('Forget saved model', 'Забыть модель', 'שכח מודל שמור')}
              </Button>
            </div>
          )}
        </Panel>
      )}
    </>
  );
}
