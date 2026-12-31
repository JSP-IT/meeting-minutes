import type { z } from 'zod';
import { transaction, type Db } from '../db/database.ts';
import { actionState, addDays, type ActionState } from './dates.ts';
import { suiteAppName } from './suite-apps.ts';
import type {
  actionBody,
  actionPatchBody,
  actionsQuery,
  agendaBody,
  decisionsBody,
  meetingBody,
  meetingsQuery,
  participantsBody,
  templateBody,
} from '../validation.ts';

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
  }
}
export class ConflictError extends Error {}

type MeetingInput = z.output<typeof meetingBody>;

export interface MeetingSummary {
  id: number;
  title: string;
  meetingDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string;
  status: 'planned' | 'held' | 'cancelled';
  archivedAt: string | null;
  openActions: number;
  decisionCount: number;
  updatedAt: string;
}

export interface AgendaItem {
  id: number;
  position: number;
  title: string;
  presenter: string;
  durationMinutes: number | null;
  notes: string;
  /** The item of another Business Suite app this topic was added from, or null for a topic added by hand. */
  source: AgendaSource | null;
}
/** Where an agenda topic came from: an item in another app's agenda. `url` is '' when the app gave no usable link. */
export interface AgendaSource {
  app: string;
  appName: string;
  itemId: string;
  url: string;
}
export interface Participant {
  id: number;
  name: string;
  email: string;
  role: string;
  attendance: 'invited' | 'present' | 'absent' | 'excused';
  userId: number | null;
}
export interface Decision {
  id: number;
  text: string;
  agendaItemId: number | null;
  createdAt: string;
}
export interface ActionItem {
  id: number;
  meetingId: number;
  meetingTitle: string;
  meetingDate: string;
  agendaItemId: number | null;
  title: string;
  description: string;
  assigneeName: string;
  assigneeUserId: number | null;
  dueDate: string | null;
  status: 'open' | 'in_progress' | 'done';
  state: ActionState;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Where the action item was sent as a task (Business Suite), one entry per app. */
  sentTasks: SentTask[];
}
/** An action item sent as a task to another Business Suite app. `url` is '' when the app gave no http(s) link. */
export interface SentTask {
  app: string;
  appName: string;
  url: string;
  sentAt: string;
  /** Name of the user who sent it, or null if the user has been deleted. */
  sentBy: string | null;
  /** The task's status in the other app, as it last told it; null when unknown (not asked yet, or not offered). */
  status: 'open' | 'done' | 'cancelled' | null;
  /** When the task was done there (ISO time in UTC), with status `done`. */
  doneAt: string | null;
}
/**
 * The meeting room booked from Office Booking (Business Suite). `sync` is `update` or `cancel` when a change of
 * the meeting has not reached Office Booking yet, with the reason in `syncError` (`sign_in`, `forbidden`, `not_owner`,
 * `not_bookable`, `unavailable`, ...) and Office Booking's own words in `syncMessage`.
 */
export interface RoomBooking {
  resourceName: string;
  location: string;
  /** RFC 3339 times as Office Booking answered. */
  start: string;
  end: string;
  /** The booking in Office Booking, or '' when it gave no http(s) link. */
  url: string;
  status: 'active' | 'cancelled';
  sync: 'ok' | 'update' | 'cancel';
  syncError: string;
  syncMessage: string;
  bookedAt: string;
  /** Name of the user who booked it, or null if the user has been deleted. */
  bookedBy: string | null;
  bookedByUserId: number | null;
}
/**
 * A record of another Business Suite app that a meeting is about: its id there, with the name and the link it had when it
 * was chosen. `url` is '' when the app gave no usable link.
 */
export interface SuiteReference {
  app: string;
  id: string;
  name: string;
  url: string;
}

/** A meeting in the records of a customer (`GET /api/suite/customer-records`). */
export interface CustomerMeetingRow {
  id: number;
  title: string;
  meetingDate: string;
  status: MeetingSummary['status'];
  archived: number;
}

export interface MeetingDetail extends Omit<MeetingSummary, 'openActions' | 'decisionCount'> {
  description: string;
  notes: string;
  templateId: number | null;
  createdBy: number | null;
  createdAt: string;
  agenda: AgendaItem[];
  participants: Participant[];
  decisions: Decision[];
  actions: ActionItem[];
  /** The meeting room booked for the meeting, or null; a cancelled booking that is in step is null too. */
  roomBooking: RoomBooking | null;
  /** The project in Project Management that the meeting is about, or null. */
  project: SuiteReference | null;
  /** The customer that the meeting is about, from a customer directory, or null. */
  customer: SuiteReference | null;
}

interface MeetingRow {
  id: number;
  title: string;
  meeting_date: string;
  start_time: string | null;
  end_time: string | null;
  location: string;
  description: string;
  notes: string;
  status: MeetingSummary['status'];
  archived_at: string | null;
  template_id: number | null;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  project_app: string;
  project_id: string;
  project_name: string;
  project_url: string;
  customer_app: string;
  customer_id: string;
  customer_name: string;
  customer_business_id: string;
  customer_url: string;
}

interface ActionRow {
  id: number;
  meeting_id: number;
  meeting_title: string;
  meeting_date: string;
  agenda_item_id: number | null;
  title: string;
  description: string;
  assignee_name: string;
  assignee_user_id: number | null;
  due_date: string | null;
  status: ActionItem['status'];
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

const toAction = (r: ActionRow, today: string): ActionItem => ({
  id: r.id,
  meetingId: r.meeting_id,
  meetingTitle: r.meeting_title,
  meetingDate: r.meeting_date,
  agendaItemId: r.agenda_item_id,
  title: r.title,
  description: r.description,
  assigneeName: r.assignee_name,
  assigneeUserId: r.assignee_user_id,
  dueDate: r.due_date,
  status: r.status,
  state: actionState(r.status, r.due_date, today),
  completedAt: r.completed_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  sentTasks: [],
});

const ACTION_SELECT = `SELECT a.*, m.title AS meeting_title, m.meeting_date
  FROM action_items a JOIN meetings m ON m.id = a.meeting_id`;

/** A meeting of the Business Suite feed and agenda. */
export interface SuiteMeetingRow {
  id: number;
  title: string;
  meetingDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string;
  /** 1 when the user takes part. */
  mine: number;
}

/** An action item of the Business Suite feed and agenda. */
export interface SuiteActionRow {
  id: number;
  title: string;
  meetingId: number;
  meetingTitle: string;
  dueDate: string | null;
  completedAt: string | null;
  assigneeUserId: number | null;
  assigneeName: string;
}

/** An action item in the notifications, which are only about the user's own ones. */
type NotificationActionRow = Omit<SuiteActionRow, 'assigneeUserId' | 'assigneeName'>;

const SUITE_ACTION_SELECT = `SELECT a.id, a.title, a.meeting_id AS meetingId, m.title AS meetingTitle, a.due_date AS dueDate,
    a.completed_at AS completedAt, a.assignee_user_id AS assigneeUserId, COALESCE(NULLIF(a.assignee_name, ''), u.name, '') AS assigneeName
  FROM action_items a JOIN meetings m ON m.id = a.meeting_id LEFT JOIN users u ON u.id = a.assignee_user_id`;

/** The user (parameters: user id, email) takes part in meeting `m`: a participant linked to them or with their email. */
const TAKES_PART = `EXISTS (SELECT 1 FROM participants p WHERE p.meeting_id = m.id
  AND (p.user_id = ? OR (p.user_id IS NULL AND p.email <> '' AND p.email = ? COLLATE NOCASE)))`;

/** Escapes LIKE wildcards so user search text matches literally. */
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export class MeetingService {
  private readonly db: Db;
  private readonly now: () => Date;
  private readonly today: () => string;

  constructor(db: Db, now: () => Date, today: () => string) {
    this.db = db;
    this.now = now;
    this.today = today;
  }

  // ---- Meetings -------------------------------------------------------------------------------

  list(query: z.output<typeof meetingsQuery>): { items: MeetingSummary[]; total: number } {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (query.q) {
      const p = likePattern(query.q);
      where.push(`(m.title LIKE ? ESCAPE '\\' OR m.location LIKE ? ESCAPE '\\' OR m.description LIKE ? ESCAPE '\\'
        OR m.notes LIKE ? ESCAPE '\\' OR m.project_name LIKE ? ESCAPE '\\' OR m.customer_name LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM agenda_items g WHERE g.meeting_id = m.id AND (g.title LIKE ? ESCAPE '\\' OR g.notes LIKE ? ESCAPE '\\'))
        OR EXISTS (SELECT 1 FROM decisions d WHERE d.meeting_id = m.id AND d.text LIKE ? ESCAPE '\\')
        OR EXISTS (SELECT 1 FROM participants p WHERE p.meeting_id = m.id AND p.name LIKE ? ESCAPE '\\'))`);
      params.push(...Array<string>(10).fill(p));
    }
    if (query.status !== 'any') {
      where.push('m.status = ?');
      params.push(query.status);
    }
    if (query.from) {
      where.push('m.meeting_date >= ?');
      params.push(query.from);
    }
    if (query.to) {
      where.push('m.meeting_date <= ?');
      params.push(query.to);
    }
    if (query.archived === 'exclude') where.push('m.archived_at IS NULL');
    if (query.archived === 'only') where.push('m.archived_at IS NOT NULL');
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM meetings m ${clause}`).get(...params) as { n: number }).n;
    const rows = this.db
      .prepare(
        `SELECT m.*,
           (SELECT COUNT(*) FROM action_items a WHERE a.meeting_id = m.id AND a.status <> 'done') AS open_actions,
           (SELECT COUNT(*) FROM decisions d WHERE d.meeting_id = m.id) AS decision_count
         FROM meetings m ${clause}
         ORDER BY m.meeting_date DESC, m.start_time DESC, m.id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as unknown as (MeetingRow & {
      open_actions: number;
      decision_count: number;
    })[];
    return { items: rows.map((r) => this.toSummary(r)), total };
  }

  upcoming(days: number, limit: number): MeetingSummary[] {
    const today = this.today();
    const rows = this.db
      .prepare(
        `SELECT m.*,
           (SELECT COUNT(*) FROM action_items a WHERE a.meeting_id = m.id AND a.status <> 'done') AS open_actions,
           (SELECT COUNT(*) FROM decisions d WHERE d.meeting_id = m.id) AS decision_count
         FROM meetings m
         WHERE m.archived_at IS NULL AND m.status = 'planned' AND m.meeting_date BETWEEN ? AND ?
         ORDER BY m.meeting_date, m.start_time, m.id LIMIT ?`,
      )
      .all(today, addDays(today, days), limit) as unknown as (MeetingRow & { open_actions: number; decision_count: number })[];
    return rows.map((r) => this.toSummary(r));
  }

  private toSummary(r: MeetingRow & { open_actions: number; decision_count: number }): MeetingSummary {
    return {
      id: r.id,
      title: r.title,
      meetingDate: r.meeting_date,
      startTime: r.start_time,
      endTime: r.end_time,
      location: r.location,
      status: r.status,
      archivedAt: r.archived_at,
      openActions: r.open_actions,
      decisionCount: r.decision_count,
      updatedAt: r.updated_at,
    };
  }

  get(id: number): MeetingDetail {
    const r = this.db.prepare('SELECT * FROM meetings WHERE id = ?').get(id) as MeetingRow | undefined;
    if (!r) throw new NotFoundError('Meeting');
    const today = this.today();
    const agenda = (
      this.db.prepare('SELECT * FROM agenda_items WHERE meeting_id = ? ORDER BY position, id').all(id) as {
        id: number;
        position: number;
        title: string;
        presenter: string;
        duration_minutes: number | null;
        notes: string;
        source_app: string;
        source_app_name: string;
        source_item_id: string;
        source_url: string;
      }[]
    ).map((a) => ({
      id: a.id,
      position: a.position,
      title: a.title,
      presenter: a.presenter,
      durationMinutes: a.duration_minutes,
      notes: a.notes,
      source: a.source_app ? { app: a.source_app, appName: suiteAppName(a.source_app, 'en', a.source_app_name), itemId: a.source_item_id, url: a.source_url } : null,
    }));
    const participants = (
      this.db.prepare('SELECT * FROM participants WHERE meeting_id = ? ORDER BY position, id').all(id) as {
        id: number;
        name: string;
        email: string;
        role: string;
        attendance: Participant['attendance'];
        user_id: number | null;
      }[]
    ).map((p) => ({ id: p.id, name: p.name, email: p.email, role: p.role, attendance: p.attendance, userId: p.user_id }));
    const decisions = (
      this.db.prepare('SELECT * FROM decisions WHERE meeting_id = ? ORDER BY position, id').all(id) as {
        id: number;
        text: string;
        agenda_item_id: number | null;
        created_at: string;
      }[]
    ).map((d) => ({ id: d.id, text: d.text, agendaItemId: d.agenda_item_id, createdAt: d.created_at }));
    const actions = (
      this.db
        .prepare(`${ACTION_SELECT} WHERE a.meeting_id = ? ORDER BY a.due_date IS NULL, a.due_date, a.id`)
        .all(id) as unknown as ActionRow[]
    ).map((a) => toAction(a, today));
    this.addSentTasks(actions);
    return {
      id: r.id,
      title: r.title,
      meetingDate: r.meeting_date,
      startTime: r.start_time,
      endTime: r.end_time,
      location: r.location,
      description: r.description,
      notes: r.notes,
      status: r.status,
      archivedAt: r.archived_at,
      templateId: r.template_id,
      createdBy: r.created_by,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      agenda,
      participants,
      decisions,
      actions,
      roomBooking: this.roomBooking(id),
      project: r.project_id ? { app: r.project_app, id: r.project_id, name: r.project_name, url: r.project_url } : null,
      customer: r.customer_id ? { app: r.customer_app, id: r.customer_id, name: r.customer_name, url: r.customer_url } : null,
    };
  }

  /** The meeting's room booking for the meeting page; null when there is none or it is cancelled and in step. */
  roomBooking(meetingId: number): RoomBooking | null {
    const b = this.db
      .prepare(
        `SELECT b.*, u.name AS booked_by_name FROM meeting_bookings b LEFT JOIN users u ON u.id = b.booked_by WHERE b.meeting_id = ?`,
      )
      .get(meetingId) as
      | {
          resource_name: string;
          resource_location: string;
          start_at: string;
          end_at: string;
          booking_url: string;
          status: RoomBooking['status'];
          sync: RoomBooking['sync'];
          sync_error: string;
          sync_message: string;
          booked_at: string;
          booked_by: number | null;
          booked_by_name: string | null;
        }
      | undefined;
    if (!b || (b.status === 'cancelled' && b.sync === 'ok')) return null;
    return {
      resourceName: b.resource_name,
      location: b.resource_location,
      start: b.start_at,
      end: b.end_at,
      url: b.booking_url,
      status: b.status,
      sync: b.sync,
      syncError: b.sync_error,
      syncMessage: b.sync_message,
      bookedAt: b.booked_at,
      bookedBy: b.booked_by_name ?? null,
      bookedByUserId: b.booked_by,
    };
  }

  create(input: MeetingInput & { templateId?: number | null }, userId: number): MeetingDetail {
    const ts = this.now().toISOString();
    return transaction(this.db, () => {
      let templateId: number | null = null;
      let agenda: { title: string; duration_minutes: number | null }[] = [];
      if (input.templateId) {
        const tpl = this.db.prepare('SELECT id FROM templates WHERE id = ?').get(input.templateId);
        if (!tpl) throw new NotFoundError('Template');
        templateId = input.templateId;
        agenda = this.db
          .prepare('SELECT title, duration_minutes FROM template_agenda_items WHERE template_id = ? ORDER BY position, id')
          .all(templateId) as typeof agenda;
      }
      const res = this.db
        .prepare(
          `INSERT INTO meetings (title, meeting_date, start_time, end_time, location, description, notes, status,
             template_id, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.title,
          input.meetingDate,
          input.startTime,
          input.endTime,
          input.location,
          input.description,
          input.notes,
          input.status,
          templateId,
          userId,
          ts,
          ts,
        );
      const id = Number(res.lastInsertRowid);
      const ins = this.db.prepare(
        'INSERT INTO agenda_items (meeting_id, position, title, duration_minutes) VALUES (?, ?, ?, ?)',
      );
      agenda.forEach((a, i) => ins.run(id, i, a.title, a.duration_minutes));
      return this.get(id);
    });
  }

  update(id: number, input: MeetingInput): MeetingDetail {
    const res = this.db
      .prepare(
        `UPDATE meetings SET title = ?, meeting_date = ?, start_time = ?, end_time = ?, location = ?, description = ?,
           notes = ?, status = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        input.title,
        input.meetingDate,
        input.startTime,
        input.endTime,
        input.location,
        input.description,
        input.notes,
        input.status,
        this.now().toISOString(),
        id,
      );
    if (res.changes === 0) throw new NotFoundError('Meeting');
    return this.get(id);
  }

  private touch(id: number): void {
    const res = this.db.prepare('UPDATE meetings SET updated_at = ? WHERE id = ?').run(this.now().toISOString(), id);
    if (res.changes === 0) throw new NotFoundError('Meeting');
  }

  /**
   * Copies a meeting as a new planned meeting: details, project and customer, agenda (without minutes notes) and participants
   * (attendance reset). Decisions and action items belong to the original meeting and are not copied.
   */
  duplicate(id: number, userId: number, meetingDate?: string): MeetingDetail {
    const src = this.get(id);
    return transaction(this.db, () => {
      const ts = this.now().toISOString();
      const res = this.db
        .prepare(
          `INSERT INTO meetings (title, meeting_date, start_time, end_time, location, description, notes, status,
             template_id, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, '', 'planned', ?, ?, ?, ?)`,
        )
        .run(
          src.title,
          meetingDate ?? src.meetingDate,
          src.startTime,
          src.endTime,
          src.location,
          src.description,
          src.templateId,
          userId,
          ts,
          ts,
        );
      const newId = Number(res.lastInsertRowid);
      // The copy is about the same project and customer.
      this.db
        .prepare(
          `UPDATE meetings SET (project_app, project_id, project_name, project_url, customer_app, customer_id, customer_name,
             customer_business_id, customer_url) = (SELECT project_app, project_id, project_name, project_url, customer_app, customer_id,
             customer_name, customer_business_id, customer_url FROM meetings WHERE id = ?) WHERE id = ?`,
        )
        .run(id, newId);
      // A topic from another app keeps its source in the copy, so the same item is not added to the copy twice.
      const insA = this.db.prepare(
        `INSERT INTO agenda_items (meeting_id, position, title, presenter, duration_minutes, source_app, source_app_name,
           source_item_id, source_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      src.agenda.forEach((a, i) =>
        insA.run(newId, i, a.title, a.presenter, a.durationMinutes, a.source?.app ?? '', a.source?.appName ?? '', a.source?.itemId ?? '', a.source?.url ?? ''),
      );
      const insP = this.db.prepare(
        `INSERT INTO participants (meeting_id, position, name, email, role, attendance, user_id)
         VALUES (?, ?, ?, ?, ?, 'invited', ?)`,
      );
      src.participants.forEach((p, i) => insP.run(newId, i, p.name, p.email, p.role, p.userId));
      return this.get(newId);
    });
  }

  /** Sets the meeting's project or customer, or removes it with null. `businessId` is the customer's. */
  setReference(id: number, kind: 'project' | 'customer', reference: SuiteReference | null, businessId = ''): MeetingDetail {
    const r = reference ?? { app: '', id: '', name: '', url: '' };
    const values = [r.app, r.id, r.name, r.url, this.now().toISOString()];
    const res =
      kind === 'project'
        ? this.db.prepare('UPDATE meetings SET project_app = ?, project_id = ?, project_name = ?, project_url = ?, updated_at = ? WHERE id = ?').run(...values, id)
        : this.db
            .prepare('UPDATE meetings SET customer_app = ?, customer_id = ?, customer_name = ?, customer_url = ?, updated_at = ?, customer_business_id = ? WHERE id = ?')
            .run(...values, reference ? businessId : '', id);
    if (res.changes === 0) throw new NotFoundError('Meeting');
    return this.get(id);
  }

  /**
   * The meetings of a customer of Customer Management, newest first, at most `limit`, and how many there are: those that
   * refer to the customer `customerId` there or to one of the customer's other records in `refs` (`app/id`), and those whose
   * customer has the same business ID without spaces and case. A name alone is never enough.
   */
  customerMeetings(customerId: string, businessId: string, refs: string[], limit: number): { total: number; items: CustomerMeetingRow[] } {
    const key = (v: string) => v.replace(/\s+/g, '').toLowerCase();
    const wanted = key(businessId);
    const spellings = wanted
      ? (this.db.prepare("SELECT DISTINCT customer_business_id AS v FROM meetings WHERE customer_business_id <> ''").all() as { v: string }[])
          .map((r) => r.v)
          .filter((v) => key(v) === wanted)
      : [];
    const where = `(m.customer_id <> '' AND (m.customer_app || '/' || m.customer_id IN (SELECT value FROM json_each(?))
      OR m.customer_business_id IN (SELECT value FROM json_each(?))))`;
    const params = [JSON.stringify([`customer-management/${customerId}`, ...refs]), JSON.stringify(spellings)];
    const { total } = this.db.prepare(`SELECT COUNT(*) AS total FROM meetings m WHERE ${where}`).get(...params) as { total: number };
    const items = this.db
      .prepare(
        `SELECT m.id, m.title, m.meeting_date AS meetingDate, m.status, m.archived_at IS NOT NULL AS archived FROM meetings m WHERE ${where}
          ORDER BY m.meeting_date DESC, m.start_time DESC, m.id DESC LIMIT ?`,
      )
      .all(...params, limit) as unknown as CustomerMeetingRow[];
    return { total, items };
  }

  setArchived(id: number, archived: boolean): MeetingDetail {
    const ts = this.now().toISOString();
    const res = this.db
      .prepare('UPDATE meetings SET archived_at = ?, updated_at = ? WHERE id = ?')
      .run(archived ? ts : null, ts, id);
    if (res.changes === 0) throw new NotFoundError('Meeting');
    return this.get(id);
  }

  delete(id: number): void {
    const res = this.db.prepare('DELETE FROM meetings WHERE id = ?').run(id);
    if (res.changes === 0) throw new NotFoundError('Meeting');
  }

  // ---- Agenda, participants, decisions (replace-as-list, ids preserved) -------------------------

  private syncList<T extends { id?: number | undefined }>(
    table: 'agenda_items' | 'participants' | 'decisions',
    meetingId: number,
    items: T[],
    insert: (item: T, position: number) => void,
    update: (item: T & { id: number }, position: number) => void,
  ): void {
    transaction(this.db, () => {
      this.touch(meetingId);
      const existing = new Set(
        (this.db.prepare(`SELECT id FROM ${table} WHERE meeting_id = ?`).all(meetingId) as { id: number }[]).map(
          (r) => r.id,
        ),
      );
      const keep = new Set<number>();
      items.forEach((item, position) => {
        if (item.id !== undefined) {
          if (!existing.has(item.id)) throw new ConflictError(`Item ${item.id} does not belong to this meeting`);
          if (keep.has(item.id)) throw new ConflictError(`Item ${item.id} listed twice`);
          keep.add(item.id);
          update(item as T & { id: number }, position);
        } else {
          insert(item, position);
        }
      });
      const del = this.db.prepare(`DELETE FROM ${table} WHERE id = ?`);
      for (const id of existing) if (!keep.has(id)) del.run(id);
    });
  }

  private assertAgendaItem(meetingId: number, agendaItemId: number | null): void {
    if (agendaItemId === null) return;
    const ok = this.db
      .prepare('SELECT 1 FROM agenda_items WHERE id = ? AND meeting_id = ?')
      .get(agendaItemId, meetingId);
    if (!ok) throw new ConflictError('Agenda item does not belong to this meeting');
  }

  private assertUser(userId: number | null): void {
    if (userId === null) return;
    if (!this.db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)) throw new ConflictError('Unknown user');
  }

  setAgenda(meetingId: number, items: z.output<typeof agendaBody>['items']): MeetingDetail {
    const ins = this.db.prepare(
      'INSERT INTO agenda_items (meeting_id, position, title, presenter, duration_minutes, notes) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const upd = this.db.prepare(
      'UPDATE agenda_items SET position = ?, title = ?, presenter = ?, duration_minutes = ?, notes = ? WHERE id = ?',
    );
    this.syncList(
      'agenda_items',
      meetingId,
      items,
      (a, pos) => ins.run(meetingId, pos, a.title, a.presenter, a.durationMinutes, a.notes),
      (a, pos) => upd.run(pos, a.title, a.presenter, a.durationMinutes, a.notes, a.id),
    );
    return this.get(meetingId);
  }

  /** The `app` + newline + `itemId` keys of the meeting's topics that came from other apps. */
  agendaSourceKeys(meetingId: number): Set<string> {
    const rows = this.db
      .prepare("SELECT source_app AS app, source_item_id AS itemId FROM agenda_items WHERE meeting_id = ? AND source_app <> ''")
      .all(meetingId) as { app: string; itemId: string }[];
    return new Set(rows.map((r) => `${r.app}\n${r.itemId}`));
  }

  /**
   * Adds topics from other apps' agendas at the end of the meeting's agenda, in the order given. An item the meeting
   * already has (the same app and item id) is not added again. Returns, for each topic, whether it was added.
   */
  addSourcedTopics(meetingId: number, topics: { title: string; source: AgendaSource }[]): boolean[] {
    return transaction(this.db, () => {
      if (!this.db.prepare('SELECT 1 FROM meetings WHERE id = ?').get(meetingId)) throw new NotFoundError('Meeting');
      const have = this.agendaSourceKeys(meetingId);
      let position = (this.db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS n FROM agenda_items WHERE meeting_id = ?').get(meetingId) as { n: number }).n;
      const ins = this.db.prepare(
        `INSERT INTO agenda_items (meeting_id, position, title, source_app, source_app_name, source_item_id, source_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const added = topics.map(({ title, source }) => {
        const key = `${source.app}\n${source.itemId}`;
        if (have.has(key)) return false;
        have.add(key);
        ins.run(meetingId, position, title, source.app, source.appName, source.itemId, source.url);
        position += 1;
        return true;
      });
      if (added.some(Boolean)) this.touch(meetingId);
      return added;
    });
  }

  setParticipants(meetingId: number, items: z.output<typeof participantsBody>['items']): MeetingDetail {
    items.forEach((p) => this.assertUser(p.userId));
    const ins = this.db.prepare(
      'INSERT INTO participants (meeting_id, position, name, email, role, attendance, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const upd = this.db.prepare(
      'UPDATE participants SET position = ?, name = ?, email = ?, role = ?, attendance = ?, user_id = ? WHERE id = ?',
    );
    this.syncList(
      'participants',
      meetingId,
      items,
      (p, pos) => ins.run(meetingId, pos, p.name, p.email, p.role, p.attendance, p.userId),
      (p, pos) => upd.run(pos, p.name, p.email, p.role, p.attendance, p.userId, p.id),
    );
    return this.get(meetingId);
  }

  setDecisions(meetingId: number, items: z.output<typeof decisionsBody>['items']): MeetingDetail {
    const ts = this.now().toISOString();
    const ins = this.db.prepare(
      'INSERT INTO decisions (meeting_id, agenda_item_id, position, text, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    const upd = this.db.prepare('UPDATE decisions SET agenda_item_id = ?, position = ?, text = ? WHERE id = ?');
    transaction(this.db, () => {
      items.forEach((d) => this.assertAgendaItem(meetingId, d.agendaItemId));
      this.syncList(
        'decisions',
        meetingId,
        items,
        (d, pos) => ins.run(meetingId, d.agendaItemId, pos, d.text, ts),
        (d, pos) => upd.run(d.agendaItemId, pos, d.text, d.id),
      );
    });
    return this.get(meetingId);
  }

  // ---- Action items -----------------------------------------------------------------------------

  listActions(query: z.output<typeof actionsQuery>, currentUserId: number): ActionItem[] {
    const today = this.today();
    const where: string[] = ['m.archived_at IS NULL OR a.status <> \'done\''];
    const params: (string | number)[] = [];
    switch (query.status) {
      case 'open':
      case 'in_progress':
      case 'done':
        where.push('a.status = ?');
        params.push(query.status);
        break;
      case 'pending':
        where.push("a.status <> 'done'");
        break;
      case 'overdue':
        where.push("a.status <> 'done' AND a.due_date IS NOT NULL AND a.due_date < ?");
        params.push(today);
        break;
      case 'all':
        break;
    }
    if (query.assignee === 'me') {
      where.push('a.assignee_user_id = ?');
      params.push(currentUserId);
    }
    if (query.meetingId) {
      where.push('a.meeting_id = ?');
      params.push(query.meetingId);
    }
    if (query.q) {
      const p = likePattern(query.q);
      where.push(
        "(a.title LIKE ? ESCAPE '\\' OR a.description LIKE ? ESCAPE '\\' OR a.assignee_name LIKE ? ESCAPE '\\' OR m.title LIKE ? ESCAPE '\\')",
      );
      params.push(p, p, p, p);
    }
    const rows = this.db
      .prepare(
        `${ACTION_SELECT} WHERE ${where.map((w) => `(${w})`).join(' AND ')}
         ORDER BY a.status = 'done', a.due_date IS NULL, a.due_date, a.id LIMIT 500`,
      )
      .all(...params) as unknown as ActionRow[];
    return this.addSentTasks(rows.map((r) => toAction(r, today)));
  }

  getAction(id: number): ActionItem {
    const row = this.db.prepare(`${ACTION_SELECT} WHERE a.id = ?`).get(id) as ActionRow | undefined;
    if (!row) throw new NotFoundError('Action item');
    return this.addSentTasks([toAction(row, this.today())])[0]!;
  }

  /** Fills in where the action items were sent as tasks. */
  private addSentTasks(actions: ActionItem[]): ActionItem[] {
    if (actions.length === 0) return actions;
    const byId = new Map(actions.map((a) => [a.id, a]));
    const rows = this.db
      .prepare(
        `SELECT t.action_item_id AS actionId, t.app, t.app_name AS appName, t.task_url AS url, t.sent_at AS sentAt, u.name AS sentBy,
                t.task_status AS status, t.task_done_at AS doneAt
           FROM action_item_tasks t LEFT JOIN users u ON u.id = t.sent_by
          WHERE t.action_item_id IN (SELECT value FROM json_each(?))
          ORDER BY t.sent_at, t.app`,
      )
      .all(JSON.stringify([...byId.keys()])) as unknown as (Omit<SentTask, 'status'> & { actionId: number; status: SentTask['status'] | '' })[];
    for (const { actionId, ...task } of rows) {
      byId.get(actionId)?.sentTasks.push({
        ...task,
        // Names stored by earlier versions may be translated. The API has the English names; pages name an app by its id.
        appName: suiteAppName(task.app, 'en', task.appName),
        sentBy: task.sentBy ?? null,
        status: task.status || null,
        doneAt: task.status === 'done' ? (task.doneAt ?? null) : null,
      });
    }
    return actions;
  }

  createAction(meetingId: number, input: z.output<typeof actionBody>): ActionItem {
    return transaction(this.db, () => {
      this.touch(meetingId);
      this.assertAgendaItem(meetingId, input.agendaItemId);
      this.assertUser(input.assigneeUserId);
      const ts = this.now().toISOString();
      const res = this.db
        .prepare(
          `INSERT INTO action_items (meeting_id, agenda_item_id, title, description, assignee_name, assignee_user_id,
             due_date, status, completed_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          meetingId,
          input.agendaItemId,
          input.title,
          input.description,
          input.assigneeName,
          input.assigneeUserId,
          input.dueDate,
          input.status,
          input.status === 'done' ? ts : null,
          ts,
          ts,
        );
      return this.getAction(Number(res.lastInsertRowid));
    });
  }

  updateAction(id: number, patch: z.output<typeof actionPatchBody>): ActionItem {
    return transaction(this.db, () => {
      const cur = this.getAction(id);
      const next = {
        title: patch.title ?? cur.title,
        description: patch.description ?? cur.description,
        assigneeName: patch.assigneeName ?? cur.assigneeName,
        assigneeUserId: patch.assigneeUserId !== undefined ? patch.assigneeUserId : cur.assigneeUserId,
        dueDate: patch.dueDate !== undefined ? patch.dueDate : cur.dueDate,
        status: patch.status ?? cur.status,
        agendaItemId: patch.agendaItemId !== undefined ? patch.agendaItemId : cur.agendaItemId,
      };
      this.assertAgendaItem(cur.meetingId, next.agendaItemId);
      this.assertUser(next.assigneeUserId);
      const ts = this.now().toISOString();
      let completedAt = cur.completedAt;
      if (next.status === 'done' && cur.status !== 'done') completedAt = ts;
      if (next.status !== 'done') completedAt = null;
      this.db
        .prepare(
          `UPDATE action_items SET title = ?, description = ?, assignee_name = ?, assignee_user_id = ?, due_date = ?,
             status = ?, agenda_item_id = ?, completed_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          next.title,
          next.description,
          next.assigneeName,
          next.assigneeUserId,
          next.dueDate,
          next.status,
          next.agendaItemId,
          completedAt,
          ts,
          id,
        );
      this.touch(cur.meetingId);
      return this.getAction(id);
    });
  }

  /**
   * Marks the action item done because its task in another app was done at `completedAt` (an ISO time, not after
   * now). An action item that is done already is left as it is. Returns whether it changed.
   */
  completeFromTask(id: number, completedAt: string): boolean {
    return transaction(this.db, () => {
      const row = this.db.prepare('SELECT meeting_id AS meetingId, status FROM action_items WHERE id = ?').get(id) as
        | { meetingId: number; status: ActionItem['status'] }
        | undefined;
      if (!row || row.status === 'done') return false;
      this.db
        .prepare("UPDATE action_items SET status = 'done', completed_at = ?, updated_at = ? WHERE id = ?")
        .run(completedAt, this.now().toISOString(), id);
      this.touch(row.meetingId);
      return true;
    });
  }

  deleteAction(id: number): void {
    const cur = this.getAction(id);
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM action_items WHERE id = ?').run(id);
      this.touch(cur.meetingId);
    });
  }

  actionStats(currentUserId: number): {
    open: number;
    inProgress: number;
    overdue: number;
    dueThisWeek: number;
    completedLast30Days: number;
    mine: number;
  } {
    const today = this.today();
    const since = new Date(this.now().getTime() - 30 * 86_400_000).toISOString();
    const row = this.db
      .prepare(
        `SELECT
           SUM(a.status = 'open') AS open,
           SUM(a.status = 'in_progress') AS in_progress,
           SUM(a.status <> 'done' AND a.due_date < ?) AS overdue,
           SUM(a.status <> 'done' AND a.due_date BETWEEN ? AND ?) AS due_week,
           SUM(a.status = 'done' AND a.completed_at >= ?) AS completed_30,
           SUM(a.status <> 'done' AND a.assignee_user_id = ?) AS mine
         FROM action_items a`,
      )
      .get(today, today, addDays(today, 7), since, currentUserId) as Record<string, number | null>;
    return {
      open: row.open ?? 0,
      inProgress: row.in_progress ?? 0,
      overdue: row.overdue ?? 0,
      dueThisWeek: row.due_week ?? 0,
      completedLast30Days: row.completed_30 ?? 0,
      mine: row.mine ?? 0,
    };
  }

  /**
   * Counts for the Business Suite summary. They match the meeting and action item lists the summary links to:
   * planned meetings in the next `days` days, and open action items (not done) that are the user's, the user's and
   * overdue, and overdue.
   */
  suiteCounts(currentUserId: number, days: number): { upcoming: number; mine: number; mineOverdue: number; overdue: number } {
    const today = this.today();
    const row = this.db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM meetings m
             WHERE m.archived_at IS NULL AND m.status = 'planned' AND m.meeting_date BETWEEN ? AND ?) AS upcoming,
           (SELECT COUNT(*) FROM action_items a WHERE a.status <> 'done' AND a.assignee_user_id = ?) AS mine,
           (SELECT COUNT(*) FROM action_items a
             WHERE a.status <> 'done' AND a.due_date < ? AND a.assignee_user_id = ?) AS mine_overdue,
           (SELECT COUNT(*) FROM action_items a WHERE a.status <> 'done' AND a.due_date < ?) AS overdue`,
      )
      .get(today, addDays(today, days), currentUserId, today, currentUserId, today) as Record<string, number>;
    return { upcoming: row.upcoming ?? 0, mine: row.mine ?? 0, mineOverdue: row.mine_overdue ?? 0, overdue: row.overdue ?? 0 };
  }

  /**
   * Agenda data of the Business Suite feed and agenda, at most `limit` of each:
   *
   * - meetings dated `fromDate` to `toDate` that the user takes part in (a participant linked to the user or with the
   *   user's email address), neither archived nor cancelled;
   * - the user's action items that are not done and are due from `dueFrom` to `dueTo`.
   *
   * With `all` also the planned meetings and the action items of others, by the same rules as `suiteCounts`.
   */
  suiteAgenda(
    user: { id: number; email: string },
    range: { fromDate: string; toDate: string; dueFrom: string; dueTo: string },
    limit: number,
    all: boolean,
  ): { meetings: SuiteMeetingRow[]; due: SuiteActionRow[] } {
    const everyone = all ? 1 : 0;
    const meetings = this.db
      .prepare(
        `SELECT m.id, m.title, m.meeting_date AS meetingDate, m.start_time AS startTime, m.end_time AS endTime, m.location,
                ${TAKES_PART} AS mine
           FROM meetings m
          WHERE m.archived_at IS NULL AND m.status <> 'cancelled' AND m.meeting_date BETWEEN ? AND ?
            AND (mine OR (? AND m.status = 'planned'))
          ORDER BY m.meeting_date, m.start_time, m.id LIMIT ?`,
      )
      .all(user.id, user.email, range.fromDate, range.toDate, everyone, limit) as unknown as SuiteMeetingRow[];
    const due = this.db
      .prepare(
        `${SUITE_ACTION_SELECT} WHERE a.status <> 'done' AND a.due_date BETWEEN ? AND ? AND (? OR a.assignee_user_id = ?)
          ORDER BY a.due_date, a.id LIMIT ?`,
      )
      .all(range.dueFrom, range.dueTo, everyone, user.id, limit) as unknown as SuiteActionRow[];
    return { meetings, due };
  }

  /**
   * Action items done from `from` (inclusive) to `to` (exclusive), UTC timestamps, that are the user's or come from a
   * meeting the user takes part in, and that the action item list shows (not of an archived meeting). At most `limit`.
   */
  suiteDone(user: { id: number; email: string }, range: { from: string; to: string }, limit: number): SuiteActionRow[] {
    return this.db
      .prepare(
        `${SUITE_ACTION_SELECT}
          WHERE a.status = 'done' AND m.archived_at IS NULL AND a.completed_at >= ? AND a.completed_at < ?
            AND (a.assignee_user_id = ? OR ${TAKES_PART})
          ORDER BY a.completed_at, a.id LIMIT ?`,
      )
      .all(range.from, range.to, user.id, user.id, user.email, limit) as unknown as SuiteActionRow[];
  }

  /**
   * The data of the person's notifications in the Business Suite, at most `limit` of each:
   *
   * - `due`: the user's action items that are not done and are due from `dueFrom` to `dueTo` (dates), latest first;
   * - `sentDone`: tasks the user sent to another app that are done there, from `doneFrom` to `doneTo` (UTC
   *   timestamps), latest first, except those of action items that are the user's own (then the user did it).
   */
  suiteNotifications(
    userId: number,
    range: { dueFrom: string; dueTo: string; doneFrom: string; doneTo: string },
    limit: number,
  ): { due: (NotificationActionRow & { createdAt: string })[]; sentDone: (NotificationActionRow & { app: string; appName: string; doneAt: string })[] } {
    const due = this.db
      .prepare(
        `SELECT a.id, a.title, a.meeting_id AS meetingId, m.title AS meetingTitle, a.due_date AS dueDate, a.completed_at AS completedAt,
                a.created_at AS createdAt
           FROM action_items a JOIN meetings m ON m.id = a.meeting_id
          WHERE a.status <> 'done' AND a.due_date BETWEEN ? AND ? AND a.assignee_user_id = ?
          ORDER BY a.due_date DESC, a.id DESC LIMIT ?`,
      )
      .all(range.dueFrom, range.dueTo, userId, limit) as unknown as (NotificationActionRow & { createdAt: string })[];
    const sentDone = this.db
      .prepare(
        `SELECT a.id, a.title, a.meeting_id AS meetingId, m.title AS meetingTitle, a.due_date AS dueDate, a.completed_at AS completedAt,
                t.app, t.app_name AS appName, t.task_done_at AS doneAt
           FROM action_item_tasks t
           JOIN action_items a ON a.id = t.action_item_id
           JOIN meetings m ON m.id = a.meeting_id
          WHERE t.sent_by = ? AND t.task_status = 'done' AND t.task_done_at IS NOT NULL AND t.task_done_at >= ? AND t.task_done_at <= ?
            AND (a.assignee_user_id IS NULL OR a.assignee_user_id <> ?)
          ORDER BY t.task_done_at DESC, a.id DESC LIMIT ?`,
      )
      .all(userId, range.doneFrom, range.doneTo, userId, limit) as unknown as (NotificationActionRow & { app: string; appName: string; doneAt: string })[];
    return { due, sentDone };
  }

  recentDecisions(limit: number): { id: number; text: string; meetingId: number; meetingTitle: string; meetingDate: string }[] {
    return (
      this.db
        .prepare(
          `SELECT d.id, d.text, m.id AS meeting_id, m.title, m.meeting_date FROM decisions d
             JOIN meetings m ON m.id = d.meeting_id
            WHERE m.archived_at IS NULL
            ORDER BY m.meeting_date DESC, d.position DESC LIMIT ?`,
        )
        .all(limit) as { id: number; text: string; meeting_id: number; title: string; meeting_date: string }[]
    ).map((r) => ({ id: r.id, text: r.text, meetingId: r.meeting_id, meetingTitle: r.title, meetingDate: r.meeting_date }));
  }
}

// ---- Templates ----------------------------------------------------------------------------------

export interface Template {
  id: number;
  name: string;
  description: string;
  defaultTitle: string;
  defaultLocation: string;
  durationMinutes: number;
  agenda: { title: string; durationMinutes: number | null }[];
  updatedAt: string;
}

export class TemplateService {
  private readonly db: Db;
  private readonly now: () => Date;

  constructor(db: Db, now: () => Date) {
    this.db = db;
    this.now = now;
  }

  list(): Template[] {
    const rows = this.db.prepare('SELECT id FROM templates ORDER BY name COLLATE NOCASE, id').all() as { id: number }[];
    return rows.map((r) => this.get(r.id));
  }

  get(id: number): Template {
    const t = this.db.prepare('SELECT * FROM templates WHERE id = ?').get(id) as
      | {
          id: number;
          name: string;
          description: string;
          default_title: string;
          default_location: string;
          duration_minutes: number;
          updated_at: string;
        }
      | undefined;
    if (!t) throw new NotFoundError('Template');
    const agenda = (
      this.db
        .prepare('SELECT title, duration_minutes FROM template_agenda_items WHERE template_id = ? ORDER BY position, id')
        .all(id) as { title: string; duration_minutes: number | null }[]
    ).map((a) => ({ title: a.title, durationMinutes: a.duration_minutes }));
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      defaultTitle: t.default_title,
      defaultLocation: t.default_location,
      durationMinutes: t.duration_minutes,
      agenda,
      updatedAt: t.updated_at,
    };
  }

  save(input: z.output<typeof templateBody>, id?: number): Template {
    const ts = this.now().toISOString();
    return transaction(this.db, () => {
      let templateId = id;
      if (templateId === undefined) {
        const res = this.db
          .prepare(
            `INSERT INTO templates (name, description, default_title, default_location, duration_minutes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(input.name, input.description, input.defaultTitle, input.defaultLocation, input.durationMinutes, ts, ts);
        templateId = Number(res.lastInsertRowid);
      } else {
        const res = this.db
          .prepare(
            `UPDATE templates SET name = ?, description = ?, default_title = ?, default_location = ?, duration_minutes = ?,
               updated_at = ? WHERE id = ?`,
          )
          .run(input.name, input.description, input.defaultTitle, input.defaultLocation, input.durationMinutes, ts, templateId);
        if (res.changes === 0) throw new NotFoundError('Template');
        this.db.prepare('DELETE FROM template_agenda_items WHERE template_id = ?').run(templateId);
      }
      const ins = this.db.prepare(
        'INSERT INTO template_agenda_items (template_id, position, title, duration_minutes) VALUES (?, ?, ?, ?)',
      );
      input.agenda.forEach((a, i) => ins.run(templateId, i, a.title, a.durationMinutes));
      return this.get(templateId);
    });
  }

  delete(id: number): void {
    const res = this.db.prepare('DELETE FROM templates WHERE id = ?').run(id);
    if (res.changes === 0) throw new NotFoundError('Template');
  }
}
