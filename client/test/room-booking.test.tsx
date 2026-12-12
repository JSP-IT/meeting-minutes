import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { editor, mockFetch, renderWithProviders, viewer } from './helpers.tsx';

const meeting = {
  id: 7, title: 'Weekly meeting', meetingDate: '2026-12-14', startTime: '10:10', endTime: '10:50', location: '', description: '', notes: '',
  status: 'planned', archivedAt: null, templateId: null, updatedAt: 'x', agenda: [], participants: [], decisions: [], actions: [], roomBooking: null,
};
const roomBooking = {
  resourceName: 'Room Aalto', location: '2nd floor', start: '2026-12-14T10:00:00+02:00', end: '2026-12-14T11:00:00+02:00',
  url: 'https://booking.example.test/bookings/41', status: 'active', sync: 'ok', syncError: '', syncMessage: '',
  bookedAt: '2026-12-10T08:00:00.000Z', bookedBy: 'Mikko Laine', bookedByUserId: 2,
};
const availability = {
  state: 'ok', start: '2026-12-14T10:00:00+02:00', end: '2026-12-14T11:00:00+02:00', attendees: 3,
  rooms: [
    { id: '7', name: 'Room Aalto', location: '2nd floor', capacity: 8, available: true, reason: '', message: '' },
    { id: '8', name: '<b>Room Kekkonen</b>', location: '', capacity: 4, available: false, reason: 'booked', message: 'Already booked then.' },
  ],
};

type Overrides = { suiteBooking?: boolean; user?: typeof editor; meeting?: unknown; availability?: unknown; book?: unknown; cancel?: unknown; sync?: unknown };

function routes(o: Overrides = {}) {
  let current: unknown = o.meeting ?? meeting;
  return (url: string, init: RequestInit) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: o.user ?? editor, organizationName: 'Test Oy', suiteBooking: o.suiteBooking ?? true } };
    if (url === '/api/meetings/7') return { body: current };
    if (url === '/api/users/directory') return { body: [] };
    if (url === '/api/meetings/7/room-booking/availability') return { body: o.availability ?? availability };
    if (url === '/api/meetings/7/room-booking' && init.method === 'POST') {
      const answer = (o.book ?? { state: 'ok', meeting: { ...meeting, roomBooking } }) as { state: string; meeting?: unknown };
      if (answer.meeting) current = answer.meeting;
      return { body: answer };
    }
    if (url === '/api/meetings/7/room-booking' && init.method === 'DELETE') {
      const answer = (o.cancel ?? { state: 'ok', meeting }) as { meeting?: unknown };
      if (answer.meeting) current = answer.meeting;
      return { body: answer };
    }
    if (url === '/api/meetings/7/room-booking/sync') {
      const answer = (o.sync ?? { state: 'ok', meeting: { ...meeting, roomBooking } }) as { meeting?: unknown };
      if (answer.meeting) current = answer.meeting;
      return { body: answer };
    }
    return undefined;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('meeting room from Office Booking', () => {
  it('is hidden without the feature, and read-only for viewers', async () => {
    mockFetch(routes({ suiteBooking: false }));
    const { unmount } = renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    expect(await screen.findByDisplayValue('Weekly meeting')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Meeting room' })).not.toBeInTheDocument();
    unmount();

    mockFetch(routes({ user: viewer, meeting: { ...meeting, roomBooking } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    expect(await screen.findByRole('heading', { name: 'Meeting room' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel the booking' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open in Office Booking/ })).toHaveAttribute('href', roomBooking.url);
  });

  it('lists the rooms for the meeting time, books the chosen one and shows it with a link', async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    await userEvent.click(await screen.findByRole('button', { name: 'Book a room' }));
    const dialog = await screen.findByRole('dialog', { name: 'Book a meeting room' });
    expect(await within(dialog).findByText('Free meeting rooms in Office Booking for 10:00–11:00 · 3 people')).toBeInTheDocument();
    // A room that cannot be booked is shown, disabled, with Office Booking's reason; its text stays plain text.
    const taken = within(dialog).getByRole('radio', { name: /<b>Room Kekkonen<\/b>/ });
    expect(taken).toBeDisabled();
    expect(within(dialog).getByText('4 seats · Already booked then.')).toBeInTheDocument();
    expect(dialog.querySelector('b')).toBeNull();

    const confirm = within(dialog).getByRole('button', { name: 'Book' });
    expect(confirm).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('radio', { name: /Room Aalto, 2nd floor/ }));
    await userEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const post = calls.find((c) => c.url === '/api/meetings/7/room-booking')!;
    expect(post.init.method).toBe('POST');
    expect(JSON.parse(String(post.init.body))).toEqual({ resource: '7' });
    expect(screen.getByText('Room booked: Room Aalto')).toBeInTheDocument();
    expect(screen.getByText(/10:00–11:00 · booked by Mikko Laine/)).toBeInTheDocument();
    const open = screen.getByRole('link', { name: /Open in Office Booking/ });
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    // The header names the room too, linked to the booking.
    expect(screen.getByRole('link', { name: /^Room Aalto, 2nd floor/ })).toHaveAttribute('href', roomBooking.url);
  });

  it('needs a saved start and end time', async () => {
    mockFetch(routes({ meeting: { ...meeting, startTime: null, endTime: null } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    expect(await screen.findByRole('button', { name: 'Book a room' })).toBeDisabled();
    expect(screen.getByText('Give the meeting a start and an end time to book a room.')).toBeInTheDocument();
  });

  it("shows Office Booking's refusal in the dialog and loads the rooms again", async () => {
    const calls = mockFetch(routes({ book: { state: 'not_bookable', reason: 'booked', message: 'Room Aalto is already booked then.' } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    await userEvent.click(await screen.findByRole('button', { name: 'Book a room' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('radio', { name: /Room Aalto/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book' }));
    expect(await within(dialog).findByText('The room cannot be booked: Room Aalto is already booked then.')).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/meetings/7/room-booking/availability')).toHaveLength(2));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks to sign in again with a link back to the page', async () => {
    mockFetch(routes({ availability: { state: 'sign_in' } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    await userEvent.click(await screen.findByRole('button', { name: 'Book a room' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Sign in again to book rooms/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', `/auth/oidc/login?next=${encodeURIComponent('/meetings/7')}`);
  });

  it('cancels the booking after asking', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const calls = mockFetch(routes({ meeting: { ...meeting, roomBooking } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7' });
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel the booking' }));
    expect(window.confirm).toHaveBeenCalledWith('Cancel the booking of Room Aalto in Office Booking?');
    expect(await screen.findByText('The room booking was cancelled.')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/api/meetings/7/room-booking' && c.init.method === 'DELETE')).toBe(true);
    expect(screen.getByRole('button', { name: 'Book a room' })).toBeInTheDocument();
  });

  it('shows a booking out of step with the reason and tries again, in Finnish', async () => {
    const outOfStep = { ...roomBooking, sync: 'update', syncError: 'not_bookable', syncMessage: 'Huone on jo varattu.' };
    mockFetch(routes({ user: { ...editor, locale: 'fi' }, meeting: { ...meeting, roomBooking: outOfStep } }));
    renderWithProviders(<AppRoutes />, { path: '/meetings/7', locale: 'fi' });
    expect(await screen.findByText(/Huoneen varausta ei muutettu kokouksen mukaiseksi\./)).toBeInTheDocument();
    expect(screen.getByText(/Office Booking vastasi: Huone on jo varattu\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yritä uudelleen' }));
    expect(await screen.findByText('Huoneen varaus on taas ajan tasalla.')).toBeInTheDocument();
    expect(screen.queryByText(/Huoneen varausta ei muutettu/)).not.toBeInTheDocument();
  });
});
