import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Copy, FileDown, MapPin, Plus, Send, Trash2, Clock, CalendarDays, CalendarPlus } from 'lucide-react';
import { api, fieldErrors } from '../api/client.ts';
import type { ActionItem, ActionStatus, AgendaItem, Attendance, Decision, DirectoryUser, Locale, MeetingDetail, Participant } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n, type MessageKey } from '../i18n/index.tsx';
import {
  ActionStateBadge,
  Card,
  EmptyState,
  ErrorNotice,
  Field,
  Flash,
  Loading,
  MeetingStatusBadge,
  Notice,
  errorMessage,
  todayIso,
  useFlash,
  useLoader,
} from '../components/ui.tsx';
import { SendTaskDialog, SentTasks, useTaskStatusRefresh } from '../components/SuiteTasks.tsx';
import { RoomBookingSection, RoomFact } from '../components/RoomBooking.tsx';
import { AgendaFromAppsDialog, AgendaSourceLine } from '../components/AgendaFromApps.tsx';
import { ReferenceFact, ReferenceSection } from '../components/SuiteReferences.tsx';

type TabKey = 'details' | 'agenda' | 'participants' | 'decisions' | 'actions';
const TABS: { key: TabKey; label: MessageKey }[] = [
  { key: 'details', label: 'meeting.details' },
  { key: 'agenda', label: 'meeting.agenda' },
  { key: 'participants', label: 'meeting.participants' },
  { key: 'decisions', label: 'meeting.decisions' },
  { key: 'actions', label: 'meeting.actions' },
];

interface TabProps {
  meeting: MeetingDetail;
  onSaved: (m: MeetingDetail) => void;
  onDirty: (dirty: boolean) => void;
  readOnly: boolean;
}

/** Keeps a local draft in sync with server data while the user has no unsaved edits. */
function useDraft<T>(source: T, onDirty: (d: boolean) => void) {
  const [draft, setDraftState] = useState(source);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setDraftState(source);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const setDraft = (next: T | ((d: T) => T)) => {
    setDraftState(next);
    setDirty(true);
  };
  const reset = (value: T) => {
    setDraftState(value);
    setDirty(false);
  };
  return { draft, setDraft, dirty, reset };
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

function RowTools({ index, count, onMove, onRemove, label }: { index: number; count: number; onMove: (to: number) => void; onRemove: () => void; label: string }) {
  const { t } = useI18n();
  return (
    <div className="row-tools">
      <button type="button" className="icon-button" onClick={() => onMove(index - 1)} disabled={index === 0} aria-label={`${t('common.moveUp')}: ${label}`}>
        <ArrowUp size={16} />
      </button>
      <button type="button" className="icon-button" onClick={() => onMove(index + 1)} disabled={index === count - 1} aria-label={`${t('common.moveDown')}: ${label}`}>
        <ArrowDown size={16} />
      </button>
      <button type="button" className="icon-button icon-button--danger" onClick={onRemove} aria-label={`${t('common.remove')}: ${label}`}>
        <Trash2 size={16} />
      </button>
    </div>
  );
}

function SaveBar({ dirty, busy, flash, error }: { dirty: boolean; busy: boolean; flash: string; error: unknown }) {
  const { t } = useI18n();
  return (
    <div className="save-bar">
      {error ? <span className="save-bar__error" role="alert">{errorMessage(error, t)}</span> : null}
      {dirty && !busy && <span className="save-bar__dirty">{t('common.unsaved')}</span>}
      <Flash message={flash} />
      <button type="submit" className="button button--primary" disabled={busy || !dirty}>
        {busy ? t('common.saving') : t('common.save')}
      </button>
    </div>
  );
}

function useSave(onSaved: (m: MeetingDetail) => void) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [flash, setFlash] = useFlash();
  const run = async (fn: () => Promise<MeetingDetail>, after: (m: MeetingDetail) => void) => {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const m = await fn();
      after(m);
      onSaved(m);
      setFlash(t('common.saved'));
    } catch (err) {
      setError(err);
      setErrors(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, errors, flash, run };
}

// ---- Details ------------------------------------------------------------------------------------

function DetailsTab({ meeting, onSaved, onDirty, readOnly }: TabProps) {
  const { t } = useI18n();
  const { status: auth } = useAuth();
  const source = useMemo(
    () => ({
      title: meeting.title,
      meetingDate: meeting.meetingDate,
      startTime: meeting.startTime ?? '',
      endTime: meeting.endTime ?? '',
      location: meeting.location,
      status: meeting.status,
      description: meeting.description,
      notes: meeting.notes,
    }),
    [meeting],
  );
  const { draft, setDraft, dirty, reset } = useDraft(source, onDirty);
  const save = useSave(onSaved);
  const set = (k: keyof typeof draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save.run(
      () => api.put<MeetingDetail>(`/api/meetings/${meeting.id}`, { ...draft, startTime: draft.startTime || null, endTime: draft.endTime || null }),
      (m) => reset({ ...source, ...m, startTime: m.startTime ?? '', endTime: m.endTime ?? '' }),
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={readOnly} className="plain-fieldset">
        <div className="form-grid">
          <Field label={t('meeting.field.title')} error={save.errors.title} className="span-2">
            {(p) => <input {...p} required maxLength={200} value={draft.title} onChange={set('title')} />}
          </Field>
          <Field label={t('meeting.field.date')} error={save.errors.meetingDate}>
            {(p) => <input {...p} type="date" required value={draft.meetingDate} onChange={set('meetingDate')} />}
          </Field>
          <div className="form-grid__pair">
            <Field label={t('meeting.field.start')} error={save.errors.startTime} optional>
              {(p) => <input {...p} type="time" value={draft.startTime} onChange={set('startTime')} />}
            </Field>
            <Field label={t('meeting.field.end')} error={save.errors.endTime} optional>
              {(p) => <input {...p} type="time" value={draft.endTime} onChange={set('endTime')} />}
            </Field>
          </div>
          <Field label={t('meeting.field.location')} error={save.errors.location} optional>
            {(p) => <input {...p} maxLength={200} value={draft.location} onChange={set('location')} />}
          </Field>
          <Field label={t('meeting.field.status')}>
            {(p) => (
              <select {...p} value={draft.status} onChange={set('status')}>
                <option value="planned">{t('status.planned')}</option>
                <option value="held">{t('status.held')}</option>
                <option value="cancelled">{t('status.cancelled')}</option>
              </select>
            )}
          </Field>
          <Field label={t('meeting.field.description')} hint={t('meeting.field.descriptionHint')} error={save.errors.description} optional className="span-2">
            {(p) => <textarea {...p} rows={3} maxLength={4000} value={draft.description} onChange={set('description')} />}
          </Field>
          <Field label={t('meeting.field.notes')} hint={t('meeting.field.notesHint')} error={save.errors.notes} optional className="span-2">
            {(p) => <textarea {...p} rows={6} value={draft.notes} onChange={set('notes')} />}
          </Field>
        </div>
      </fieldset>
      {!readOnly && <SaveBar dirty={dirty} busy={save.busy} flash={save.flash} error={save.error} />}
      {(auth?.suiteBooking || meeting.roomBooking) && <RoomBookingSection meeting={meeting} readOnly={readOnly || !auth?.suiteBooking} unsaved={dirty} onChanged={onSaved} />}
      {(['project', 'customer'] as const).map((kind) => {
        const canChoose = !!(kind === 'project' ? auth?.suiteProjects : auth?.suiteCustomers);
        return (
          (canChoose || meeting[kind]) && <ReferenceSection key={kind} kind={kind} meeting={meeting} readOnly={readOnly} canChoose={canChoose} onChanged={onSaved} />
        );
      })}
    </form>
  );
}

// ---- Agenda -------------------------------------------------------------------------------------

function AgendaTab({ meeting, onSaved, onDirty, readOnly }: TabProps) {
  const { t } = useI18n();
  const { status: auth } = useAuth();
  const source = useMemo<AgendaItem[]>(() => meeting.agenda.map((a) => ({ ...a })), [meeting.agenda]);
  const { draft, setDraft, dirty, reset } = useDraft(source, onDirty);
  const save = useSave(onSaved);
  const total = draft.reduce((s, a) => s + (a.durationMinutes ?? 0), 0);
  // "Add from other apps": topics from the other Business Suite apps' upcoming items, for people who may edit.
  // They are added to the saved agenda, so the button waits for unsaved changes to be saved.
  const canPick = !readOnly && !!auth?.suiteAgenda;
  const [picking, setPicking] = useState(false);
  const [pickNotice, setPickNotice] = useState('');
  const pickButton = useRef<HTMLButtonElement>(null);
  const hintId = useId();
  const closePicker = () => {
    setPicking(false);
    pickButton.current?.focus();
  };

  const update = (i: number, patch: Partial<AgendaItem>) => setDraft((d) => d.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save.run(
      () => api.put<MeetingDetail>(`/api/meetings/${meeting.id}/agenda`, { items: draft }),
      (m) => reset(m.agenda),
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      {pickNotice && <Notice kind="success">{pickNotice}</Notice>}
      <fieldset disabled={readOnly} className="plain-fieldset">
        {draft.length === 0 && <EmptyState>{t('meeting.agendaEmpty')}</EmptyState>}
        <ol className="editor-list">
          {draft.map((a, i) => {
            const label = a.title || t('meeting.agendaItem', { n: i + 1 });
            return (
              <li key={a.id ?? `new-${i}`} className="editor-item">
                <div className="editor-item__number" aria-hidden="true">
                  {i + 1}
                </div>
                <div className="editor-item__body">
                  <div className="agenda-grid">
                    <Field label={t('meeting.agenda.title')} error={save.errors[`items.${i}.title`]}>
                      {(p) => <input {...p} required maxLength={300} value={a.title} onChange={(e) => update(i, { title: e.target.value })} />}
                    </Field>
                    <Field label={t('meeting.agenda.presenter')} optional>
                      {(p) => <input {...p} maxLength={120} value={a.presenter} onChange={(e) => update(i, { presenter: e.target.value })} />}
                    </Field>
                    <Field label={t('meeting.agenda.duration')} optional>
                      {(p) => (
                        <input
                          {...p}
                          type="number"
                          min={1}
                          max={1440}
                          inputMode="numeric"
                          value={a.durationMinutes ?? ''}
                          onChange={(e) => update(i, { durationMinutes: e.target.value ? Math.max(1, Number(e.target.value)) : null })}
                        />
                      )}
                    </Field>
                  </div>
                  <Field label={t('meeting.agenda.notes')} optional>
                    {(p) => <textarea {...p} rows={3} value={a.notes} onChange={(e) => update(i, { notes: e.target.value })} />}
                  </Field>
                  {a.source && <AgendaSourceLine source={a.source} />}
                </div>
                {!readOnly && (
                  <RowTools
                    index={i}
                    count={draft.length}
                    label={label}
                    onMove={(to) => setDraft((d) => move(d, i, to))}
                    onRemove={() => setDraft((d) => d.filter((_, j) => j !== i))}
                  />
                )}
              </li>
            );
          })}
        </ol>
        <div className="list-footer">
          {!readOnly && (
            <div className="row-tools">
              <button
                type="button"
                className="button"
                onClick={() => setDraft((d) => [...d, { title: '', presenter: '', durationMinutes: null, notes: '' }])}
              >
                <Plus size={16} aria-hidden="true" /> {t('meeting.agendaAdd')}
              </button>
              {canPick && (
                <button
                  type="button"
                  className="button"
                  ref={pickButton}
                  disabled={dirty}
                  aria-describedby={dirty ? hintId : undefined}
                  onClick={() => {
                    setPickNotice('');
                    setPicking(true);
                  }}
                >
                  <CalendarPlus size={16} aria-hidden="true" /> {t('agendaFrom.add')}
                </button>
              )}
            </div>
          )}
          {total > 0 && <span className="muted">{t('meeting.agenda.total', { n: total })}</span>}
          {canPick && dirty && (
            <p id={hintId} className="field__hint agenda-footer-hint">
              {t('agendaFrom.saveFirst')}
            </p>
          )}
        </div>
      </fieldset>
      {!readOnly && <SaveBar dirty={dirty} busy={save.busy} flash={save.flash} error={save.error} />}
      {picking && (
        <AgendaFromAppsDialog
          meeting={meeting}
          onClose={closePicker}
          onChanged={onSaved}
          onDone={(message) => {
            closePicker();
            setPickNotice(message);
          }}
        />
      )}
    </form>
  );
}

// ---- Participants -------------------------------------------------------------------------------

function ParticipantsTab({ meeting, onSaved, onDirty, readOnly, directory }: TabProps & { directory: DirectoryUser[] }) {
  const { t } = useI18n();
  const source = useMemo<Participant[]>(() => meeting.participants.map((p) => ({ ...p })), [meeting.participants]);
  const { draft, setDraft, dirty, reset } = useDraft(source, onDirty);
  const save = useSave(onSaved);
  const update = (i: number, patch: Partial<Participant>) => setDraft((d) => d.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const available = directory.filter((u) => !draft.some((p) => p.userId === u.id));
  const present = draft.filter((p) => p.attendance === 'present').length;
  const absent = draft.filter((p) => p.attendance === 'absent' || p.attendance === 'excused').length;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save.run(
      () => api.put<MeetingDetail>(`/api/meetings/${meeting.id}/participants`, { items: draft }),
      (m) => reset(m.participants),
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={readOnly} className="plain-fieldset">
        {draft.length === 0 ? (
          <EmptyState>{t('meeting.participantsEmpty')}</EmptyState>
        ) : (
          <p className="muted">{t('meeting.attendanceSummary', { present, absent })}</p>
        )}
        <ul className="editor-list">
          {draft.map((p, i) => (
            <li key={p.id ?? `new-${i}`} className="editor-item editor-item--compact">
              <div className="participant-grid">
                <Field label={t('meeting.participant.name')} error={save.errors[`items.${i}.name`]}>
                  {(f) => <input {...f} required maxLength={120} value={p.name} onChange={(e) => update(i, { name: e.target.value })} />}
                </Field>
                <Field label={t('meeting.participant.email')} error={save.errors[`items.${i}.email`]} optional>
                  {(f) => <input {...f} type="email" maxLength={254} value={p.email} onChange={(e) => update(i, { email: e.target.value })} />}
                </Field>
                <Field label={t('meeting.participant.role')} optional>
                  {(f) => <input {...f} maxLength={80} value={p.role} onChange={(e) => update(i, { role: e.target.value })} />}
                </Field>
                <Field label={t('meeting.participant.attendance')}>
                  {(f) => (
                    <select {...f} value={p.attendance} onChange={(e) => update(i, { attendance: e.target.value as Attendance })}>
                      {(['invited', 'present', 'absent', 'excused'] as const).map((a) => (
                        <option key={a} value={a}>
                          {t(`attendance.${a}`)}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
              {!readOnly && (
                <RowTools
                  index={i}
                  count={draft.length}
                  label={p.name || t('meeting.participant.name')}
                  onMove={(to) => setDraft((d) => move(d, i, to))}
                  onRemove={() => setDraft((d) => d.filter((_, j) => j !== i))}
                />
              )}
            </li>
          ))}
        </ul>
        {!readOnly && (
          <div className="list-footer">
            <button
              type="button"
              className="button"
              onClick={() => setDraft((d) => [...d, { name: '', email: '', role: '', attendance: 'invited', userId: null }])}
            >
              <Plus size={16} aria-hidden="true" /> {t('meeting.participantAdd')}
            </button>
            {available.length > 0 && (
              <select
                aria-label={t('meeting.participantFromUsers')}
                value=""
                onChange={(e) => {
                  const u = directory.find((x) => x.id === Number(e.target.value));
                  if (u) setDraft((d) => [...d, { name: u.name, email: u.email, role: '', attendance: 'invited', userId: u.id }]);
                }}
              >
                <option value="">{t('meeting.participantFromUsers')}</option>
                {available.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </fieldset>
      {!readOnly && <SaveBar dirty={dirty} busy={save.busy} flash={save.flash} error={save.error} />}
    </form>
  );
}

// ---- Decisions ----------------------------------------------------------------------------------

function DecisionsTab({ meeting, onSaved, onDirty, readOnly }: TabProps) {
  const { t } = useI18n();
  const source = useMemo<Decision[]>(() => meeting.decisions.map((d) => ({ id: d.id, text: d.text, agendaItemId: d.agendaItemId })), [meeting.decisions]);
  const { draft, setDraft, dirty, reset } = useDraft(source, onDirty);
  const save = useSave(onSaved);
  const update = (i: number, patch: Partial<Decision>) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save.run(
      () => api.put<MeetingDetail>(`/api/meetings/${meeting.id}/decisions`, { items: draft }),
      (m) => reset(m.decisions.map((d) => ({ id: d.id, text: d.text, agendaItemId: d.agendaItemId }))),
    );
  };

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={readOnly} className="plain-fieldset">
        {draft.length === 0 && <EmptyState>{t('meeting.decisionsEmpty')}</EmptyState>}
        <ol className="editor-list">
          {draft.map((d, i) => (
            <li key={d.id ?? `new-${i}`} className="editor-item editor-item--decision">
              <div className="editor-item__number" aria-hidden="true">
                {i + 1}
              </div>
              <div className="editor-item__body">
                <Field label={t('meeting.decision.n', { n: i + 1 })} error={save.errors[`items.${i}.text`]}>
                  {(p) => <textarea {...p} rows={2} required maxLength={4000} value={d.text} onChange={(e) => update(i, { text: e.target.value })} />}
                </Field>
                {meeting.agenda.length > 0 && (
                  <Field label={t('meeting.decision.agendaItem')} optional className="field--narrow">
                    {(p) => (
                      <select {...p} value={d.agendaItemId ?? ''} onChange={(e) => update(i, { agendaItemId: e.target.value ? Number(e.target.value) : null })}>
                        <option value="">{t('common.none')}</option>
                        {meeting.agenda.map((a, n) => (
                          <option key={a.id} value={a.id}>
                            {n + 1}. {a.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                )}
              </div>
              {!readOnly && (
                <RowTools
                  index={i}
                  count={draft.length}
                  label={t('meeting.decision.n', { n: i + 1 })}
                  onMove={(to) => setDraft((x) => move(x, i, to))}
                  onRemove={() => setDraft((x) => x.filter((_, j) => j !== i))}
                />
              )}
            </li>
          ))}
        </ol>
        {!readOnly && (
          <div className="list-footer">
            <button type="button" className="button" onClick={() => setDraft((d) => [...d, { text: '', agendaItemId: null }])}>
              <Plus size={16} aria-hidden="true" /> {t('meeting.decisionAdd')}
            </button>
          </div>
        )}
      </fieldset>
      {!readOnly && <SaveBar dirty={dirty} busy={save.busy} flash={save.flash} error={save.error} />}
    </form>
  );
}

// ---- Action items -------------------------------------------------------------------------------

interface ActionDraft {
  title: string;
  description: string;
  assigneeUserId: number | null;
  assigneeName: string;
  dueDate: string;
  status: ActionStatus;
  agendaItemId: number | null;
}
const emptyAction: ActionDraft = { title: '', description: '', assigneeUserId: null, assigneeName: '', dueDate: '', status: 'open', agendaItemId: null };

function ActionForm({
  initial,
  meeting,
  directory,
  onSubmit,
  onCancel,
  submitLabel,
}: {
  initial: ActionDraft;
  meeting: MeetingDetail;
  directory: DirectoryUser[];
  onSubmit: (d: ActionDraft) => Promise<Record<string, string> | null>;
  onCancel?: () => void;
  submitLabel: string;
}) {
  const { t } = useI18n();
  const [d, setD] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [other, setOther] = useState(initial.assigneeUserId === null && initial.assigneeName !== '');
  const set = <K extends keyof ActionDraft>(k: K, v: ActionDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const errs = await onSubmit(d);
    setBusy(false);
    if (errs) setErrors(errs);
    else if (!onCancel) {
      setD(emptyAction);
      setOther(false);
      setErrors({});
    }
  };

  return (
    <form onSubmit={submit} className="action-form" noValidate>
      <div className="form-grid">
        <Field label={t('meeting.action.title')} error={errors.title} className="span-2">
          {(p) => <input {...p} required maxLength={300} value={d.title} onChange={(e) => set('title', e.target.value)} />}
        </Field>
        <Field label={t('meeting.action.assignee')} optional>
          {(p) => (
            <select
              {...p}
              value={other ? 'other' : (d.assigneeUserId ?? '')}
              onChange={(e) => {
                if (e.target.value === 'other') {
                  setOther(true);
                  setD((x) => ({ ...x, assigneeUserId: null, assigneeName: '' }));
                } else {
                  setOther(false);
                  const u = directory.find((x) => x.id === Number(e.target.value));
                  setD((x) => ({ ...x, assigneeUserId: u?.id ?? null, assigneeName: u?.name ?? '' }));
                }
              }}
            >
              <option value="">{t('actions.unassigned')}</option>
              {directory.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
              <option value="other">{t('meeting.action.assigneeOther')}</option>
            </select>
          )}
        </Field>
        {other ? (
          <Field label={t('meeting.action.assigneeName')} error={errors.assigneeName}>
            {(p) => <input {...p} maxLength={120} list={`participants-${meeting.id}`} value={d.assigneeName} onChange={(e) => set('assigneeName', e.target.value)} />}
          </Field>
        ) : (
          <Field label={t('meeting.action.due')} error={errors.dueDate} optional>
            {(p) => <input {...p} type="date" value={d.dueDate} onChange={(e) => set('dueDate', e.target.value)} />}
          </Field>
        )}
        {other && (
          <Field label={t('meeting.action.due')} error={errors.dueDate} optional>
            {(p) => <input {...p} type="date" value={d.dueDate} onChange={(e) => set('dueDate', e.target.value)} />}
          </Field>
        )}
        <Field label={t('meeting.action.status')}>
          {(p) => (
            <select {...p} value={d.status} onChange={(e) => set('status', e.target.value as ActionStatus)}>
              {(['open', 'in_progress', 'done'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`state.${s}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        {meeting.agenda.length > 0 && (
          <Field label={t('meeting.action.agendaItem')} optional>
            {(p) => (
              <select {...p} value={d.agendaItemId ?? ''} onChange={(e) => set('agendaItemId', e.target.value ? Number(e.target.value) : null)}>
                <option value="">{t('common.none')}</option>
                {meeting.agenda.map((a, n) => (
                  <option key={a.id} value={a.id}>
                    {n + 1}. {a.title}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <Field label={t('meeting.action.description')} optional className="span-2">
          {(p) => <textarea {...p} rows={2} maxLength={4000} value={d.description} onChange={(e) => set('description', e.target.value)} />}
        </Field>
      </div>
      <datalist id={`participants-${meeting.id}`}>
        {meeting.participants.map((p) => (
          <option key={p.id} value={p.name} />
        ))}
      </datalist>
      <div className="form-actions">
        {onCancel && (
          <button type="button" className="button button--ghost" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
        <button type="submit" className="button button--primary" disabled={busy}>
          {busy ? t('common.saving') : submitLabel}
        </button>
      </div>
    </form>
  );
}

function ActionsTab({ meeting, onChanged, readOnly, directory }: { meeting: MeetingDetail; onChanged: () => Promise<void>; readOnly: boolean; directory: DirectoryUser[] }) {
  const { t, formatDate } = useI18n();
  const { status: auth } = useAuth();
  const [editing, setEditing] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  // "Send as a task" to other Business Suite apps, for people who may edit action items.
  const canSend = !readOnly && !!auth?.suiteTasks;
  // The status of tasks sent to other apps; a task done there marks its action item done.
  useTaskStatusRefresh(meeting.actions, canSend, onChanged);
  const [sending, setSending] = useState<ActionItem | null>(null);
  const [sentNotice, setSentNotice] = useState('');
  const trigger = useRef<HTMLElement | null>(null);
  const closeDialog = () => {
    setSending(null);
    trigger.current?.focus();
  };

  const toPayload = (d: ActionDraft) => ({ ...d, dueDate: d.dueDate || null });
  const handle = async (fn: () => Promise<unknown>): Promise<Record<string, string> | null> => {
    setError(null);
    try {
      await fn();
      await onChanged();
      return null;
    } catch (err) {
      setError(err);
      return fieldErrors(err);
    }
  };

  const setStatus = (a: ActionItem, status: ActionStatus) => void handle(() => api.patch(`/api/actions/${a.id}`, { status }));

  return (
    <div>
      <ErrorNotice error={error} />
      {sentNotice && <Notice kind="success">{sentNotice}</Notice>}
      {meeting.actions.length === 0 && <EmptyState>{t('meeting.actionsEmpty')}</EmptyState>}
      <ul className="action-cards">
        {meeting.actions.map((a) => (
          <li key={a.id} className={`action-card action-card--${a.state}`}>
            {editing === a.id ? (
              <ActionForm
                initial={{
                  title: a.title,
                  description: a.description,
                  assigneeUserId: a.assigneeUserId,
                  assigneeName: a.assigneeName,
                  dueDate: a.dueDate ?? '',
                  status: a.status,
                  agendaItemId: a.agendaItemId,
                }}
                meeting={meeting}
                directory={directory}
                submitLabel={t('meeting.action.save')}
                onCancel={() => setEditing(null)}
                onSubmit={async (d) => {
                  const errs = await handle(() => api.patch(`/api/actions/${a.id}`, toPayload(d)));
                  if (!errs) setEditing(null);
                  return errs;
                }}
              />
            ) : (
              <>
                {!readOnly && (
                  <input
                    type="checkbox"
                    className="action-card__check"
                    checked={a.status === 'done'}
                    onChange={(e) => setStatus(a, e.target.checked ? 'done' : 'open')}
                    aria-label={t('meeting.action.markDone', { title: a.title })}
                  />
                )}
                <div className="action-card__body">
                  <div className="action-card__title">{a.title}</div>
                  {a.description && <p className="action-card__desc">{a.description}</p>}
                  <div className="action-card__meta">
                    <span>{a.assigneeName || t('actions.unassigned')}</span>
                    <span>{a.dueDate ? t('actions.due', { date: formatDate(a.dueDate) }) : t('actions.noDue')}</span>
                    {a.completedAt && <span>{t('actions.completedOn', { date: formatDate(a.completedAt) })}</span>}
                  </div>
                  <SentTasks tasks={a.sentTasks} />
                </div>
                <div className="action-card__side">
                  <ActionStateBadge state={a.state} />
                  {!readOnly && (
                    <div className="row-tools">
                      {canSend && (
                        <button
                          type="button"
                          className="button button--small"
                          aria-label={t('suiteTask.sendLabel', { title: a.title })}
                          onClick={(e) => {
                            trigger.current = e.currentTarget;
                            setSentNotice('');
                            setSending(a);
                          }}
                        >
                          <Send size={14} aria-hidden="true" /> {t('suiteTask.send')}
                        </button>
                      )}
                      <button type="button" className="button button--small" onClick={() => setEditing(a.id)}>
                        {t('common.edit')}
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--danger"
                        aria-label={`${t('common.delete')}: ${a.title}`}
                        onClick={() => {
                          if (window.confirm(t('meeting.action.deleteConfirm'))) void handle(() => api.delete(`/api/actions/${a.id}`));
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <Card title={t('meeting.actionAdd')} className="card--inset">
          <ActionForm
            initial={emptyAction}
            meeting={meeting}
            directory={directory}
            submitLabel={t('meeting.actionAdd')}
            onSubmit={(d) => handle(() => api.post(`/api/meetings/${meeting.id}/actions`, toPayload(d)))}
          />
        </Card>
      )}
      {sending && (
        <SendTaskDialog
          action={sending}
          onClose={closeDialog}
          onSent={(r) => {
            closeDialog();
            setSentNotice(t('suiteTask.sent', { app: r.appName ?? '' }));
            void onChanged();
          }}
        />
      )}
    </div>
  );
}

// ---- Page ---------------------------------------------------------------------------------------

function Tabs({ active, onChange, dirty, counts, panels }: { active: TabKey; onChange: (k: TabKey) => void; dirty: Record<TabKey, boolean>; counts: Partial<Record<TabKey, number>>; panels: Record<TabKey, ReactNode> }) {
  const { t } = useI18n();
  const base = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent, i: number) => {
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = TABS.length - 1;
    if (next >= 0) {
      e.preventDefault();
      const key = TABS[next]!.key;
      onChange(key);
      refs.current[key]?.focus();
    }
  };
  return (
    <>
      <div role="tablist" className="tabs" aria-label={t('meeting.details')}>
        {TABS.map((tab, i) => (
          <button
            key={tab.key}
            ref={(el) => {
              refs.current[tab.key] = el;
            }}
            role="tab"
            type="button"
            id={`${base}-tab-${tab.key}`}
            aria-selected={active === tab.key}
            aria-controls={`${base}-panel-${tab.key}`}
            tabIndex={active === tab.key ? 0 : -1}
            className="tabs__tab"
            onClick={() => onChange(tab.key)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t(tab.label)}
            {counts[tab.key] !== undefined && <span className="tabs__count">{counts[tab.key]}</span>}
            {dirty[tab.key] && (
              <span className="tabs__dirty" title={t('common.unsaved')}>
                <span className="visually-hidden">({t('common.unsaved')})</span>
              </span>
            )}
          </button>
        ))}
      </div>
      {TABS.map((tab) => (
        <div
          key={tab.key}
          role="tabpanel"
          id={`${base}-panel-${tab.key}`}
          aria-labelledby={`${base}-tab-${tab.key}`}
          hidden={active !== tab.key}
          className="tabs__panel"
        >
          {panels[tab.key]}
        </div>
      ))}
    </>
  );
}

export function MeetingPage() {
  const { t, locale, formatDate, formatTimeRange } = useI18n();
  const { canEdit, isAdmin } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((x) => x.key === params.get('tab')) ? params.get('tab') : 'details') as TabKey;
  const [chosenExportLang, setExportLang] = useState<Locale | null>(null);
  const exportLang = chosenExportLang ?? locale;
  const [dirty, setDirty] = useState<Record<TabKey, boolean>>({ details: false, agenda: false, participants: false, decisions: false, actions: false });
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);

  const { data: meeting, setData: setMeeting, error, loading, reload } = useLoader(() => api.get<MeetingDetail>(`/api/meetings/${id}`), [id]);
  const { data: directory } = useLoader(() => api.get<DirectoryUser[]>('/api/users/directory'), []);

  const anyDirty = Object.values(dirty).some(Boolean);
  useEffect(() => {
    if (!anyDirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [anyDirty]);

  const dirtySetters = useMemo(() => {
    const make = (k: TabKey) => (v: boolean) => setDirty((d) => (d[k] === v ? d : { ...d, [k]: v }));
    return { details: make('details'), agenda: make('agenda'), participants: make('participants'), decisions: make('decisions') };
  }, []);

  if (loading && !meeting) return <Loading />;
  if (!meeting) return <ErrorNotice error={error} />;

  const readOnly = !canEdit;
  const archived = !!meeting.archivedAt;

  const run = async (fn: () => Promise<void>) => {
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err);
    }
  };

  const duplicate = () =>
    run(async () => {
      if (anyDirty && !window.confirm(t('common.confirmLeave'))) return;
      const copy = await api.post<MeetingDetail>(`/api/meetings/${meeting.id}/duplicate`, { meetingDate: todayIso() > meeting.meetingDate ? todayIso() : meeting.meetingDate });
      setDirty({ details: false, agenda: false, participants: false, decisions: false, actions: false });
      setNotice(t('meeting.duplicated'));
      navigate(`/meetings/${copy.id}`);
    });

  const setArchived = (value: boolean) =>
    run(async () => {
      setMeeting(await api.post<MeetingDetail>(`/api/meetings/${meeting.id}/${value ? 'archive' : 'unarchive'}`));
    });

  const remove = () =>
    run(async () => {
      if (!window.confirm(t('meeting.deleteConfirm'))) return;
      const res = (await api.delete(`/api/meetings/${meeting.id}`)) as unknown as { roomBookingKept?: { url: string } } | undefined;
      if (res?.roomBookingKept) window.alert(t('room.keptAfterDelete', { url: res.roomBookingKept.url }));
      setDirty({ details: false, agenda: false, participants: false, decisions: false, actions: false });
      navigate('/meetings');
    });

  const tabProps = { meeting, onSaved: setMeeting, readOnly };
  const openActions = meeting.actions.filter((a) => a.status !== 'done').length;

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/meetings">{t('nav.meetings')}</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{meeting.title}</span>
      </nav>
      <header className="meeting-header">
        <div className="meeting-header__main">
          <h1>{meeting.title}</h1>
          <div className="meeting-header__facts">
            <span>
              <CalendarDays size={16} aria-hidden="true" /> {formatDate(meeting.meetingDate, 'long')}
            </span>
            {meeting.startTime && (
              <span>
                <Clock size={16} aria-hidden="true" /> {formatTimeRange(meeting.startTime, meeting.endTime)}
              </span>
            )}
            {meeting.location && (
              <span>
                <MapPin size={16} aria-hidden="true" /> {meeting.location}
              </span>
            )}
            <RoomFact booking={meeting.roomBooking} />
            <ReferenceFact kind="project" reference={meeting.project} />
            <ReferenceFact kind="customer" reference={meeting.customer} />
            <MeetingStatusBadge status={meeting.status} archived={archived} />
          </div>
        </div>
        <div className="meeting-header__tools">
          <div className="export-group" role="group" aria-label={t('meeting.export')}>
            <label htmlFor="export-lang" className="visually-hidden">
              {t('meeting.exportLanguage')}
            </label>
            <select id="export-lang" value={exportLang} onChange={(e) => setExportLang(e.target.value as Locale)} title={t('meeting.exportLanguage')}>
              <option value="fi">FI</option>
              <option value="en">EN</option>
            </select>
            <a className="button" href={`/api/meetings/${meeting.id}/export.pdf?lang=${exportLang}`} download>
              <FileDown size={16} aria-hidden="true" /> {t('meeting.exportPdf')}
            </a>
            <a className="button" href={`/api/meetings/${meeting.id}/export.md?lang=${exportLang}`} download>
              <FileDown size={16} aria-hidden="true" /> {t('meeting.exportMd')}
            </a>
          </div>
          {canEdit && (
            <div className="row-tools">
              <button type="button" className="button" onClick={() => void duplicate()}>
                <Copy size={16} aria-hidden="true" /> {t('meeting.duplicate')}
              </button>
              <button type="button" className="button" onClick={() => void setArchived(!archived)}>
                {archived ? <ArchiveRestore size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}{' '}
                {archived ? t('meeting.unarchive') : t('meeting.archive')}
              </button>
              {isAdmin && (
                <button type="button" className="icon-button icon-button--danger" onClick={() => void remove()} aria-label={t('meeting.delete')} title={t('meeting.delete')}>
                  <Trash2 size={18} />
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {notice && <Notice kind="success">{notice}</Notice>}
      {archived && <Notice kind="info">{t('meeting.archivedNotice')}</Notice>}
      {readOnly && <Notice kind="info">{t('common.readOnly')}</Notice>}
      <ErrorNotice error={actionError} />

      <Card className="card--tabs">
        <Tabs
          active={tab}
          onChange={(k) => {
            const next = new URLSearchParams(params);
            next.set('tab', k);
            setParams(next, { replace: true });
            setNotice('');
          }}
          dirty={dirty}
          counts={{ agenda: meeting.agenda.length, participants: meeting.participants.length, decisions: meeting.decisions.length, actions: openActions }}
          panels={{
            details: <DetailsTab {...tabProps} onDirty={dirtySetters.details} />,
            agenda: <AgendaTab {...tabProps} onDirty={dirtySetters.agenda} />,
            participants: <ParticipantsTab {...tabProps} onDirty={dirtySetters.participants} directory={directory ?? []} />,
            decisions: <DecisionsTab {...tabProps} onDirty={dirtySetters.decisions} />,
            actions: <ActionsTab meeting={meeting} readOnly={readOnly} directory={directory ?? []} onChanged={reload} />,
          }}
        />
      </Card>
    </>
  );
}
