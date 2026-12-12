import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CheckSquare, Search } from 'lucide-react';
import { api, qs } from '../api/client.ts';
import type { ActionItem } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n, type MessageKey } from '../i18n/index.tsx';
import { ActionStateBadge, Card, EmptyState, ErrorNotice, Loading, PageHeader, useLoader } from '../components/ui.tsx';
import { SentTasks, useTaskStatusRefresh } from '../components/SuiteTasks.tsx';

const FILTERS: { key: string; label: MessageKey }[] = [
  { key: 'pending', label: 'actions.filter.pending' },
  { key: 'overdue', label: 'actions.filter.overdue' },
  { key: 'done', label: 'actions.filter.done' },
  { key: 'all', label: 'actions.filter.all' },
];

export function ActionsPage() {
  const { t, formatDate } = useI18n();
  const { canEdit, status: auth } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = FILTERS.some((f) => f.key === params.get('status')) ? params.get('status')! : 'pending';
  const mine = params.get('mine') === '1';
  const q = params.get('q') ?? '';
  const [search, setSearch] = useState(q);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => setSearch(q), [q]);

  const { data, error: loadError, loading, reload } = useLoader(
    () => api.get<ActionItem[]>(`/api/actions${qs({ status, assignee: mine ? 'me' : 'any', q })}`),
    [status, mine, q],
  );
  // The status of tasks sent to other apps; a task done there marks its action item done.
  useTaskStatusRefresh(data, canEdit && !!auth?.suiteTasks, reload);

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  const toggle = async (a: ActionItem, done: boolean) => {
    setError(null);
    try {
      await api.patch(`/api/actions/${a.id}`, { status: done ? 'done' : 'open' });
      await reload();
    } catch (err) {
      setError(err);
    }
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    update({ q: search.trim() });
  };

  return (
    <>
      <PageHeader title={t('actions.title')} />
      <Card className="filters">
        <div className="filters__row filters__row--wrap">
          <div className="segmented" role="group" aria-label={t('actions.title')}>
            {FILTERS.map((f) => (
              <button key={f.key} type="button" aria-pressed={status === f.key} onClick={() => update({ status: f.key === 'pending' ? null : f.key })}>
                {t(f.label)}
              </button>
            ))}
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={mine} onChange={(e) => update({ mine: e.target.checked ? '1' : null })} />
            {t('actions.onlyMine')}
          </label>
          <form onSubmit={onSearch} className="search-input search-input--grow" role="search">
            <Search size={18} aria-hidden="true" />
            <label htmlFor="action-search" className="visually-hidden">
              {t('common.search')}
            </label>
            <input id="action-search" type="search" placeholder={t('actions.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} />
          </form>
        </div>
      </Card>
      <ErrorNotice error={error ?? loadError} />
      {loading && !data ? (
        <Loading />
      ) : data && data.length === 0 ? (
        <Card>
          <EmptyState icon={<CheckSquare size={36} />}>{t('actions.empty')}</EmptyState>
        </Card>
      ) : (
        <ul className="action-cards" aria-busy={loading}>
          {(data ?? []).map((a) => (
            <li key={a.id} className={`action-card action-card--${a.state}`}>
              {canEdit && (
                <input
                  type="checkbox"
                  className="action-card__check"
                  checked={a.status === 'done'}
                  onChange={(e) => void toggle(a, e.target.checked)}
                  aria-label={t('meeting.action.markDone', { title: a.title })}
                />
              )}
              <div className="action-card__body">
                <div className="action-card__title">{a.title}</div>
                <div className="action-card__meta">
                  <span>{a.assigneeName || t('actions.unassigned')}</span>
                  <span>{a.dueDate ? t('actions.due', { date: formatDate(a.dueDate) }) : t('actions.noDue')}</span>
                  <span>
                    {t('actions.fromMeeting')}: <Link to={`/meetings/${a.meetingId}?tab=actions`}>{a.meetingTitle}</Link> ({formatDate(a.meetingDate)})
                  </span>
                </div>
                <SentTasks tasks={a.sentTasks} />
              </div>
              <div className="action-card__side">
                <ActionStateBadge state={a.state} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
