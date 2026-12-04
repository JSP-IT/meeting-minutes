import { Link } from 'react-router';
import { AlertTriangle, CalendarClock, CheckCircle2, ListTodo, MapPin, Plus } from 'lucide-react';
import { api } from '../api/client.ts';
import type { ActionItem, Dashboard } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { ActionStateBadge, Card, EmptyState, ErrorNotice, Loading, PageHeader, useLoader } from '../components/ui.tsx';

export function ActionRow({ a, showMeeting = true }: { a: ActionItem; showMeeting?: boolean }) {
  const { t, formatDate } = useI18n();
  return (
    <li className="action-row">
      <div className="action-row__main">
        <span className="action-row__title">{a.title}</span>
        <span className="action-row__meta">
          {a.assigneeName || t('actions.unassigned')}
          {' · '}
          {a.dueDate ? t('actions.due', { date: formatDate(a.dueDate) }) : t('actions.noDue')}
          {showMeeting && (
            <>
              {' · '}
              <Link to={`/meetings/${a.meetingId}?tab=actions`}>{a.meetingTitle}</Link>
            </>
          )}
        </span>
      </div>
      <ActionStateBadge state={a.state} />
    </li>
  );
}

export function DashboardPage() {
  const { t, formatDate, locale } = useI18n();
  const { user, canEdit } = useAuth();
  const { data, error, loading } = useLoader(() => api.get<Dashboard>('/api/dashboard'), []);

  if (loading && !data) return <Loading />;
  if (!data) return <ErrorNotice error={error} />;

  const kpis = [
    { label: t('dashboard.kpi.open'), value: data.stats.open + data.stats.inProgress, icon: <ListTodo />, tone: 'neutral', to: '/actions' },
    { label: t('dashboard.kpi.overdue'), value: data.stats.overdue, icon: <AlertTriangle />, tone: data.stats.overdue ? 'danger' : 'neutral', to: '/actions?status=overdue' },
    { label: t('dashboard.kpi.dueWeek'), value: data.stats.dueThisWeek, icon: <CalendarClock />, tone: 'warning', to: '/actions' },
    { label: t('dashboard.kpi.completed'), value: data.stats.completedLast30Days, icon: <CheckCircle2 />, tone: 'success', to: '/actions?status=done' },
  ];

  return (
    <>
      <PageHeader
        title={t('dashboard.greeting', { name: user?.name.split(' ')[0] ?? '' })}
        subtitle={t('dashboard.today', { date: formatDate(data.today, 'long') })}
        actions={
          canEdit && (
            <Link to="/meetings/new" className="button button--primary">
              <Plus size={18} aria-hidden="true" /> {t('meetings.new')}
            </Link>
          )
        }
      />
      <ul className="kpis">
        {kpis.map((k) => (
          <li key={k.label}>
            <Link to={k.to} className={`kpi kpi--${k.tone}`}>
              <span className="kpi__icon" aria-hidden="true">
                {k.icon}
              </span>
              <span className="kpi__value">{k.value}</span>
              <span className="kpi__label">{k.label}</span>
            </Link>
          </li>
        ))}
      </ul>

      <div className="dashboard-grid">
        <Card title={t('dashboard.upcoming')} actions={<Link to="/meetings">{t('dashboard.viewAll')}</Link>}>
          {data.upcoming.length === 0 ? (
            <EmptyState>{t('dashboard.upcomingEmpty')}</EmptyState>
          ) : (
            <ul className="upcoming">
              {data.upcoming.map((m) => {
                const d = new Date(`${m.meetingDate}T00:00:00Z`);
                return (
                  <li key={m.id}>
                    <Link to={`/meetings/${m.id}`} className="upcoming__item">
                      <span className="date-chip" aria-hidden="true">
                        <span className="date-chip__day">{d.getUTCDate()}</span>
                        <span className="date-chip__month">
                          {new Intl.DateTimeFormat(locale === 'fi' ? 'fi-FI' : 'en-GB', { month: 'short', timeZone: 'UTC' }).format(d)}
                        </span>
                      </span>
                      <span className="upcoming__text">
                        <span className="upcoming__title">{m.title}</span>
                        <span className="upcoming__meta">
                          {formatDate(m.meetingDate)}
                          {m.startTime && ` · ${m.startTime}`}
                          {m.location && (
                            <>
                              {' · '}
                              <MapPin size={13} aria-hidden="true" /> {m.location}
                            </>
                          )}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title={t('dashboard.myActions')} actions={<Link to="/actions?mine=1">{t('dashboard.viewAll')}</Link>}>
          {data.myActions.length === 0 ? (
            <EmptyState>{t('dashboard.myActionsEmpty')}</EmptyState>
          ) : (
            <ul className="action-list">
              {data.myActions.map((a) => (
                <ActionRow key={a.id} a={a} />
              ))}
            </ul>
          )}
        </Card>

        <Card title={t('dashboard.overdue')} className={data.overdue.length ? 'card--attention' : ''}>
          {data.overdue.length === 0 ? (
            <EmptyState>{t('dashboard.overdueEmpty')}</EmptyState>
          ) : (
            <ul className="action-list">
              {data.overdue.map((a) => (
                <ActionRow key={a.id} a={a} />
              ))}
            </ul>
          )}
        </Card>

        <Card title={t('dashboard.decisions')}>
          {data.recentDecisions.length === 0 ? (
            <EmptyState>{t('dashboard.decisionsEmpty')}</EmptyState>
          ) : (
            <ul className="decision-feed">
              {data.recentDecisions.map((d) => (
                <li key={d.id}>
                  <p>{d.text}</p>
                  <Link to={`/meetings/${d.meetingId}?tab=decisions`} className="decision-feed__meta">
                    {d.meetingTitle} · {formatDate(d.meetingDate)}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
