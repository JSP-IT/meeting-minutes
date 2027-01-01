import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError, fieldErrors } from '../api/client.ts';
import type { DirectoryUser, DraftPreview, MeetingDetail } from '../api/types.ts';
import { useI18n, type MessageKey } from '../i18n/index.tsx';
import { Card, ErrorNotice, Field, Notice, PageHeader, useLoader } from '../components/ui.tsx';

/** The largest file that the server takes. */
const MAX_FILE_BYTES = 1024 * 1024;

/** Problems that have a text of their own; the others have the common ones. */
const PROBLEMS: Record<string, MessageKey> = {
  too_large: 'importMinutes.error.tooLarge',
  unreadable: 'importMinutes.error.unreadable',
  unsupported_format: 'importMinutes.error.format',
  unsupported_version: 'importMinutes.error.version',
  invalid_file: 'importMinutes.error.invalid',
  invalid_draft: 'importMinutes.error.draft',
  already_imported: 'importMinutes.error.already',
};

function DraftProblem({ error }: { error: unknown }) {
  const { t } = useI18n();
  const key = error instanceof ApiError ? PROBLEMS[error.code] : undefined;
  if (!key) return <ErrorNotice error={error} />;
  return <Notice kind="error">{t(key, { detail: (error as ApiError).message })}</Notice>;
}

/** A part of the draft that the person may edit or leave out. */
type Row<T> = T & { chosen: boolean };

/** The draft as the person has edited it. */
interface Edited {
  title: string;
  date: string;
  summary: string;
  topics: Row<{ title: string; notes: string }>[];
  decisions: Row<{ text: string }>[];
  actions: Row<{ title: string; assignee: string; dueOn: string }>[];
  participants: Row<{ name: string }>[];
}
type ListKey = 'topics' | 'decisions' | 'actions' | 'participants';

const editable = (d: DraftPreview['draft']): Edited => ({
  title: d.title,
  date: d.date ?? '',
  summary: d.summary,
  topics: d.topics.map((x) => ({ ...x, chosen: true })),
  decisions: d.decisions.map((text) => ({ text, chosen: true })),
  actions: d.actions.map((x) => ({ ...x, dueOn: x.dueOn ?? '', chosen: true })),
  participants: d.participants.map((name) => ({ name, chosen: true })),
});

/** A name as the server reads it. */
const nameOf = (s: string) => s.trim().replace(/\s+/g, ' ');

/** The rows of one list, each with a box for leaving it out. `at` is the row's place among the chosen ones. */
function Rows<T>({ rows, label, textOf, onChoose, children }: {
  rows: Row<T>[];
  label: (n: number) => string;
  textOf: (row: Row<T>) => string;
  onChoose: (i: number, chosen: boolean) => void;
  children: (row: Row<T>, i: number, at: number) => ReactNode;
}) {
  return (
    <ul className="editor-list">
      {rows.map((row, i) => (
        <li key={i} className="editor-item">
          <div className="editor-item__body import-row">
            <label className="checkbox">
              <input type="checkbox" checked={row.chosen} onChange={(e) => onChoose(i, e.target.checked)} />
              {label(i + 1)}
            </label>
            {row.chosen ? children(row, i, rows.slice(0, i).filter((x) => x.chosen).length) : <p className="muted">{textOf(row)}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * A meeting from a file of draft minutes (docs/minutes-draft.md). Choosing the file only shows what is in it. The person
 * corrects it and connects names to people of the app, and the meeting is made when the person confirms.
 */
export function ImportMinutesPage() {
  const { t, locale, formatDate } = useI18n();
  const navigate = useNavigate();
  const { data: directory } = useLoader(() => api.get<DirectoryUser[]>('/api/users/directory'), []);
  /** The file as it was read; it is sent again with the edited texts, and the server checks it again. */
  const [file, setFile] = useState<unknown>(null);
  const [imported, setImported] = useState<DraftPreview['imported']>(null);
  const [draft, setDraft] = useState<Edited | null>(null);
  const [noDate, setNoDate] = useState(false);
  /** The person of the app that the user has connected to each name. */
  const [people, setPeople] = useState<ReadonlyMap<string, number>>(new Map());
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const preview = async (content: unknown) => {
    const found = await api.post<DraftPreview>('/api/minutes-draft/preview', { file: content, lang: locale });
    setFile(content);
    setImported(found.imported);
    setDraft(found.imported ? null : editable(found.draft));
    setNoDate(found.draft.date === null);
  };

  const reset = () => {
    setDraft(null);
    setImported(null);
    setPeople(new Map());
    setError(null);
    setErrors({});
  };

  const read = async (chosen: File) => {
    reset();
    setBusy(true);
    try {
      if (chosen.size > MAX_FILE_BYTES) throw new ApiError(400, 'too_large', '');
      let content: unknown;
      try {
        content = JSON.parse(await chosen.text());
      } catch {
        throw new ApiError(400, 'unreadable', '');
      }
      await preview(content);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      // The same file can be chosen again after it has been corrected.
      if (input.current) input.current.value = '';
    }
  };

  const edit = (patch: Partial<Edited>) => setDraft((d) => d && { ...d, ...patch });
  const change = <K extends ListKey>(key: K, i: number, patch: Partial<Edited[K][number]>) =>
    setDraft((d) => d && { ...d, [key]: d[key].map((row, j) => (j === i ? { ...row, ...patch } : row)) });
  const choose = (key: ListKey) => (i: number, chosen: boolean) => change(key, i, { chosen });

  const topics = draft?.topics.filter((x) => x.chosen) ?? [];
  const decisions = draft?.decisions.filter((x) => x.chosen) ?? [];
  const actions = draft?.actions.filter((x) => x.chosen) ?? [];
  const participants = draft?.participants.filter((x) => x.chosen) ?? [];
  const names = [...new Set([...participants.map((x) => nameOf(x.name)), ...actions.map((x) => nameOf(x.assignee))])].filter(Boolean);
  const personOf = (name: string) => people.get(nameOf(name)) ?? null;
  const connect = (name: string, id: number | null) => {
    const next = new Map(people);
    if (id === null) next.delete(name);
    else next.set(name, id);
    setPeople(next);
  };
  const empty = topics.length + decisions.length + actions.length === 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const meeting = await api.post<MeetingDetail>('/api/minutes-draft/import', {
        file,
        lang: locale,
        meeting: {
          title: draft.title,
          meetingDate: draft.date,
          summary: draft.summary,
          participants: participants.map(({ name }) => ({ name, userId: personOf(name) })),
          topics: topics.map(({ title, notes }) => ({ title, notes })),
          decisions: decisions.map(({ text }) => ({ text })),
          actions: actions.map((a) => ({ title: a.title, assigneeName: a.assignee, assigneeUserId: personOf(a.assignee), dueDate: a.dueOn || null })),
        },
      });
      navigate(`/meetings/${meeting.id}`);
    } catch (err) {
      // Somebody was faster: show the meeting that there is now.
      if (err instanceof ApiError && err.code === 'already_imported') await preview(file).catch(() => undefined);
      setError(err);
      setErrors(fieldErrors(err));
      setBusy(false);
    }
  };

  const chooseFile = (
    <Field label={t('importMinutes.choose')} hint={t('importMinutes.fileHint')}>
      {(p) => (
        <input
          {...p}
          ref={input}
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void read(f);
          }}
        />
      )}
    </Field>
  );

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/meetings">{t('nav.meetings')}</Link>
      </nav>
      <PageHeader title={t('importMinutes.title')} subtitle={t('importMinutes.subtitle')} />
      <Card title={t('importMinutes.file')}>
        {!draft && <DraftProblem error={error} />}
        {chooseFile}
        {draft && <Notice>{t('importMinutes.check')}</Notice>}
      </Card>

      {imported && (
        <Card title={t('importMinutes.already')}>
          <p>{t('importMinutes.alreadyText')}</p>
          <p>
            <Link to={`/meetings/${imported.id}`}>{imported.title}</Link> <span className="muted">{formatDate(imported.meetingDate)}</span>
          </p>
        </Card>
      )}

      {draft && (
        <form onSubmit={submit} noValidate>
          <Card title={t('importMinutes.meeting')}>
            <div className="form-grid">
              <Field label={t('meeting.field.title')} error={errors['meeting.title']} className="span-2">
                {(p) => <input {...p} required maxLength={200} value={draft.title} onChange={(e) => edit({ title: e.target.value })} />}
              </Field>
              <Field label={t('meeting.field.date')} hint={noDate ? t('importMinutes.noDate') : undefined} error={errors['meeting.meetingDate']}>
                {(p) => <input {...p} type="date" required value={draft.date} onChange={(e) => edit({ date: e.target.value })} />}
              </Field>
              <Field label={t('importMinutes.summary')} hint={t('importMinutes.summaryHint')} error={errors['meeting.summary']} optional className="span-2">
                {(p) => <textarea {...p} rows={4} maxLength={4000} value={draft.summary} onChange={(e) => edit({ summary: e.target.value })} />}
              </Field>
            </div>
          </Card>

          {draft.topics.length > 0 && (
            <Card title={t('importMinutes.topics')}>
              <Rows rows={draft.topics} label={(n) => t('importMinutes.topic', { n })} textOf={(x) => x.title} onChoose={choose('topics')}>
                {(x, i, at) => (
                  <>
                    <Field label={t('meeting.field.title')} error={errors[`meeting.topics.${at}.title`]}>
                      {(p) => <input {...p} required maxLength={200} value={x.title} onChange={(e) => change('topics', i, { title: e.target.value })} />}
                    </Field>
                    <Field label={t('importMinutes.notes')} error={errors[`meeting.topics.${at}.notes`]} optional>
                      {(p) => <textarea {...p} rows={4} maxLength={8000} value={x.notes} onChange={(e) => change('topics', i, { notes: e.target.value })} />}
                    </Field>
                  </>
                )}
              </Rows>
            </Card>
          )}

          {draft.decisions.length > 0 && (
            <Card title={t('meeting.decisions')}>
              <Rows rows={draft.decisions} label={(n) => t('meeting.decision.n', { n })} textOf={(x) => x.text} onChoose={choose('decisions')}>
                {(x, i, at) => (
                  <Field label={t('meeting.decision.text')} error={errors[`meeting.decisions.${at}.text`]}>
                    {(p) => <textarea {...p} rows={2} required maxLength={1000} value={x.text} onChange={(e) => change('decisions', i, { text: e.target.value })} />}
                  </Field>
                )}
              </Rows>
            </Card>
          )}

          {draft.actions.length > 0 && (
            <Card title={t('meeting.actions')}>
              <Rows rows={draft.actions} label={(n) => t('importMinutes.action', { n })} textOf={(x) => x.title} onChoose={choose('actions')}>
                {(x, i, at) => (
                  <div className="form-grid">
                    <Field label={t('meeting.action.title')} error={errors[`meeting.actions.${at}.title`]} className="span-2">
                      {(p) => <input {...p} required maxLength={300} value={x.title} onChange={(e) => change('actions', i, { title: e.target.value })} />}
                    </Field>
                    <Field label={t('importMinutes.assignee')} error={errors[`meeting.actions.${at}.assigneeName`]} optional>
                      {(p) => <input {...p} maxLength={120} value={x.assignee} onChange={(e) => change('actions', i, { assignee: e.target.value })} />}
                    </Field>
                    <Field label={t('meeting.action.due')} error={errors[`meeting.actions.${at}.dueDate`]} optional>
                      {(p) => <input {...p} type="date" value={x.dueOn} onChange={(e) => change('actions', i, { dueOn: e.target.value })} />}
                    </Field>
                  </div>
                )}
              </Rows>
            </Card>
          )}

          {draft.participants.length > 0 && (
            <Card title={t('meeting.participants')}>
              <Rows rows={draft.participants} label={(n) => t('importMinutes.participant', { n })} textOf={(x) => x.name} onChoose={choose('participants')}>
                {(x, i, at) => (
                  <Field label={t('meeting.participant.name')} error={errors[`meeting.participants.${at}.name`]}>
                    {(p) => <input {...p} required maxLength={120} value={x.name} onChange={(e) => change('participants', i, { name: e.target.value })} />}
                  </Field>
                )}
              </Rows>
            </Card>
          )}

          {names.length > 0 && (
            <Card title={t('importMinutes.people')}>
              <p>{t('importMinutes.peopleText')}</p>
              <div className="form-grid">
                {names.map((name) => {
                  // Only proposed, never chosen for the person: two people may have the same name.
                  const same = (directory ?? []).filter((u) => nameOf(u.name) === name);
                  const proposal = same.length === 1 && !people.has(name) ? same[0]! : null;
                  return (
                    <div key={name}>
                      <Field label={name} hint={proposal ? t('importMinutes.sameName', { name: proposal.name, email: proposal.email }) : undefined}>
                        {(p) => (
                          <select
                            {...p}
                            value={people.get(name) ?? ''}
                            onChange={(e) => connect(name, e.target.value ? Number(e.target.value) : null)}
                          >
                            <option value="">{t('importMinutes.notConnected')}</option>
                            {(directory ?? []).map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name} ({u.email})
                              </option>
                            ))}
                          </select>
                        )}
                      </Field>
                      {proposal && (
                        <button type="button" className="button button--small" onClick={() => connect(name, proposal.id)}>
                          {t('importMinutes.connect', { name: proposal.name })}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          <Card title={t('importMinutes.create')}>
            <p role="status">
              {empty
                ? t('importMinutes.nothing')
                : !draft.date
                  ? t('importMinutes.needDate')
                  : t('importMinutes.result', {
                      topics: topics.length,
                      decisions: decisions.length,
                      actions: actions.length,
                      participants: participants.length,
                      connected: names.filter((n) => people.has(n)).length,
                    })}
            </p>
            <DraftProblem error={error} />
            <div className="form-actions">
              <button type="button" className="button button--ghost" onClick={reset}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="button button--primary" disabled={busy || empty || !draft.date}>
                {busy ? t('common.saving') : t('importMinutes.create')}
              </button>
            </div>
          </Card>
        </form>
      )}
    </>
  );
}
