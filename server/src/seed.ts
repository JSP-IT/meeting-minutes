/**
 * Loads sample data into an empty database: three users, four templates and a set of meetings with
 * agendas, decisions and action items. Dates are relative to today, so the dashboard always shows
 * upcoming meetings and overdue actions. The English and Finnish versions are the same data in two
 * languages.
 *
 *   npm run seed                     # English, uses DATABASE_PATH (default ./data/meeting-minutes.db)
 *   npm run seed -- --lang fi        # Finnish sample data (or SEED_LANG=fi)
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

export type SeedLang = 'en' | 'fi';

/** The language of the sample data from `--lang en|fi`, else SEED_LANG, else English. */
export function seedLang(args: readonly string[], env?: string): SeedLang {
  const i = args.indexOf('--lang');
  const lang = i >= 0 ? args[i + 1] : env || 'en';
  if (lang !== 'en' && lang !== 'fi') throw new Error('--lang must be "en" or "fi"');
  return lang;
}

/** The sample accounts. `locale` is the interface language of the English sample data; with Finnish data all use Finnish. */
export const SAMPLE_USERS = [
  { email: 'admin@example.com', name: 'Aino Virtanen', password: 'admin-demo-2026', role: 'admin', locale: 'fi' },
  { email: 'editor@example.com', name: 'Mikko Laine', password: 'editor-demo-2026', role: 'editor', locale: 'en' },
  { email: 'viewer@example.com', name: 'Sara Nieminen', password: 'viewer-demo-2026', role: 'viewer', locale: 'en' },
] as const;

export async function seed(db: Db, now = new Date(), opts: { force?: boolean; lang?: SeedLang } = {}): Promise<void> {
  const lang = opts.lang ?? 'en';
  /** The English or the Finnish text. */
  const L = (en: string, fi: string) => (lang === 'fi' ? fi : en);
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
          .run(u.email, u.name, hashes[i]!, u.role, lang === 'fi' ? 'fi' : u.locale, ts, ts);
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

    const roomKuusi = L('Meeting room Kuusi / Teams', 'Neuvotteluhuone Kuusi / Teams');
    const boardRoom = L('Head office, board room', 'Pääkonttori, hallitushuone');
    const weeklyTitle = L('Weekly team meeting', 'Tiimin viikkopalaveri');
    const weeklyDescription = L('Weekly operational check-in.', 'Viikoittainen operatiivinen tilannekatsaus.');

    const weekly = templates.save({
      name: weeklyTitle,
      description: L('Short operational check-in for the service team.', 'Palvelutiimin lyhyt operatiivinen tilannekatsaus.'),
      defaultTitle: weeklyTitle,
      defaultLocation: roomKuusi,
      durationMinutes: 45,
      agenda: [
        { title: L('Opening and previous action items', 'Avaus ja edellisen kokouksen toimenpiteet'), durationMinutes: 5 },
        { title: L('Customer situation and open service requests', 'Asiakastilanne ja avoimet palvelupyynnöt'), durationMinutes: 15 },
        { title: L('Staffing and schedules for the coming week', 'Henkilöstö ja tulevan viikon vuorot'), durationMinutes: 10 },
        { title: L('Safety observations', 'Turvallisuushavainnot'), durationMinutes: 5 },
        { title: L('Any other business', 'Muut asiat'), durationMinutes: 10 },
      ],
    });
    templates.save({
      name: L('Board meeting', 'Hallituksen kokous'),
      description: L('Formal board meeting with quorum, minutes approval and decisions.',
        'Hallituksen virallinen kokous: päätösvaltaisuus, pöytäkirjan hyväksyminen ja päätökset.'),
      defaultTitle: L('Board meeting', 'Hallituksen kokous'),
      defaultLocation: boardRoom,
      durationMinutes: 120,
      agenda: [
        { title: L('Opening of the meeting', 'Kokouksen avaus'), durationMinutes: 5 },
        { title: L('Legality and quorum', 'Laillisuus ja päätösvaltaisuus'), durationMinutes: 5 },
        { title: L('Approval of the agenda', 'Esityslistan hyväksyminen'), durationMinutes: 5 },
        { title: L('Approval of previous minutes', 'Edellisen pöytäkirjan hyväksyminen'), durationMinutes: 5 },
        { title: L('Managing director’s review', 'Toimitusjohtajan katsaus'), durationMinutes: 30 },
        { title: L('Financial report', 'Taloudellinen katsaus'), durationMinutes: 30 },
        { title: L('Other matters', 'Muut asiat'), durationMinutes: 20 },
        { title: L('Closing of the meeting', 'Kokouksen päättäminen'), durationMinutes: 5 },
      ],
    });
    const steering = templates.save({
      name: L('Project steering group', 'Projektin ohjausryhmä'),
      description: L('Monthly status, risks and decisions for a customer project.',
        'Asiakasprojektin kuukausittainen tilanne, riskit ja päätökset.'),
      defaultTitle: L('Steering group', 'Ohjausryhmä'),
      defaultLocation: 'Teams',
      durationMinutes: 60,
      agenda: [
        { title: L('Project status and milestones', 'Projektin tilanne ja välitavoitteet'), durationMinutes: 15 },
        { title: L('Budget and resourcing', 'Budjetti ja resurssit'), durationMinutes: 15 },
        { title: L('Risks and issues', 'Riskit ja ongelmat'), durationMinutes: 15 },
        { title: L('Decisions needed', 'Tarvittavat päätökset'), durationMinutes: 15 },
      ],
    });
    const roomKoivu = L('Meeting room Koivu', 'Neuvotteluhuone Koivu');
    const managementTitle = L('Management team monthly meeting', 'Johtoryhmän kuukausipalaveri');
    const financialReview = L('Financial review', 'Talouskatsaus');
    const salesAndCustomers = L('Sales and customers', 'Myynti ja asiakkaat');
    const staffMatters = L('Staff matters', 'Henkilöstöasiat');
    templates.save({
      name: L('Monthly meeting', 'Kuukausipalaveri'),
      description: L('Monthly review by the management team.', 'Johtoryhmän kuukausittainen katsaus.'),
      defaultTitle: managementTitle,
      defaultLocation: roomKoivu,
      durationMinutes: 90,
      agenda: [
        { title: L('Action items from the previous meeting', 'Edellisen kokouksen toimenpiteet'), durationMinutes: 10 },
        { title: financialReview, durationMinutes: 20 },
        { title: salesAndCustomers, durationMinutes: 20 },
        { title: staffMatters, durationMinutes: 20 },
        { title: L('Any other business', 'Muut asiat'), durationMinutes: 10 },
      ],
    });

    const chair = L('Chair', 'Puheenjohtaja');
    const secretary = L('Secretary', 'Sihteeri');
    const team = [
      { name: 'Aino Virtanen', email: 'admin@example.com', role: chair, userId: aino },
      { name: 'Mikko Laine', email: 'editor@example.com', role: secretary, userId: mikko },
      { name: 'Sara Nieminen', email: 'viewer@example.com', role: L('Service manager', 'Palvelupäällikkö'), userId: sara },
      { name: 'Jussi Koskinen', email: '', role: L('Site supervisor', 'Kohde-esimies'), userId: null },
    ];

    // 1. Weekly meeting two weeks ago: held, actions done and one overdue.
    const m1 = meetings.create(
      { title: weeklyTitle, meetingDate: day(-14), startTime: '09:00', endTime: '09:45', location: roomKuusi,
        description: weeklyDescription, notes: '', status: 'held', templateId: weekly.id },
      aino,
    );
    const a1 = meetings.get(m1.id).agenda;
    meetings.setAgenda(m1.id, a1.map((a, i) => ({ id: a.id, title: a.title, presenter: i === 1 ? 'Sara Nieminen' : 'Aino Virtanen',
      durationMinutes: a.durationMinutes, notes: [
        L('All action items from the previous meeting were completed.', 'Kaikki edellisen kokouksen toimenpiteet on tehty.'),
        L('Two new service requests from Kauppakeskus Pohjola; one escalated cleaning complaint was resolved on Monday.',
          'Kaksi uutta palvelupyyntöä Kauppakeskus Pohjolasta; yksi eskaloitunut siivousreklamaatio ratkaistiin maanantaina.'),
        L('Summer vacation schedule draft reviewed. Two shifts in week 27 are still uncovered.',
          'Kesälomasuunnitelman luonnos käytiin läpi. Viikolla 27 kaksi vuoroa on vielä täyttämättä.'),
        L('A wet floor near the loading dock without a warning sign was reported.',
          'Lastauslaiturin lähellä havaittiin märkä lattia ilman varoituskylttiä.'),
        L('No other business.', 'Ei muita asioita.'),
      ][i] ?? '' })));
    meetings.setParticipants(m1.id, team.map((p) => ({ ...p, attendance: p.name === 'Jussi Koskinen' ? 'excused' : 'present' })));
    const agenda1 = meetings.get(m1.id).agenda;
    meetings.setDecisions(m1.id, [
      { text: L('Warning signs will be stored at every loading dock from now on.',
        'Jatkossa jokaisella lastauslaiturilla säilytetään varoituskylttejä.'), agendaItemId: agenda1[3]!.id },
      { text: L('Week 27 open shifts will be offered to part-time staff first.',
        'Viikon 27 avoimet vuorot tarjotaan ensin osa-aikaisille.'), agendaItemId: agenda1[2]!.id },
    ]);
    meetings.createAction(m1.id, { title: L('Order four additional wet-floor warning signs', 'Tilaa neljä lisävaroituskylttiä märästä lattiasta'),
      description: '', assigneeName: 'Mikko Laine', assigneeUserId: mikko, dueDate: day(-10), status: 'done', agendaItemId: agenda1[3]!.id });
    meetings.createAction(m1.id, { title: L('Publish the summer vacation schedule', 'Julkaise kesälomasuunnitelma'),
      description: L('Share the final schedule in the staff channel.', 'Jaa lopullinen suunnitelma henkilöstön kanavalla.'),
      assigneeName: 'Sara Nieminen', assigneeUserId: sara, dueDate: day(-3), status: 'in_progress', agendaItemId: agenda1[2]!.id });

    // 2. Steering group last week: held, decisions and open actions.
    const m2 = meetings.create(
      { title: L('Steering group: Kauppakeskus Pohjola cleaning contract', 'Ohjausryhmä: Kauppakeskus Pohjolan siivoussopimus'),
        meetingDate: day(-6), startTime: '13:00', endTime: '14:00', location: 'Teams',
        description: L('Monthly steering group for the shopping centre cleaning contract.', 'Kauppakeskuksen siivoussopimuksen kuukausittainen ohjausryhmä.'),
        notes: L('The customer representative thanked the team for the quick response to the escalation in week 18.',
          'Asiakkaan edustaja kiitti tiimiä nopeasta reagoinnista viikon 18 eskalaatioon.'),
        status: 'held', templateId: steering.id },
      aino,
    );
    const a2 = meetings.get(m2.id).agenda;
    meetings.setAgenda(m2.id, a2.map((a, i) => ({ id: a.id, title: a.title, presenter: 'Aino Virtanen', durationMinutes: a.durationMinutes,
      notes: [
        L('Floor maintenance milestone completed on schedule. Window cleaning is one week behind due to weather.',
          'Lattianhoidon välitavoite valmistui aikataulussa. Ikkunanpesu on viikon myöhässä sään vuoksi.'),
        L('Material costs are 4 % over budget. Labour is on budget.', 'Materiaalikulut ylittävät budjetin 4 %. Työkulut ovat budjetissa.'),
        L('Risk: the lift renovation in June limits access to the second floor.', 'Riski: kesäkuun hissiremontti rajoittaa pääsyä toiseen kerrokseen.'),
        L('Proposal to move window cleaning to night shifts during June.', 'Ehdotus siirtää ikkunanpesu kesäkuuksi yövuoroihin.'),
      ][i] ?? '' })));
    meetings.setParticipants(m2.id, [
      { name: 'Aino Virtanen', email: 'admin@example.com', role: chair, attendance: 'present', userId: aino },
      { name: 'Mikko Laine', email: 'editor@example.com', role: secretary, attendance: 'present', userId: mikko },
      { name: 'Helena Mäkinen', email: '', role: L('Customer representative', 'Asiakkaan edustaja'), attendance: 'present', userId: null },
    ]);
    const agenda2 = meetings.get(m2.id).agenda;
    meetings.setDecisions(m2.id, [
      { text: L('Window cleaning moves to night shifts for June. Additional cost is approved up to 1 200 € excluding VAT.',
        'Ikkunanpesu siirtyy kesäkuuksi yövuoroihin. Lisäkustannus hyväksytään enintään 1 200 euroon (alv 0 %).'), agendaItemId: agenda2[3]!.id },
      { text: L('Material purchases are consolidated to one supplier from next month.',
        'Materiaalihankinnat keskitetään ensi kuusta alkaen yhdelle toimittajalle.'), agendaItemId: agenda2[1]!.id },
    ]);
    meetings.createAction(m2.id, { title: L('Agree night-shift access with the shopping centre security', 'Sovi yövuorojen kulkuoikeuksista kauppakeskuksen vartioinnin kanssa'),
      description: '', assigneeName: 'Mikko Laine', assigneeUserId: mikko, dueDate: day(2), status: 'open', agendaItemId: agenda2[3]!.id });
    meetings.createAction(m2.id, { title: L('Request quotes from two material suppliers', 'Pyydä tarjoukset kahdelta materiaalitoimittajalta'),
      description: L('Compare unit prices and delivery terms.', 'Vertaa yksikköhintoja ja toimitusehtoja.'),
      assigneeName: 'Aino Virtanen', assigneeUserId: aino, dueDate: day(9), status: 'open', agendaItemId: agenda2[1]!.id });
    meetings.createAction(m2.id, { title: L('Update the project risk register', 'Päivitä projektin riskirekisteri'), description: '',
      assigneeName: 'Jussi Koskinen', assigneeUserId: null, dueDate: day(-1), status: 'open', agendaItemId: agenda2[2]!.id });

    // 3. Management team's monthly meeting a month ago.
    const m3 = meetings.create(
      { title: managementTitle, meetingDate: day(-28), startTime: '10:00', endTime: '11:30', location: roomKoivu,
        description: L('Monthly review: finances, sales and staff.', 'Kuukausikatsaus: talous, myynti ja henkilöstö.'), notes: '', status: 'held', templateId: null },
      aino,
    );
    meetings.setAgenda(m3.id, [
      { title: financialReview, presenter: 'Aino Virtanen', durationMinutes: 20,
        notes: L('Revenue is at last year’s level; the margin improved by two percentage points.',
          'Liikevaihto edellisvuoden tasolla, kate parani kaksi prosenttiyksikköä.') },
      { title: salesAndCustomers, presenter: 'Mikko Laine', durationMinutes: 20,
        notes: L('Two new requests for quotation for office cleaning.', 'Kaksi uutta tarjouspyyntöä toimistosiivouksesta.') },
      { title: staffMatters, presenter: 'Sara Nieminen', durationMinutes: 20,
        notes: L('The response rate of the well-being at work survey was 78 %.', 'Työhyvinvointikyselyn vastausprosentti 78 %.') },
    ]);
    meetings.setParticipants(m3.id, team.slice(0, 3).map((p) => ({ ...p, attendance: 'present' as const })));
    meetings.setDecisions(m3.id, [{ text: L('The results of the well-being at work survey will be reviewed team by team by the end of June.',
      'Työhyvinvointikyselyn tulokset käydään läpi tiimeittäin kesäkuun loppuun mennessä.'), agendaItemId: null }]);
    meetings.createAction(m3.id, { title: L('Office cleaning quote, Asiakas Oy', 'Tarjous toimistosiivouksesta, Asiakas Oy'), description: '',
      assigneeName: 'Mikko Laine', assigneeUserId: mikko, dueDate: day(-20), status: 'done', agendaItemId: null });
    meetings.createAction(m3.id, { title: L('Team reviews of the survey results', 'Kyselyn tulosten tiimikohtaiset läpikäynnit'), description: '',
      assigneeName: 'Sara Nieminen', assigneeUserId: sara, dueDate: day(20), status: 'in_progress', agendaItemId: null });

    // 4. Upcoming meetings.
    const m4 = meetings.create(
      { title: weeklyTitle, meetingDate: day(1), startTime: '09:00', endTime: '09:45', location: roomKuusi,
        description: weeklyDescription, notes: '', status: 'planned', templateId: weekly.id },
      aino,
    );
    meetings.setParticipants(m4.id, team.map((p) => ({ ...p, attendance: 'invited' as const })));
    const m5 = meetings.create(
      { title: L('Board meeting Q2', 'Hallituksen kokous Q2'), meetingDate: day(8), startTime: '15:00', endTime: '17:00', location: boardRoom,
        description: L('Quarterly board meeting.', 'Hallituksen neljännesvuosikokous.'), notes: '', status: 'planned', templateId: null },
      aino,
    );
    meetings.setAgenda(m5.id, [
      { title: L('Opening of the meeting', 'Kokouksen avaus'), presenter: '', durationMinutes: 5, notes: '' },
      { title: L('Financial report Q2', 'Taloudellinen katsaus Q2'), presenter: 'Aino Virtanen', durationMinutes: 30, notes: '' },
      { title: L('Investment proposal: new floor scrubber', 'Investointiesitys: uusi lattianpesukone'), presenter: 'Mikko Laine', durationMinutes: 20, notes: '' },
    ]);
    meetings.create(
      { title: L('Safety walk debrief', 'Turvallisuuskierroksen purku'), meetingDate: day(4), startTime: '14:00', endTime: '14:30',
        location: 'Kauppakeskus Pohjola', description: '', notes: '', status: 'planned', templateId: null },
      mikko,
    );

    // 5. An archived meeting.
    const m6 = meetings.create(
      { title: L('Kick-off: Office cleaning tender', 'Aloituspalaveri: toimistosiivouksen tarjouskilpailu'), meetingDate: day(-60),
        startTime: '10:00', endTime: '11:00', location: 'Teams', description: '', notes: L('Tender submitted.', 'Tarjous jätetty.'),
        status: 'held', templateId: null },
      aino,
    );
    meetings.setArchived(m6.id, true);
  });
}
