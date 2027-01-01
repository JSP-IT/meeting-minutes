import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';

// The example file of docs/minutes-draft.md: a draft of AI Workflow Toolkit.
const FIXTURE = readFileSync(new URL('../../docs/examples/ai-workflow-toolkit-minutes-draft.json', import.meta.url), 'utf8');

interface FileJson {
  [field: string]: unknown;
  topics: Record<string, unknown>[];
  actions: Record<string, unknown>[];
}
const example = (change: Record<string, unknown> = {}) => ({ ...(JSON.parse(FIXTURE) as FileJson), ...change });
const topic = (change: Record<string, unknown>) => example({ topics: [{ ...example().topics[0], ...change }] });
const action = (change: Record<string, unknown>) => example({ actions: [example().actions[0], { ...example().actions[0], ...change }] });

const edited = (change: Record<string, unknown> = {}) => ({
  title: 'Production meeting',
  meetingDate: '2027-01-14',
  summary: 'The new packing line was taken into use.',
  participants: [{ name: 'Aino Example', userId: null }, { name: 'Mikko Example', userId: null }],
  topics: [{ title: 'New packing line', notes: 'It handled 1,200 parcels.\nThe printer stopped twice.' }],
  decisions: [{ text: 'The evening shift is decided next week.' }],
  actions: [{ title: 'Ask for the order numbers', assigneeName: 'Mikko Example', assigneeUserId: null, dueDate: '2027-01-20' }],
  ...change,
});

interface Meeting {
  id: number;
  participants: Record<string, unknown>[];
  actions: Record<string, unknown>[];
}

let t: TestApp;
let admin: Client;
let editor: Client;
let viewer: Client;

beforeEach(async () => {
  // Isolated mode: the file needs no other system.
  t = await makeApp(new Date('2027-01-15T12:00:00'), { isolated: true });
  admin = await setupAdmin(t.app);
  editor = await userClient(t.app, admin, 'editor', 'editor@example.com');
  viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');
});

const count = (table: string) => (t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const counts = () => ['meetings', 'agenda_items', 'participants', 'decisions', 'action_items'].map(count);
const preview = (c: Client, file: unknown = example(), lang?: 'en' | 'fi') => c.post('/api/minutes-draft/preview', { file, ...(lang ? { lang } : {}) });
const importDraft = (c: Client, meeting: unknown = edited(), file: unknown = example()) => c.post('/api/minutes-draft/import', { file, meeting });

describe('importing draft minutes', () => {
  it('shows what is in the file and saves nothing', async () => {
    const res = await preview(editor);
    expect(res.statusCode, res.body).toBe(200);
    const { title, date, summary, participants, topics, decisions, actions } = example();
    expect(res.json()).toEqual({ draft: { title, date, summary, participants, topics, decisions, actions }, imported: null });
    expect(counts()).toEqual([0, 0, 0, 0, 0]);
  });

  it('makes a planned meeting of what the person left, with names as texts', async () => {
    const res = await importDraft(editor);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({
      title: 'Production meeting',
      meetingDate: '2027-01-14',
      startTime: null,
      status: 'planned',
      notes: 'The new packing line was taken into use.',
      createdBy: editor.userId,
      agenda: [{ title: 'New packing line', notes: 'It handled 1,200 parcels.\nThe printer stopped twice.', source: null }],
      participants: [
        { name: 'Aino Example', email: '', attendance: 'invited', userId: null },
        { name: 'Mikko Example', email: '', attendance: 'invited', userId: null },
      ],
      decisions: [{ text: 'The evening shift is decided next week.', agendaItemId: null }],
      actions: [{ title: 'Ask for the order numbers', assigneeName: 'Mikko Example', assigneeUserId: null, dueDate: '2027-01-20', status: 'open', sentTasks: [] }],
    });
    const { id } = res.json() as Meeting;
    for (const kind of ['pdf', 'md']) expect((await viewer.get(`/api/meetings/${id}/export.${kind}`)).statusCode).toBe(200);
  });

  it('connects a name only to the person that was chosen, also when somebody has the same name', async () => {
    await admin.patch(`/api/users/${viewer.userId}`, { name: 'Aino Example' });
    await admin.patch(`/api/users/${editor.userId}`, { name: 'Mikko Mallinen' });
    const res = await importDraft(
      editor,
      edited({
        participants: [
          { name: 'Aino Example', userId: null },
          { name: 'Mikko Example', userId: editor.userId },
          { name: 'Mikko', userId: editor.userId },
        ],
        actions: [{ title: 'Ask', assigneeName: 'Mikko Example', assigneeUserId: editor.userId, dueDate: null }],
      }),
    );
    expect(res.statusCode, res.body).toBe(201);
    // The same person is a participant once, with the app's own name and email address.
    expect((res.json() as Meeting).participants).toMatchObject([
      { name: 'Aino Example', email: '', userId: null },
      { name: 'Mikko Mallinen', email: 'editor@example.com', userId: editor.userId },
    ]);
    expect((res.json() as Meeting).actions).toMatchObject([{ assigneeName: 'Mikko Mallinen', assigneeUserId: editor.userId }]);
  });

  it('makes nothing when a chosen person is not in use any more', async () => {
    await admin.patch(`/api/users/${viewer.userId}`, { disabled: true });
    for (const userId of [viewer.userId, 9999]) {
      const res = await importDraft(editor, edited({ actions: [{ title: 'Ask', assigneeName: 'Aino', assigneeUserId: userId, dueDate: null }] }));
      expect([res.statusCode, res.json().error]).toEqual([409, 'conflict']);
    }
    expect(counts()).toEqual([0, 0, 0, 0, 0]);
    expect((await importDraft(editor)).statusCode).toBe(201);
  });

  it('makes a draft a meeting only once, and again after the meeting has been deleted', async () => {
    const { id } = (await importDraft(editor)).json() as Meeting;
    await editor.put(`/api/meetings/${id}`, { title: 'Renamed', meetingDate: '2027-01-13' });
    // A newer file of the same draft, and another person.
    const newer = example({ title: 'Another title', exportedAt: '2027-01-16T08:30:00+02:00' });
    expect((await preview(admin, newer)).json()).toMatchObject({ draft: { title: 'Another title' }, imported: { id, title: 'Renamed', meetingDate: '2027-01-13' } });
    const again = await importDraft(admin, edited(), newer);
    expect([again.statusCode, again.json().error]).toEqual([409, 'already_imported']);
    expect(count('meetings')).toBe(1);
    // A copy of the meeting is not the import, and another draft is another meeting.
    expect((await editor.post(`/api/meetings/${id}/duplicate`)).statusCode).toBe(201);
    expect((await importDraft(editor, edited(), example({ id: 'another-draft' }))).statusCode).toBe(201);

    expect((await admin.delete(`/api/meetings/${id}`)).statusCode).toBe(204);
    expect((await preview(editor)).json()).toMatchObject({ imported: null });
    expect((await importDraft(editor)).statusCode).toBe(201);
  });

  it('is for those who may make meetings', async () => {
    const anon = new Client(t.app);
    for (const path of ['preview', 'import']) {
      const body = { file: example(), meeting: edited() };
      expect((await anon.post(`/api/minutes-draft/${path}`, body)).statusCode).toBe(401);
      expect((await viewer.post(`/api/minutes-draft/${path}`, body)).statusCode).toBe(403);
      expect((await t.app.inject({ method: 'POST', url: `/api/minutes-draft/${path}`, headers: { cookie: editor.cookie }, payload: body })).json()).toMatchObject({ error: 'csrf' });
    }
    expect(count('meetings')).toBe(0);
  });
});

describe('checking the file of draft minutes', () => {
  it('refuses what is not right, in the preview and in the import, and says why in both languages', async () => {
    const other = 'Not a business-suite/meeting-minutes-draft file of ai-workflow-toolkit';
    const title = 'The title must have 1 to 200 characters and no control characters.';
    const row = 'Topic 1: the title must have 1 to 200 characters and the notes at most 8000, and no control characters.';
    const act = 'Action item 2: the title must have 1 to 300 characters and the name at most 120, and no control characters.';
    const id = 'The id must have 1 to 80 letters, digits or the marks . _ : -';
    const cases: [string, unknown, string, string][] = [
      ['nothing', null, 'unsupported_format', other],
      ['a list', [], 'unsupported_format', other],
      ['another file', example({ format: 'business-suite/quotation-draft' }), 'unsupported_format', other],
      ['another source', example({ source: 'another-app' }), 'unsupported_format', other],
      ['a newer version', example({ version: 2 }), 'unsupported_version', 'This app reads version 1 of the file, not 2'],
      ['no version', example({ version: '1' }), 'invalid_file', 'version: Expected a whole number'],
      ['no id', example({ id: undefined }), 'invalid_draft', id],
      ['a too long id', example({ id: 'x'.repeat(81) }), 'invalid_draft', id],
      ['a wrong mark in the id', example({ id: 'a/b' }), 'invalid_draft', id],
      ['no time', example({ exportedAt: '15.1.2027' }), 'invalid_draft', 'The time of saving is missing or wrong.'],
      ['an empty title', example({ title: ' ' }), 'invalid_draft', title],
      ['a too long title', example({ title: 'x'.repeat(201) }), 'invalid_draft', title],
      ['control characters', example({ title: 'a\u0007b' }), 'invalid_draft', title],
      ['an impossible date', example({ date: '2027-02-30' }), 'invalid_draft', 'The date of the meeting must be a real date such as 2027-01-14.'],
      ['a too long summary', example({ summary: 'x'.repeat(4001) }), 'invalid_draft', 'The summary must be text of at most 4000 characters and no control characters.'],
      ['too many participants', example({ participants: Array(101).fill('Aino') }), 'invalid_draft', 'The participants must be a list of at most 100 names.'],
      ['an empty name', example({ participants: ['Aino', ''] }), 'invalid_draft', 'Participant 2: the name must have 1 to 120 characters and no control characters.'],
      ['too many topics', example({ topics: Array(51).fill({ title: 'Topic' }) }), 'invalid_draft', 'The topics must be a list of at most 50.'],
      ['a topic that is a text', example({ topics: ['text'] }), 'invalid_draft', row],
      ['a too long topic', topic({ title: 'x'.repeat(201) }), 'invalid_draft', row],
      ['too long notes', topic({ notes: 'x'.repeat(8001) }), 'invalid_draft', row],
      ['too many decisions', example({ decisions: Array(51).fill('Yes') }), 'invalid_draft', 'The decisions must be a list of at most 50.'],
      ['a too long decision', example({ decisions: ['x'.repeat(1001)] }), 'invalid_draft', 'Decision 1: the text must have 1 to 1000 characters and no control characters.'],
      ['actions that are not a list', example({ actions: {} }), 'invalid_draft', 'The action items must be a list of at most 50.'],
      ['a too long action', action({ title: 'x'.repeat(301) }), 'invalid_draft', act],
      ['a too long responsible person', action({ assignee: 'x'.repeat(121) }), 'invalid_draft', act],
      ['an impossible deadline', action({ dueOn: '20.1.2027' }), 'invalid_draft', 'Action item 2: the deadline must be a real date such as 2027-01-20.'],
      ['nothing to discuss', example({ topics: [], decisions: [], actions: undefined }), 'invalid_draft', 'There are no topics, decisions or action items in the file.'],
    ];
    for (const [what, file, error, message] of cases) {
      for (const res of [await preview(editor, file, 'en'), await importDraft(editor, edited(), file)]) {
        expect([res.statusCode, res.json()], what).toEqual([400, { error, message }]);
      }
      const fi = (await preview(editor, file, 'fi')).json() as { error: string; message: string };
      expect(fi.error, what).toBe(error);
      if (error === 'invalid_draft') expect(fi.message, what).not.toBe(message);
    }
    expect((await preview(editor, action({ dueOn: 'huomenna' }), 'fi')).json().message).toBe('Toimenpide 2: määräpäivän pitää olla oikea päivä, esimerkiksi 2027-01-20.');
    expect(counts()).toEqual([0, 0, 0, 0, 0]);
  });

  it('checks the edited texts too', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ title: ' ' }, 'meeting.title'],
      [{ meetingDate: '' }, 'meeting.meetingDate'],
      [{ summary: 'x'.repeat(4001) }, 'meeting.summary'],
      [{ topics: [{ title: 'Topic', notes: '' }, { title: '', notes: '' }] }, 'meeting.topics.1.title'],
      [{ decisions: [{ text: 'a\u0000b' }] }, 'meeting.decisions.0.text'],
      [{ actions: [{ title: 'Ask', assigneeName: '', assigneeUserId: null, dueDate: '2027-13-01' }] }, 'meeting.actions.0.dueDate'],
      [{ participants: [{ name: 'Aino', userId: 'x' }] }, 'meeting.participants.0.userId'],
      [{ topics: [], decisions: [], actions: [] }, 'meeting'],
    ];
    for (const [change, path] of cases) {
      const res = await importDraft(editor, edited(change));
      expect([res.statusCode, res.json().issues?.[0]?.path], path).toEqual([400, path]);
    }
    expect(count('meetings')).toBe(0);
  });

  it('takes the largest draft, fields it does not know and missing ones, and refuses a larger file', async () => {
    const full = {
      topics: Array.from({ length: 50 }, (_, i) => ({ title: `${i} ${'t'.repeat(190)}`, notes: 'n'.repeat(8000), url: 'https://example.com/secret' })),
      decisions: Array.from({ length: 50 }, () => 'd'.repeat(1000)),
      actions: Array.from({ length: 50 }, () => ({ title: 'a'.repeat(300), assignee: 'p'.repeat(120), dueOn: '2027-01-20' })),
      participants: Array.from({ length: 100 }, (_, i) => `${i} ${'p'.repeat(110)}`),
    };
    const file = example({ ...full, title: 'Line\nbreak', summary: 's'.repeat(4000), modelName: 'secret' });
    const res = await preview(editor, file);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).not.toContain('secret');
    expect(res.json().draft.title).toBe('Line break');
    const meeting = edited({
      topics: full.topics,
      decisions: full.decisions.map((text) => ({ text })),
      actions: full.actions.map((a) => ({ title: a.title, assigneeName: a.assignee, assigneeUserId: null, dueDate: a.dueOn })),
      participants: full.participants.map((name) => ({ name, userId: null })),
    });
    expect((await importDraft(editor, meeting, file)).statusCode).toBe(201);
    expect(counts()).toEqual([1, 50, 100, 50, 50]);

    const small = { format: 'business-suite/meeting-minutes-draft', version: 1, source: 'ai-workflow-toolkit', exportedAt: '2027-01-15T09:30:00Z', id: 'small', title: 'Small', topics: [{ title: 'Only this' }] };
    expect((await preview(editor, small)).json().draft).toEqual({ title: 'Small', date: null, summary: '', participants: [], topics: [{ title: 'Only this', notes: '' }], decisions: [], actions: [] });
    expect((await preview(editor, example({ extra: 'x'.repeat(1024 * 1024 + 2048) }))).statusCode).toBe(413);
  });
});
