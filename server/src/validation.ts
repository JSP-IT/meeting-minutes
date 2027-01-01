import { z } from 'zod';
import { MIN_PASSWORD_LENGTH } from './auth/password.ts';
import { daysBetween, isTimeZone } from './services/dates.ts';

/** Trimmed text with a maximum length. Control characters other than tab/newline are rejected. */
export const text = (max: number) =>
  z
    .string()
    .max(max * 2) // pre-trim guard
    .transform((s) => s.trim())
    .pipe(
      z
        .string()
        .max(max)
        .refine((s) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s), 'Contains control characters'),
    );
const requiredText = (max: number) => text(max).pipe(z.string().min(1, 'Required'));
/** One line of text: line breaks and repeated spaces become one space. */
const line = (max: number) => text(max).transform((s) => s.replace(/\s+/g, ' '));
const requiredLine = (max: number) => line(max).pipe(z.string().min(1, 'Required'));

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
  }, 'Invalid date');

export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM');

/** An IANA time zone the runtime knows, e.g. Europe/Helsinki. */
export const timeZone = z.string().max(64).refine(isTimeZone, 'Unknown time zone');

/** Query of the Business Suite feed: the day and the time zone that defines it, both optional. */
export const suiteFeedQuery = z.object({ date: isoDate.optional(), tz: timeZone.optional() });

/** The longest range of the Business Suite agenda, in days including both ends. */
export const MAX_AGENDA_DAYS = 92;

/**
 * Query of the Business Suite agenda: the days from `from` to `to` (both required, inclusive) in the zone `tz`, and
 * `scope`, of which only `all` means anything.
 */
export const suiteAgendaQuery = z
  .object({ from: isoDate, to: isoDate, tz: timeZone.optional(), scope: z.unknown().optional() })
  .refine((q) => q.to >= q.from, { message: 'Must not be before from', path: ['to'] })
  .refine((q) => daysBetween(q.from, q.to) < MAX_AGENDA_DAYS, { message: `At most ${MAX_AGENDA_DAYS} days`, path: ['to'] });

/** An RFC 3339 time with an offset, e.g. 2026-11-12T08:00:00Z, as epoch milliseconds. */
export const rfc3339 = z
  .string()
  .max(40)
  // A "+" of an offset that was not percent-encoded arrives as a space.
  .transform((s) => s.replace(/ (\d{2}:\d{2})$/, '+$1'))
  .pipe(
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}[Tt]([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$/, 'Expected an RFC 3339 time')
      .refine((s) => isoDate.safeParse(s.slice(0, 10)).success, 'Invalid date')
      .transform((s) => Date.parse(s.toUpperCase()))
      .refine((ms) => Number.isFinite(ms), 'Invalid time'),
  );

/** Query of the Business Suite notifications: the oldest time wanted, optional. */
export const suiteNotificationsQuery = z.object({ since: rfc3339.optional() });

/** Query of the Business Suite demo data: the time zone that defines "today" for the demo dates. */
export const suiteDemoQuery = z.object({ tz: timeZone.optional() });

/** The most links that PUT /api/suite/demo/links takes. */
const MAX_DEMO_LINKS = 100;

/** Body of PUT /api/suite/demo/links: absolute http(s) addresses of the other apps' example records by key. */
export const suiteDemoLinksBody = z.object({
  links: z
    .record(
      z.string(),
      z
        .string()
        .max(2000)
        .refine((v) => /^https?:\/\/[^\s\u0000-\u001F\u007F]+$/i.test(v) && URL.canParse(v), 'Expected an absolute http or https address'),
    )
    .refine((links) => Object.keys(links).length <= MAX_DEMO_LINKS, `At most ${MAX_DEMO_LINKS} links`),
});

/** Sending an action item as a task: the app (its id in the targets answer) and the target there. */
export const suiteTaskBody = z.object({
  app: z.string().regex(/^[a-z0-9-]{1,40}$/, 'Invalid app'),
  target: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/, 'Invalid target'),
});

/** The action items on the page whose tasks' status to ask about. */
export const suiteTaskStatusBody = z.object({
  actionIds: z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).max(500),
});

/** A room to book for a meeting, by its id in Office Booking. */
export const roomBookingBody = z.object({
  resource: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/, 'Invalid room'),
});

/** Items of other apps' agendas to add to a meeting's agenda: the app and the item's id in its agenda. */
export const suiteAgendaItemsBody = z.object({
  items: z
    .array(
      z.object({
        app: z.string().regex(/^[a-z0-9-]{1,40}$/, 'Invalid app'),
        id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/, 'Invalid item'),
      }),
    )
    .min(1)
    .max(50),
});

export const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** A search for the project or the customer of a meeting; empty gives the first ones. */
const referenceSearch = z.string().trim().max(100).default('');
export const suiteReferenceQuery = z.object({ q: referenceSearch });
/** The chosen record, and the search it was found with. */
export const suiteReferenceBody = z.object({
  app: z.string().regex(/^[a-z0-9-]{1,40}$/, 'Invalid app'),
  id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/, 'Invalid record'),
  q: referenceSearch,
});

/**
 * `GET /api/suite/customer-records`: a customer of Customer Management, its business ID when it has one, and the other
 * records of the same customer as `app/id` separated by commas.
 */
export const suiteCustomerRecordsQuery = z.object({
  customer: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/),
  businessId: z.string().max(50).default(''),
  refs: z
    .string()
    .transform((s) => (s === '' ? [] : [...new Set(s.split(','))]))
    .refine((refs) => refs.length <= 50 && refs.every((ref) => /^[a-z0-9-]{1,40}\/[A-Za-z0-9_.:-]{1,80}$/.test(ref)))
    .default([]),
  limit: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().min(1).max(50)).default(20),
});

export const idParams = z.object({ id });

export const locale = z.enum(['en', 'fi']);
export const role = z.enum(['admin', 'editor', 'viewer']);
export const email = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email('Invalid email address'))
  .transform((s) => s.toLowerCase());
export const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `At least ${MIN_PASSWORD_LENGTH} characters`)
  .max(256);

export const setupBody = z.object({
  name: requiredText(120),
  email,
  password,
  organizationName: text(160).default(''),
  locale: locale.default('en'),
  /** The code from the server's log, when there are accounts already (isolated mode). */
  code: z.string().max(100).default(''),
});

export const loginBody = z.object({
  email: z.string().trim().max(254).toLowerCase(),
  password: z.string().max(256),
});

export const profileBody = z.object({
  name: requiredText(120).optional(),
  locale: locale.optional(),
  /** The locale comes from the suite bar, so the dashboard already has it. */
  fromSuite: z.boolean().optional(),
});

export const changePasswordBody = z.object({
  currentPassword: z.string().max(256),
  newPassword: password,
});

export const createUserBody = z.object({
  name: requiredText(120),
  email,
  password,
  role,
  locale: locale.default('en'),
});

export const updateUserBody = z.object({
  name: requiredText(120).optional(),
  role: role.optional(),
  locale: locale.optional(),
  disabled: z.boolean().optional(),
  password: password.optional(),
});

export const settingsBody = z.object({
  organizationName: text(160),
});

export const meetingStatus = z.enum(['planned', 'held', 'cancelled']);

export const meetingBody = z
  .object({
    title: requiredText(200),
    meetingDate: isoDate,
    startTime: time.nullable().default(null),
    endTime: time.nullable().default(null),
    location: text(200).default(''),
    description: text(4000).default(''),
    notes: text(50_000).default(''),
    status: meetingStatus.default('planned'),
  })
  .refine((m) => !m.startTime || !m.endTime || m.endTime > m.startTime, {
    message: 'End time must be after start time',
    path: ['endTime'],
  });

export const createMeetingBody = meetingBody.and(
  z.object({ templateId: id.nullable().optional() }),
);

export const agendaBody = z.object({
  items: z
    .array(
      z.object({
        id: id.optional(),
        title: requiredText(300),
        presenter: text(120).default(''),
        durationMinutes: z.number().int().min(1).max(1440).nullable().default(null),
        notes: text(20_000).default(''),
      }),
    )
    .max(100),
});

export const attendance = z.enum(['invited', 'present', 'absent', 'excused']);
export const participantsBody = z.object({
  items: z
    .array(
      z.object({
        id: id.optional(),
        name: requiredText(120),
        email: z.union([z.literal(''), email]).default(''),
        role: text(80).default(''),
        attendance: attendance.default('invited'),
        userId: id.nullable().default(null),
      }),
    )
    .max(200),
});

export const decisionsBody = z.object({
  items: z
    .array(
      z.object({
        id: id.optional(),
        text: requiredText(4000),
        agendaItemId: id.nullable().default(null),
      }),
    )
    .max(200),
});

export const actionStatus = z.enum(['open', 'in_progress', 'done']);
export const actionBody = z.object({
  title: requiredText(300),
  description: text(4000).default(''),
  assigneeName: text(120).default(''),
  assigneeUserId: id.nullable().default(null),
  dueDate: isoDate.nullable().default(null),
  status: actionStatus.default('open'),
  agendaItemId: id.nullable().default(null),
});
/** Partial update: only the fields present are changed (no defaults, unlike actionBody). */
export const actionPatchBody = z.object({
  title: requiredText(300).optional(),
  description: text(4000).optional(),
  assigneeName: text(120).optional(),
  assigneeUserId: id.nullable().optional(),
  dueDate: isoDate.nullable().optional(),
  status: actionStatus.optional(),
  agendaItemId: id.nullable().optional(),
});

/** The fields of a minutes draft, with the limits of its file (docs/minutes-draft.md). */
export const draftFields = {
  title: requiredLine(200),
  summary: text(4000),
  person: requiredLine(120),
  topicTitle: requiredLine(200),
  topicNotes: text(8000),
  decision: requiredText(1000),
  actionTitle: requiredLine(300),
  assignee: line(120),
};
/** The most participants, and the most topics, decisions and action items of a draft. */
export const MAX_DRAFT_PEOPLE = 100;
export const MAX_DRAFT_ROWS = 50;

/** A file of a minutes draft as the browser read it. `lang` is the language of the page, for the refusals. */
export const draftPreviewBody = z.object({ file: z.unknown(), lang: locale.optional() });

/** The same file with the meeting as the person left it. Only the user ids connect a name to a person of the app. */
export const draftImportBody = draftPreviewBody.extend({
  meeting: z
    .object({
      title: draftFields.title,
      meetingDate: isoDate,
      summary: draftFields.summary,
      participants: z.array(z.object({ name: draftFields.person, userId: id.nullable() })).max(MAX_DRAFT_PEOPLE),
      topics: z.array(z.object({ title: draftFields.topicTitle, notes: draftFields.topicNotes })).max(MAX_DRAFT_ROWS),
      decisions: z.array(z.object({ text: draftFields.decision })).max(MAX_DRAFT_ROWS),
      actions: z
        .array(z.object({ title: draftFields.actionTitle, assigneeName: draftFields.assignee, assigneeUserId: id.nullable(), dueDate: isoDate.nullable() }))
        .max(MAX_DRAFT_ROWS),
    })
    .refine((m) => m.topics.length + m.decisions.length + m.actions.length > 0, 'At least one topic, decision or action item'),
});

export const actionsQuery = z.object({
  status: z.enum(['all', 'open', 'in_progress', 'done', 'overdue', 'pending']).default('pending'),
  assignee: z.enum(['me', 'any']).default('any'),
  q: text(200).default(''),
  meetingId: id.optional(),
});

export const meetingsQuery = z.object({
  q: text(200).default(''),
  status: z.enum(['any', 'planned', 'held', 'cancelled']).default('any'),
  from: isoDate.optional(),
  to: isoDate.optional(),
  archived: z.enum(['exclude', 'include', 'only']).default('exclude'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const templateBody = z.object({
  name: requiredText(120),
  description: text(1000).default(''),
  defaultTitle: text(200).default(''),
  defaultLocation: text(200).default(''),
  durationMinutes: z.number().int().min(5).max(1440).default(60),
  agenda: z
    .array(
      z.object({
        title: requiredText(300),
        durationMinutes: z.number().int().min(1).max(1440).nullable().default(null),
      }),
    )
    .max(100)
    .default([]),
});

export const exportQuery = z.object({
  lang: locale.optional(),
});
