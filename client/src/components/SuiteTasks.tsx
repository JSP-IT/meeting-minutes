// "Send as a task": action items as tasks in other JSP-IT Business Suite apps, through this app's own server. Text
// from the other apps is rendered as plain text (React escapes it), and only http(s) links are followed.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { CheckCircle2, Circle, ExternalLink, Send, X, XCircle } from 'lucide-react';
import { api } from '../api/client.ts';
import type { ActionItem, SendTaskResult, SendTaskState, SentTask, TaskStatusRefresh, TaskTargets } from '../api/types.ts';
import { suiteAppName } from '../i18n/app-names.ts';
import { useI18n, type MessageKey } from '../i18n/index.tsx';
import { ErrorNotice, Loading, Notice } from './ui.tsx';

/** True for an absolute http(s) URL. */
export function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/** The single sign-on address that comes back to the current page. */
function useSignInUrl(): string {
  const location = useLocation();
  return `/auth/oidc/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

/** The task's status in the other app, with text and icon (never colour alone). */
function TaskStatusBadge({ task }: { task: SentTask }) {
  const { t, formatDate } = useI18n();
  if (!task.status) return null;
  const text =
    task.status === 'done'
      ? task.doneAt
        ? t('suiteTask.status.doneOn', { date: formatDate(task.doneAt) })
        : t('suiteTask.status.done')
      : t(task.status === 'cancelled' ? 'suiteTask.status.cancelled' : 'suiteTask.status.open');
  const Icon = task.status === 'done' ? CheckCircle2 : task.status === 'cancelled' ? XCircle : Circle;
  return (
    <span className={`task-status task-status--${task.status}`}>
      <Icon size={12} aria-hidden="true" /> {text}
    </span>
  );
}

/** "Sent to <app>" lines of an action item, each linking to the task in its app, with the task's status there. */
export function SentTasks({ tasks }: { tasks: SentTask[] | undefined }) {
  const { t, locale, formatDate } = useI18n();
  if (!tasks?.length) return null;
  return (
    <ul className="sent-tasks">
      {tasks.map((s) => {
        const label = t('suiteTask.sent', { app: suiteAppName(s.app, locale, s.appName) });
        return (
          <li key={s.app}>
            <Send size={14} aria-hidden="true" />
            {isHttpUrl(s.url) ? (
              <a href={s.url} target="_blank" rel="noopener noreferrer">
                {label} <ExternalLink size={12} aria-hidden="true" />
                <span className="visually-hidden"> {t('suiteTask.newTab')}</span>
              </a>
            ) : (
              <span>{label}</span>
            )}
            <TaskStatusBadge task={s} />
            <span className="sent-tasks__meta">
              {s.sentBy ? t('suiteTask.sentMeta', { date: formatDate(s.sentAt), name: s.sentBy }) : formatDate(s.sentAt)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Asks the server, once for each set of action items shown, to check the status of their tasks in the other apps
 * (it asks each task at most once a minute), and calls `onChanged` when something changed, so that the page loads
 * the action items again. Only for people who may edit action items, with the feature on, and only for action items
 * with tasks whose status may still change. Failures are left silent: the page shows what it knew.
 */
export function useTaskStatusRefresh(actions: ActionItem[] | null | undefined, enabled: boolean, onChanged: () => unknown): void {
  const ids = (actions ?? [])
    .filter((a) => (a.sentTasks ?? []).some((s) => s.status !== 'done' && s.status !== 'cancelled'))
    .map((a) => a.id)
    .slice(0, 500);
  const key = enabled ? ids.join(',') : '';
  const asked = useRef('');
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });
  useEffect(() => {
    if (!key || asked.current === key) return;
    asked.current = key;
    api
      .post<TaskStatusRefresh>('/api/suite-tasks/status', { actionIds: key.split(',').map(Number) })
      .then((res) => {
        if (res.changed > 0) void changed.current();
      })
      .catch(() => undefined);
  }, [key]);
}

const FAILURES: Record<Exclude<SendTaskState, 'ok' | 'sign_in'>, MessageKey> = {
  forbidden: 'suiteTask.forbidden',
  not_found: 'suiteTask.notFound',
  unsupported: 'suiteTask.failed',
  unavailable: 'suiteTask.failed',
  unknown_app: 'suiteTask.failed',
};

/** The dialog that loads the targets of every app, lets the person pick one and sends the action item there. */
export function SendTaskDialog({ action, onClose, onSent }: { action: ActionItem; onClose: () => void; onSent: (r: SendTaskResult) => void }) {
  const { t, locale } = useI18n();
  const titleId = useId();
  const signInUrl = useSignInUrl();
  const dialog = useRef<HTMLDivElement>(null);
  const [targets, setTargets] = useState<TaskTargets | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ state: Exclude<SendTaskState, 'ok'>; app: string } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setTargets(null);
    setLoadError(null);
    api
      .get<TaskTargets>('/api/suite-tasks/targets')
      .then((d) => live && setTargets(d))
      .catch((e: unknown) => live && setLoadError(e));
    return () => {
      live = false;
    };
  }, [reload]);

  useEffect(() => {
    dialog.current?.focus();
  }, []);

  const sources = targets?.sources ?? [];
  // An app that answers with no targets (the person may not add tasks there) is left out, like one without a role.
  const usable = sources.filter((s) => s.state === 'ok' && s.app && s.targets.length > 0);
  const unavailable = sources.filter((s) => s.state === 'unavailable');
  const [app, target] = choice ? (choice.split('/') as [string, string]) : ['', ''];
  const appName = suiteAppName(app, locale, sources.find((s) => s.app === app)?.name);
  const sentTo = new Set((action.sentTasks ?? []).map((s) => s.app));

  const send = async () => {
    if (!app || !target) return;
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.post<SendTaskResult>(`/api/actions/${action.id}/suite-task`, { app, target });
      if (res.state === 'ok') {
        onSent(res);
        return;
      }
      setFailure({ state: res.state, app: appName });
      if (res.state === 'not_found') {
        setChoice('');
        setReload((n) => n + 1);
      }
    } catch (err) {
      setLoadError(err);
    } finally {
      setBusy(false);
    }
  };

  /** Escape closes; Tab stays inside the dialog. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !dialog.current) return;
    const focusable = [...dialog.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])')];
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const signIn = targets?.signIn || failure?.state === 'sign_in';

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialog} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="modal__header">
          <h2 id={titleId}>{t('suiteTask.dialogTitle')}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t('common.cancel')}>
            <X size={18} />
          </button>
        </div>
        <p className="modal__subject">{action.title}</p>
        <p className="field__hint">{t('suiteTask.intro')}</p>
        <ErrorNotice error={loadError} />
        {signIn && (
          <Notice kind="warning">
            {t('suiteTask.signIn')} <a href={signInUrl}>{t('suiteTask.signInLink')}</a>
          </Notice>
        )}
        {failure && failure.state !== 'sign_in' && <Notice kind="error">{t(FAILURES[failure.state], { app: failure.app })}</Notice>}
        {!targets && !loadError && <Loading />}
        {unavailable.map((s, i) => (
          <Notice key={`u${i}`} kind="info">
            {t('suiteTask.unavailable', { app: s.name })}
          </Notice>
        ))}
        {targets && !targets.signIn && usable.length === 0 && unavailable.length === 0 && <p>{t('suiteTask.none')}</p>}
        {usable.map((s) => (
          <fieldset key={s.app} className="task-targets">
            <legend>{suiteAppName(s.app!, locale, s.name)}</legend>
            {sentTo.has(s.app!) && <p className="field__hint">{t('suiteTask.alreadySent')}</p>}
            {s.targets.map((target) => {
              const value = `${s.app}/${target.id}`;
              return (
                <label key={value} className="task-target">
                  <input type="radio" name="task-target" value={value} checked={choice === value} onChange={() => setChoice(value)} />
                  <span>
                    <span className="task-target__title">{target.title}</span>
                    {target.detail && <span className="task-target__detail">{target.detail}</span>}
                  </span>
                </label>
              );
            })}
          </fieldset>
        ))}
        <div className="form-actions">
          <button type="button" className="button button--primary" disabled={!choice || busy} onClick={() => void send()}>
            <Send size={16} aria-hidden="true" /> {busy ? t('suiteTask.sending') : t('suiteTask.confirm')}
          </button>
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
