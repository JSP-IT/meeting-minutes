// "Book a room": a meeting room from Office Booking for the meeting, through this app's own server. Text from Office
// Booking is rendered as plain text (React escapes it), and only http(s) links are followed.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { DoorOpen, ExternalLink, RotateCw, X } from 'lucide-react';
import { api } from '../api/client.ts';
import type { MeetingDetail, RoomAvailability, RoomBooking, RoomBookingResult, RoomBookingState } from '../api/types.ts';
import { useI18n, type MessageKey } from '../i18n/index.tsx';
import { ErrorNotice, Loading, Notice } from './ui.tsx';
import { isHttpUrl } from './SuiteTasks.tsx';

/** HH:MM of an RFC 3339 time, as Office Booking gave it (in its own time zone). */
const clock = (rfc3339: string) => rfc3339.slice(11, 16);

/** The single sign-on address that comes back to the current page. */
function useSignInUrl(): string {
  const location = useLocation();
  return `/auth/oidc/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

const FAILURES: Partial<Record<RoomBookingState, MessageKey>> = {
  forbidden: 'room.forbidden',
  unsupported: 'room.failed',
  unavailable: 'room.failed',
  not_found: 'room.notFound',
  not_bookable: 'room.notBookable',
  invalid: 'room.invalid',
  no_time: 'room.needTime',
  already_booked: 'room.alreadyBooked',
  not_owner: 'room.notOwner',
};

/** Why a change of the meeting has not reached Office Booking. */
const SYNC_REASONS: Record<string, MessageKey> = {
  sign_in: 'room.sync.signIn',
  forbidden: 'room.forbidden',
  not_owner: 'room.notOwner',
  not_bookable: 'room.sync.refused',
  invalid: 'room.sync.refused',
};

/** The room of a meeting in its header: the name, linked to the booking in Office Booking. */
export function RoomFact({ booking }: { booking: RoomBooking | null | undefined }) {
  const { t } = useI18n();
  if (!booking || booking.status !== 'active') return null;
  const name = booking.location ? `${booking.resourceName}, ${booking.location}` : booking.resourceName;
  return (
    <span>
      <DoorOpen size={16} aria-hidden="true" /> <span className="visually-hidden">{t('room.title')}: </span>
      {isHttpUrl(booking.url) ? (
        <a href={booking.url} target="_blank" rel="noopener noreferrer">
          {name} <ExternalLink size={12} aria-hidden="true" />
          <span className="visually-hidden"> {t('suiteTask.newTab')}</span>
        </a>
      ) : (
        name
      )}
    </span>
  );
}

/**
 * The meeting room section of the meeting's details: the booked room with its link, a notice and "Try again" when a
 * change has not reached Office Booking, and "Book a room" when there is none. With `unsaved` changes to the meeting,
 * booking waits for them: a room is booked for the saved time.
 */
export function RoomBookingSection({
  meeting,
  readOnly,
  unsaved = false,
  onChanged,
}: {
  meeting: MeetingDetail;
  readOnly: boolean;
  unsaved?: boolean;
  onChanged: (m: MeetingDetail) => void;
}) {
  const { t } = useI18n();
  const signInUrl = useSignInUrl();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<RoomBookingResult | null>(null);
  const [notice, setNotice] = useState('');
  const trigger = useRef<HTMLButtonElement | null>(null);
  const booking = meeting.roomBooking ?? null;
  const hasTime = !!meeting.startTime && !!meeting.endTime;

  const run = async (fn: () => Promise<RoomBookingResult>, done: string) => {
    setBusy(true);
    setError(null);
    setResult(null);
    setNotice('');
    try {
      const res = await fn();
      if (res.meeting) onChanged(res.meeting);
      if (res.state === 'ok' || res.state === 'none') setNotice(done);
      else setResult(res);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    if (!booking || !window.confirm(t('room.cancelConfirm', { room: booking.resourceName }))) return;
    void run(() => api.delete(`/api/meetings/${meeting.id}/room-booking`) as unknown as Promise<RoomBookingResult>, t('room.cancelled'));
  };
  const retry = () => void run(() => api.post<RoomBookingResult>(`/api/meetings/${meeting.id}/room-booking/sync`), t('room.synced'));

  const failure = result && result.state !== 'ok' && result.state !== 'none' ? result : null;
  const outOfStep = booking && booking.sync !== 'ok' ? booking : null;

  return (
    <section className="room-booking" aria-labelledby={`room-${meeting.id}`}>
      <h2 id={`room-${meeting.id}`} className="room-booking__title">
        <DoorOpen size={18} aria-hidden="true" /> {t('room.title')}
      </h2>
      <ErrorNotice error={error} />
      {notice && <Notice kind="success">{notice}</Notice>}
      {failure?.state === 'sign_in' && (
        <Notice kind="warning">
          {t('room.signIn')} <a href={signInUrl}>{t('suiteTask.signInLink')}</a>
        </Notice>
      )}
      {failure && failure.state !== 'sign_in' && FAILURES[failure.state] && (
        <Notice kind="error">{t(FAILURES[failure.state]!, { message: failure.message ?? '', name: booking?.bookedBy ?? '' })}</Notice>
      )}
      {outOfStep && (
        <Notice kind="warning">
          {t(outOfStep.sync === 'cancel' ? 'room.sync.notCancelled' : 'room.sync.notChanged')}{' '}
          {t(SYNC_REASONS[outOfStep.syncError] ?? 'room.failed', { message: outOfStep.syncMessage, name: outOfStep.bookedBy ?? '' })}{' '}
          {outOfStep.syncError === 'sign_in' && !readOnly && <a href={signInUrl}>{t('suiteTask.signInLink')}</a>}
          {!readOnly && (
            <button type="button" className="button button--small" onClick={retry} disabled={busy}>
              <RotateCw size={14} aria-hidden="true" /> {t('room.retry')}
            </button>
          )}
        </Notice>
      )}
      {booking ? (
        <div className="room-booking__booked">
          <p>
            <strong>{booking.location ? `${booking.resourceName}, ${booking.location}` : booking.resourceName}</strong>{' '}
            <span className="muted">
              {clock(booking.start)}–{clock(booking.end)}
              {booking.bookedBy && ` · ${t('room.bookedBy', { name: booking.bookedBy })}`}
            </span>
          </p>
          <div className="row-tools">
            {isHttpUrl(booking.url) && (
              <a className="button button--small" href={booking.url} target="_blank" rel="noopener noreferrer">
                {t('room.open')} <ExternalLink size={12} aria-hidden="true" />
                <span className="visually-hidden"> {t('suiteTask.newTab')}</span>
              </a>
            )}
            {!readOnly && booking.status === 'active' && (
              <button type="button" className="button button--small" onClick={cancel} disabled={busy}>
                {t('room.cancel')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <p className="field__hint">{!hasTime ? t('room.needTime') : !readOnly && unsaved ? t('room.saveFirst') : t('room.intro')}</p>
          {!readOnly && (
            <button
              type="button"
              className="button"
              ref={trigger}
              disabled={!hasTime || unsaved || busy}
              onClick={() => {
                setNotice('');
                setResult(null);
                setOpen(true);
              }}
            >
              <DoorOpen size={16} aria-hidden="true" /> {t('room.book')}
            </button>
          )}
        </>
      )}
      {open && (
        <BookRoomDialog
          meeting={meeting}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
          onBooked={(m) => {
            setOpen(false);
            onChanged(m);
            setNotice(t('room.booked', { room: m.roomBooking?.resourceName ?? '' }));
          }}
        />
      )}
    </section>
  );
}

/** The dialog that lists Office Booking's meeting rooms for the meeting's time and books the one chosen. */
export function BookRoomDialog({ meeting, onClose, onBooked }: { meeting: MeetingDetail; onClose: () => void; onBooked: (m: MeetingDetail) => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const signInUrl = useSignInUrl();
  const dialog = useRef<HTMLDivElement>(null);
  const [rooms, setRooms] = useState<RoomAvailability | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<RoomBookingResult | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setRooms(null);
    setLoadError(null);
    api
      .get<RoomAvailability>(`/api/meetings/${meeting.id}/room-booking/availability`)
      .then((d) => live && setRooms(d))
      .catch((e: unknown) => live && setLoadError(e));
    return () => {
      live = false;
    };
  }, [meeting.id, reload]);

  useEffect(() => {
    dialog.current?.focus();
  }, []);

  const book = async () => {
    if (!choice) return;
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.post<RoomBookingResult>(`/api/meetings/${meeting.id}/room-booking`, { resource: choice });
      if (res.state === 'ok' && res.meeting) {
        onBooked(res.meeting);
        return;
      }
      setFailure(res);
      // The chosen room may go away with the new list: focus stays in the dialog.
      dialog.current?.focus();
      if (res.state === 'not_bookable' || res.state === 'not_found') {
        setChoice('');
        setReload((n) => n + 1);
      }
    } catch (err) {
      setLoadError(err);
    } finally {
      setBusy(false);
    }
  };

  /** Escape closes; Tab stays inside the dialog. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !dialog.current) return;
    const focusable = [...dialog.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])')];
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const ok = rooms?.state === 'ok' ? rooms : null;
  const signIn = rooms?.state === 'sign_in' || failure?.state === 'sign_in';
  const loadFailure = rooms && rooms.state !== 'ok' && rooms.state !== 'sign_in' ? rooms : null;

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialog} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="modal__header">
          <h2 id={titleId}>{t('room.dialogTitle')}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t('common.cancel')}>
            <X size={18} />
          </button>
        </div>
        <p className="modal__subject">{meeting.title}</p>
        {ok && (
          <p className="field__hint">
            {t('room.for', { time: `${clock(ok.start)}–${clock(ok.end)}` })}
            {ok.attendees ? ` · ${t('room.attendees', { count: ok.attendees })}` : ''}
          </p>
        )}
        <ErrorNotice error={loadError} />
        {signIn && (
          <Notice kind="warning">
            {t('room.signIn')} <a href={signInUrl}>{t('suiteTask.signInLink')}</a>
          </Notice>
        )}
        {loadFailure && <Notice kind="error">{t(FAILURES[loadFailure.state] ?? 'room.failed', { message: loadFailure.message ?? '', name: '' })}</Notice>}
        {failure && failure.state !== 'sign_in' && (
          <Notice kind="error">{t(FAILURES[failure.state] ?? 'room.failed', { message: failure.message ?? '', name: '' })}</Notice>
        )}
        {!rooms && !loadError && <Loading />}
        {ok && ok.rooms.length === 0 && <p>{t('room.none')}</p>}
        {ok && ok.rooms.length > 0 && (
          <fieldset className="task-targets">
            <legend>{t('room.choose')}</legend>
            {ok.rooms.map((r) => (
              <label key={r.id} className={`task-target${r.available ? '' : ' task-target--disabled'}`}>
                <input type="radio" name="room" value={r.id} checked={choice === r.id} disabled={!r.available} onChange={() => setChoice(r.id)} />
                <span>
                  <span className="task-target__title">{r.location ? `${r.name}, ${r.location}` : r.name}</span>
                  <span className="task-target__detail">
                    {[r.capacity ? t('room.capacity', { count: r.capacity }) : '', r.available ? t('room.free') : r.message || t('room.taken')].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="form-actions">
          <button type="button" className="button button--primary" disabled={!choice || busy} onClick={() => void book()}>
            <DoorOpen size={16} aria-hidden="true" /> {busy ? t('room.booking') : t('room.confirm')}
          </button>
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
