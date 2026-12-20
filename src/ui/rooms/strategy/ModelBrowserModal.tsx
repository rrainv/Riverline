import { useEffect, useState } from 'preact/hooks';
import {
  isTauriDesktop,
  pickDesktopSyncFolder,
} from '../../../domain/desktop/desktopBridge';
import {
  discoverModelCatalog,
  formatModelBytes,
  type ModelSourceKind,
  type SolverModelCatalogEntry,
} from '../../../domain/solver/modelCatalog';
import { loc } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { SegmentedControl } from '../../kit/choice/Choice';
import { Dialog } from '../../kit/overlay/Overlay';
import { cx } from '../../kit/state';
import styles from './ModelBrowserModal.module.css';

export interface ModelBrowserModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly activeModelPath: string | null;
  readonly onActivateLocalModel: (path: string) => void | Promise<void>;
  readonly onPickCustomFile?: () => void;
}

type FilterTab = 'all' | 'official' | 'local' | 'community';

export function ModelBrowserModal({
  open,
  onClose,
  activeModelPath,
  onActivateLocalModel,
  onPickCustomFile,
}: ModelBrowserModalProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [entries, setEntries] = useState<readonly SolverModelCatalogEntry[]>([]);
  const [defaultDir, setDefaultDir] = useState<string | null>(null);
  const [customDir, setCustomDir] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = async (extra?: string | null) => {
    setLoading(true);
    try {
      const res = await discoverModelCatalog(extra ?? customDir);
      setEntries(res.entries);
      setDefaultDir(res.defaultDir);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void refresh();
    }
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- refresh on open only; it reads the current custom folder
  }, [open]);

  const filtered = entries.filter((e) => {
    if (filter === 'all') return true;
    if (filter === 'official') return e.source === 'official' || e.source === 'builtin';
    return e.source === (filter as ModelSourceKind);
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={loc('Solver Model Library', 'Библиотека моделей солвера', 'ספריית מודלי סולבר')}
      description={loc(
        'Manage built-in exact engines, official neural flop models, and local or community ONNX solvers.',
        'Управляйте встроенными точными солверами, официальными нейросетями и локальными ONNX-моделями.',
        'נהל מנועים מדויקים מובנים, מודלים רשמיים לפלופ ומודלי ONNX מקומיים או קהילתיים.',
      )}
      cancelLabel={loc('Close', 'Закрыть', 'סגור')}
    >
      <div className={styles.shell}>
        <div className={styles.topBar}>
          <SegmentedControl<FilterTab>
            ariaLabel={loc('Filter models', 'Фильтр моделей', 'סנן מודלים')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: loc('All', 'Все', 'הכל') },
              { value: 'official', label: loc('Official', 'Официальные', 'רשמיים') },
              { value: 'local', label: loc('Local', 'Локальные', 'מקומיים') },
              { value: 'community', label: loc('Community', 'Сообщество', 'קהילה') },
            ]}
          />
          <div className={styles.tagsRow}>
            {isTauriDesktop() && (
              <Button
                variant="secondary"
                onClick={() => {
                  void pickDesktopSyncFolder().then((folder) => {
                    if (folder) {
                      setCustomDir(folder);
                      void refresh(folder);
                    }
                  });
                }}
              >
                {loc('Scan folder', 'Папка моделей', 'סרוק תיקייה')}
              </Button>
            )}
            {onPickCustomFile && (
              <Button variant="secondary" onClick={onPickCustomFile}>
                {loc('Import .onnx', 'Импорт .onnx', 'ייבוא .onnx')}
              </Button>
            )}
          </div>
        </div>

        {defaultDir && (
          <p className={styles.dirHint}>
            {loc('Auto-scan folder:', 'Папка автопоиска:', 'תיקיית סריקה אוטומטית:')} {defaultDir}
          </p>
        )}

        <div className={styles.list}>
          {loading && (
            <p className={styles.cardMeta}>
              {loc('Scanning models...', 'Поиск моделей...', 'סורק מודלים...')}
            </p>
          )}

          {filtered.map((entry) => {
            const isActive =
              entry.source === 'builtin' ||
              (Boolean(entry.localPath) && entry.localPath === activeModelPath);
            return (
              <div key={entry.id} className={cx(styles.card, isActive && styles.cardActive)}>
                <div className={styles.cardTop}>
                  <div>
                    <h4 className={styles.cardTitle}>{entry.name}</h4>
                    <p className={styles.cardMeta}>
                      {entry.author}
                      {entry.sizeBytes ? ` · ${formatModelBytes(entry.sizeBytes)}` : ''}
                      {entry.trainSpots ? ` · ${(entry.trainSpots / 1000).toFixed(0)}k spots` : ''}
                      {entry.valWmaePct !== undefined ? ` · wMAE ${entry.valWmaePct.toFixed(2)}%` : ''}
                    </p>
                  </div>
                  {entry.source === 'builtin' ? (
                    <Chip>{loc('Active', 'Активен', 'פעיל')}</Chip>
                  ) : entry.localPath ? (
                    <Button
                      variant={isActive ? 'secondary' : 'primary'}
                      disabled={isActive}
                      onClick={() => {
                        void onActivateLocalModel(entry.localPath!);
                      }}
                    >
                      {isActive
                        ? loc('Active', 'Активен', 'פעיל')
                        : loc('Activate', 'Подключить', 'הפעל')}
                    </Button>
                  ) : (
                    <Chip>{loc('Training in progress', 'Обучается', 'באימון')}</Chip>
                  )}
                </div>
                <p className={styles.cardSummary}>{entry.summary}</p>
                <div className={styles.tagsRow}>
                  {entry.tags.map((tg) => (
                    <Chip key={tg}>{tg}</Chip>
                  ))}
                </div>
              </div>
            );
          })}

          {(filter === 'community' || filter === 'all') && (
            <div className={styles.communityBox}>
              <h4 className={styles.cardTitle}>
                {loc(
                  'Community Solver Registry (Catalog v1 Ready)',
                  'Каталог моделей сообщества (готов к v1)',
                  'ספריית מודלים קהילתית (מוכנה ל-v1)',
                )}
              </h4>
              <p className={styles.cardSummary}>
                {loc(
                  'Drop any .onnx + .meta.json pair into your models folder for instant 1-click activation. Shared community solver packs (MTT, Ante, Straddle, Deep Cash) will appear right here once the registry goes live.',
                  'Положите любой .onnx + .meta.json в папку моделей для мгновенного подключения в один клик. Пользовательские пакеты сообщества (MTT, анте, глубокий кэш) появятся прямо здесь.',
                  'הנח כל קובץ .onnx + .meta.json בתיקיית המודלים להפעלה בלחיצה אחת. חבילות קהילה (MTT, אנטה, קאש עמוק) יופיעו כאן.',
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
