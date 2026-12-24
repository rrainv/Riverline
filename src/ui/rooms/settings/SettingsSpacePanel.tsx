import { useEffect, useRef, useState } from 'preact/hooks';
import {
  KEPT_LIMITS_MB,
  readSpaceUsed,
  removeKeptSolves,
  setKeptSolvesLimit,
  type SpaceUsed,
} from '../../../domain/solver/keptSolves';
import { formatNumber, loc } from '../../../i18n';
import { Button } from '../../kit/button/Button';
import { SegmentedControl } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { Dialog } from '../../kit/overlay/Overlay';
import { Panel } from '../../kit/panel/Panel';
import styles from '../SettingsRoom.module.css';

const MB = 1024 * 1024;

/** How much of this computer's disk Riverline's own files take, counted file by file. */
export function SettingsSpacePanel() {
  const [used, setUsed] = useState<SpaceUsed | null>(null);
  const [asking, setAsking] = useState(false);
  const removeRef = useRef<HTMLButtonElement | null>(null);
  const alive = useRef(true);
  const refresh = async () => {
    const next = await readSpaceUsed();
    if (alive.current) setUsed(next);
  };
  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, []);

  const total = used ? used.programBytes + used.dataBytes + used.solvesBytes : 0;
  const tile = (label: string, bytes: number | undefined) => (
    <FactTile label={label} value={bytes === undefined ? null : bytes / MB} decimals={1} unit="MB" loading={!used} instant />
  );
  return (
    <Panel as="div" title={loc('Space on this computer', 'Место на диске', 'מקום במחשב')}>
      <FactTileRow>
        {tile(loc('Riverline in all', 'Всего Riverline', 'Riverline בסך הכול'), used ? total : undefined)}
        {tile(loc('Program and networks', 'Программа и нейросети', 'התוכנה והרשתות'), used?.programBytes)}
        {tile(loc('Your data and app cache', 'Ваши данные и кэш', 'הנתונים שלך ומטמון'), used?.dataBytes)}
        {tile(loc('Kept solves', 'Сохранённые расчёты', 'פתרונות שמורים'), used?.solvesBytes)}
      </FactTileRow>
      {used && (
        <>
          <p className={styles.bodyText}>
            {loc(
              `Exactly ${formatNumber(total)} bytes. Solves kept: ${formatNumber(used.solvesCount)}.`,
              `Точно: ${formatNumber(total)} байт. Сохранено расчётов: ${formatNumber(used.solvesCount)}.`,
              `בדיוק ${formatNumber(total)} בתים. פתרונות שמורים: ${formatNumber(used.solvesCount)}.`,
            )}
          </p>
          <div className={styles.sectionLabel}>{loc('Room for kept solves', 'Место для расчётов', 'מקום לפתרונות')}</div>
          <SegmentedControl
            ariaLabel={loc('Room for kept solves', 'Место для расчётов', 'מקום לפתרונות')}
            options={KEPT_LIMITS_MB.map((mb) => ({ value: String(mb), label: mb < 1024 ? `${mb} MB` : `${mb / 1024} GB` }))}
            value={String(Math.round(used.limitBytes / MB))}
            onChange={(mb) => void setKeptSolvesLimit(Number(mb)).then(refresh)}
          />
          <p className={styles.bodyText}>
            {loc(
              'When it is full, the oldest answers go first and pinned ones stay. A spot whose answer is gone stays in the list and can be solved again.',
              'Когда место кончается, первыми удаляются самые старые ответы, закреплённые остаются. Спот остаётся в списке, его можно посчитать заново.',
              'כשהמקום נגמר, התשובות הישנות נמחקות קודם והמוצמדות נשארות. המצב נשאר ברשימה ואפשר לפתור אותו שוב.',
            )}
          </p>
          <div className={styles.chipRow}>
            <Button
              variant="secondary"
              disabled={used.solvesCount === 0}
              buttonRef={(el) => {
                removeRef.current = el;
              }}
              onClick={() => setAsking(true)}
            >
              {loc('Remove all kept solves', 'Удалить все расчёты', 'הסר את כל הפתרונות')}
            </Button>
          </div>
        </>
      )}
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={loc('Remove all kept solves?', 'Удалить все сохранённые расчёты?', 'להסיר את כל הפתרונות השמורים?')}
        description={loc(
          'Pinned ones too. Your hands, nights and training are not touched.',
          'Закреплённые тоже. Раздачи, вечера и тренировки не изменятся.',
          'גם המוצמדים. הידיים, הערבים והאימונים לא ישתנו.',
        )}
        confirmLabel={loc('Remove all', 'Удалить все', 'הסר הכול')}
        returnFocusTo={removeRef.current}
        onConfirm={() => {
          setAsking(false);
          void removeKeptSolves().then(refresh);
        }}
      />
    </Panel>
  );
}
