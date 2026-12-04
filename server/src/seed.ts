/**
 * Loads sample data into an empty database: three users, four templates and a set of meetings with
 * agendas, decisions and action items. Dates are relative to today, so the dashboard always shows
 * upcoming meetings and overdue actions.
 *
 *   npm run seed                     # uses DATABASE_PATH (default ./data/meeting-minutes.db)
 *   npm run seed -- --force          # also when users already exist (adds sample meetings only)
 *
 * The command-line entry point is seed-cli.ts.
 *
 * Sample accounts (change or disable them before real use):
 *   admin@example.com / admin-demo-2026  (administrator)
 *   editor@example.com / editor-demo-2026 (editor)
 *   viewer@example.com / viewer-demo-2026 (viewer)
 */
import { transaction, type Db } from './db/database.ts';
import { hashPassword } from './auth/password.ts';
import { addDays, localDate } from './services/dates.ts';
import { MeetingService, TemplateService } from './services/meetings.ts';

export const SAMPLE_USERS = [
  { email: 'admin@example.com', name: 'Aino Virtanen', password: 'admin-demo-2026', role: 'admin', locale: 'fi' },
  { email: 'editor@example.com', name: 'Mikko Laine', password: 'editor-demo-2026', role: 'editor', locale: 'en' },
  { email: 'viewer@example.com', name: 'Sara Nieminen', password: 'viewer-demo-2026', role: 'viewer', locale: 'en' },
] as const;

export async function seed(db: Db, now = new Date(), opts: { force?: boolean } = {}): Promise<void> {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n > 0 && !opts.force) throw new Error('Database already has users. Use --force to add sample meetings anyway.');
  const ts = now.toISOString();
  const today = localDate(now);
  const day = (offset: number) => addDays(today, offset);
  const hashes = await Promise.all(SAMPLE_USERS.map((u) => hashPassword(u.password)));

  transaction(db, () => {
    const userIds: number[] = [];
    if (n === 0) {
      SAMPLE_USERS.forEach((u, i) => {
        const r = db
          .prepare('INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(u.email, u.name, hashes[i]!, u.role, u.locale, ts, ts);
        userIds.push(Number(r.lastInsertRowid));
      });
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('organizationName', ?)").run('Pohjola Facility Services Oy');
    } else {
      userIds.push(...(db.prepare('SELECT id FROM users ORDER BY id LIMIT 3').all() as { id: number }[]).map((r) => r.id));
    }
    const [aino, mikko, sara] = [userIds[0]!, userIds[1] ?? userIds[0]!, userIds[2] ?? userIds[0]!];
    const clock = () => now;
    const meetings = new MeetingService(db, clock, () => today);
    const templates = new TemplateService(db, clock);

    const weekly = templates.save({
      name: 'Weekly team meeting',
      description: 'Short operational check-in for the service team.',
      defaultTitle: 'Weekly team meeting',
      defaultLocation: 'Meeting room Kuusi / Teams',
      durationMinutes: 45,
      agenda: [
        { title: 'Opening and previous action items', durationMinutes: 5 },
        { title: 'Customer situation and open service requests', durationMinutes: 15 },
        { title: 'Staffing and schedules for the coming week', durationMinutes: 10 },
        { title: 'Safety observations', durationMinutes: 5 },
        { title: 'Any other business', durationMinutes: 10 },
      ],
    });
    templates.save({
      name: 'Board meeting',
      description: 'Formal board meeting with quorum, minutes approval and decisions.',
      defaultTitle: 'Board meeting',
      defaultLocation: 'Head office, board room',
      durationMinutes: 120,
      agenda: [
        { title: 'Opening of the meeting', durationMinutes: 5 },
        { title: 'Legality and quorum', durationMinutes: 5 },
        { title: 'Approval of the agenda', durationMinutes: 5 },
        { title: 'Approval of previous minutes', durationMinutes: 5 },
        { title: 'Managing director’s review', durationMinutes: 30 },
        { title: 'Financial report', durationMinutes: 30 },
        { title: 'Other matters', durationMinutes: 20 },
        { title: 'Closing of the meeting', durationMinutes: 5 },
      ],
    });
    const steering = templates.save({
      name: 'Project steering group',
      description: 'Monthly status, risks and decisions for a customer project.',
      defaultTitle: 'Steering group',
      defaultLocation: 'Teams',
      durationMinutes: 60,
      agenda: [
        { title: 'Project status and milestones', durationMinutes: 15 },
        { title: 'Budget and resourcing', durationMinutes: 15 },
        { title: 'Risks and issues', durationMinutes: 15 },
        { title: 'Decisions needed', durationMinutes: 15 },
      ],
    });
    templates.save({
      name: 'Kuukausipalaveri',
      description: 'Johtoryhmän kuukausittainen katsaus.',
      defaultTitle: 'Johtoryhmän kuukausipalaveri',
      defaultLocation: 'Neuvotteluhuone Koivu',
      durationMinutes: 90,
      agenda: [
        { title: 'Edellisen kokouksen toimenpiteet', durationMinutes: 10 },
        { title: 'Talouskatsaus', durationMinutes: 20 },
        { title: 'Myynti ja asiakkaat', durationMinutes: 20 },
        { title: 'Henkilöstöasiat', durationMinutes: 20 },
        { title: 'Muut asiat', durationMinutes: 10 },
      ],
    });

    const team = [
      { name: 'Aino Virtanen', email: 'admin@example.com', role: 'Chair', userId: aino },
      { name: 'Mikko Laine', email: 'editor@example.com', role: 'Secretary', userId: mikko },
      { name: 'Sara Nieminen', email: 'viewer@example.com', role: 'Service manager', userId: sara },
      { name: 'Jussi Koskinen', email: '', role: 'Site supervisor', userId: null },
    ];

    // 1. Weekly meeting two weeks ago: held, actions done and one overdue.
    const m1 = meetings.create(
      { title: 'Weekly team meeting', meetingDate: day(-14), startTime: '09:00', endTime: '09:45', location: 'Meeting room Kuusi / Teams',
        description: 'Weekly operational check-in.', notes: '', status: 'held', templateId: weekly.id },
      aino,
    );
    const a1 = meetings.get(m1.id).agenda;
    meetings.setAgenda(m1.id, a1.map((a, i) => ({ id: a.id, title: a.title, presenter: i === 1 ? 'Sara Nieminen' : 'Aino Virtanen',
      durationMinutes: a.durationMinutes, notes: [
        'All action items from the previous meeting were completed.',
        'Two new service requests from Kauppakeskus Pohjola; one escalated cleaning complaint was resolved on Monday.',
        'Summer vacation schedule draft reviewed. Two shifts in week 27 are still uncovered.',
        'A wet floor near the loading dock without a warning sign was reported.',
        'No other business.',
      ][i] ?? '' })));
    meetings.setParticipants(m1.id, team.map((p) => ({ ...p, attendance: p.name === 'Jussi Koskinen' ? 'excused' : 'present' })));
    const agenda1 = meetings.get(m1.id).agenda;
    meetings.setDecisions(m1.id, [
      { text: 'Warning signs will be stored at every loading dock from now on.', agendaItemId: agenda1[3]!.id },
      { text: 'Week 27 open shifts will be offered to part-time staff first.', agendaItemId: agenda1[2]!.id },
    ]);
    meetings.createAction(m1.id, { title: 'Order four additional wet-floor warning signs', description: '', assigneeName: 'Mikko Laine',
      assigneeUserId: mikko, dueDate: day(-10), status: 'done', agendaItemId: agenda1[3]!.id });
    meetings.createAction(m1.id, { title: 'Publish the summer vacation schedule', description: 'Share the final schedule in the staff channel.',
      assigneeName: 'Sara Nieminen', assigneeUserId: sara, dueDate: day(-3), status: 'in_progress', agendaItemId: agenda1[2]!.id });

    // 2. Steering group last week: held, decisions and open actions.
    const m2 = meetings.create(
      { title: 'Steering group: Kauppakeskus Pohjola cleaning contract', meetingDate: day(-6), startTime: '13:00', endTime: '14:00',
        location: 'Teams', description: 'Monthly steering group for the shopping centre cleaning contract.',
        notes: 'The customer representative thanked the team for the quick response to the escalation in week 18.',
        status: 'held', templateId: steering.id },
      aino,
    );
    const a2 = meetings.get(m2.id).agenda;
    meetings.setAgenda(m2.id, a2.map((a, i) => ({ id: a.id, title: a.title, presenter: 'Aino Virtanen', durationMinutes: a.durationMinutes,
      notes: [
        'Floor maintenance milestone completed on schedule. Window cleaning is one week behind due to weather.',
        'Material costs are 4 % over budget. Labour is on budget.',
        'Risk: the lift renovation in June limits access to the second floor.',
        'Proposal to move window cleaning to night shifts during June.',
      ][i] ?? '' })));
    meetings.setParticipants(m2.id, [
      { name: 'Aino Virtanen', email: 'admin@example.com', role: 'Chair', attendance: 'present', userId: aino },
      { name: 'Mikko Laine', email: 'editor@example.com', role: 'Secretary', attendance: 'present', userId: mikko },
      { name: 'Helena Mäkinen', email: '', role: 'Customer representative', attendance: 'present', userId: null },
    ]);
    const agenda2 = meetings.get(m2.id).agenda;
    meetings.setDecisions(m2.id, [
      { text: 'Window cleaning moves to night shifts for June. Additional cost is approved up to 1 200 € excluding VAT.', agendaItemId: agenda2[3]!.id },
      { text: 'Material purchases are consolidated to one supplier from next month.', agendaItemId: agenda2[1]!.id },
    ]);
    meetings.createAction(m2.id, { title: 'Agree night-shift access with the shopping centre security', description: '',
      assigneeName: 'Mikko Laine', assigneeUserId: mikko, dueDate: day(2), status: 'open', agendaItemId: agenda2[3]!.id });
    meetings.createAction(m2.id, { title: 'Request quotes from two material suppliers', description: 'Compare unit prices and delivery terms.',
      assigneeName: 'Aino Virtanen', assigneeUserId: aino, dueDate: day(9), status: 'open', agendaItemId: agenda2[1]!.id });
    meetings.createAction(m2.id, { title: 'Update the project risk register', description: '', assigneeName: 'Jussi Koskinen',
      assigneeUserId: null, dueDate: day(-1), status: 'open', agendaItemId: agenda2[2]!.id });

    // 3. Finnish management meeting a month ago.
    const m3 = meetings.create(
      { title: 'Johtoryhmän kuukausipalaveri', meetingDate: day(-28), startTime: '10:00', endTime: '11:30',
        location: 'Neuvotteluhuone Koivu', description: 'Kuukausikatsaus: talous, myynti ja henkilöstö.', notes: '', status: 'held', templateId: null },
      aino,
    );
    meetings.setAgenda(m3.id, [
      { title: 'Talouskatsaus', presenter: 'Aino Virtanen', durationMinutes: 20, notes: 'Liikevaihto edellisvuoden tasolla, kate parani kaksi prosenttiyksikköä.' },
      { title: 'Myynti ja asiakkaat', presenter: 'Mikko Laine', durationMinutes: 20, notes: 'Kaksi uutta tarjouspyyntöä toimistosiivouksesta.' },
      { title: 'Henkilöstöasiat', presenter: 'Sara Nieminen', durationMinutes: 20, notes: 'Työhyvinvointikyselyn vastausprosentti 78 %.' },
    ]);
    meetings.setParticipants(m3.id, team.slice(0, 3).map((p) => ({ ...p, attendance: 'present' as const })));
    meetings.setDecisions(m3.id, [{ text: 'Työhyvinvointikyselyn tulokset käydään läpi tiimeittäin kesäkuun loppuun mennessä.', agendaItemId: null }]);
    meetings.createAction(m3.id, { title: 'Tarjous toimistosiivouksesta, Asiakas Oy', description: '', assigneeName: 'Mikko Laine',
      assigneeUserId: mikko, dueDate: day(-20), status: 'done', agendaItemId: null });
    meetings.createAction(m3.id, { title: 'Kyselyn tulosten tiimikohtaiset läpikäynnit', description: '', assigneeName: 'Sara Nieminen',
      assigneeUserId: sara, dueDate: day(20), status: 'in_progress', agendaItemId: null });

    // 4. Upcoming meetings.
    const m4 = meetings.create(
      { title: 'Weekly team meeting', meetingDate: day(1), startTime: '09:00', endTime: '09:45', location: 'Meeting room Kuusi / Teams',
        description: 'Weekly operational check-in.', notes: '', status: 'planned', templateId: weekly.id },
      aino,
    );
    meetings.setParticipants(m4.id, team.map((p) => ({ ...p, attendance: 'invited' as const })));
    const m5 = meetings.create(
      { title: 'Board meeting Q2', meetingDate: day(8), startTime: '15:00', endTime: '17:00', location: 'Head office, board room',
        description: 'Quarterly board meeting.', notes: '', status: 'planned', templateId: null },
      aino,
    );
    meetings.setAgenda(m5.id, [
      { title: 'Opening of the meeting', presenter: '', durationMinutes: 5, notes: '' },
      { title: 'Financial report Q2', presenter: 'Aino Virtanen', durationMinutes: 30, notes: '' },
      { title: 'Investment proposal: new floor scrubber', presenter: 'Mikko Laine', durationMinutes: 20, notes: '' },
    ]);
    meetings.create(
      { title: 'Safety walk debrief', meetingDate: day(4), startTime: '14:00', endTime: '14:30', location: 'Kauppakeskus Pohjola',
        description: '', notes: '', status: 'planned', templateId: null },
      mikko,
    );

    // 5. An archived meeting.
    const m6 = meetings.create(
      { title: 'Kick-off: Office cleaning tender', meetingDate: day(-60), startTime: '10:00', endTime: '11:00', location: 'Teams',
        description: '', notes: 'Tender submitted.', status: 'held', templateId: null },
      aino,
    );
    meetings.setArchived(m6.id, true);
  });
}
