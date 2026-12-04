import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { editor, mockFetch, renderWithProviders, viewer } from './helpers.tsx';

const meeting = {
  id: 7, title: 'Board meeting', meetingDate: '2026-06-12', startTime: '09:00', endTime: '10:00', location: 'Room 1',
  description: '', notes: '', status: 'planned', archivedAt: null, templateId: null, updatedAt: 'x',
  agenda: [{ id: 1, position: 0, title: 'Finance', presenter: '', durationMinutes: 20, notes: '' }],
  participants: [], decisions: [],
  actions: [{ id: 3, meetingId: 7, meetingTitle: 'Board meeting', meetingDate: '2026-06-12', agendaItemId: null, title: 'Send the report',
    description: '', assigneeName: 'Mikko', assigneeUserId: 2, dueDate: '2026-06-01', status: 'open', state: 'overdue', completedAt: null }],
};

describe('sign-in', () => {
  it('shows setup on an empty installation', async () => {
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: true, user: null } } : undefined));
    renderWithProviders(<AppRoutes />);
    expect(await screen.findByRole('heading', { name: 'Set up Meeting Minutes' })).toBeInTheDocument();
  });

  it('reports invalid credentials and sends the CSRF header', async () => {
    const calls = mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: null } };
      if (url === '/api/auth/login') return { status: 401, body: { error: 'invalid_credentials', message: 'x' } };
      return undefined;
    });
    renderWithProviders(<AppRoutes />);
    await userEvent.type(await screen.findByLabelText('Email'), 'a@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    const login = calls.find((c) => c.url === '/api/auth/login')!;
    expect((login.init.headers as Record<string, string>)['X-Requested-With']).toBe('meeting-minutes');
    expect(JSON.parse(String(login.init.body))).toEqual({ email: 'a@example.com', password: 'wrong password' });
  });
});

describe('meeting page', () => {
  const routes = (user: typeof editor) => (url: string, init: RequestInit) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user, organizationName: 'Test Oy' } };
    if (url === '/api/meetings/7') return { body: meeting };
    if (url === '/api/users/directory') return { body: [{ id: 2, name: 'Mikko Laine', email: 'editor@example.com' }] };
    if (url === '/api/actions/3' && init.method === 'PATCH') return { body: { ...meeting.actions[0], status: 'done', state: 'done' } };
    return undefined;
  };

  it('lets editors complete an action item', async () => {
    const calls = mockFetch(routes(editor));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=actions' });
    const panel = await screen.findByRole('tabpanel');
    expect(within(panel).getByText('Overdue')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('checkbox', { name: 'Mark “Send the report” as done' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/actions/3' && c.init.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.url === '/api/actions/3')!;
    expect(JSON.parse(String(patch.init.body))).toEqual({ status: 'done' });
  });

  it('offers PDF and Markdown exports in the chosen language', async () => {
    mockFetch(routes(editor));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    expect(await screen.findByRole('link', { name: 'PDF' })).toHaveAttribute('href', '/api/meetings/7/export.pdf?lang=en');
    await userEvent.selectOptions(screen.getByLabelText('Export language'), 'fi');
    expect(screen.getByRole('link', { name: 'Markdown' })).toHaveAttribute('href', '/api/meetings/7/export.md?lang=fi');
  });

  it('is read-only for viewers', async () => {
    mockFetch(routes(viewer));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    expect(await screen.findByText('You have read-only access.')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Duplicate' })).not.toBeInTheDocument();
  });

  it('supports keyboard navigation between tabs', async () => {
    mockFetch(routes(editor));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    const first = await screen.findByRole('tab', { name: 'Details' });
    first.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: /Agenda & minutes/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Agenda & minutes/ })).toHaveFocus();
  });
});
