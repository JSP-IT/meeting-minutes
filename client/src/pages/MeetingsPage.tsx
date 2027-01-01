import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CalendarDays, FileText, FileUp, LayoutTemplate, Plus, Search } from 'lucide-react';
import { api, fieldErrors, qs } from '../api/client.ts';
import type { MeetingDetail, MeetingSummary, Template } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { Card, EmptyState, ErrorNotice, Field, Loading, MeetingStatusBadge, PageHeader, todayIso, useLoader } from '../components/ui.tsx';

const PAGE_SIZE = 20;

export function MeetingsPage() {
  const { t, formatDate, formatTimeRange } = useI18n();
  const { canEdit } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const status = params.get('status') ?? 'any';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const archived = params.get('archived') ?? 'exclude';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);

  const { data, error, loading } = useLoader(
    () => api.get<{ items: MeetingSummary[]; total: number }>(`/api/meetings${qs({ q, status, from, to, archived, page, pageSize: PAGE_SIZE })}`),
    [q, status, from, to, archived, page],
  );

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === '' || (k === 'status' && v === 'any') || (k === 'archived' && v === 'exclude') || (k === 'page' && v === '1')) next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    update({ q: search.trim() });
  };

  const filtered = q || status !== 'any' || from || to || archived !== 'exclude';
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader
        title={t('meetings.title')}
        subtitle={data ? t('meetings.count', { n: data.total }) : undefined}
        actions={
          canEdit && (
            <>
              <Link to="/meetings/import" className="button">
                <FileUp size={18} aria-hidden="true" /> {t('importMinutes.link')}
              </Link>
              <Link to="/meetings/new" className="button button--primary">
                <Plus size={18} aria-hidden="true" /> {t('meetings.new')}
              </Link>
            </>
          )
        }
      />
      <Card className="filters">
        <form onSubmit={onSearch} className="filters__row" role="search">
          <div className="search-input">
            <Search size={18} aria-hidden="true" />
            <label htmlFor="meeting-search" className="visually-hidden">
              {t('common.search')}
            </label>
            <input
              id="meeting-search"
              type="search"
              placeholder={t('meetings.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button type="submit" className="button">
            {t('common.search')}
          </button>
        </form>
        <div className="filters__row filters__row--wrap">
          <Field label={t('meetings.filterStatus')} className="field--inline">
            {(p) => (
              <select {...p} value={status} onChange={(e) => update({ status: e.target.value })}>
                <option value="any">{t('common.all')}</option>
                <option value="planned">{t('status.planned')}</option>
                <option value="held">{t('status.held')}</option>
                <option value="cancelled">{t('status.cancelled')}</option>
              </select>
            )}
          </Field>
          <Field label={t('meetings.from')} className="field--inline">
            {(p) => <input {...p} type="date" value={from} onChange={(e) => update({ from: e.target.value })} />}
          </Field>
          <Field label={t('meetings.to')} className="field--inline">
            {(p) => <input {...p} type="date" value={to} onChange={(e) => update({ to: e.target.value })} />}
          </Field>
          <Field label={t('meetings.archive')} className="field--inline">
            {(p) => (
              <select {...p} value={archived} onChange={(e) => update({ archived: e.target.value })}>
                <option value="exclude">{t('meetings.archive.exclude')}</option>
                <option value="include">{t('meetings.archive.include')}</option>
                <option value="only">{t('meetings.archive.only')}</option>
              </select>
            )}
          </Field>
          {filtered && (
            <button type="button" className="button button--ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              {t('meetings.clearFilters')}
            </button>
          )}
        </div>
      </Card>

      <ErrorNotice error={error} />
      {loading && !data ? (
        <Loading />
      ) : data && data.items.length === 0 ? (
        <Card>
          <EmptyState icon={<CalendarDays size={36} />}>{filtered ? t('meetings.empty') : t('meetings.emptyFirst')}</EmptyState>
        </Card>
      ) : (
        data && (
          <Card className="table-card">
            <table className="table table--responsive" aria-busy={loading}>
              <thead>
                <tr>
                  <th scope="col">{t('meetings.col.date')}</th>
                  <th scope="col">{t('meetings.col.title')}</th>
                  <th scope="col">{t('meetings.col.status')}</th>
                  <th scope="col" className="num">
                    {t('meetings.col.decisions')}
                  </th>
                  <th scope="col" className="num">
                    {t('meetings.col.openActions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((m) => (
                  <tr key={m.id}>
                    <td data-label={t('meetings.col.date')}>
                      <span className="nowrap">{formatDate(m.meetingDate)}</span>
                      {m.startTime && <span className="muted block">{formatTimeRange(m.startTime, m.endTime)}</span>}
                    </td>
                    <td data-label={t('meetings.col.title')}>
                      <Link to={`/meetings/${m.id}`} className="table__primary">
                        {m.title}
                      </Link>
                      {m.location && <span className="muted block">{m.location}</span>}
                    </td>
                    <td data-label={t('meetings.col.status')}>
                      <MeetingStatusBadge status={m.status} archived={!!m.archivedAt} />
                    </td>
                    <td data-label={t('meetings.col.decisions')} className="num">
                      {m.decisionCount}
                    </td>
                    <td data-label={t('meetings.col.openActions')} className="num">
                      {m.openActions > 0 ? <span className="count-pill">{m.openActions}</span> : <span className="muted">0</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pages > 1 && (
              <nav className="pagination" aria-label={t('common.pageOf', { page, pages })}>
                <button type="button" className="button" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
                  {t('common.previous')}
                </button>
                <span>{t('common.pageOf', { page, pages })}</span>
                <button type="button" className="button" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
                  {t('common.next')}
                </button>
              </nav>
            )}
          </Card>
        )
      )}
    </>
  );
}

export function NewMeetingPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data: templates, error: loadError } = useLoader(() => api.get<Template[]>('/api/templates'), []);
  const [templateId, setTemplateId] = useState<number | null>(params.get('template') ? Number(params.get('template')) : null);
  const [form, setForm] = useState({ title: '', meetingDate: todayIso(), startTime: '09:00', endTime: '10:00', location: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const chooseTemplate = (tpl: Template | null) => {
    setTemplateId(tpl?.id ?? null);
    if (tpl) {
      const [h, m] = form.startTime.split(':').map(Number) as [number, number];
      const end = h * 60 + m + tpl.durationMinutes;
      setForm((f) => ({
        ...f,
        title: tpl.defaultTitle || f.title,
        location: tpl.defaultLocation || f.location,
        endTime: end < 24 * 60 ? `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}` : f.endTime,
      }));
    }
  };

  useEffect(() => {
    if (templates && templateId) {
      const tpl = templates.find((x) => x.id === templateId);
      if (tpl) chooseTemplate(tpl);
    }
    // Only when templates first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const m = await api.post<MeetingDetail>('/api/meetings', {
        ...form,
        startTime: form.startTime || null,
        endTime: form.endTime || null,
        templateId,
      });
      navigate(`/meetings/${m.id}`);
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <>
      <PageHeader title={t('newMeeting.title')} />
      <ErrorNotice error={loadError ?? error} />
      <form onSubmit={submit} className="new-meeting" noValidate>
        <fieldset className="template-picker">
          <legend>{t('newMeeting.chooseTemplate')}</legend>
          <div className="template-picker__grid">
            <label className={`template-option ${templateId === null ? 'template-option--selected' : ''}`}>
              <input type="radio" name="template" checked={templateId === null} onChange={() => chooseTemplate(null)} />
              <FileText size={22} aria-hidden="true" />
              <span className="template-option__name">{t('newMeeting.blank')}</span>
              <span className="template-option__meta">{t('newMeeting.blankText')}</span>
            </label>
            {(templates ?? []).map((tpl) => (
              <label key={tpl.id} className={`template-option ${templateId === tpl.id ? 'template-option--selected' : ''}`}>
                <input type="radio" name="template" checked={templateId === tpl.id} onChange={() => chooseTemplate(tpl)} />
                <LayoutTemplate size={22} aria-hidden="true" />
                <span className="template-option__name">{tpl.name}</span>
                <span className="template-option__meta">
                  {t('newMeeting.agendaItems', { n: tpl.agenda.length })} · {t('common.minutes', { n: tpl.durationMinutes })}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <Card>
          <div className="form-grid">
            <Field label={t('meeting.field.title')} error={errors.title} className="span-2">
              {(p) => <input {...p} required maxLength={200} value={form.title} onChange={set('title')} />}
            </Field>
            <Field label={t('meeting.field.date')} error={errors.meetingDate}>
              {(p) => <input {...p} type="date" required value={form.meetingDate} onChange={set('meetingDate')} />}
            </Field>
            <div className="form-grid__pair">
              <Field label={t('meeting.field.start')} error={errors.startTime} optional>
                {(p) => <input {...p} type="time" value={form.startTime} onChange={set('startTime')} />}
              </Field>
              <Field label={t('meeting.field.end')} error={errors.endTime} optional>
                {(p) => <input {...p} type="time" value={form.endTime} onChange={set('endTime')} />}
              </Field>
            </div>
            <Field label={t('meeting.field.location')} error={errors.location} optional className="span-2">
              {(p) => <input {...p} maxLength={200} value={form.location} onChange={set('location')} />}
            </Field>
          </div>
          <div className="form-actions">
            <Link to="/meetings" className="button button--ghost">
              {t('common.cancel')}
            </Link>
            <button type="submit" className="button button--primary" disabled={busy}>
              {busy ? t('common.saving') : t('newMeeting.create')}
            </button>
          </div>
        </Card>
      </form>
    </>
  );
}
