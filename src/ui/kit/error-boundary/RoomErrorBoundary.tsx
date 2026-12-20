import { Component, type ComponentChildren } from 'preact';
import { exportDiagnosticBundle, recordDiagnostic } from '../../../domain/diagnostics/flightRecorder';
import { loc } from '../../../i18n';
import { Button } from '../button/Button';
import styles from './RoomErrorBoundary.module.css';

interface RoomErrorBoundaryProps {
  readonly roomKey: string;
  readonly onGoHome?: () => void;
  readonly children: ComponentChildren;
}

interface RoomErrorBoundaryState {
  readonly error: Error | null;
  readonly copied: boolean;
  readonly roomKey: string;
}

/**
 * Per-room crash shield: isolates unexpected runtime exceptions inside a single room
 * so the dock, navigation, and other rooms remain responsive with zero white-screen loss.
 */
export class RoomErrorBoundary extends Component<RoomErrorBoundaryProps, RoomErrorBoundaryState> {
  override state: RoomErrorBoundaryState = { error: null, copied: false, roomKey: this.props.roomKey };

  static override getDerivedStateFromError(error: Error): Partial<RoomErrorBoundaryState> {
    return { error, copied: false };
  }

  override componentDidCatch(error: Error): void {
    recordDiagnostic('error', `Room crash in ${this.props.roomKey}: ${error.message}`, error.stack);
  }

  // Leaving the crashed room clears the error before the next render.
  static override getDerivedStateFromProps(
    props: RoomErrorBoundaryProps,
    state: RoomErrorBoundaryState,
  ): Partial<RoomErrorBoundaryState> | null {
    if (props.roomKey === state.roomKey) return null;
    return { error: null, copied: false, roomKey: props.roomKey };
  }

  override render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;

    return (
      <section className={styles.card} role="alert">
        <h2 className={styles.title}>
          {loc(
            'This view hit an unexpected error',
            'В этом разделе произошла ошибка',
            'אירעה שגיאה בלתי צפויה בתצוגה זו',
          )}
        </h2>
        <p className={styles.desc}>
          {loc(
            'Your saved hands, settings, and other rooms are safe. Retry this view or return Home.',
            'Ваши сохранённые раздачи, настройки и другие разделы в безопасности. Повторите попытку или вернитесь домой.',
            'הידיים השמורות, ההגדרות ושאר המסכים בטוחים. נסה שוב או חזור למסך הבית.',
          )}
        </p>
        <pre className={styles.detail}>{error.message || String(error)}</pre>
        <div className={styles.actions}>
          <Button
            variant="primary"
            onClick={() => this.setState({ error: null, copied: false })}
          >
            {loc('Retry view', 'Повторить', 'נסה שוב')}
          </Button>
          {this.props.onGoHome && (
            <Button
              variant="secondary"
              onClick={() => {
                this.setState({ error: null, copied: false });
                this.props.onGoHome?.();
              }}
            >
              {loc('Go Home', 'На главную', 'חזרה לבית')}
            </Button>
          )}
          <Button
            variant="secondary"
            confirmed={copied}
            onClick={() => {
              const report = exportDiagnosticBundle();
              if (navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(report).then(() => {
                  this.setState({ copied: true });
                });
              }
            }}
          >
            {copied
              ? loc('Copied diagnostics', 'Диагностика скопирована', 'האבחון הועתק')
              : loc('Copy diagnostic bundle', 'Скопировать диагностику', 'העתק אבחון')}
          </Button>
        </div>
      </section>
    );
  }
}
