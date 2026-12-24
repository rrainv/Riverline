import type { TargetedEvent } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import {
  isTauriDesktop,
  pickDesktopSyncFolder,
  readDesktopBackup,
  scanDesktopModelsFolder,
  writeDesktopBackup,
  type DetectedOnnxModel,
} from '../../../domain/desktop/desktopBridge';
import { resetSharedEquityStore } from '../../../domain/equity';
import { resetSharedHandRecorderStore } from '../../../domain/hand';
import { resetSharedHomeStore } from '../../../domain/home';
import { resetSharedLearnStore } from '../../../domain/learn';
import { resetSharedNightsStore } from '../../../domain/nights';
import {
  bumpSessionPadVersion,
  updateAppearance,
} from '../../../domain/appearance';
import {
  clearPinnedNotes,
  reloadPinnedNotes,
} from '../../../domain/notes/pinboardStore';
import { reloadVillainProfiles } from '../../../domain/profiles/villainProfiles';
import { resetSharedReviewStore } from '../../../domain/review';
import {
  getDefaultStudyRepository,
  type StudyRepository,
  type StudyStorageCounts,
} from '../../../domain/storage';
import { resetSharedStrategyStore } from '../../../domain/strategy';
import { resetSharedTrainingStore } from '../../../domain/training';
import { t, loc } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { Dialog } from '../../kit/overlay/Overlay';
import { Panel } from '../../kit/panel/Panel';
import { SettingsSpacePanel } from './SettingsSpacePanel';
import { removeKeptSolves, restoreKeptSpots, withKeptSpots } from '../../../domain/solver/keptSolves';
import styles from '../SettingsRoom.module.css';

export interface SettingsDataSectionProps {
  repository?: StudyRepository;
}

type PersistState = 'checking' | 'granted' | 'not_granted' | 'unsupported' | 'declined';

interface FeedbackMessage {
  readonly kind: 'ok' | 'error';
  readonly message: string;
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsText(file);
  });
}

function resetAllSharedStores(): void {
  resetSharedReviewStore();
  resetSharedHandRecorderStore();
  resetSharedNightsStore();
  resetSharedEquityStore();
  resetSharedTrainingStore();
  resetSharedStrategyStore();
  resetSharedHomeStore();
  resetSharedLearnStore();
  reloadVillainProfiles();
  reloadPinnedNotes();
}

export function SettingsDataSection({ repository }: SettingsDataSectionProps) {
  const repo = repository ?? getDefaultStudyRepository();
  const [counts, setCounts] = useState<StudyStorageCounts | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<FeedbackMessage | null>(null);
  const [persistState, setPersistState] = useState<PersistState>('checking');
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wiping, setWiping] = useState(false);
  const isDesktop = isTauriDesktop();
  const [syncFolder, setSyncFolder] = useState<string>(() => {
    try {
      return typeof window !== 'undefined'
        ? window.localStorage.getItem('riverline.desktop.syncFolder.v1') ?? ''
        : '';
    } catch {
      return '';
    }
  });
  const [detectedModels, setDetectedModels] = useState<readonly DetectedOnnxModel[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wipeButtonRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef(true);

  const refreshCounts = useCallback(async () => {
    const next = await repo.getStorageCounts();
    if (mountedRef.current) {
      setCounts(next);
    }
  }, [repo]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshCounts();

    const navStorage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!navStorage || typeof navStorage.persisted !== 'function') {
      setPersistState('unsupported');
      return () => {
        mountedRef.current = false;
      };
    }

    let cancelled = false;
    void navStorage
      .persisted()
      .then((granted) => {
        if (!cancelled && mountedRef.current) {
          setPersistState(granted ? 'granted' : 'not_granted');
        }
      })
      .catch(() => {
        if (!cancelled && mountedRef.current) {
          setPersistState('unsupported');
        }
      });

    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, [refreshCounts]);

  useEffect(() => {
    if (!isDesktop || !syncFolder) {
      setDetectedModels([]);
      return;
    }
    void scanDesktopModelsFolder(syncFolder)
      .then((models) => {
        if (mountedRef.current) setDetectedModels(models);
      })
      .catch(() => {
        if (mountedRef.current) setDetectedModels([]);
      });
  }, [isDesktop, syncFolder]);

  const handlePickSyncFolder = async () => {
    const picked = await pickDesktopSyncFolder();
    if (!picked || !mountedRef.current) return;
    setSyncFolder(picked);
    try {
      window.localStorage.setItem('riverline.desktop.syncFolder.v1', picked);
    } catch {
      // Ignore storage quota
    }
  };

  const handleDesktopFolderBackup = async () => {
    if (!syncFolder) return;
    try {
      const bundle = await withKeptSpots(await repo.exportBundle());
      const writtenPath = await writeDesktopBackup(syncFolder, JSON.stringify(bundle, null, 2));
      if (mountedRef.current) {
        setBackupFeedback({ kind: 'ok', message: loc(`Backup saved to ${writtenPath}`, `Копия сохранена: ${writtenPath}`, `הגיבוי נשמר: ${writtenPath}`) });
      }
    } catch (err) {
      if (mountedRef.current) {
        setBackupFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : loc('The backup could not be saved.', 'Не удалось сохранить копию.', 'לא ניתן לשמור את הגיבוי.'),
        });
      }
    }
  };

  const handleDesktopFolderRestore = async () => {
    if (!syncFolder) return;
    try {
      const raw = await readDesktopBackup(syncFolder);
      if (!raw) {
        if (mountedRef.current) {
          setBackupFeedback({
            kind: 'error',
            message: loc('There is no riverline-backup.json in this folder.', 'В этой папке нет файла riverline-backup.json.', 'אין קובץ riverline-backup.json בתיקייה הזו.'),
          });
        }
        return;
      }
      const result = await repo.importBundle(raw);
      if (result.ok) await restoreKeptSpots(raw);
      if (!mountedRef.current) return;
      if (result.ok) {
        resetAllSharedStores();
        await refreshCounts();
        setBackupFeedback({
          kind: 'ok',
          message: t('settings.data.importSuccess', {
            imported: result.importedCount,
            skipped: result.skippedDuplicates,
          }),
        });
      } else {
        setBackupFeedback({ kind: 'error', message: loc('This file is not a Riverline backup.', 'Это не резервная копия Riverline.', 'הקובץ אינו גיבוי של Riverline.') });
      }
    } catch (err) {
      if (mountedRef.current) {
        setBackupFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : loc('The backup could not be restored.', 'Не удалось восстановить копию.', 'לא ניתן לשחזר את הגיבוי.'),
        });
      }
    }
  };

  const handleExport = async () => {
    const bundle = await withKeptSpots(await repo.exportBundle());
    const json = JSON.stringify(bundle, null, 2);
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `riverline-backup-${dateStamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
    if (mountedRef.current) {
      setBackupFeedback({
        kind: 'ok',
        message: t('settings.data.exportSuccess', { count: bundle.events.length }),
      });
    }
  };

  const handleImportChange = async (event: TargetedEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    try {
      const text = await readFileAsText(file);
      const result = await repo.importBundle(text);
      if (result.ok) await restoreKeptSpots(text);
      if (!mountedRef.current) return;
      if (result.ok) {
        resetAllSharedStores();
        await refreshCounts();
        if (mountedRef.current) {
          setBackupFeedback({
            kind: 'ok',
            message: t('settings.data.importSuccess', {
              imported: result.importedCount,
              skipped: result.skippedDuplicates,
            }),
          });
        }
      } else {
        setBackupFeedback({
          kind: 'error',
          message: t('settings.data.importError', {
            reason: result.detail || result.errorCode,
          }),
        });
      }
    } catch (err) {
      if (mountedRef.current) {
        setBackupFeedback({
          kind: 'error',
          message: t('settings.data.importError', {
            reason: err instanceof Error ? err.message : String(err),
          }),
        });
      }
    }
  };

  const handleRequestPersist = async () => {
    const navStorage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!navStorage || typeof navStorage.persist !== 'function') {
      setPersistState('unsupported');
      return;
    }
    try {
      const granted = await navStorage.persist();
      if (mountedRef.current) {
        setPersistState(granted ? 'granted' : 'declined');
      }
    } catch {
      if (mountedRef.current) {
        setPersistState('unsupported');
      }
    }
  };

  const handleConfirmWipe = async () => {
    if (wiping) return;
    setWiping(true);
    try {
      await repo.clearAllData();
      if (isDesktop) await removeKeptSolves();
      clearPinnedNotes();
      updateAppearance({ playerName: '', dailyStudyGoal: 10 });
      bumpSessionPadVersion();
      resetAllSharedStores();
      await refreshCounts();
      if (mountedRef.current) {
        setWipeOpen(false);
        setBackupFeedback({
          kind: 'ok',
          message: t('settings.data.wipeDone'),
        });
      }
    } finally {
      if (mountedRef.current) {
        setWiping(false);
      }
    }
  };

  const persistCopy =
    persistState === 'granted'
      ? t('settings.data.persistGranted')
      : persistState === 'declined'
        ? t('settings.data.persistDeclined')
        : persistState === 'unsupported'
          ? t('settings.data.persistUnsupported')
          : t('settings.data.persistNotGranted');

  const canRequestPersist =
    (persistState === 'not_granted' || persistState === 'declined') &&
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.persist === 'function';

  return (
    <div className={styles.stack}>
      <Panel as="div">
        <div className={styles.sectionFirst}>
          <div className={styles.sectionLabel}>{t('settings.data.countsHeading')}</div>
          <FactTileRow>
            <FactTile
              label={t('settings.data.savedHands')}
              value={counts ? counts.savedHands : null}
              decimals={0}
              loading={counts === null}
              instant
            />
            <FactTile
              label={t('settings.data.savedMatchups')}
              value={counts ? counts.savedMatchups : null}
              decimals={0}
              loading={counts === null}
              instant
            />
            <FactTile
              label={t('settings.data.nights')}
              value={counts ? counts.nights : null}
              decimals={0}
              loading={counts === null}
              instant
            />
            <FactTile
              label={t('settings.data.trainingSessions')}
              value={counts ? counts.trainingSessions : null}
              decimals={0}
              loading={counts === null}
              instant
            />
          </FactTileRow>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionLabel}>{t('settings.data.backupHeading')}</div>
          <div className={styles.chipRow}>
            <Button variant="primary" onClick={() => void handleExport()}>
              {t('settings.data.exportBtn')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className={styles.hiddenInput}
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => void handleImportChange(e)}
            />
            <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
              {t('settings.data.importBtn')}
            </Button>
          </div>
          {backupFeedback && (
            <div
              className={
                backupFeedback.kind === 'error' ? styles.alertBox : styles.statusBox
              }
              role={backupFeedback.kind === 'error' ? 'alert' : 'status'}
            >
              {backupFeedback.message}
            </div>
          )}
        </div>
      </Panel>

      {isDesktop && <SettingsSpacePanel />}

      {isDesktop && (
        <Panel
          as="div"
          title={loc('Backup folder', 'Папка для копий', 'תיקיית גיבוי')}
        >
          <p className={styles.bodyText}>
            {loc('Pick a folder for your backups. A folder that OneDrive or Google Drive already syncs keeps a copy off this computer.', 'Выберите папку для копий. Если её синхронизирует OneDrive или Google Drive, копия будет и вне этого компьютера.', 'בחר תיקייה לגיבויים. תיקייה שמסונכרנת עם OneDrive או Google Drive שומרת עותק מחוץ למחשב הזה.')}
          </p>
          {syncFolder && <p className={styles.bodyText}>{syncFolder}</p>}
          <div className={styles.chipRow}>
            <Button variant="secondary" onClick={() => void handlePickSyncFolder()}>
              {syncFolder ? loc('Change folder', 'Сменить папку', 'שנה תיקייה') : loc('Choose a folder', 'Выбрать папку', 'בחר תיקייה')}
            </Button>
            {syncFolder && (
              <>
                <Button variant="primary" onClick={() => void handleDesktopFolderBackup()}>
                  {loc('Save a backup', 'Сохранить копию', 'שמור גיבוי')}
                </Button>
                <Button variant="secondary" onClick={() => void handleDesktopFolderRestore()}>
                  {loc('Restore', 'Восстановить', 'שחזר')}
                </Button>
              </>
            )}
          </div>
          {detectedModels.length > 0 && (
            <p className={styles.bodyText}>
              {loc('Solver models in this folder:', 'Модели солвера в этой папке:', 'מודלי סולבר בתיקייה זו:')}{' '}
              <bdi dir="ltr">{detectedModels.map((m) => m.fileName).join(', ')}</bdi>
            </p>
          )}
        </Panel>
      )}

      <div className={styles.grid}>
        <Panel as="div">
          <div className={styles.sectionFirst}>
            <div className={styles.sectionLabel}>{t('settings.data.persistHeading')}</div>
            <p className={styles.bodyText}>{persistCopy}</p>
            {canRequestPersist && (
              <div className={styles.chipRow}>
                <Button variant="secondary" onClick={() => void handleRequestPersist()}>
                  {t('settings.data.persistRequestBtn')}
                </Button>
              </div>
            )}
          </div>
        </Panel>

        <Panel as="div">
          <div className={styles.sectionFirst}>
            <div className={styles.sectionLabel}>{t('settings.data.wipeHeading')}</div>
            <p className={styles.bodyText}>{t('settings.data.wipeWarning')}</p>
            <div className={styles.chipRow}>
              <Button
                variant="danger"
                buttonRef={(el) => {
                  wipeButtonRef.current = el;
                }}
                onClick={() => setWipeOpen(true)}
              >
                {t('settings.data.wipeBtn')}
              </Button>
            </div>
          </div>
        </Panel>
      </div>

      <Dialog
        open={wipeOpen}
        onClose={() => setWipeOpen(false)}
        title={t('settings.data.wipeDialogTitle')}
        description={t('settings.data.wipeDialogDesc')}
        confirmPhrase={t('settings.data.wipeConfirmPhrase')}
        confirmLabel={t('settings.data.wipeConfirmBtn')}
        returnFocusTo={wipeButtonRef.current}
        onConfirm={() => void handleConfirmWipe()}
      />
    </div>
  );
}
