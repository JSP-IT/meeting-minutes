// The project and the customer that a meeting is about, chosen from Project Management and the customer directories of
// Business Suite through this app's own server. Text from the other apps is rendered as plain text (React escapes it),
// and only http(s) links are followed.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { Building2, ExternalLink, FolderKanban, Search, X } from 'lucide-react';
import { api } from '../api/client.ts';
import type { MeetingDetail, ReferenceOptions, SetReferenceResult, SetReferenceState, SuiteReference } from '../api/types.ts';
import { suiteAppName } from '../i18n/app-names.ts';
import { useI18n, type MessageKey } from '../i18n/index.tsx';
import { ErrorNotice, Loading, Notice } from './ui.tsx';
import { isHttpUrl } from './SuiteTasks.tsx';

type Kind = 'project' | 'customer';

const ICONS = { project: FolderKanban, customer: Building2 };

const TEXTS: Record<Kind, Record<'label' | 'choose' | 'dialog' | 'search' | 'intro' | 'none' | 'removeConfirm' | 'saved' | 'removed', MessageKey>> = {
  project: {
    label: 'reference.project',
    choose: 'reference.project.choose',
    dialog: 'reference.project.dialog',
    search: 'reference.project.search',
    intro: 'reference.project.intro',
    none: 'reference.project.none',
    removeConfirm: 'reference.project.removeConfirm',
    saved: 'reference.project.saved',
    removed: 'reference.project.removed',
  },
  customer: {
    label: 'reference.customer',
    choose: 'reference.customer.choose',
    dialog: 'reference.customer.dialog',
    search: 'reference.customer.search',
    intro: 'reference.customer.intro',
    none: 'reference.customer.none',
    removeConfirm: 'reference.customer.removeConfirm',
    saved: 'reference.customer.saved',
    removed: 'reference.customer.removed',
  },
};

const FAILURES: Partial<Record<SetReferenceState, MessageKey>> = {
  not_found: 'reference.notFound',
  forbidden: 'reference.forbidden',
  unsupported: 'reference.unsupported',
  unavailable: 'reference.unavailable',
};

/** The single sign-on address that comes back to the current page. */
function useSignInUrl(): string {
  const location = useLocation();
  return `/auth/oidc/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

function ReferenceName({ reference }: { reference: SuiteReference }) {
  const { t } = useI18n();
  if (!isHttpUrl(reference.url)) return <>{reference.name}</>;
  return (
    <a href={reference.url} target="_blank" rel="noopener noreferrer">
      {reference.name} <ExternalLink size={12} aria-hidden="true" />
      <span className="visually-hidden"> {t('suiteTask.newTab')}</span>
    </a>
  );
}

/** The project or the customer in the meeting's header, linked to its page in the other app. */
export function ReferenceFact({ kind, reference }: { kind: Kind; reference: SuiteReference | null | undefined }) {
  const { t } = useI18n();
  if (!reference) return null;
  const Icon = ICONS[kind];
  return (
    <span>
      <Icon size={16} aria-hidden="true" /> <span className="visually-hidden">{t(TEXTS[kind].label)}: </span>
      <ReferenceName reference={reference} />
    </span>
  );
}

/**
 * The project or the customer in the meeting's details: its name with a link, and for people who may edit, choosing,
 * changing and removing it. With `canChoose` false (the feature is off) a reference made earlier can still be removed.
 */
export function ReferenceSection({
  kind,
  meeting,
  readOnly,
  canChoose,
  onChanged,
}: {
  kind: Kind;
  meeting: MeetingDetail;
  readOnly: boolean;
  canChoose: boolean;
  onChanged: (m: MeetingDetail) => void;
}) {
  const { t, locale } = useI18n();
  const texts = TEXTS[kind];
  const titleId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const reference = meeting[kind] ?? null;
  const Icon = ICONS[kind];

  const remove = async () => {
    if (!reference || !window.confirm(t(texts.removeConfirm, { name: reference.name }))) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      const res = (await api.delete(`/api/meetings/${meeting.id}/${kind}`)) as unknown as { meeting: MeetingDetail };
      onChanged(res.meeting);
      setNotice(t(texts.removed));
      trigger.current?.focus();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="room-booking" aria-labelledby={titleId}>
      <h2 id={titleId} className="room-booking__title">
        <Icon size={18} aria-hidden="true" /> {t(texts.label)}
      </h2>
      <ErrorNotice error={error} />
      {notice && <Notice kind="success">{notice}</Notice>}
      <div className="room-booking__booked">
        {reference ? (
          <p>
            <strong>
              <ReferenceName reference={reference} />
            </strong>{' '}
            <span className="muted">{suiteAppName(reference.app, locale)}</span>
          </p>
        ) : (
          <p className="muted">{t(texts.intro)}</p>
        )}
        {!readOnly && (
          <div className="row-tools">
            {canChoose && (
              <button
                type="button"
                className="button button--small"
                ref={trigger}
                disabled={busy}
                onClick={() => {
                  setNotice('');
                  setError(null);
                  setOpen(true);
                }}
              >
                {t(reference ? 'reference.change' : texts.choose)}
                {reference && <span className="visually-hidden">: {t(texts.label)}</span>}
              </button>
            )}
            {reference && (
              <button type="button" className="button button--small" onClick={() => void remove()} disabled={busy}>
                {t('common.remove')}
                <span className="visually-hidden">: {t(texts.label)}</span>
              </button>
            )}
          </div>
        )}
      </div>
      {open && (
        <ChooseReferenceDialog
          kind={kind}
          meeting={meeting}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
          onChosen={(m) => {
            setOpen(false);
            onChanged(m);
            setNotice(t(texts.saved, { name: m[kind]?.name ?? '' }));
            trigger.current?.focus();
          }}
        />
      )}
    </section>
  );
}

/** The dialog that searches the other apps and makes the chosen record the meeting's project or customer. */
export function ChooseReferenceDialog({
  kind,
  meeting,
  onClose,
  onChosen,
}: {
  kind: Kind;
  meeting: MeetingDetail;
  onClose: () => void;
  onChosen: (m: MeetingDetail) => void;
}) {
  const { t, locale } = useI18n();
  const texts = TEXTS[kind];
  const titleId = useId();
  const inputId = useId();
  const signInUrl = useSignInUrl();
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  /** The search whose results are shown; the number makes the same search again. */
  const [search, setSearch] = useState({ q: '', n: 0 });
  const [data, setData] = useState<ReferenceOptions | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [failure, setFailure] = useState<{ state: SetReferenceState; app: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    api
      .get<ReferenceOptions>(`/api/meetings/${meeting.id}/${kind}/options?q=${encodeURIComponent(search.q)}`)
      .then((d) => live && setData(d))
      .catch((e: unknown) => live && setError(e));
    return () => {
      live = false;
    };
  }, [meeting.id, kind, search]);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const find = () => {
    setFailure(null);
    setSearch((s) => ({ q: text.trim(), n: s.n + 1 }));
  };

  const choose = async (app: string, appName: string, id: string, name: string) => {
    setBusy(true);
    setError(null);
    setFailure(null);
    try {
      const res = await api.put<SetReferenceResult>(`/api/meetings/${meeting.id}/${kind}`, { app, id, q: search.q });
      if (res.state === 'ok') {
        onChosen(res.meeting);
        return;
      }
      setFailure({ state: res.state, app: appName, name });
      dialog.current?.focus();
    } catch (err) {
      setError(err);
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

  const sources = data?.sources ?? [];
  const found = sources.filter((s) => s.state === 'ok' && s.app);
  const count = found.reduce((n, s) => n + s.items.length, 0);
  // An app without a role for the person, or without the endpoint, is told only when no app answered.
  const silent = sources.filter((s) => s.state === 'unavailable' || (found.length === 0 && s.state !== 'ok'));
  const signIn = !!data?.signIn || failure?.state === 'sign_in';

  return (
    <div className="modal-backdrop">
      <div className="modal modal--wide" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialog} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="modal__header">
          <h2 id={titleId}>{t(texts.dialog)}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t('common.cancel')}>
            <X size={18} />
          </button>
        </div>
        <p className="modal__subject">{meeting.title}</p>
        {/* Not a form of its own: the dialog is inside the form of the meeting's details. */}
        <div className="reference-search" role="search">
          <label htmlFor={inputId}>{t(texts.search)}</label>
          <div className="reference-search__row">
            <input
              id={inputId}
              ref={input}
              type="search"
              maxLength={100}
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                find();
              }}
            />
            <button type="button" className="button" onClick={find} disabled={busy}>
              <Search size={16} aria-hidden="true" /> {t('common.search')}
            </button>
          </div>
        </div>
        <ErrorNotice error={error} />
        {signIn && (
          <Notice kind="warning">
            {t('reference.signIn')} <a href={signInUrl}>{t('suiteTask.signInLink')}</a>
          </Notice>
        )}
        {failure && FAILURES[failure.state] && <Notice kind="error">{t(FAILURES[failure.state]!, { app: failure.app, name: failure.name })}</Notice>}
        {silent.map((s, i) => (
          <Notice key={i} kind="info">
            {t(FAILURES[s.state as SetReferenceState] ?? 'reference.unavailable', { app: s.name })}
          </Notice>
        ))}
        {!data && !error && <Loading />}
        <p className="visually-hidden" role="status">
          {data && found.length > 0 ? t('reference.found', { n: count }) : ''}
        </p>
        {data && found.length > 0 && count === 0 && <p>{t(texts.none)}</p>}
        {found
          .filter((s) => s.items.length > 0)
          .map((s) => (
            <section key={s.app} className="reference-results">
              <h3>{suiteAppName(s.app!, locale, s.name)}</h3>
              <ul>
                {s.items.map((o) => (
                  <li key={o.id}>
                    <span>
                      <span className="task-target__title">{o.name}</span>
                      {o.detail && <span className="task-target__detail">{o.detail}</span>}
                    </span>
                    <button type="button" className="button button--small" disabled={busy} onClick={() => void choose(s.app!, s.name, o.id, o.name)}>
                      {t('reference.use')}
                      <span className="visually-hidden">: {o.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        <div className="form-actions">
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
