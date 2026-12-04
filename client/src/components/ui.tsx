import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Circle, CircleDot, Clock, Archive, XCircle, CalendarCheck } from 'lucide-react';
import { ApiError } from '../api/client.ts';
import type { ActionState, MeetingStatus } from '../api/types.ts';
import { useI18n, type Translate } from '../i18n/index.tsx';

export function errorMessage(err: unknown, t: Translate): string {
  if (err instanceof ApiError) {
    if (err.status === 0) return t('common.networkError');
    if (err.status === 403) return t('common.forbidden');
    if (err.status === 404) return t('common.notFound');
    if (err.status === 400 && err.issues.length) return t('common.fixErrors');
    if (err.status === 409) return err.message;
  }
  return t('common.error');
}

/** Loads data with loading/error state. `reload` re-runs the loader. */
export function useLoader<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await run();
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(e);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [run]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, setData, error, loading, reload };
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-header__text">
        <h1>{title}</h1>
        {subtitle && <p className="page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  );
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section className={`card ${className}`} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className="card__header">
          {title && <h2 id={id}>{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty__icon" aria-hidden="true">{icon}</div>}
      <p>{children}</p>
    </div>
  );
}

export function Loading() {
  const { t } = useI18n();
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      {t('common.loading')}
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'success' | 'warning'; children: ReactNode }) {
  return (
    <div className={`notice notice--${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function ErrorNotice({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!error) return null;
  return <Notice kind="error">{errorMessage(error, t)}</Notice>;
}

interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
  optional?: boolean;
  className?: string;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
}

/** A labelled form field with hint and error text wired up for assistive technology. */
export function Field({ label, hint, error, optional, className = '', children }: FieldProps) {
  const { t } = useI18n();
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className}`}>
      <label htmlFor={id}>
        {label}
        {optional && <span className="field__optional"> ({t('common.optional')})</span>}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && (
        <p id={hintId} className="field__hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="field__error">
          {error}
        </p>
      )}
    </div>
  );
}

export function MeetingStatusBadge({ status, archived }: { status: MeetingStatus; archived?: boolean }) {
  const { t } = useI18n();
  const icon = status === 'held' ? <CalendarCheck size={14} /> : status === 'cancelled' ? <XCircle size={14} /> : <Clock size={14} />;
  return (
    <span className="badges">
      <span className={`badge badge--meeting-${status}`}>
        <span aria-hidden="true">{icon}</span>
        {t(`status.${status}`)}
      </span>
      {archived && (
        <span className="badge badge--archived">
          <span aria-hidden="true">
            <Archive size={14} />
          </span>
          {t('status.archived')}
        </span>
      )}
    </span>
  );
}

export function ActionStateBadge({ state }: { state: ActionState }) {
  const { t } = useI18n();
  const icon =
    state === 'done' ? <CheckCircle2 size={14} /> : state === 'overdue' ? <AlertTriangle size={14} /> : state === 'in_progress' ? <CircleDot size={14} /> : <Circle size={14} />;
  return (
    <span className={`badge badge--action-${state}`}>
      <span aria-hidden="true">{icon}</span>
      {t(`state.${state}`)}
    </span>
  );
}

/** Announces short messages (e.g. "Saved") to screen readers and shows them briefly. */
export function useFlash(timeout = 3000): [string, (msg: string) => void] {
  const [msg, setMsg] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback(
    (m: string) => {
      setMsg(m);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setMsg(''), timeout);
    },
    [timeout],
  );
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return [msg, flash];
}

export function Flash({ message }: { message: string }) {
  return (
    <span className="flash" role="status" aria-live="polite">
      {message && (
        <>
          <CheckCircle2 size={16} aria-hidden="true" /> {message}
        </>
      )}
    </span>
  );
}

/** Today's date in the browser's time zone, YYYY-MM-DD. */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
