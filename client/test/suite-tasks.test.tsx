import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { editor, mockFetch, renderWithProviders, viewer } from './helpers.tsx';

const action = {
  id: 3, meetingId: 7, meetingTitle: 'Weekly meeting', meetingDate: '2026-12-07', agendaItemId: null, title: 'Order the year-end inventory list',
  description: '', assigneeName: 'Mikko', assigneeUserId: 2, dueDate: '2026-12-15', status: 'open', state: 'open', completedAt: null, sentTasks: [],
};
const meeting = {
  id: 7, title: 'Weekly meeting', meetingDate: '2026-12-07', startTime: '09:00', endTime: '10:00', location: '', description: '', notes: '',
  status: 'held', archivedAt: null, templateId: null, updatedAt: 'x', agenda: [], participants: [], decisions: [], actions: [action],
};
const sent = { app: 'business-checklists', appName: 'Business Checklists', url: 'https://checklists.example.test/checklists/981', sentAt: '2026-12-08T10:00:00.000Z', sentBy: 'Mikko Laine' };
const targets = {
  signIn: false,
  sources: [
    { app: 'business-checklists', name: 'Business Checklists', state: 'ok', targets: [{ id: 'new', title: 'New one-off checklist', detail: '' }] },
    { app: 'employee-onboarding', name: 'Employee Onboarding', state: 'ok', targets: [{ id: 'plan:3', title: '<b>Aino Example</b>', detail: 'Starts 4 Jan 2027' }] },
    { app: null, name: 'Office Booking', state: 'unavailable', targets: [] },
    { app: null, name: 'Contract Reminder', state: 'forbidden', targets: [] },
    { app: null, name: 'Price List Builder', state: 'unsupported', targets: [] },
  ],
};

type Overrides = { suiteTasks?: boolean; user?: typeof editor; targets?: unknown; send?: unknown; meetingAfter?: unknown };

function routes(o: Overrides = {}) {
  let current: unknown = meeting;
  return (url: string, init: RequestInit) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: o.user ?? editor, organizationName: 'Test Oy', suiteTasks: o.suiteTasks ?? true } };
    if (url === '/api/meetings/7') return { body: current };
    if (url === '/api/users/directory') return { body: [] };
    if (url === '/api/suite-tasks/targets') return { body: o.targets ?? targets };
    if (url === '/api/actions/3/suite-task' && init.method === 'POST') {
      const answer = o.send ?? { state: 'ok', appName: 'Business Checklists', action: { ...action, sentTasks: [sent] } };
      if ((answer as { state: string }).state === 'ok') current = o.meetingAfter ?? { ...meeting, actions: [{ ...action, sentTasks: [sent] }] };
      return { body: answer };
    }
    return undefined;
  };
}

const sendButton = () => screen.findByRole('button', { name: 'Send “Order the year-end inventory list” as a task' });

describe('send as a task', () => {
  it('is hidden without the feature and for viewers', async () => {
    mockFetch(routes({ suiteTasks: false }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    expect(await screen.findByText('Order the year-end inventory list')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /as a task/ })).not.toBeInTheDocument();
  });

  it('is hidden for viewers even with the feature', async () => {
    const calls = mockFetch(routes({ user: viewer }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    expect(await screen.findByText('Order the year-end inventory list')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /as a task/ })).not.toBeInTheDocument();
    expect(calls.some((c) => c.url === '/api/suite-tasks/targets')).toBe(false);
  });

  it('loads the targets grouped by app, sends the chosen one and shows where it went', async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    await userEvent.click(await sendButton());
    const dialog = await screen.findByRole('dialog', { name: 'Send as a task' });
    expect(await within(dialog).findByRole('group', { name: 'Business Checklists' })).toBeInTheDocument();
    expect(within(dialog).getByRole('group', { name: 'Employee Onboarding' })).toBeInTheDocument();
    // Text from other apps is plain text.
    expect(within(dialog).getByRole('radio', { name: /<b>Aino Example<\/b>/ })).toBeInTheDocument();
    expect(dialog.querySelector('b')).toBeNull();
    // An app that is not reachable is named; one without a role or without the endpoint is left out.
    expect(within(dialog).getByText('Office Booking is not reachable right now.')).toBeInTheDocument();
    expect(within(dialog).queryByText(/Contract Reminder|Price List Builder/)).not.toBeInTheDocument();

    const confirm = within(dialog).getByRole('button', { name: 'Send' });
    expect(confirm).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'New one-off checklist' }));
    await userEvent.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const post = calls.find((c) => c.url === '/api/actions/3/suite-task')!;
    expect(post.init.method).toBe('POST');
    expect((post.init.headers as Record<string, string>)['X-Requested-With']).toBe('meeting-minutes');
    expect(JSON.parse(String(post.init.body))).toEqual({ app: 'business-checklists', target: 'new' });
    expect(screen.getByText('Sent to Business Checklists', { selector: '.notice' })).toBeInTheDocument();
    const link = await screen.findByRole('link', { name: /Sent to Business Checklists/ });
    expect(link).toHaveAttribute('href', sent.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('8 Dec 2026, Mikko Laine')).toBeInTheDocument();
    // Focus returns to the button that opened the dialog.
    expect(await sendButton()).toHaveFocus();
  });

  it('says when the person must sign in again, with a link back to this page, and the rest keeps working', async () => {
    mockFetch(routes({ targets: { signIn: true, sources: [] } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    await userEvent.click(await sendButton());
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Sign in again to send tasks/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Sign in again' })).toHaveAttribute(
      'href',
      `/auth/oidc/login?next=${encodeURIComponent('/meetings/7?tab=actions')}`,
    );
    expect(within(dialog).queryByText('No app takes tasks from you right now.')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Mark “Order the year-end inventory list” as done' })).toBeInTheDocument();
  });

  it('shows why sending failed and loads the targets again when the target is gone', async () => {
    const calls = mockFetch(routes({ send: { state: 'not_found' } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    await userEvent.click(await sendButton());
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('radio', { name: /Aino Example/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await within(dialog).findByText('That place no longer exists in Employee Onboarding. Choose another one.')).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/suite-tasks/targets')).toHaveLength(2));
    expect(screen.queryByRole('link', { name: /Sent to/ })).not.toBeInTheDocument();
  });

  it('says when no app takes tasks from the person', async () => {
    const sources = [
      { app: null, name: 'Contract Reminder', state: 'forbidden', targets: [] },
      // An app where the person may not add tasks answers with no targets: left out, not an error.
      { app: 'employee-onboarding', name: 'Employee Onboarding', state: 'ok', targets: [] },
    ];
    mockFetch(routes({ targets: { signIn: false, sources } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    await userEvent.click(await sendButton());
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('No app takes tasks from you right now.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('group')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('shows "Sent to" without a link for a URL that is not http(s), also in the action item list, in Finnish', async () => {
    const unsafe = { ...sent, url: 'javascript:alert(1)' };
    mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: { ...editor, locale: 'fi' }, organizationName: 'Test Oy', suiteTasks: true } };
      if (url.startsWith('/api/actions?')) return { body: [{ ...action, sentTasks: [unsafe] }] };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/actions', locale: 'fi' });
    expect(await screen.findByText('Lähetetty sovellukseen Business Checklists')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Lähetetty/ })).not.toBeInTheDocument();
  });

  it('shows the status of each task and asks the server once to check it, loading the action items again when it changed', async () => {
    const open = { ...sent, status: 'open' };
    const onboarding = { app: 'employee-onboarding', appName: 'Employee Onboarding', url: 'https://onboarding.example.test/plans/3', sentAt: sent.sentAt, sentBy: null, status: 'done', doneAt: '2026-12-09T12:00:00.000Z' };
    let current: unknown = { ...meeting, actions: [{ ...action, sentTasks: [open, onboarding] }] };
    const calls = mockFetch((url, init) => {
      if (url === '/api/meetings/7') return { body: current };
      if (url === '/api/suite-tasks/status') {
        current = { ...meeting, actions: [{ ...action, status: 'done', state: 'done', sentTasks: [{ ...open, status: 'done', doneAt: '2026-12-10T08:00:00.000Z' }, onboarding] }] };
        return { body: { signIn: false, changed: 1 } };
      }
      return routes()(url, init);
    });
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    expect(await screen.findByText('Done 9 Dec 2026')).toBeInTheDocument();
    // The check asks only about the action items whose tasks may still change, and the page loads them again.
    expect(await screen.findByText('Done 10 Dec 2026')).toBeInTheDocument();
    const status = calls.filter((c) => c.url === '/api/suite-tasks/status');
    expect(status).toHaveLength(1);
    expect(JSON.parse(String(status[0]!.init.body))).toEqual({ actionIds: [3] });
    expect(screen.getByRole('checkbox', { name: 'Mark “Order the year-end inventory list” as done' })).toBeChecked();
  });

  it('does not ask about task status when every task is finished', async () => {
    const finished = { ...meeting, actions: [{ ...action, sentTasks: [{ ...sent, status: 'cancelled' }] }] };
    const calls = mockFetch((url, init) => (url === '/api/meetings/7' ? { body: finished } : routes()(url, init)));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    expect(await screen.findByText('Cancelled', { selector: '.task-status' })).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/api/suite-tasks/status')).toBe(false);
  });

  it('does not ask about task status for viewers, but shows it', async () => {
    const withOpen = { ...meeting, actions: [{ ...action, sentTasks: [{ ...sent, status: 'open' }] }] };
    const calls = mockFetch((url, init) => (url === '/api/meetings/7' ? { body: withOpen } : routes({ user: viewer })(url, init)));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    expect(await screen.findByText('Not done yet')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/api/suite-tasks/status')).toBe(false);
  });

  it('marks the apps it was already sent to and uses Finnish labels', async () => {
    const withSent = { ...meeting, actions: [{ ...action, sentTasks: [sent] }] };
    mockFetch((url, init) => (url === '/api/meetings/7' ? { body: withSent } : routes({ user: { ...editor, locale: 'fi' } })(url, init)));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions', locale: 'fi' });
    await userEvent.click(await screen.findByRole('button', { name: 'Lähetä ”Order the year-end inventory list” tehtäväksi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Lähetä tehtäväksi' });
    const group = await within(dialog).findByRole('group', { name: 'Business Checklists' });
    expect(within(group).getByText('Lähetetty jo tänne: uusi lähetys antaa saman tehtävän.')).toBeInTheDocument();
    expect(within(dialog).getByText('Office Booking ei ole juuri nyt tavoitettavissa.')).toBeInTheDocument();
  });
});
