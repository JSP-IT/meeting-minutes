import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowDown, ArrowUp, LayoutTemplate, Plus, Trash2 } from 'lucide-react';
import { api, fieldErrors } from '../api/client.ts';
import type { Template } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { Card, EmptyState, ErrorNotice, Field, Loading, PageHeader, useLoader } from '../components/ui.tsx';

export function TemplatesPage() {
  const { t } = useI18n();
  const { canEdit } = useAuth();
  const { data, error, loading } = useLoader(() => api.get<Template[]>('/api/templates'), []);

  return (
    <>
      <PageHeader
        title={t('templates.title')}
        subtitle={t('templates.text')}
        actions={
          canEdit && (
            <Link to="/templates/new" className="button button--primary">
              <Plus size={18} aria-hidden="true" /> {t('templates.new')}
            </Link>
          )
        }
      />
      <ErrorNotice error={error} />
      {loading && !data ? (
        <Loading />
      ) : data && data.length === 0 ? (
        <Card>
          <EmptyState icon={<LayoutTemplate size={36} />}>{t('templates.empty')}</EmptyState>
        </Card>
      ) : (
        <ul className="template-cards">
          {(data ?? []).map((tpl) => (
            <li key={tpl.id} className="card template-card">
              <h2>{canEdit ? <Link to={`/templates/${tpl.id}`}>{tpl.name}</Link> : tpl.name}</h2>
              {tpl.description && <p className="muted">{tpl.description}</p>}
              <ol className="template-card__agenda">
                {tpl.agenda.slice(0, 5).map((a, i) => (
                  <li key={i}>{a.title}</li>
                ))}
                {tpl.agenda.length > 5 && <li className="muted">…</li>}
              </ol>
              <div className="template-card__footer">
                <span className="muted">
                  {t('newMeeting.agendaItems', { n: tpl.agenda.length })} · {t('common.minutes', { n: tpl.durationMinutes })}
                </span>
                {canEdit && (
                  <Link to={`/meetings/new?template=${tpl.id}`} className="button button--small">
                    {t('templates.useTemplate')}
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type Draft = Omit<Template, 'id'>;
const empty: Draft = { name: '', description: '', defaultTitle: '', defaultLocation: '', durationMinutes: 60, agenda: [] };

export function TemplateEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const { data, error: loadError, loading } = useLoader(() => (isNew ? Promise.resolve(null) : api.get<Template>(`/api/templates/${id}`)), [id]);
  if (!isNew && loading && !data) return <Loading />;
  if (!isNew && !data) return <ErrorNotice error={loadError} />;
  return <TemplateForm key={id} initial={data ?? empty} id={isNew ? null : Number(id)} onDone={() => navigate('/templates')} />;
}

function TemplateForm({ initial, id, onDone }: { initial: Draft; id: number | null; onDone: () => void }) {
  const { t } = useI18n();
  const [d, setD] = useState<Draft>({ ...initial, agenda: initial.agenda.map((a) => ({ ...a })) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setItem = (i: number, patch: Partial<Draft['agenda'][number]>) => set('agenda', d.agenda.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const moveItem = (i: number, to: number) => {
    if (to < 0 || to >= d.agenda.length) return;
    const next = [...d.agenda];
    const [x] = next.splice(i, 1);
    next.splice(to, 0, x!);
    set('agenda', next);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (id === null) await api.post('/api/templates', d);
      else await api.put(`/api/templates/${id}`, d);
      onDone();
    } catch (err) {
      setError(err);
      setErrors(fieldErrors(err));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (id === null || !window.confirm(t('templates.deleteConfirm'))) return;
    try {
      await api.delete(`/api/templates/${id}`);
      onDone();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/templates">{t('templates.title')}</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{id === null ? t('templates.new') : initial.name}</span>
      </nav>
      <PageHeader title={id === null ? t('templates.new') : initial.name} />
      <ErrorNotice error={error} />
      <form onSubmit={submit} noValidate>
        <Card>
          <div className="form-grid">
            <Field label={t('templates.name')} error={errors.name}>
              {(p) => <input {...p} required maxLength={120} value={d.name} onChange={(e) => set('name', e.target.value)} />}
            </Field>
            <Field label={t('templates.duration')} error={errors.durationMinutes}>
              {(p) => (
                <input {...p} type="number" min={5} max={1440} value={d.durationMinutes} onChange={(e) => set('durationMinutes', Number(e.target.value) || 60)} />
              )}
            </Field>
            <Field label={t('templates.defaultTitle')} optional>
              {(p) => <input {...p} maxLength={200} value={d.defaultTitle} onChange={(e) => set('defaultTitle', e.target.value)} />}
            </Field>
            <Field label={t('templates.defaultLocation')} optional>
              {(p) => <input {...p} maxLength={200} value={d.defaultLocation} onChange={(e) => set('defaultLocation', e.target.value)} />}
            </Field>
            <Field label={t('templates.description')} optional className="span-2">
              {(p) => <textarea {...p} rows={2} maxLength={1000} value={d.description} onChange={(e) => set('description', e.target.value)} />}
            </Field>
          </div>
        </Card>
        <Card title={t('templates.agenda')}>
          {d.agenda.length === 0 && <EmptyState>{t('meeting.agendaEmpty')}</EmptyState>}
          <ol className="editor-list">
            {d.agenda.map((a, i) => (
              <li key={i} className="editor-item editor-item--compact">
                <div className="editor-item__number" aria-hidden="true">
                  {i + 1}
                </div>
                <div className="template-agenda-grid">
                  <Field label={t('meeting.agenda.title')} error={errors[`agenda.${i}.title`]}>
                    {(p) => <input {...p} required maxLength={300} value={a.title} onChange={(e) => setItem(i, { title: e.target.value })} />}
                  </Field>
                  <Field label={t('meeting.agenda.duration')} optional>
                    {(p) => (
                      <input
                        {...p}
                        type="number"
                        min={1}
                        max={1440}
                        value={a.durationMinutes ?? ''}
                        onChange={(e) => setItem(i, { durationMinutes: e.target.value ? Number(e.target.value) : null })}
                      />
                    )}
                  </Field>
                </div>
                <div className="row-tools">
                  <button type="button" className="icon-button" disabled={i === 0} onClick={() => moveItem(i, i - 1)} aria-label={`${t('common.moveUp')}: ${a.title || i + 1}`}>
                    <ArrowUp size={16} />
                  </button>
                  <button type="button" className="icon-button" disabled={i === d.agenda.length - 1} onClick={() => moveItem(i, i + 1)} aria-label={`${t('common.moveDown')}: ${a.title || i + 1}`}>
                    <ArrowDown size={16} />
                  </button>
                  <button type="button" className="icon-button icon-button--danger" onClick={() => set('agenda', d.agenda.filter((_, j) => j !== i))} aria-label={`${t('common.remove')}: ${a.title || i + 1}`}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <div className="list-footer">
            <button type="button" className="button" onClick={() => set('agenda', [...d.agenda, { title: '', durationMinutes: null }])}>
              <Plus size={16} aria-hidden="true" /> {t('meeting.agendaAdd')}
            </button>
          </div>
        </Card>
        <div className="form-actions form-actions--page">
          {id !== null && (
            <button type="button" className="button button--danger-ghost" onClick={() => void remove()}>
              <Trash2 size={16} aria-hidden="true" /> {t('common.delete')}
            </button>
          )}
          <span className="spacer" />
          <Link to="/templates" className="button button--ghost">
            {t('common.cancel')}
          </Link>
          <button type="submit" className="button button--primary" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </form>
    </>
  );
}
