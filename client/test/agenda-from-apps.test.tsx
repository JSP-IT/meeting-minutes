import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { editor, mockFetch, renderWithProviders, viewer } from './helpers.tsx';

const opening = { id: 1, position: 0, title: 'Opening', presenter: '', durationMinutes: 5, notes: '', source: null };
const meeting = {
  id: 7, title: 'Management team meeting', meetingDate: '2026-12-20', startTime: '10:00', endTime: '11:30', location: '', description: '', notes: '',
  status: 'planned', archivedAt: null, templateId: null, updatedAt: 'x', agenda: [opening], participants: [], decisions: [], actions: [], roomBooking: null,
};
const notice = {
  id: 2, position: 1, title: 'Notice deadline: Cleaning contract', presenter: '', durationMinutes: null, notes: '',
  source: { app: 'contract-reminder', appName: 'Contract Reminder', itemId: 'deadline:5:notice:2026-12-16', url: 'https://contracts.example.test/contracts/5' },
};
const loan = {
  id: 3, position: 2, title: 'Loan due back: Projector', presenter: '', durationMinutes: null, notes: '',
  source: { app: 'equipment-checkout', appName: 'Equipment Checkout', itemId: 'loan:12', url: 'https://equipment.example.test/loans/12' },
};
const upcoming = {
  signIn: false,
  from: '2026-12-13',
  to: '2027-01-03',
  sources: [
    {
      app: 'contract-reminder', name: 'Contract Reminder', state: 'ok',
      items: [
        { id: 'deadline:5:notice:2026-12-16', date: '2026-12-16', time: '2026-12-16T00:00:00+02:00', allDay: true, title: 'Notice deadline: Cleaning contract', detail: 'Cleaning Ltd', tone: 'warning', url: notice.source.url, added: false },
        { id: 'deadline:6:expiry:2026-12-31', date: '2026-12-31', time: '2026-12-31T00:00:00+02:00', allDay: true, title: '<b>Contract ends</b>: Office lease', detail: '', tone: 'danger', url: null, added: true },
      ],
    },
    {
      app: 'equipment-checkout', name: 'Equipment Checkout', state: 'ok',
      items: [{ id: 'loan:12', date: '2026-12-14', time: '2026-12-14T16:00:00+02:00', allDay: false, title: 'Loan due back: Projector', detail: 'Aino Example', tone: 'danger', url: loan.source.url, added: false }],
    },
    { app: null, name: 'Document Expiry Tracker', state: 'unavailable', items: [] },
    { app: null, name: 'Handover Log', state: 'forbidden', items: [] },
    { app: null, name: 'Price List Builder', state: 'unsupported', items: [] },
  ],
};

type Overrides = { suiteAgenda?: boolean; user?: typeof editor; upcoming?: unknown; add?: (body: { items: { app: string; id: string }[] }) => unknown; meeting?: unknown };

function routes(o: Overrides = {}) {
  let current: unknown = o.meeting ?? meeting;
  return (url: string, init: RequestInit) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: o.user ?? editor, organizationName: 'Test Oy', suiteAgenda: o.suiteAgenda ?? true } };
    if (url === '/api/meetings/7') return { body: current };
    if (url === '/api/users/directory') return { body: [] };
    if (url === '/api/meetings/7/agenda/suite-items' && init.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { items: { app: string; id: string }[] };
      const answer = (o.add?.(body) ?? {
        state: 'ok',
        signIn: false,
        results: body.items.map((i) => ({ ...i, state: 'added' })),
        meeting: { ...meeting, agenda: [opening, notice, loan] },
      }) as { meeting?: unknown };
      if (answer.meeting) current = answer.meeting;
      return { body: answer };
    }
    if (url === '/api/meetings/7/agenda/suite-items') return { body: o.upcoming ?? upcoming };
    return undefined;
  };
}

const addButton = () => screen.findByRole('button', { name: 'Add from other apps' });

describe('agenda topics from other apps', () => {
  it('is hidden without the feature and for viewers, who still see where a topic came from', async () => {
    mockFetch(routes({ suiteAgenda: false }));
    const { unmount } = renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=agenda' });
    expect(await screen.findByDisplayValue('Opening')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add from other apps' })).not.toBeInTheDocument();
    unmount();

    const calls = mockFetch(routes({ user: viewer, meeting: { ...meeting, agenda: [opening, notice] } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=agenda' });
    const link = await screen.findByRole('link', { name: /From Contract Reminder/ });
    expect(link).toHaveAttribute('href', notice.source.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('button', { name: 'Add from other apps' })).not.toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('/agenda/suite-items'))).toBe(false);
  });

  it('waits for unsaved changes to the agenda to be saved', async () => {
    mockFetch(routes());
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=agenda' });
    const button = await addButton();
    expect(button).toBeEnabled();
    await userEvent.type(screen.getByDisplayValue('Opening'), ' and welcome');
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('Save the agenda first: topics from other apps are added to the saved agenda.');
  });

  it('lists the upcoming items by app, adds the chosen ones as topics and links them', async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=agenda' });
    await userEvent.click(await addButton());
    const dialog = await screen.findByRole('dialog', { name: 'Add topics from other apps' });
    const contracts = await within(dialog).findByRole('group', { name: 'Contract Reminder' });
    const equipment = within(dialog).getByRole('group', { name: 'Equipment Checkout' });
    expect(within(dialog).getByText(/from 13 Dec 2026 to 3 Jan 2027/)).toBeInTheDocument();
    // Title, date and detail; a timed item has its time.
    expect(within(contracts).getByText('16 Dec 2026 · Cleaning Ltd')).toBeInTheDocument();
    expect(within(equipment).getByText('14 Dec 2026 16:00 · Aino Example')).toBeInTheDocument();
    // Text from other apps is plain text; an item on the agenda already cannot be added again.
    const lease = within(contracts).getByRole('checkbox', { name: /<b>Contract ends<\/b>: Office lease/ });
    expect(dialog.querySelector('b')).toBeNull();
    expect(lease).toBeChecked();
    expect(lease).toBeDisabled();
    expect(within(contracts).getByText('31 Dec 2026 · on the agenda already')).toBeInTheDocument();
    // An app that is down is named; one without a role or without the endpoint is left out.
    expect(within(dialog).getByText('Document Expiry Tracker is not reachable right now, so its items are not shown.')).toBeInTheDocument();
    expect(within(dialog).queryByText(/Handover Log|Price List Builder/)).not.toBeInTheDocument();

    const confirm = within(dialog).getByRole('button', { name: 'Add to the agenda' });
    expect(confirm).toBeDisabled();
    await userEvent.click(within(contracts).getByRole('checkbox', { name: /Notice deadline: Cleaning contract/ }));
    await userEvent.click(within(equipment).getByRole('checkbox', { name: /Loan due back: Projector/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to the agenda (2)' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const post = calls.find((c) => c.url === '/api/meetings/7/agenda/suite-items' && c.init.method === 'POST')!;
    expect((post.init.headers as Record<string, string>)['X-Requested-With']).toBe('meeting-minutes');
    // Only the app and the item go to the server, which takes the title and link from the app itself.
    expect(JSON.parse(String(post.init.body))).toEqual({
      items: [
        { app: 'contract-reminder', id: 'deadline:5:notice:2026-12-16' },
        { app: 'equipment-checkout', id: 'loan:12' },
      ],
    });
    expect(screen.getByText('Topics added to the agenda: 2')).toBeInTheDocument();
    expect(await screen.findByDisplayValue('Notice deadline: Cleaning contract')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /From Equipment Checkout/ })).toHaveAttribute('href', loan.source.url);
    // Focus returns to the button that opened the dialog.
    expect(await addButton()).toHaveFocus();
  });

  it('says why items were not added, keeps the dialog open and loads the items again', async () => {
    const calls = mockFetch(
      routes({
        add: (body) => ({
          state: 'ok',
          signIn: false,
          results: body.items.map((i) => ({ ...i, state: i.app === 'equipment-checkout' ? 'unavailable' : 'added' })),
          meeting: { ...meeting, agenda: [opening, notice] },
        }),
      }),
    );
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=agenda' });
    await userEvent.click(await addButton());
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /Notice deadline/ }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Loan due back/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to the agenda (2)' }));
    expect(await within(dialog).findByText('Equipment Checkout is not reachable right now, so these were not added: Loan due back: Projector. Try again later.')).toBeInTheDocument();
    expect(within(dialog).getByText('Topics added to the agenda: 1')).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/meetings/7/agenda/suite-items' && c.init.method !== 'POST')).toHaveLength(2));
    // The topic that was added is on the page behind the dialog.
    expect(screen.getByRole('link', { name: /From Contract Reminder/ })).toBeInTheDocument();
  });

  it('says when the person must sign in again, with a link back to this page', async () => {
    mockFetch(routes({ upcoming: { signIn: true, from: '2026-12-13', to: '2027-01-03', sources: [] } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=agenda' });
    await userEvent.click(await addButton());
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Sign in again to see their upcoming items/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', `/auth/oidc/login?next=${encodeURIComponent('/meetings/7?tab=agenda')}`);
    expect(within(dialog).queryByText(/no upcoming items/)).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says when there is nothing to add, and uses Finnish labels', async () => {
    const sources = [{ app: 'contract-reminder', name: 'Contract Reminder', state: 'ok', items: [] }, upcoming.sources[3]];
    mockFetch(routes({ user: { ...editor, locale: 'fi' }, upcoming: { ...upcoming, sources } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=agenda', locale: 'fi' });
    await userEvent.click(await screen.findByRole('button', { name: 'Lisää muista sovelluksista' }));
    const dialog = await screen.findByRole('dialog', { name: 'Lisää asiakohtia muista sovelluksista' });
    expect(await within(dialog).findByText('Muissa sovelluksissa ei ole sinulle tulevia asioita tällä aikavälillä.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('group')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Lisää esityslistalle' })).toBeDisabled();
  });

  it('shows the source without a link when the link is not http(s)', async () => {
    const unsafe = { ...notice, source: { ...notice.source, url: 'javascript:alert(1)' } };
    mockFetch(routes({ meeting: { ...meeting, agenda: [unsafe] }, user: { ...editor, locale: 'fi' } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7?tab=agenda', locale: 'fi' });
    expect(await screen.findByText('Lähde: Sopimusmuistuttaja')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Lähde/ })).not.toBeInTheDocument();
  });
});
