// Moving the organization's data to another Business Suite installation: GET /api/suite/export gives every
// piece of the organization's own content as one document, GET /api/suite/import tells whether the app can take one,
// and POST /api/suite/import loads it into an empty app (integration contract version 1).
//
// Demo data is never exported. The export reads the database as DELETE /api/suite/demo would leave it: inside a
// transaction that removes the demo rows and is always rolled back, so real rows that refer to demo rows come out
// detached (null) or, where removing the demo would delete them with their parent, not at all.
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { NO_PASSWORD } from '../auth/password.ts';
import { transaction, type Db } from '../db/database.ts';
import type { AppContext } from '../http.ts';
import { actionStatus, attendance, email, isoDate, locale, meetingStatus, time } from '../validation.ts';
import { demoState, removeDemo } from './suite-demo.ts';
import { APP_ID } from './suite-summary.ts';

export const EXPORT_FORMAT = `${APP_ID}-suite-export`;
/** The newest version of the export document this app writes and reads. */
export const FORMAT_VERSION = 1;
/** Body limit of POST /api/suite/import. */
export const IMPORT_BODY_LIMIT = 64 * 1024 * 1024;
/** The settings key that holds the exportId of the last import. */
const IMPORTED_FROM_KEY = 'suiteImportedFrom';
/** The role of a user that an import creates; the next single sign-on gives the real one. */
const IMPORTED_USER_ROLE = 'viewer';
/** Ids and keys of Business Suite, such as an import's exportId. */
const SUITE_TOKEN = /^[A-Za-z0-9_.:-]{1,80}$/;

const APP_VERSION = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

// ---------------------------------------------------------------------------------------------------------------
// The document's `data`: the shared settings and one array per table, with the original ids.

const CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const str = (max: number) => z.string().max(max).refine((s) => !CONTROL_CHARS.test(s), 'Contains control characters');
const requiredStr = (max: number) => str(max).refine((s) => s.trim() !== '', 'Required');
const rowId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const rowRef = rowId.nullable();
/** A user's `ref` in the document's `users`. */
const userRef = z.string().min(1).max(100).nullable();
const position = z.number().int().min(0).max(1_000_000);
const minutes = z.number().int().min(1).max(1440).nullable();
const timestamp = z
  .string()
  .max(40)
  .refine((s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(s) && !Number.isNaN(Date.parse(s)), 'Expected a UTC time');
/** An absolute http or https address of at most 500 characters, or '' for none. */
const isLinkOrEmpty = (s: string) => {
  if (s === '') return true;
  if (s.length > 500 || /[\s\x00-\x1F\x7F]/.test(s)) return false;
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '';
  } catch {
    return false;
  }
};
/** Ids of other suite apps, such as a booking's id in Office Booking. */
const SUITE_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
/** An RFC 3339 time with an offset, as another app gave it. */
const offsetTime = z
  .string()
  .max(40)
  .refine((s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.test(s) && !Number.isNaN(Date.parse(s)), 'Expected an RFC 3339 time');
const emailOrEmpty = z
  .string()
  .max(254)
  .refine((s) => s === '' || (s === s.toLowerCase() && z.email().safeParse(s).success), 'Invalid email address');

// A record of another suite app: '' for none, and in documents of versions that did not have it.
const suiteApp = z.string().regex(/^([a-z0-9-]{1,40})?$/).default('');
const suiteRecord = z.string().regex(/^([A-Za-z0-9_.:-]{1,80})?$/).default('');
const suiteLink = z.string().refine(isLinkOrEmpty, 'Expected an http or https address').default('');
const WHOLE_REFERENCE = 'A reference needs the app, the id and the name, and nothing without them';
const wholeReference = (app: string, id: string, name: string, rest: string) =>
  id === '' ? app === '' && name === '' && rest === '' : app !== '' && name.trim() !== '';

const ROWS = {
  templates: z.object({
    id: rowId,
    name: requiredStr(120),
    description: str(1000),
    defaultTitle: str(200),
    defaultLocation: str(200),
    durationMinutes: z.number().int().min(5).max(1440),
    createdAt: timestamp,
    updatedAt: timestamp,
  }),
  templateAgendaItems: z.object({
    id: rowId,
    templateId: rowId,
    position,
    title: requiredStr(300),
    durationMinutes: minutes,
  }),
  meetings: z
    .object({
      id: rowId,
      title: requiredStr(200),
      meetingDate: isoDate,
      startTime: time.nullable(),
      endTime: time.nullable(),
      location: str(200),
      description: str(4000),
      notes: str(50_000),
      status: meetingStatus,
      archivedAt: timestamp.nullable(),
      templateId: rowRef,
      createdBy: userRef,
      createdAt: timestamp,
      updatedAt: timestamp,
      // The project and the customer in other suite apps (since version 0.12.0; older documents have none).
      projectApp: suiteApp,
      projectId: suiteRecord,
      projectName: str(200).default(''),
      projectUrl: suiteLink,
      customerApp: suiteApp,
      customerId: suiteRecord,
      customerName: str(200).default(''),
      customerBusinessId: str(50).default(''),
      customerUrl: suiteLink,
      // The file of another application the meeting was made from (older documents have none).
      sourceApp: suiteApp,
      sourceId: suiteRecord,
    })
    .refine((m) => !m.startTime || !m.endTime || m.endTime > m.startTime, { message: 'End time must be after start time', path: ['endTime'] })
    .refine((m) => wholeReference(m.projectApp, m.projectId, m.projectName, m.projectUrl), { message: WHOLE_REFERENCE, path: ['projectId'] })
    .refine((m) => wholeReference(m.customerApp, m.customerId, m.customerName, m.customerUrl + m.customerBusinessId), { message: WHOLE_REFERENCE, path: ['customerId'] })
    .refine((m) => (m.sourceApp === '') === (m.sourceId === ''), { message: 'A source needs both the app and the id', path: ['sourceId'] }),
  participants: z.object({
    id: rowId,
    meetingId: rowId,
    position,
    name: requiredStr(120),
    email: emailOrEmpty,
    role: str(80),
    attendance,
    user: userRef,
  }),
  agendaItems: z
    .object({
      id: rowId,
      meetingId: rowId,
      position,
      title: requiredStr(300),
      presenter: str(120),
      durationMinutes: minutes,
      notes: str(20_000),
      // The item of another suite app the topic was added from (since version 0.9.0; older documents have none).
      sourceApp: suiteApp,
      sourceAppName: str(200).default(''),
      sourceItemId: suiteRecord,
      sourceUrl: suiteLink,
    })
    .refine((a) => (a.sourceApp === '') === (a.sourceItemId === '') && (a.sourceApp !== '' || (a.sourceAppName === '' && a.sourceUrl === '')), {
      message: 'A source needs both the app and the item, and nothing without them',
      path: ['sourceApp'],
    }),
  decisions: z.object({
    id: rowId,
    meetingId: rowId,
    agendaItemId: rowRef,
    position,
    text: requiredStr(4000),
    createdAt: timestamp,
  }),
  actionItems: z.object({
    id: rowId,
    meetingId: rowId,
    agendaItemId: rowRef,
    title: requiredStr(300),
    description: str(4000),
    assigneeName: str(120),
    assignee: userRef,
    dueDate: isoDate.nullable(),
    status: actionStatus,
    completedAt: timestamp.nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  }),
  actionItemTasks: z.object({
    actionItemId: rowId,
    app: z.string().regex(/^[a-z0-9-]{1,40}$/),
    appName: requiredStr(200),
    taskId: z.string().min(1).max(200),
    taskUrl: z.string().refine(isLinkOrEmpty, 'Expected an http or https address'),
    sentAt: timestamp,
    sentBy: userRef,
    // The task's status there, as last told (since version 0.7.0; older documents have none).
    taskStatus: z.enum(['', 'open', 'done', 'cancelled']).default(''),
    taskDoneAt: timestamp.nullable().default(null),
  }),
  meetingBookings: z.object({
    meetingId: rowId,
    bookingId: z.string().regex(SUITE_ID),
    bookingUrl: z.string().refine(isLinkOrEmpty, 'Expected an http or https address'),
    resourceId: z.string().regex(SUITE_ID),
    resourceName: requiredStr(200),
    resourceLocation: str(200),
    startAt: offsetTime,
    endAt: offsetTime,
    status: z.enum(['active', 'cancelled']),
    attempt: z.number().int().min(1).max(1_000_000),
    sync: z.enum(['ok', 'update', 'cancel']),
    syncError: z.string().regex(/^[a-z_]{0,40}$/),
    syncMessage: str(500),
    bookedAt: timestamp,
    bookedBy: userRef,
  }),
};

/** Tables that older documents do not have: missing means none. */
const OPTIONAL_TABLES = new Set<string>(['meetingBookings']);

type TableKey = keyof typeof ROWS;
type Row = Record<string, unknown>;

/** How a column is written in the document: as it is, a user id as the user's `ref`, or a row id of another table. */
type Field = { col: string; key: string; user?: true; ref?: TableKey };

/**
 * The tables of `data`, parents before children (the order of inserting). `order` sorts the rows, and `keyOf`
 * gives a row's primary key, which must be unique.
 */
const TABLES: { key: TableKey; table: string; order: string; keyOf: (row: Row) => string; fields: Field[] }[] = [
  {
    key: 'templates',
    table: 'templates',
    order: 'id',
    keyOf: (r) => String(r.id),
    fields: [
      { col: 'id', key: 'id' },
      { col: 'name', key: 'name' },
      { col: 'description', key: 'description' },
      { col: 'default_title', key: 'defaultTitle' },
      { col: 'default_location', key: 'defaultLocation' },
      { col: 'duration_minutes', key: 'durationMinutes' },
      { col: 'created_at', key: 'createdAt' },
      { col: 'updated_at', key: 'updatedAt' },
    ],
  },
  {
    key: 'templateAgendaItems',
    table: 'template_agenda_items',
    order: 'id',
    keyOf: (r) => String(r.id),
    fields: [
      { col: 'id', key: 'id' },
      { col: 'template_id', key: 'templateId', ref: 'templates' },
      { col: 'position', key: 'position' },
      { col: 'title', key: 'title' },
      { col: 'duration_minutes', key: 'durationMinutes' },
    ],
  },
  {
    key: 'meetings',
    table: 'meetings',
    order: 'id',
    keyOf: (r) => String(r.id),
    fields: [
      { col: 'id', key: 'id' },
      { col: 'title', key: 'title' },
      { col: 'meeting_date', key: 'meetingDate' },
      { col: 'start_time', key: 'startTime' },
      { col: 'end_time', key: 'endTime' },
      { col: 'location', key: 'location' },
      { col: 'description', key: 'description' },
      { col: 'notes', key: 'notes' },
      { col: 'status', key: 'status' },
      { col: 'archived_at', key: 'archivedAt' },
      { col: 'template_id', key: 'templateId', ref: 'templates' },
      { col: 'created_by', key: 'createdBy', user: true },
      { col: 'created_at', key: 'createdAt' },
      { col: 'updated_at', key: 'updatedAt' },
      { col: 'project_app', key: 'projectApp' },
      { col: 'project_id', key: 'projectId' },
      { col: 'project_name', key: 'projectName' },
      { col: 'project_url', key: 'projectUrl' },
      { col: 'customer_app', key: 'customerApp' },
      { col: 'customer_id', key: 'customerId' },
      { col: 'customer_name', key: 'customerName' },
      { col: 'customer_business_id', key: 'customerBusinessId' },
      { col: 'customer_url', key: 'customerUrl' },
      { col: 'source_app', key: 'sourceApp' },
      { col: 'source_id', key: 'sourceId' },
    ],
  },
  {
    key: 'participants',
    table: 'participants',
    order: 'id',
    keyOf: (r) => String(r.id),
    fields: [
      { col: 'id', key: 'id' },
      { col: 'meeting_id', key: 'meetingId', ref: 'meetings' },
      { col: 'position', key: 'position' },
      { col: 'name', key: 'name' },
      { col: 'email', key: 'email' },
      { col: 'role', key: 'role' },
      { col: 'attendance', key: 'attendance' },
      { col: 'user_id', key: 'user', user: true },
    ],
  },
  {
    key: 'agendaItems',
    table: 'agenda_items',
    order: 'id',
    keyOf: (r) => String(r.id),
    fields: [
      { col: 'id', key: 'id' },
      { col: 'meeting_id', key: 'meetingId', ref: 'meetings' },
      { col: 'position', key: 'position' },
      { col: 'title', key: 'title' },
      { col: 'presenter', key: 'presenter' },
      { col: 'duration_minutes', key: 'durationMinutes' },
      { col: 'notes', key: 'notes' },
      { col: 'source_app', key: 'sourceApp' },
      { col: 'source_app_name', key: 'sourceAppName' },
      { col: 'source_item_id', key: 'sourceItemId' },
      { col: 'source_url', key: 'sourceUrl' },
    ],
  },
  {
    key: 'decisions',
    table: 'decisions',
    order: 'id',
    keyOf: (r) => String(r.id),
    fields: [
      { col: 'id', key: 'id' },
      { col: 'meeting_id', key: 'meetingId', ref: 'meetings' },
      { col: 'agenda_item_id', key: 'agendaItemId', ref: 'agendaItems' },
      { col: 'position', key: 'position' },
      { col: 'text', key: 'text' },
      { col: 'created_at', key: 'createdAt' },
    ],
  },
  {
    key: 'actionItems',
    table: 'action_items',
    order: 'id',
    keyOf: (r) => String(r.id),
    fields: [
      { col: 'id', key: 'id' },
      { col: 'meeting_id', key: 'meetingId', ref: 'meetings' },
      { col: 'agenda_item_id', key: 'agendaItemId', ref: 'agendaItems' },
      { col: 'title', key: 'title' },
      { col: 'description', key: 'description' },
      { col: 'assignee_name', key: 'assigneeName' },
      { col: 'assignee_user_id', key: 'assignee', user: true },
      { col: 'due_date', key: 'dueDate' },
      { col: 'status', key: 'status' },
      { col: 'completed_at', key: 'completedAt' },
      { col: 'created_at', key: 'createdAt' },
      { col: 'updated_at', key: 'updatedAt' },
    ],
  },
  {
    key: 'actionItemTasks',
    table: 'action_item_tasks',
    order: 'action_item_id, app',
    keyOf: (r) => `${r.actionItemId as number} ${r.app as string}`,
    fields: [
      { col: 'action_item_id', key: 'actionItemId', ref: 'actionItems' },
      { col: 'app', key: 'app' },
      { col: 'app_name', key: 'appName' },
      { col: 'task_id', key: 'taskId' },
      { col: 'task_url', key: 'taskUrl' },
      { col: 'sent_at', key: 'sentAt' },
      { col: 'sent_by', key: 'sentBy', user: true },
      { col: 'task_status', key: 'taskStatus' },
      { col: 'task_done_at', key: 'taskDoneAt' },
    ],
  },
  {
    key: 'meetingBookings',
    table: 'meeting_bookings',
    order: 'meeting_id',
    keyOf: (r) => String(r.meetingId),
    fields: [
      { col: 'meeting_id', key: 'meetingId', ref: 'meetings' },
      { col: 'booking_id', key: 'bookingId' },
      { col: 'booking_url', key: 'bookingUrl' },
      { col: 'resource_id', key: 'resourceId' },
      { col: 'resource_name', key: 'resourceName' },
      { col: 'resource_location', key: 'resourceLocation' },
      { col: 'start_at', key: 'startAt' },
      { col: 'end_at', key: 'endAt' },
      { col: 'status', key: 'status' },
      { col: 'attempt', key: 'attempt' },
      { col: 'sync', key: 'sync' },
      { col: 'sync_error', key: 'syncError' },
      { col: 'sync_message', key: 'syncMessage' },
      { col: 'booked_at', key: 'bookedAt' },
      { col: 'booked_by', key: 'bookedBy', user: true },
    ],
  },
];

/** The main kinds of records, counted in `counts`, `imported` and `blocking`. */
const COUNTED = ['templates', 'meetings', 'decisions', 'actionItems'] as const satisfies readonly TableKey[];
type Counts = Partial<Record<(typeof COUNTED)[number], number>>;

/** Stored absolute addresses that point to suite apps, rewritten by `urlRewrites`. */
const URL_FIELDS: { key: TableKey; field: string }[] = [
  { key: 'meetings', field: 'projectUrl' },
  { key: 'meetings', field: 'customerUrl' },
  { key: 'agendaItems', field: 'sourceUrl' },
  { key: 'actionItemTasks', field: 'taskUrl' },
  { key: 'meetingBookings', field: 'bookingUrl' },
];

const userSchema = z.object({
  ref: z.string().min(1).max(100),
  email,
  name: requiredStr(120),
  active: z.boolean(),
  prefs: z.object({ locale: locale.optional() }),
});

function tableArrays() {
  return Object.fromEntries(Object.entries(ROWS).map(([k, schema]) => [k, OPTIONAL_TABLES.has(k) ? z.array(schema).default([]) : z.array(schema)])) as {
    [K in TableKey]: z.ZodArray<(typeof ROWS)[K]>;
  };
}

const documentSchema = z.object({
  users: z.array(userSchema),
  data: z.object({
    settings: z.object({ organizationName: str(160) }),
    ...tableArrays(),
  }),
});

type ExportUser = z.output<typeof userSchema>;
type ExportData = { settings: { organizationName: string } } & Record<TableKey, Row[]>;

export interface ExportDocument {
  contract: 1;
  app: string;
  format: string;
  formatVersion: number;
  appVersion: string;
  exportedAt: string;
  users: ExportUser[];
  data: ExportData;
  counts: Counts;
}

// ---------------------------------------------------------------------------------------------------------------
// Export

/**
 * Runs `read` on the database as it would be without the demo data, then undoes the removal. Nothing else can write
 * in between: the database calls are synchronous.
 */
function withoutDemo<T>(db: Db, read: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    removeDemo(db);
    return read();
  } finally {
    db.exec('ROLLBACK');
  }
}

const settingValue = (db: Db, key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;

function countsOf(n: (key: TableKey) => number): Counts {
  return Object.fromEntries(COUNTED.map((k) => [k, n(k)]));
}

/** The organization's own data (no demo data, sessions, tokens, passwords or single sign-on subjects). */
export function exportDocument(ctx: Pick<AppContext, 'db' | 'now'>): ExportDocument {
  const db = ctx.db;
  return withoutDemo(db, () => {
    // Every user, in the order of their email address; `ref` follows that order, so it does not depend on local ids.
    const users = (db.prepare('SELECT id, email, name, locale, disabled FROM users').all() as { id: number; email: string; name: string; locale: 'en' | 'fi'; disabled: number }[])
      .map((u) => ({ ...u, email: u.email.toLowerCase() }))
      .sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : a.id - b.id));
    const refOf = new Map(users.map((u, i) => [u.id, `u${i + 1}`]));
    const data = { settings: { organizationName: settingValue(db, 'organizationName') ?? '' } } as ExportData;
    for (const t of TABLES) {
      const rows = db.prepare(`SELECT * FROM ${t.table} ORDER BY ${t.order}`).all() as Row[];
      data[t.key] = rows.map((row) => {
        const out: Row = {};
        for (const f of t.fields) {
          const v = row[f.col];
          out[f.key] = f.user ? (v === null ? null : (refOf.get(v as number) ?? null)) : v;
        }
        return out;
      });
    }
    return {
      contract: 1,
      app: APP_ID,
      format: EXPORT_FORMAT,
      formatVersion: FORMAT_VERSION,
      appVersion: APP_VERSION,
      exportedAt: ctx.now().toISOString(),
      users: users.map((u) => ({ ref: refOf.get(u.id)!, email: u.email, name: u.name, active: u.disabled === 0, prefs: { locale: u.locale } })),
      data,
      counts: countsOf((k) => data[k].length),
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Import

/** A refused import: the status and the body of the answer. Nothing was changed. */
export class ImportRefused extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(String(body.error));
    this.status = status;
    this.body = body;
  }
}

const invalid = (detail: string) => new ImportRefused(400, { error: 'invalid_document', detail });

/** Own records (not demo data, users or settings) that keep the app from taking an import, by kind; {} when empty. */
function blockingCounts(db: Db): Counts {
  const n = (k: TableKey) => (db.prepare(`SELECT COUNT(*) AS n FROM ${TABLES.find((t) => t.key === k)!.table}`).get() as { n: number }).n;
  return Object.fromEntries(Object.entries(countsOf(n)).filter(([, v]) => v > 0));
}

export interface ImportStatus {
  contract: 1;
  app: string;
  empty: boolean;
  blocking: Counts;
  demo: boolean;
  accepts: { format: string; formatVersions: number[] }[];
  importedFrom: string | null;
}

export function importStatus(db: Db): ImportStatus {
  const blocking = withoutDemo(db, () => blockingCounts(db));
  return {
    contract: 1,
    app: APP_ID,
    empty: Object.keys(blocking).length === 0,
    blocking,
    demo: demoState(db).present,
    accepts: [{ format: EXPORT_FORMAT, formatVersions: [FORMAT_VERSION] }],
    importedFrom: settingValue(db, IMPORTED_FROM_KEY) ?? null,
  };
}

const rewriteSchema = z
  .array(
    z.object({
      from: z.string().min(1).refine(isLinkOrEmpty, 'Expected an http or https address'),
      to: z.string().min(1).refine(isLinkOrEmpty, 'Expected an http or https address'),
    }),
  )
  .max(100);

const issueText = (err: z.ZodError, prefix: string) => {
  const i = err.issues[0]!;
  return `${[prefix, ...i.path].join('.')}: ${i.message}`;
};

/** Checks the whole request before anything is written. */
function parseRequest(body: unknown): { exportId: string; rewrites: z.output<typeof rewriteSchema>; doc: z.output<typeof documentSchema> } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw invalid('The body must be a JSON object');
  const b = body as Record<string, unknown>;
  if (b.contract !== 1) throw invalid('contract: Expected 1');
  if (typeof b.exportId !== 'string' || !SUITE_TOKEN.test(b.exportId)) throw invalid('exportId: Expected an id');
  const rewrites = rewriteSchema.safeParse(b.urlRewrites ?? []);
  if (!rewrites.success) throw invalid(issueText(rewrites.error, 'urlRewrites'));
  const d = b.document;
  if (typeof d !== 'object' || d === null || Array.isArray(d)) throw invalid('document: Expected an object');
  const { format, formatVersion } = d as Record<string, unknown>;
  if (format !== EXPORT_FORMAT || typeof formatVersion !== 'number' || !Number.isInteger(formatVersion) || formatVersion < 1 || formatVersion > FORMAT_VERSION) {
    throw new ImportRefused(400, { error: 'unsupported_format' });
  }
  const doc = documentSchema.safeParse(d);
  if (!doc.success) throw invalid(issueText(doc.error, 'document'));
  return { exportId: b.exportId, rewrites: rewrites.data, doc: doc.data };
}

/** Replaces a leading `from` with `to`, the longest `from` first; other addresses are left alone. */
function rewriteUrl(url: string, rewrites: { from: string; to: string }[]): string {
  const hit = [...rewrites].sort((a, b) => b.from.length - a.from.length).find((r) => url.startsWith(r.from));
  return hit ? hit.to + url.slice(hit.from.length) : url;
}

/** Duplicate keys, references to rows or users that are not in the document, and the app's own rules between rows. */
function checkReferences(doc: z.output<typeof documentSchema>): void {
  const refs = new Set<string>();
  const emails = new Set<string>();
  for (const [i, u] of doc.users.entries()) {
    if (refs.has(u.ref)) throw invalid(`document.users.${i}.ref: Duplicate ref ${u.ref}`);
    if (emails.has(u.email)) throw invalid(`document.users.${i}.email: Duplicate email address`);
    refs.add(u.ref);
    emails.add(u.email);
  }
  const data = doc.data as unknown as ExportData;
  const keys = {} as Record<TableKey, Set<string>>;
  for (const t of TABLES) {
    keys[t.key] = new Set();
    for (const [i, row] of data[t.key].entries()) {
      const k = t.keyOf(row);
      if (keys[t.key].has(k)) throw invalid(`document.data.${t.key}.${i}: Duplicate ${t.order === 'id' ? `id ${k}` : 'record'}`);
      keys[t.key].add(k);
    }
  }
  for (const t of TABLES) {
    for (const [i, row] of data[t.key].entries()) {
      for (const f of t.fields) {
        const v = row[f.key];
        if (v === null) continue;
        if (f.user && !refs.has(v as string)) throw invalid(`document.data.${t.key}.${i}.${f.key}: Unknown user ${String(v)}`);
        if (f.ref && !keys[f.ref].has(String(v))) throw invalid(`document.data.${t.key}.${i}.${f.key}: No ${f.ref} with id ${String(v)}`);
      }
    }
  }
  // A draft of another application is a meeting at most once.
  const drafts = new Set<string>();
  for (const [i, m] of data.meetings.entries()) {
    if (m.sourceApp === '') continue;
    const key = `${m.sourceApp as string} ${m.sourceId as string}`;
    if (drafts.has(key)) throw invalid(`document.data.meetings.${i}.sourceId: The draft is a meeting twice`);
    drafts.add(key);
  }
  // The same item of another app is on a meeting's agenda at most once.
  const sources = new Set<string>();
  for (const [i, a] of data.agendaItems.entries()) {
    if (a.sourceApp === '') continue;
    const key = `${a.meetingId as number} ${a.sourceApp as string} ${a.sourceItemId as string}`;
    if (sources.has(key)) throw invalid(`document.data.agendaItems.${i}.sourceItemId: The item is on the meeting's agenda twice`);
    sources.add(key);
  }
  // A decision or action item belongs to an agenda item of its own meeting.
  const meetingOfAgendaItem = new Map(data.agendaItems.map((a) => [a.id as number, a.meetingId as number]));
  for (const key of ['decisions', 'actionItems'] as const) {
    for (const [i, row] of data[key].entries()) {
      if (row.agendaItemId !== null && meetingOfAgendaItem.get(row.agendaItemId as number) !== row.meetingId) {
        throw invalid(`document.data.${key}.${i}.agendaItemId: The agenda item belongs to another meeting`);
      }
    }
  }
}

export interface ImportResult {
  contract: 1;
  app: string;
  imported: Counts;
  users: { matched: number; created: number };
}

/**
 * Loads an export document into the app, all or nothing. The demo data is removed first, and the app must then have
 * no own records (409 otherwise). Users are matched by email address or created without a password, records keep
 * their ids, the shared settings are replaced, and nothing is sent to anyone.
 */
export function importDocument(ctx: Pick<AppContext, 'db' | 'now'>, body: unknown): ImportResult {
  const { exportId, rewrites, doc } = parseRequest(body);
  const data = doc.data as unknown as ExportData;
  for (const { key, field } of URL_FIELDS) {
    for (const [i, row] of data[key].entries()) {
      const url = rewriteUrl(row[field] as string, rewrites);
      if (!isLinkOrEmpty(url)) throw invalid(`document.data.${key}.${i}.${field}: Not an http or https address after urlRewrites`);
      row[field] = url;
    }
  }
  checkReferences(doc);

  const db = ctx.db;
  const ts = ctx.now().toISOString();
  try {
    return transaction(db, (): ImportResult => {
      removeDemo(db);
      const blocking = blockingCounts(db);
      if (Object.keys(blocking).length > 0) throw new ImportRefused(409, { error: 'not_empty', blocking });

      const userIds = new Map<string, number>();
      let matched = 0;
      for (const u of doc.users) {
        const local = db.prepare('SELECT id FROM users WHERE email = ?').get(u.email) as { id: number } | undefined;
        if (local) {
          matched += 1;
          userIds.set(u.ref, local.id);
          continue;
        }
        const r = db
          .prepare('INSERT INTO users (email, name, password_hash, role, locale, disabled, created_at, updated_at, oidc_subject) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)')
          .run(u.email, u.name, NO_PASSWORD, IMPORTED_USER_ROLE, u.prefs.locale ?? 'en', u.active ? 0 : 1, ts, ts);
        userIds.set(u.ref, Number(r.lastInsertRowid));
      }

      for (const t of TABLES) {
        const insert = db.prepare(`INSERT INTO ${t.table} (${t.fields.map((f) => f.col).join(', ')}) VALUES (${t.fields.map(() => '?').join(', ')})`);
        for (const row of data[t.key]) {
          insert.run(
            ...t.fields.map((f) => {
              const v = row[f.key] as string | number | null;
              return f.user && v !== null ? userIds.get(v as string)! : v;
            }),
          );
        }
      }
      // SQLite gives new rows the next id after the largest one, so the imported ids need nothing more.

      db.prepare("DELETE FROM settings WHERE key = 'organizationName'").run();
      if (doc.data.settings.organizationName !== '') {
        db.prepare("INSERT INTO settings (key, value) VALUES ('organizationName', ?)").run(doc.data.settings.organizationName);
      }
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, demo = 0').run(IMPORTED_FROM_KEY, exportId);

      return {
        contract: 1,
        app: APP_ID,
        imported: countsOf((k) => data[k].length),
        users: { matched, created: doc.users.length - matched },
      };
    });
  } catch (err) {
    if (err instanceof ImportRefused) throw err;
    // A rule of the database that the checks above did not catch; the transaction was rolled back.
    throw invalid(`The document does not fit the database: ${(err as Error).message}`);
  }
}
