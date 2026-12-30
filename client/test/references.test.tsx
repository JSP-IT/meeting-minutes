import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { editor, mockFetch, renderWithProviders, viewer } from './helpers.tsx';

const project = { app: 'project-management', id: 'project:5', name: 'Club room renovation', url: 'https://projects.example.test/projects/5' };
const customer = { app: 'customer-management', id: 'customer:12', name: 'Northwind Facilities Oy', url: 'javascript:alert(1)' };
const meeting = {
  id: 7, title: 'Kick-off', meetingDate: '2026-12-14', startTime: null, endTime: null, location: '', description: '', notes: '',
  status: 'planned', archivedAt: null, templateId: null, updatedAt: 'x', agenda: [], participants: [], decisions: [], actions: [], project: null, customer: null,
};
const option = (id: string, name: string, detail = '') => ({ id, name, detail, businessId: '', url: '' });
const projects = { signIn: false, sources: [{ app: 'project-management', name: 'Project Management', state: 'ok', items: [option('project:5', 'Club room renovation', 'P-2027-005 · Northwind Facilities Oy'), option('project:6', '<b>Roof</b>')] }] };

type Overrides = { features?: Record<string, boolean>; user?: typeof editor; meeting?: unknown; options?: unknown; choose?: unknown };
function routes(o: Overrides = {}) {
  let current: unknown = o.meeting ?? meeting;
  return (url: string, init: RequestInit) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: o.user ?? editor, organizationName: 'Test Oy', ...(o.features ?? { suiteProjects: true, suiteCustomers: true }) } };
    if (url === '/api/meetings/7') return { body: current };
    if (url === '/api/users/directory') return { body: [] };
    if (/^\/api\/meetings\/7\/(project|customer)\/options\?q=/.test(url)) return { body: o.options ?? projects };
    if (url === '/api/meetings/7/project' && init.method === 'PUT') {
      const answer = (o.choose ?? { state: 'ok', meeting: { ...meeting, project } }) as { meeting?: unknown };
      if (answer.meeting) current = answer.meeting;
      return { body: answer };
    }
    if (url === '/api/meetings/7/project' && init.method === 'DELETE') return { body: { state: 'ok', meeting: (current = meeting) } };
    return undefined;
  };
}
const open = (o: Overrides = {}, locale: 'en' | 'fi' = 'en') => {
  const calls = mockFetch(routes(o));
  return { calls, ...renderWithProviders(<AppRoutes />, { path: '/meetings/7', locale }) };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the project and the customer of a meeting', () => {
  it('are hidden without the features, and shown without buttons to viewers', async () => {
    const { unmount } = open({ features: {} });
    expect(await screen.findByDisplayValue('Kick-off')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Project' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Customer' })).not.toBeInTheDocument();
    unmount();

    open({ user: viewer, meeting: { ...meeting, project, customer } });
    const section = (await screen.findByRole('heading', { name: 'Project' })).closest('section')!;
    expect(within(section).getByRole('link', { name: /Club room renovation/ })).toHaveAttribute('href', project.url);
    expect(within(section).getByText('Project Management')).toBeInTheDocument();
    // An address that is not a web address is not a link.
    expect(screen.getAllByText('Northwind Facilities Oy').length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /Northwind/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Remove|Change|Choose)/ })).not.toBeInTheDocument();
  });

  it('a project is searched, chosen and removed', async () => {
    const { calls } = open();
    await userEvent.click(await screen.findByRole('button', { name: 'Choose a project' }));
    const dialog = await screen.findByRole('dialog', { name: 'Choose the project of the meeting' });
    const input = within(dialog).getByLabelText('Name or code of the project, or the customer');
    expect(input).toHaveFocus();
    // Text from the other app stays plain text.
    expect(await within(dialog).findByText('<b>Roof</b>')).toBeInTheDocument();
    expect(within(dialog).getByText('P-2027-005 · Northwind Facilities Oy')).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent('2 found');

    // Enter searches and does not save the form around the dialog.
    await userEvent.type(input, 'club & co{Enter}');
    await waitFor(() => expect(calls.at(-1)!.url).toBe('/api/meetings/7/project/options?q=club%20%26%20co'));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Choose: Club room renovation' }));
    expect(await screen.findByText('Project of the meeting: Club room renovation')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const put = calls.filter((c) => c.init.method === 'PUT');
    expect(put.map((c) => [c.url, JSON.parse(String(c.init.body))])).toEqual([['/api/meetings/7/project', { app: 'project-management', id: 'project:5', q: 'club & co' }]]);
    // In the header and in the details.
    expect(screen.getAllByRole('link', { name: /Club room renovation/ })).toHaveLength(2);

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Remove: Project' }));
    expect(await screen.findByText('The project was removed from the meeting.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Club room renovation/ })).not.toBeInTheDocument();
  });

  it('failures are told, and what the others found can be used', async () => {
    const down = { app: null, name: 'Customer Management', state: 'unavailable', items: [] };
    const noRole = { app: null, name: 'Contract Reminder', state: 'forbidden', items: [] };
    const quotes = { app: 'quotation-calculator', name: 'Quotation Calculator', state: 'ok', items: [option('customer:3', 'Pine Valley Cleaning')] };
    const { unmount } = open({ options: { signIn: false, sources: [down, noRole, quotes] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Choose a customer' }));
    expect(await screen.findByText('Customer Management is not reachable right now. Try again later.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose: Pine Valley Cleaning' })).toBeEnabled();
    expect(screen.queryByText(/Contract Reminder/)).not.toBeInTheDocument();
    unmount();

    const second = open({ user: { ...editor, locale: 'fi' }, options: { signIn: true, sources: [noRole] } }, 'fi');
    await userEvent.click(await screen.findByRole('button', { name: 'Valitse asiakas' }));
    expect(await screen.findByRole('link', { name: 'Kirjaudu uudelleen' })).toHaveAttribute('href', '/auth/oidc/login?next=%2Fmeetings%2F7');
    expect(screen.getByText('Sinulla ei ole pääsyä sovellukseen Contract Reminder. Kysy ylläpitäjältä.')).toBeInTheDocument();
    second.unmount();

    open({ choose: { state: 'not_found' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Choose a project' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Choose: Club room renovation' }));
    expect(await screen.findByText('Project Management no longer gives Club room renovation, so the meeting was not changed. Search again.')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose a project' })).toHaveFocus();
  });

  it('a reference made earlier can be removed when the feature is off', async () => {
    open({ features: {}, meeting: { ...meeting, project } });
    expect(await screen.findByRole('button', { name: 'Remove: Project' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change/ })).not.toBeInTheDocument();
  });
});
