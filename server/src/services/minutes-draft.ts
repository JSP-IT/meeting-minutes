// A meeting from a file of draft minutes: reads the file that AI Workflow Toolkit saves (the format is in
// docs/minutes-draft.md) and makes one planned meeting of what the person has left of it. A language model has written the
// draft and the file comes from a person's own device, so nothing in it is trusted.
import { z } from 'zod';
import { transaction, type Db } from '../db/database.ts';
import { HttpError, type AppContext } from '../http.ts';
import { draftFields, isoDate, MAX_DRAFT_PEOPLE, MAX_DRAFT_ROWS, rfc3339, type draftImportBody } from '../validation.ts';
import { ConflictError, type MeetingDetail } from './meetings.ts';

export const DRAFT_FORMAT = 'business-suite/meeting-minutes-draft';
/** The newest version of the file that this app reads. */
export const DRAFT_VERSION = 1;
export const DRAFT_SOURCE = 'ai-workflow-toolkit';
/** The largest file, and with it the body limit of the preview. */
export const MAX_DRAFT_BYTES = 1024 * 1024;
/** Body limit of the import: the file and the edited texts. */
export const DRAFT_IMPORT_BODY_LIMIT = 4 * MAX_DRAFT_BYTES;

type Lang = 'en' | 'fi';

/** A field that may be missing or null. */
const or = <S extends z.ZodType, D>(schema: S, missing: D) => schema.nullish().transform((v) => v ?? missing);
const rows = <S extends z.ZodType>(row: S) => or(z.array(row).max(MAX_DRAFT_ROWS), []);

const fileSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/),
    exportedAt: rfc3339,
    title: draftFields.title,
    date: or(isoDate, null),
    summary: or(draftFields.summary, ''),
    participants: or(z.array(draftFields.person).max(MAX_DRAFT_PEOPLE), []),
    topics: rows(z.object({ title: draftFields.topicTitle, notes: or(draftFields.topicNotes, '') })),
    decisions: rows(draftFields.decision),
    actions: rows(z.object({ title: draftFields.actionTitle, assignee: or(draftFields.assignee, ''), dueOn: or(isoDate, null) })),
  })
  .refine((f) => f.topics.length + f.decisions.length + f.actions.length > 0);

export type DraftFile = z.output<typeof fileSchema>;

const TEXTS = {
  en: {
    file: {
      id: 'The id must have 1 to 80 letters, digits or the marks . _ : -',
      exportedAt: 'The time of saving is missing or wrong.',
      title: 'The title must have 1 to 200 characters and no control characters.',
      date: 'The date of the meeting must be a real date such as 2027-01-14.',
      summary: 'The summary must be text of at most 4000 characters and no control characters.',
    },
    rows: {
      participants: { list: `The participants must be a list of at most ${MAX_DRAFT_PEOPLE} names.`, row: 'Participant', wrong: 'the name must have 1 to 120 characters and no control characters.' },
      topics: { list: `The topics must be a list of at most ${MAX_DRAFT_ROWS}.`, row: 'Topic', wrong: 'the title must have 1 to 200 characters and the notes at most 8000, and no control characters.' },
      decisions: { list: `The decisions must be a list of at most ${MAX_DRAFT_ROWS}.`, row: 'Decision', wrong: 'the text must have 1 to 1000 characters and no control characters.' },
      actions: { list: `The action items must be a list of at most ${MAX_DRAFT_ROWS}.`, row: 'Action item', wrong: 'the title must have 1 to 300 characters and the name at most 120, and no control characters.' },
    },
    dueOn: 'the deadline must be a real date such as 2027-01-20.',
    empty: 'There are no topics, decisions or action items in the file.',
  },
  fi: {
    file: {
      id: 'Tunnisteessa pitää olla 1–80 kirjainta, numeroa tai merkkiä . _ : -',
      exportedAt: 'Tallennusaika puuttuu tai on virheellinen.',
      title: 'Otsikossa pitää olla 1–200 merkkiä eikä ohjausmerkkejä.',
      date: 'Kokouksen päivän pitää olla oikea päivä, esimerkiksi 2027-01-14.',
      summary: 'Yhteenvedon pitää olla tekstiä, enintään 4000 merkkiä eikä ohjausmerkkejä.',
    },
    rows: {
      participants: { list: `Osallistujien pitää olla luettelo, jossa on enintään ${MAX_DRAFT_PEOPLE} nimeä.`, row: 'Osallistuja', wrong: 'nimessä pitää olla 1–120 merkkiä eikä ohjausmerkkejä.' },
      topics: { list: `Asiakohtien pitää olla luettelo, jossa on enintään ${MAX_DRAFT_ROWS} kohtaa.`, row: 'Asiakohta', wrong: 'otsikossa pitää olla 1–200 merkkiä ja muistiinpanoissa enintään 8000, eikä ohjausmerkkejä.' },
      decisions: { list: `Päätösten pitää olla luettelo, jossa on enintään ${MAX_DRAFT_ROWS} päätöstä.`, row: 'Päätös', wrong: 'tekstissä pitää olla 1–1000 merkkiä eikä ohjausmerkkejä.' },
      actions: { list: `Toimenpiteiden pitää olla luettelo, jossa on enintään ${MAX_DRAFT_ROWS} toimenpidettä.`, row: 'Toimenpide', wrong: 'otsikossa pitää olla 1–300 merkkiä ja nimessä enintään 120, eikä ohjausmerkkejä.' },
    },
    dueOn: 'määräpäivän pitää olla oikea päivä, esimerkiksi 2027-01-20.',
    empty: 'Tiedostossa ei ole asiakohtia, päätöksiä eikä toimenpiteitä.',
  },
} as const satisfies Record<Lang, unknown>;

/** What is wrong with the file, as a sentence for the person who chose it. */
function problemText(issue: z.core.$ZodIssue, lang: Lang): string {
  const T = TEXTS[lang];
  const [top, index, field] = issue.path as [keyof typeof T.file | keyof typeof T.rows | undefined, number | undefined, string | undefined];
  if (top === undefined) return T.empty;
  if (top in T.file) return T.file[top as keyof typeof T.file];
  const list = T.rows[top as keyof typeof T.rows];
  if (index === undefined) return list.list;
  return `${list.row} ${index + 1}: ${field === 'dueOn' ? T.dueOn : list.wrong}`;
}

/**
 * Checks the whole file. Unknown fields are ignored, as a later version 1 may add some. Throws 400 with
 * `unsupported_format` (another kind of file or source), `unsupported_version` (from a newer AI Workflow Toolkit),
 * `invalid_file` (no version) or `invalid_draft`, whose message is a sentence in the person's language.
 */
export function parseDraftFile(file: unknown, lang: Lang): DraftFile {
  const head = (typeof file === 'object' && file !== null ? file : {}) as Record<string, unknown>;
  if (head.format !== DRAFT_FORMAT || head.source !== DRAFT_SOURCE) throw new HttpError(400, `Not a ${DRAFT_FORMAT} file of ${DRAFT_SOURCE}`, 'unsupported_format');
  if (typeof head.version !== 'number' || !Number.isInteger(head.version) || head.version < 1) {
    throw new HttpError(400, 'version: Expected a whole number', 'invalid_file');
  }
  if (head.version > DRAFT_VERSION) {
    throw new HttpError(400, `This app reads version ${DRAFT_VERSION} of the file, not ${head.version}`, 'unsupported_version');
  }
  const parsed = fileSchema.safeParse(file);
  if (!parsed.success) throw new HttpError(400, problemText(parsed.error.issues[0]!, lang), 'invalid_draft');
  return parsed.data;
}

/** The meeting that was made of the draft earlier, or null. Every signed-in person may open every meeting. */
export function importedMeeting(db: Db, draftId: string): { id: number; title: string; meetingDate: string } | null {
  const row = db.prepare('SELECT id, title, meeting_date AS meetingDate FROM meetings WHERE source_app = ? AND source_id = ?').get(DRAFT_SOURCE, draftId) as
    | { id: number; title: string; meetingDate: string }
    | undefined;
  return row ?? null;
}

/**
 * Makes a planned meeting of the draft as the person left it, all or nothing, with the same steps as by hand. A name
 * becomes a person of the app only by the user id that the person chose; then the app's own name and email address are
 * used, and the same person is a participant only once. Throws 409 `already_imported` when the draft is a meeting already.
 */
export function createFromDraft(ctx: Pick<AppContext, 'db' | 'meetings'>, draftId: string, input: z.output<typeof draftImportBody>['meeting'], userId: number): MeetingDetail {
  const { db, meetings } = ctx;
  return transaction(db, () => {
    if (importedMeeting(db, draftId)) throw new HttpError(409, 'The draft has been imported already', 'already_imported');
    const personOf = (id: number | null) => {
      if (id === null) return null;
      const person = db.prepare('SELECT id, name, email FROM users WHERE id = ? AND disabled = 0').get(id) as { id: number; name: string; email: string } | undefined;
      if (!person) throw new ConflictError('Unknown user');
      return person;
    };
    const { id } = meetings.create(
      { title: input.title, meetingDate: input.meetingDate, startTime: null, endTime: null, location: '', description: '', notes: input.summary, status: 'planned' },
      userId,
    );
    db.prepare('UPDATE meetings SET source_app = ?, source_id = ? WHERE id = ?').run(DRAFT_SOURCE, draftId, id);
    meetings.setAgenda(
      id,
      input.topics.map((topic) => ({ ...topic, presenter: '', durationMinutes: null })),
    );
    meetings.setParticipants(
      id,
      input.participants
        .filter((p, i, all) => p.userId === null || all.findIndex((other) => other.userId === p.userId) === i)
        .map((p) => {
          const person = personOf(p.userId);
          return { name: person?.name ?? p.name, email: person?.email ?? '', role: '', attendance: 'invited' as const, userId: p.userId };
        }),
    );
    meetings.setDecisions(
      id,
      input.decisions.map(({ text }) => ({ text, agendaItemId: null })),
    );
    for (const a of input.actions) {
      const person = personOf(a.assigneeUserId);
      meetings.createAction(id, { ...a, description: '', assigneeName: person?.name ?? a.assigneeName, status: 'open', agendaItemId: null });
    }
    return meetings.get(id);
  });
}
