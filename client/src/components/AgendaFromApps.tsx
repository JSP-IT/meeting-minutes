// "Add from other apps": agenda topics from the upcoming items of the other JSP-IT Business Suite apps (contract
// deadlines, document renewals, loans, follow-ups, bookings...), through this app's own server. Text from the other apps
// is rendered as plain text (React escapes it), and only http(s) links are followed.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { CalendarPlus, ExternalLink, Link2, X } from 'lucide-react';
import { api } from '../api/client.ts';
import type { AddTopicState, AddTopicsResult, AgendaSource, MeetingDetail, UpcomingItems } from '../api/types.ts';
import { suiteAppName } from '../i18n/app-names.ts';
import { useI18n, type MessageKey } from '../i18n/index.tsx';
import { ErrorNotice, Loading, Notice } from './ui.tsx';
import { isHttpUrl } from './SuiteTasks.tsx';

/** The single sign-on address that comes back to the current page. */
function useSignInUrl(): string {
  const location = useLocation();
  return `/auth/oidc/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

/** "From <app>" under a topic that came from another app, linking to the item there. */
export function AgendaSourceLine({ source }: { source: AgendaSource }) {
  const { t, locale } = useI18n();
  const label = t('agendaFrom.from', { app: suiteAppName(source.app, locale, source.appName) });
  return (
    <p className="agenda-source">
      <Link2 size={14} aria-hidden="true" />
      {isHttpUrl(source.url) ? (
        <a href={source.url} target="_blank" rel="noopener noreferrer">
          {label} <ExternalLink size={12} aria-hidden="true" />
          <span className="visually-hidden"> {t('suiteTask.newTab')}</span>
        </a>
      ) : (
        <span>{label}</span>
      )}
    </p>
  );
}

/** Why picked items were not added, by the state of their app's answer. */
const FAILURES: Partial<Record<AddTopicState, MessageKey>> = {
  not_found: 'agendaFrom.notFound',
  forbidden: 'agendaFrom.forbidden',
  unsupported: 'agendaFrom.failed',
  unavailable: 'agendaFrom.failed',
};

/** A picked item: its app and id, and what the dialog shows of it. */
interface Pick {
  app: string;
  id: string;
  appName: string;
  title: string;
}

const keyOf = (app: string, id: string) => `${app}\n${id}`;

/**
 * The dialog that lists the other apps' upcoming items around the meeting, grouped by app, and adds the chosen ones to
 * the meeting's agenda. `onChanged` gets the meeting after an addition; `onDone` closes the dialog with a message.
 */
export function AgendaFromAppsDialog({
  meeting,
  onClose,
  onChanged,
  onDone,
}: {
  meeting: MeetingDetail;
  onClose: () => void;
  onChanged: (m: MeetingDetail) => void;
  onDone: (message: string) => void;
}) {
  const { t, locale, formatDate } = useI18n();
  const titleId = useId();
  const signInUrl = useSignInUrl();
  const dialog = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<UpcomingItems | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [chosen, setChosen] = useState<Map<string, Pick>>(new Map());
  const [busy, setBusy] = useState(false);
  const [signInAgain, setSignInAgain] = useState(false);
  const [messages, setMessages] = useState<{ kind: 'success' | 'info' | 'error'; text: string }[]>([]);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setData(null);
    setLoadError(null);
    api
      .get<UpcomingItems>(`/api/meetings/${meeting.id}/agenda/suite-items`)
      .then((d) => live && setData(d))
      .catch((e: unknown) => live && setLoadError(e));
    return () => {
      live = false;
    };
  }, [meeting.id, reload]);

  useEffect(() => {
    dialog.current?.focus();
  }, []);

  const sources = data?.sources ?? [];
  // An app without a role for the person, or without the endpoint, is left out like in the other suite features.
  const usable = sources.filter((s) => s.state === 'ok' && s.app && s.items.length > 0);
  const unavailable = sources.filter((s) => s.state === 'unavailable');
  const signIn = !!data?.signIn || signInAgain;

  const toggle = (pick: Pick, on: boolean) =>
    setChosen((current) => {
      const next = new Map(current);
      if (on) next.set(keyOf(pick.app, pick.id), pick);
      else next.delete(keyOf(pick.app, pick.id));
      return next;
    });

  const add = async () => {
    const picks = [...chosen.values()];
    if (picks.length === 0) return;
    setBusy(true);
    setMessages([]);
    setSignInAgain(false);
    try {
      const res = await api.post<AddTopicsResult>(`/api/meetings/${meeting.id}/agenda/suite-items`, { items: picks.map(({ app, id }) => ({ app, id })) });
      if (res.state !== 'ok') {
        setSignInAgain(true);
        return;
      }
      onChanged(res.meeting);
      const added = res.results.filter((r) => r.state === 'added').length;
      const already = res.results.filter((r) => r.state === 'already').length;
      // Failures grouped by app and reason, naming the items.
      const failed = new Map<string, { key: MessageKey; app: string; titles: string[] }>();
      for (const r of res.results) {
        if (r.state === 'sign_in') setSignInAgain(true);
        const key = FAILURES[r.state];
        if (!key) continue;
        const pick = chosen.get(keyOf(r.app, r.id));
        const group = `${r.state} ${r.app}`;
        const entry = failed.get(group) ?? { key, app: suiteAppName(r.app, locale, pick?.appName), titles: [] };
        entry.titles.push(pick?.title ?? r.id);
        failed.set(group, entry);
      }
      const done = added > 0 ? t('agendaFrom.done', { n: added }) : already > 0 ? t('agendaFrom.nothingNew') : '';
      if (failed.size === 0 && !res.results.some((r) => r.state === 'sign_in')) {
        onDone(done);
        return;
      }
      setMessages([
        ...(done ? [{ kind: added > 0 ? ('success' as const) : ('info' as const), text: done }] : []),
        ...[...failed.values()].map((f) => ({ kind: 'error' as const, text: t(f.key, { app: f.app, titles: f.titles.join(', ') }) })),
      ]);
      setChosen(new Map());
      setReload((n) => n + 1);
      dialog.current?.focus();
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

  /** The day (and the time of a timed item) and the app's detail, as one line. */
  const when = (i: UpcomingItems['sources'][number]['items'][number]) => (i.allDay ? formatDate(i.date) : `${formatDate(i.date)} ${i.time.slice(11, 16)}`);

  return (
    <div className="modal-backdrop">
      <div className="modal modal--wide" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialog} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="modal__header">
          <h2 id={titleId}>{t('agendaFrom.dialogTitle')}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t('common.cancel')}>
            <X size={18} />
          </button>
        </div>
        <p className="modal__subject">{meeting.title}</p>
        {data && <p className="field__hint">{t('agendaFrom.intro', { from: formatDate(data.from), to: formatDate(data.to) })}</p>}
        <ErrorNotice error={loadError} />
        {messages.map((m, i) => (
          <Notice key={i} kind={m.kind}>
            {m.text}
          </Notice>
        ))}
        {signIn && (
          <Notice kind="warning">
            {t('agendaFrom.signIn')} <a href={signInUrl}>{t('suiteTask.signInLink')}</a>
          </Notice>
        )}
        {!data && !loadError && <Loading />}
        {unavailable.map((s, i) => (
          <Notice key={`u${i}`} kind="info">
            {t('agendaFrom.unavailable', { app: s.name })}
          </Notice>
        ))}
        {data && !data.signIn && usable.length === 0 && <p>{t('agendaFrom.none')}</p>}
        {usable.map((s) => (
          <fieldset key={s.app} className="task-targets">
            <legend>{suiteAppName(s.app!, locale, s.name)}</legend>
            {s.items.map((i) => {
              const pick = { app: s.app!, id: i.id, appName: s.name, title: i.title };
              const key = keyOf(pick.app, pick.id);
              const detail = [when(i), i.detail, i.added ? t('agendaFrom.added') : ''].filter(Boolean).join(' · ');
              return (
                <label key={key} className={`task-target${i.added ? ' task-target--disabled' : ''}`}>
                  <input type="checkbox" checked={i.added || chosen.has(key)} disabled={i.added || busy} onChange={(e) => toggle(pick, e.target.checked)} />
                  <span>
                    <span className="task-target__title">{i.title}</span>
                    <span className="task-target__detail">{detail}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        ))}
        <div className="form-actions">
          <button type="button" className="button button--primary" disabled={chosen.size === 0 || busy} onClick={() => void add()}>
            <CalendarPlus size={16} aria-hidden="true" /> {busy ? t('agendaFrom.adding') : chosen.size > 0 ? `${t('agendaFrom.confirm')} (${chosen.size})` : t('agendaFrom.confirm')}
          </button>
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
