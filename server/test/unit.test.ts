import { describe, expect, it } from 'vitest';
import { actionState, addDays, formatInZone, instantInZone, isTimeZone, localDate, startOfDayInZone } from '../src/services/dates.ts';
import { hashPassword, verifyPassword } from '../src/auth/password.ts';
import { AttemptLimiter } from '../src/auth/rate-limit.ts';
import { escapeMarkdown, exportFileName, meetingToMarkdown } from '../src/export/markdown.ts';
import { formatDate } from '../src/export/labels.ts';
import { safe } from '../src/export/pdf.ts';
import { agendaBody, isoDate, meetingBody, participantsBody } from '../src/validation.ts';
import { loadMigrations, migrate, openDatabase } from '../src/db/database.ts';
import { loadConfig } from '../src/config.ts';
import type { MeetingDetail } from '../src/services/meetings.ts';

describe('dates', () => {
  it('adds days across month, year and leap-day boundaries', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('formats the local calendar date', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('derives overdue only for unfinished items due before today', () => {
    expect(actionState('open', '2026-06-09', '2026-06-10')).toBe('overdue');
    expect(actionState('in_progress', '2026-06-09', '2026-06-10')).toBe('overdue');
    expect(actionState('open', '2026-06-10', '2026-06-10')).toBe('open');
    expect(actionState('done', '2026-01-01', '2026-06-10')).toBe('done');
    expect(actionState('open', null, '2026-06-10')).toBe('open');
    expect(actionState('in_progress', '2026-07-01', '2026-06-10')).toBe('in_progress');
  });

  it('finds instants in a time zone and formats them with its offset', () => {
    const start = (date: string, tz: string) => formatInZone(startOfDayInZone(date, tz), tz);
    expect(new Date(startOfDayInZone('2026-12-07', 'Europe/Helsinki')).toISOString()).toBe('2026-12-06T22:00:00.000Z');
    expect(start('2026-03-29', 'Europe/Helsinki')).toBe('2026-03-29T00:00:00+02:00'); // the day the clocks go forward
    expect(start('2026-10-25', 'Europe/Helsinki')).toBe('2026-10-25T00:00:00+03:00'); // and back
    expect(start('2026-12-07', 'Asia/Kolkata')).toBe('2026-12-07T00:00:00+05:30');
    expect(start('2026-09-06', 'America/Santiago')).toBe('2026-09-06T01:00:00-03:00'); // midnight is skipped
    expect(formatInZone(instantInZone('2026-12-07', '10:15', 'Europe/Helsinki'), 'UTC')).toBe('2026-12-07T08:15:00+00:00');
    expect(formatInZone(instantInZone('2026-12-07', '23:30', 'Europe/Helsinki'), 'Asia/Tokyo')).toBe('2026-12-08T06:30:00+09:00');
    expect(formatInZone(instantInZone('2026-03-29', '03:30', 'Europe/Helsinki'), 'Europe/Helsinki')).toBe('2026-03-29T04:30:00+03:00');
    expect(isTimeZone('Europe/Helsinki')).toBe(true);
    expect(isTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isTimeZone('+02:00')).toBe(false);
  });
});

describe('passwords', () => {
  it('hashes with a salt and verifies', async () => {
    const a = await hashPassword('a long passphrase');
    const b = await hashPassword('a long passphrase');
    expect(a).not.toBe(b);
    expect(a.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('a long passphrase', a)).toBe(true);
    expect(await verifyPassword('a long passphrasE', a)).toBe(false);
  });

  it('rejects malformed stored hashes', async () => {
    expect(await verifyPassword('x', 'plain')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$a$b$c$d$e')).toBe(false);
  });
});

describe('AttemptLimiter', () => {
  it('blocks after the limit and resets after the window', () => {
    const l = new AttemptLimiter(3, 1000);
    for (let i = 0; i < 3; i++) l.fail('k', 0);
    expect(l.isBlocked('k', 10)).toBe(true);
    expect(l.isBlocked('k', 1000)).toBe(false);
    l.fail('k', 1000);
    expect(l.isBlocked('k', 1001)).toBe(false);
  });
});

describe('validation', () => {
  it('accepts real dates and rejects impossible ones', () => {
    expect(isoDate.safeParse('2028-02-29').success).toBe(true);
    expect(isoDate.safeParse('2026-02-29').success).toBe(false);
    expect(isoDate.safeParse('2026-13-01').success).toBe(false);
    expect(isoDate.safeParse('26-1-1').success).toBe(false);
  });

  it('trims text, applies defaults and checks the time range', () => {
    const ok = meetingBody.parse({ title: '  Board  ', meetingDate: '2026-06-01', startTime: '09:00', endTime: '10:00' });
    expect(ok.title).toBe('Board');
    expect(ok.status).toBe('planned');
    expect(ok.location).toBe('');
    expect(meetingBody.safeParse({ title: 'x', meetingDate: '2026-06-01', startTime: '10:00', endTime: '09:00' }).success).toBe(false);
    expect(meetingBody.safeParse({ title: '   ', meetingDate: '2026-06-01' }).success).toBe(false);
    expect(meetingBody.safeParse({ title: 'x', meetingDate: '2026-06-01', startTime: '25:00' }).success).toBe(false);
  });

  it('rejects control characters and oversized input', () => {
    expect(meetingBody.safeParse({ title: 'a\u0000b', meetingDate: '2026-06-01' }).success).toBe(false);
    expect(meetingBody.safeParse({ title: 'x'.repeat(201), meetingDate: '2026-06-01' }).success).toBe(false);
    expect(agendaBody.safeParse({ items: Array.from({ length: 101 }, () => ({ title: 'x' })) }).success).toBe(false);
  });

  it('allows empty participant email but validates non-empty ones', () => {
    expect(participantsBody.safeParse({ items: [{ name: 'A', email: '' }] }).success).toBe(true);
    expect(participantsBody.safeParse({ items: [{ name: 'A', email: 'not-an-email' }] }).success).toBe(false);
  });
});

describe('migrations', () => {
  it('are numbered uniquely and apply idempotently', () => {
    const ms = loadMigrations();
    expect(new Set(ms.map((m) => m.version)).size).toBe(ms.length);
    const db = openDatabase(':memory:');
    expect(migrate(db)).toEqual([]);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(['users', 'sessions', 'meetings', 'agenda_items', 'decisions', 'action_items', 'templates']));
  });
});

describe('config', () => {
  it('uses safe defaults and validates numbers', () => {
    const c = loadConfig({ NODE_ENV: 'production' });
    expect(c.cookieSecure).toBe(true);
    expect(c.bootstrapAdmin).toBeNull();
    expect(() => loadConfig({ PORT: 'abc' })).toThrow();
    expect(loadConfig({ COOKIE_SECURE: 'false', NODE_ENV: 'production' }).cookieSecure).toBe(false);
  });
});

const meeting: MeetingDetail = {
  id: 1,
  title: 'Board *meeting* <script>',
  meetingDate: '2026-03-09',
  startTime: '09:00',
  endTime: '10:30',
  location: 'Room | A',
  description: 'Quarterly review',
  notes: '# not a heading',
  status: 'held',
  archivedAt: null,
  templateId: null,
  createdBy: 1,
  createdAt: '',
  updatedAt: '',
  roomBooking: null,
  project: null,
  customer: null,
  agenda: [{ id: 10, position: 0, title: 'Finance', presenter: 'Aino', durationMinutes: 20, notes: 'Revenue up.', source: null }],
  participants: [{ id: 1, name: 'Aino Virtanen', email: '', role: 'Chair', attendance: 'present', userId: null }],
  decisions: [
    { id: 1, text: 'Approve the budget', agendaItemId: 10, createdAt: '' },
    { id: 2, text: 'Next meeting in May', agendaItemId: null, createdAt: '' },
  ],
  actions: [
    {
      id: 1, meetingId: 1, meetingTitle: '', meetingDate: '', agendaItemId: null, title: 'Send report', description: '',
      assigneeName: 'Mikko', assigneeUserId: null, dueDate: '2026-03-20', status: 'open', state: 'overdue',
      completedAt: null, createdAt: '', updatedAt: '', sentTasks: [],
    },
  ],
};

describe('markdown export', () => {
  it('escapes Markdown and HTML syntax in user text', () => {
    expect(escapeMarkdown('*bold* <b> [x](y) # h')).toBe('\\*bold\\* \\<b\\> \\[x\\]\\(y\\) \\# h');
    expect(escapeMarkdown('- item\n1. first')).toBe('\\- item\n1\\. first');
  });

  it('renders all sections in English', () => {
    const md = meetingToMarkdown(meeting, 'en', 'Test Oy');
    expect(md).toContain('# Meeting minutes: Board \\*meeting\\* \\<script\\>');
    expect(md).toContain('| **Date** | 9 Mar 2026 |');
    expect(md).toContain('| **Location** | Room \\| A |');
    expect(md).toContain('- Aino Virtanen, Chair (present)');
    expect(md).toContain('### 1. Finance');
    expect(md).toContain('> **Decision:** Approve the budget');
    expect(md).toContain('1. Approve the budget\n2. Next meeting in May');
    expect(md).toContain('| 1 | Send report | Mikko | 20 Mar 2026 | Overdue |');
    expect(md).toContain('\\# not a heading');
    expect(md).not.toContain('<script>');
  });

  it('renders Finnish labels and dates', () => {
    const md = meetingToMarkdown(meeting, 'fi', '');
    expect(md).toContain('# Kokouspöytäkirja:');
    expect(md).toContain('| **Päivämäärä** | 9.3.2026 |');
    expect(md).toContain('Myöhässä');
    expect(formatDate('2026-12-24', 'fi')).toBe('24.12.2026');
  });

  it('builds safe file names', () => {
    expect(exportFileName({ title: 'Hallituksen kokous / Q2 ä', meetingDate: '2026-06-01' }, 'pdf')).toBe(
      '2026-06-01-hallituksen-kokous-q2-a.pdf',
    );
    expect(exportFileName({ title: '???', meetingDate: '2026-06-01' }, 'md')).toBe('2026-06-01-meeting.md');
  });
});

describe('pdf text sanitising', () => {
  it('keeps Finnish characters and the euro sign, replaces unsupported ones', () => {
    expect(safe('Päätös: 1 200 € – hyväksytty')).toBe('Päätös: 1 200 € – hyväksytty');
    expect(safe('emoji 🎉 and Ω')).toBe('emoji ? and ?');
    expect(safe('a\u0007b')).toBe('ab');
  });
});
