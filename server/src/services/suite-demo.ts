// Demo data for JSP-IT Business Suite (/api/suite/demo): an example company's meetings, minutes and action items that an
// administrator adds from the suite and removes again without touching real data. Every row the demo adds is marked
// with demo = 1 (migration 003); removing the demo deletes exactly those rows.
import { NO_PASSWORD } from '../auth/password.ts';
import type { SessionUser } from '../auth/sessions.ts';
import { transaction, type Db } from '../db/database.ts';
import type { Lang } from '../export/labels.ts';
import { addDays, instantInZone, serverTimeZone, startOfDayInZone, wallClockInZone } from './dates.ts';

/** The tables that can hold demo rows. */
const DEMO_TABLES = [
  'users',
  'settings',
  'templates',
  'template_agenda_items',
  'meetings',
  'participants',
  'agenda_items',
  'decisions',
  'action_items',
] as const;

export interface DemoState {
  present: boolean;
  /** The number of demo rows stored, over all tables. */
  items: number;
}

export function demoState(db: Db): DemoState {
  let items = 0;
  for (const table of DEMO_TABLES) items += (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE demo = 1`).get() as { n: number }).n;
  return { present: items > 0, items };
}

/**
 * Deletes every demo row and nothing else. Real rows that refer to a demo row are kept and let go of it the way the
 * app does when the referred row is deleted:
 *
 * - a demo meeting goes with its agenda, participants, decisions and action items, as when a meeting is deleted;
 * - a real meeting made from a demo template keeps its own copy of the agenda and loses the link to the template, as
 *   when a template is deleted;
 * - a real participant entry or action item linked to a demo user keeps the name (and email) and loses the link to
 *   the user, as the database does for a deleted user (ON DELETE SET NULL);
 * - an organization name the demo filled in while it was empty is emptied again.
 */
export function removeDemo(db: Db): void {
  transaction(db, () => {
    db.exec('DELETE FROM meetings WHERE demo = 1');
    // The demo adds these only to its own meetings; any left over would be in real ones.
    for (const table of ['action_items', 'decisions', 'participants', 'agenda_items'] as const) {
      db.exec(`DELETE FROM ${table} WHERE demo = 1`);
    }
    db.exec('DELETE FROM templates WHERE demo = 1');
    db.exec('DELETE FROM template_agenda_items WHERE demo = 1');
    db.exec('DELETE FROM users WHERE demo = 1');
    db.exec('DELETE FROM settings WHERE demo = 1');
  });
}

/** Replaces any demo data with a fresh set, in one transaction. */
export function addDemo(db: Db, caller: SessionUser, lang: Lang, tz: string, now: Date): void {
  transaction(db, () => {
    removeDemo(db);
    insertDemo(db, caller, lang, tz, now);
  });
}

/** The item of Contract Reminder's agenda that the example customer meeting has as a topic. */
const MAINTENANCE_CONTRACT = { app: 'contract-reminder', appName: 'Contract Reminder', itemId: 'deadline:demo-maintenance:expiry' };

/** The example topics that take a link from the suite, by the suite's keys of the example records. */
const LINKED_TOPICS: Record<string, DemoSource> = { 'contract-maintenance': MAINTENANCE_CONTRACT };

/** The longest link that a topic keeps, as in the export document: a copy of an example meeting is a real one. */
const MAX_TOPIC_LINK = 500;

/**
 * Sets the links of the example topics to the example records of other apps, whose addresses only the suite knows. Only
 * rows of the example data change; keys that this app does not know are ignored. Removing the example data removes them.
 */
export function setDemoLinks(db: Db, links: Record<string, string>): void {
  const set = db.prepare('UPDATE agenda_items SET source_url = ? WHERE demo = 1 AND source_app = ? AND source_item_id = ?');
  transaction(db, () => {
    for (const [key, url] of Object.entries(links)) {
      const topic = Object.hasOwn(LINKED_TOPICS, key) ? LINKED_TOPICS[key] : undefined;
      if (topic && url.length <= MAX_TOPIC_LINK) set.run(url, topic.app, topic.itemId);
    }
  });
}

type PersonKey = 'me' | 'maija' | 'juha' | 'anna' | 'timo' | 'laura' | 'customer';
type Attendance = 'invited' | 'present' | 'absent' | 'excused';
type Status = 'planned' | 'held' | 'cancelled';
type ActionStatus = 'open' | 'in_progress' | 'done';

interface DemoAction {
  title: string;
  /** A person, or a free-text responsible party that is not a user. */
  who: PersonKey | { name: string };
  /** Due date, days from today; null for none. */
  due: number | null;
  status: ActionStatus;
  /** When a done item was completed: days from today (at 14:00), or minutes before now (today). */
  doneAt?: { day: number } | { minutesAgo: number };
  /** Index of the agenda item it belongs to. */
  agenda?: number;
  description?: string;
}

interface DemoMeeting {
  title: string;
  day: number;
  /** HH:MM in the demo's time zone; none for an all-day meeting. */
  start?: string;
  end?: string;
  location: string;
  description?: string;
  notes?: string;
  status: Status;
  archived?: boolean;
  /** Index of the template it was made from. */
  template?: number;
  createdBy?: PersonKey;
  people: [PersonKey, Attendance, string?][];
  /**
   * Title, presenter, minutes, notes and, for a topic added from another app's agenda, its source. Without it, a
   * meeting made from a template gets the template's agenda.
   */
  agenda?: [string, PersonKey | null, number | null, string, DemoSource?][];
  /** Notes for the template's agenda items, by position. */
  agendaNotes?: string[];
  /** Text and the index of the agenda item. */
  decisions?: [string, number | null][];
  actions?: DemoAction[];
}

/**
 * An item of another app's agenda that a demo topic was added from. It has no link at first: the demo cannot know the
 * other app's address, and the topic works without that app. The suite gives the link afterwards (setDemoLinks).
 */
interface DemoSource {
  app: string;
  appName: string;
  itemId: string;
}

interface DemoTemplate {
  name: string;
  description: string;
  defaultTitle: string;
  defaultLocation: string;
  durationMinutes: number;
  agenda: [string, number][];
}

/** The people of the demo company. Names and addresses are fictitious; `.invalid` can never be a real address. */
const PEOPLE: Record<Exclude<PersonKey, 'me' | 'customer'>, { name: string; email: string; role: 'editor' | 'viewer'; title: [string, string] }> = {
  maija: { name: 'Maija Virtanen', email: 'maija.virtanen@demo.invalid', role: 'editor', title: ['Talouspäällikkö', 'Finance manager'] },
  juha: { name: 'Juha Nieminen', email: 'juha.nieminen@demo.invalid', role: 'editor', title: ['Myyntipäällikkö', 'Sales manager'] },
  anna: { name: 'Anna Mäkinen', email: 'anna.makinen@demo.invalid', role: 'viewer', title: ['Asiakaspalvelupäällikkö', 'Customer service manager'] },
  timo: { name: 'Timo Korhonen', email: 'timo.korhonen@demo.invalid', role: 'viewer', title: ['Toimistopäällikkö', 'Office manager'] },
  laura: { name: 'Laura Hämäläinen', email: 'laura.hamalainen@demo.invalid', role: 'editor', title: ['HR-asiantuntija', 'HR specialist'] },
};

function content(lang: Lang): { organization: string; templates: DemoTemplate[]; meetings: DemoMeeting[]; customerContact: string } {
  const t = (fi: string, en: string) => (lang === 'fi' ? fi : en);
  const chair = t('Puheenjohtaja', 'Chair');
  const secretary = t('Sihteeri', 'Secretary');
  const customer = t('Asunto Oy Koivurinne', 'Koivurinne Housing Company');
  /** The Finnish genitive of the customer's name. */
  const customerOf = 'Asunto Oy Koivurinteen';
  const roomSaimaa = t('Neuvotteluhuone Saimaa', 'Meeting room Saimaa');
  const roomPaijanne = t('Neuvotteluhuone Päijänne', 'Meeting room Päijänne');

  const templates: DemoTemplate[] = [
    {
      name: t('Viikkopalaveri', 'Weekly team meeting'),
      description: t('Tiimin lyhyt viikoittainen tilannekatsaus.', 'Short weekly status check of the team.'),
      defaultTitle: t('Viikkopalaveri', 'Weekly team meeting'),
      defaultLocation: `${roomSaimaa} / Teams`,
      durationMinutes: 45,
      agenda: [
        [t('Edellisen palaverin toimenpiteet', 'Action items from the previous meeting'), 5],
        [t('Asiakkaat ja myynti', 'Customers and sales'), 15],
        [t('Projektit ja aikataulut', 'Projects and schedules'), 15],
        [t('Muut asiat', 'Any other business'), 10],
      ],
    },
    {
      name: t('Johtoryhmän kokous', 'Management team meeting'),
      description: t('Johtoryhmän kuukausikokous: talous, myynti ja henkilöstö.', 'Monthly management team meeting: finances, sales and staff.'),
      defaultTitle: t('Johtoryhmän kokous', 'Management team meeting'),
      defaultLocation: roomPaijanne,
      durationMinutes: 90,
      agenda: [
        [t('Kokouksen avaus ja asialistan hyväksyminen', 'Opening and approval of the agenda'), 5],
        [t('Edellisen kokouksen toimenpiteet', 'Action items from the previous meeting'), 10],
        [t('Talouskatsaus', 'Financial review'), 20],
        [t('Myynti ja asiakkaat', 'Sales and customers'), 20],
        [t('Henkilöstöasiat', 'Staff matters'), 20],
        [t('Muut asiat', 'Other matters'), 10],
      ],
    },
    {
      name: t('Asiakasprojektin ohjausryhmä', 'Customer project steering group'),
      description: t('Asiakasprojektin tilanne, riskit ja päätökset.', 'Status, risks and decisions of a customer project.'),
      defaultTitle: t('Ohjausryhmä', 'Steering group'),
      defaultLocation: 'Teams',
      durationMinutes: 60,
      agenda: [
        [t('Tilanne ja välitavoitteet', 'Status and milestones'), 15],
        [t('Budjetti', 'Budget'), 15],
        [t('Riskit', 'Risks'), 15],
        [t('Päätettävät asiat', 'Decisions needed'), 15],
      ],
    },
  ];
  const [weekly, management, steering] = [0, 1, 2];
  const weeklyTitle = templates[weekly]!.defaultTitle;
  const managementTitle = templates[management]!.defaultTitle;
  const steeringTitle = t(`Ohjausryhmä: ${customer}, kerhohuoneen remontti`, `Steering group: ${customer}, club room renovation`);
  const team: [PersonKey, Attendance][] = [
    ['me', 'present'],
    ['maija', 'present'],
    ['juha', 'present'],
    ['anna', 'present'],
    ['timo', 'present'],
  ];
  const invited = (keys: PersonKey[]): [PersonKey, Attendance][] => keys.map((k) => [k, 'invited']);
  const contact = t('Asiakkaan edustaja', 'Customer representative');
  const projectManager = t('Projektipäällikkö', 'Project manager');

  const meetings: DemoMeeting[] = [
    {
      title: t('Toimitilojen muutto: aloituspalaveri', 'Office move: kick-off meeting'),
      day: -90,
      start: '10:00',
      end: '11:00',
      location: roomPaijanne,
      description: t('Uusiin toimitiloihin muuton suunnittelu.', 'Planning the move to the new office.'),
      notes: t('Muutto toteutettiin suunnitellusti.', 'The move was carried out as planned.'),
      status: 'held',
      archived: true,
      people: [['me', 'present', chair], ['timo', 'present'], ['laura', 'present']],
      agenda: [[t('Aikataulu ja vastuut', 'Schedule and responsibilities'), 'me', 30, t('Muutto viikonloppuna, IT-laitteet siirretään perjantaina.', 'The move happens over a weekend; IT equipment is moved on Friday.')]],
      decisions: [[t('Muuttoon varataan kaksi työpäivää, ja muuttoliikkeistä pyydetään tarjoukset.', 'Two working days are set aside for the move, and moving companies are asked for quotes.'), 0]],
      actions: [{ title: t('Pyydä tarjoukset kolmelta muuttoliikkeeltä', 'Request quotes from three moving companies'), who: 'timo', due: -80, status: 'done', doneAt: { day: -82 }, agenda: 0 }],
    },
    {
      title: managementTitle,
      day: -42,
      start: '10:00',
      end: '11:30',
      location: roomPaijanne,
      status: 'held',
      template: management,
      people: [['me', 'present', chair], ['maija', 'present', secretary], ['juha', 'present'], ['laura', 'excused']],
      agendaNotes: [
        t('Asialista hyväksyttiin.', 'The agenda was approved.'),
        t('Kaikki edellisen kokouksen toimenpiteet on tehty.', 'All action items from the previous meeting are done.'),
        t('Liikevaihto on edellisvuoden tasolla, ja kate on parantunut.', 'Revenue is at last year’s level and the margin has improved.'),
        t('Kaksi uutta tarjouspyyntöä; yksi suuri asiakas neuvotteluvaiheessa.', 'Two new requests for quotation; one large customer in negotiation.'),
        t('Työhyvinvointikyselyyn vastasi 82 % henkilöstöstä.', '82 % of the staff answered the well-being survey.'),
        '',
      ],
      decisions: [
        [t('Ensi vuoden budjetin valmistelu aloitetaan heti.', 'Preparing next year’s budget starts right away.'), 2],
        [t('Työhyvinvointikyselyn tulokset käydään läpi tiimeittäin.', 'The well-being survey results are reviewed in each team.'), 4],
      ],
      actions: [
        { title: t('Laadi ensi vuoden budjettiehdotus', 'Draft next year’s budget proposal'), who: 'maija', due: -30, status: 'done', doneAt: { day: -31 }, agenda: 2 },
        { title: t('Päivitä myyntitavoitteet', 'Update the sales targets'), who: 'juha', due: -35, status: 'done', doneAt: { day: -36 }, agenda: 3 },
      ],
    },
    {
      title: weeklyTitle,
      day: -28,
      start: '09:00',
      end: '09:45',
      location: `${roomSaimaa} / Teams`,
      status: 'held',
      template: weekly,
      people: team,
      agendaNotes: [
        t('Edellisen viikon toimenpiteet on tehty.', 'Last week’s action items are done.'),
        t(`${customer} pyysi tarjousta kerhohuoneen remontista.`, `${customer} asked for a quotation for its club room renovation.`),
        t('Kaksi uutta työntekijää aloittaa ensi kuussa.', 'Two new employees start next month.'),
        t('Neuvotteluhuoneen projektori ei toimi.', 'The meeting room projector does not work.'),
      ],
      actions: [
        { title: t('Kilpailuta toimiston siivoussopimus', 'Put the office cleaning contract out to tender'), who: 'me', due: -21, status: 'done', doneAt: { day: -22 }, agenda: 3 },
        { title: t('Tilaa kannettavat kahdelle uudelle työntekijälle', 'Order laptops for the two new employees'), who: 'timo', due: -24, status: 'done', doneAt: { day: -25 }, agenda: 2 },
        { title: t('Korjaa neuvotteluhuoneen projektori', 'Fix the meeting room projector'), who: { name: t('Kiinteistöhuolto', 'Property maintenance') }, due: -20, status: 'done', doneAt: { day: -21 }, agenda: 3 },
      ],
    },
    {
      title: steeringTitle,
      day: -21,
      start: '13:00',
      end: '14:00',
      location: 'Teams',
      description: t(`${customerOf} kerhohuoneen remontin ohjausryhmä.`, `Steering group of the club room renovation of ${customer}.`),
      status: 'held',
      template: steering,
      createdBy: 'juha',
      people: [['me', 'present', chair], ['juha', 'present', projectManager], ['customer', 'present', contact]],
      agendaNotes: [
        t('Suunnitelma on valmis, ja tarjous on hallituksen käsittelyssä.', 'The plan is done and the board is considering the quotation.'),
        t('Tarjous mahtuu taloyhtiön budjettiin.', 'The quotation fits the housing company’s budget.'),
        t('Kerhohuoneen avainten luovutus viivästyy.', 'Handing over the keys to the club room is delayed.'),
        t('Aloitusta esitetään siirrettäväksi kahdella viikolla.', 'Proposal to move the start by two weeks.'),
      ],
      decisions: [
        [t('Aloituspäivä siirretään kahdella viikolla.', 'The start date is moved by two weeks.'), 3],
        [t('Lisätyöt laskutetaan erikseen hyväksytyn tarjouksen mukaan.', 'Extra work is invoiced separately according to the approved quotation.'), 1],
      ],
      actions: [
        { title: t('Lähetä päivitetty projektiaikataulu asiakkaalle', 'Send the updated project schedule to the customer'), who: 'me', due: -5, status: 'open', agenda: 3 },
        { title: t('Sovi kerhohuoneen avaimista', 'Agree on the keys to the club room'), who: 'juha', due: -3, status: 'open', agenda: 2 },
      ],
    },
    {
      title: weeklyTitle,
      day: -14,
      start: '09:00',
      end: '09:45',
      location: `${roomSaimaa} / Teams`,
      status: 'held',
      template: weekly,
      people: [...team.slice(0, 4), ['timo', 'absent']],
      agendaNotes: [
        t('Yksi toimenpide on kesken.', 'One action item is still in progress.'),
        t('Asiakastyytyväisyyskysely lähetetään kuun lopussa.', 'The customer satisfaction survey is sent at the end of the month.'),
        t('Kerhohuoneen remontin tarjous hyväksyttiin.', 'The quotation for the club room renovation was accepted.'),
        '',
      ],
      actions: [
        { title: t('Päivitä asiakastyytyväisyyskyselyn kysymykset', 'Update the questions of the customer satisfaction survey'), who: 'anna', due: -2, status: 'open', agenda: 1 },
        { title: t('Kokoa vuoden asiakaspalautteet', 'Collect this year’s customer feedback'), who: 'anna', due: 12, status: 'in_progress', agenda: 1 },
      ],
    },
    {
      title: t('Toimittajatapaaminen: toimistotarvikkeet', 'Supplier meeting: office supplies'),
      day: -10,
      start: '14:00',
      end: '15:00',
      location: 'Teams',
      description: t('Peruttu: toimittaja vaihtuu.', 'Cancelled: the supplier is changing.'),
      status: 'cancelled',
      people: invited(['me', 'timo']),
    },
    {
      title: weeklyTitle,
      day: -7,
      start: '09:00',
      end: '09:45',
      location: `${roomSaimaa} / Teams`,
      status: 'held',
      template: weekly,
      people: [...team, ['laura', 'present']],
      agendaNotes: [
        t('Asiakastyytyväisyyskysely on myöhässä.', 'The customer satisfaction survey is late.'),
        t('Asiakas reklamoi viivästyneestä toimituksesta.', 'A customer complained about a late delivery.'),
        t('Vuodenvaihteen inventaario valmistellaan.', 'The year-end inventory is being prepared.'),
        t('Kesälomatoiveet kerätään hyvissä ajoin.', 'Summer holiday wishes are collected in good time.'),
      ],
      decisions: [[t('Reklamaatioihin vastataan kahden arkipäivän kuluessa.', 'Complaints are answered within two working days.'), 1]],
      actions: [
        { title: t('Laadi vuodenvaihteen inventaariolista', 'Prepare the year-end inventory list'), who: 'me', due: 0, status: 'open', agenda: 2 },
        { title: t('Soita asiakkaalle reklamaatiosta', 'Call the customer back about the complaint'), who: 'me', due: 0, status: 'done', doneAt: { minutesAgo: 95 }, agenda: 1 },
        { title: t('Tarkista erääntyneet laskut', 'Check the overdue invoices'), who: 'maija', due: 1, status: 'in_progress', agenda: 1 },
        { title: t('Kerää kesälomatoiveet', 'Collect the summer holiday wishes'), who: 'laura', due: 20, status: 'open', agenda: 3 },
      ],
    },
    {
      title: managementTitle,
      day: -3,
      start: '10:00',
      end: '11:30',
      location: roomPaijanne,
      status: 'held',
      template: management,
      createdBy: 'maija',
      people: [['me', 'present', chair], ['maija', 'present', secretary], ['juha', 'present'], ['laura', 'present'], ['timo', 'present']],
      agendaNotes: [
        t('Asialista hyväksyttiin.', 'The agenda was approved.'),
        t('Kaksi toimenpidettä on myöhässä.', 'Two action items are late.'),
        t('Kassatilanne on hyvä; kassavirtaennuste tarvitaan alkuvuodelle.', 'The cash position is good; a cash flow forecast is needed for the start of the year.'),
        t(`${customerOf} jatkosopimuksesta neuvotellaan.`, `The contract renewal with ${customer} is being negotiated.`),
        t('Myyntitiimi tarvitsee assistentin.', 'The sales team needs an assistant.'),
        t('Strategiapäivän paikka ja ohjelma.', 'Venue and programme of the strategy day.'),
      ],
      decisions: [
        [t('Myyntiassistentin rekrytointi aloitetaan.', 'Recruiting a sales assistant starts.'), 4],
        [t('Koulutusbudjetti on 600 euroa henkilöä kohden.', 'The training budget is 600 euros per person.'), 4],
        [t('Strategiapäivä pidetään Tampereella.', 'The strategy day is held in Tampere.'), 5],
      ],
      actions: [
        { title: t('Hyväksy ensi vuoden koulutussuunnitelma', 'Approve next year’s training plan'), who: 'me', due: -1, status: 'in_progress', agenda: 4 },
        { title: t('Varaa tila strategiapäivälle', 'Book the venue for the strategy day'), who: 'me', due: 2, status: 'open', agenda: 5 },
        { title: t('Uusi yrityksen vakuutukset', 'Renew the company insurance policies'), who: 'me', due: 10, status: 'open', agenda: 2 },
        { title: t('Laadi kassavirtaennuste', 'Prepare the cash flow forecast'), who: 'maija', due: 3, status: 'open', agenda: 2 },
        { title: t('Päätä edellisen kuukauden kirjanpito', 'Close last month’s accounts'), who: 'maija', due: 0, status: 'done', doneAt: { minutesAgo: 40 }, agenda: 2 },
        { title: t('Käynnistä myyntiassistentin rekrytointi', 'Start recruiting a sales assistant'), who: 'laura', due: 10, status: 'open', agenda: 4 },
        { title: t('Vertaa pilvivarmuuskopiopalvelujen hintoja', 'Compare the prices of cloud backup services'), who: 'timo', due: 30, status: 'open', agenda: 5 },
      ],
    },
    {
      title: weeklyTitle,
      day: 0,
      start: '13:00',
      end: '13:45',
      location: `${roomSaimaa} / Teams`,
      status: 'planned',
      template: weekly,
      people: invited(['me', 'maija', 'juha', 'anna', 'timo', 'laura']),
    },
    {
      title: t(`Asiakastapaaminen: ${customer}, jatkosopimus`, `Customer meeting: ${customer}, contract renewal`),
      day: 2,
      start: '10:00',
      end: '11:00',
      location: 'Koivurinteentie 4, Espoo',
      status: 'planned',
      createdBy: 'juha',
      people: [['me', 'invited'], ['juha', 'invited'], ['customer', 'invited', contact]],
      agenda: [
        [t('Nykyisen sopimuksen tilanne', 'Status of the current contract'), 'juha', 15, ''],
        // A topic added from Contract Reminder's upcoming deadlines ("Add from other apps").
        [
          t('Sopimus päättyy: Kiinteistön huoltosopimus', 'Contract ends: Property maintenance agreement'),
          'juha',
          10,
          '',
          MAINTENANCE_CONTRACT,
        ],
        [t('Jatkosopimuksen sisältö ja hinnoittelu', 'Scope and pricing of the renewal'), 'me', 30, ''],
        [t('Seuraavat askeleet', 'Next steps'), null, 15, ''],
      ],
    },
    {
      title: t('Strategiapäivä', 'Strategy day'),
      day: 4,
      location: 'Tampere',
      description: t('Johtoryhmän strategiapäivä: ensi vuoden tavoitteet ja painopisteet.', 'Management team strategy day: goals and priorities for next year.'),
      status: 'planned',
      people: invited(['me', 'maija', 'juha', 'laura', 'timo']),
      agenda: [
        [t('Toimintaympäristö ja kilpailijat', 'Market and competitors'), 'juha', 60, ''],
        [t('Ensi vuoden tavoitteet', 'Goals for next year'), 'me', 90, ''],
        [t('Painopisteet ja vastuut', 'Priorities and owners'), 'me', 60, ''],
      ],
    },
    {
      title: weeklyTitle,
      day: 7,
      start: '09:00',
      end: '09:45',
      location: `${roomSaimaa} / Teams`,
      status: 'planned',
      template: weekly,
      people: invited(['me', 'maija', 'juha', 'anna', 'timo', 'laura']),
    },
    {
      title: steeringTitle,
      day: 14,
      start: '13:00',
      end: '14:00',
      location: 'Teams',
      status: 'planned',
      template: steering,
      createdBy: 'juha',
      people: [['me', 'invited', chair], ['juha', 'invited', projectManager], ['customer', 'invited', contact]],
    },
    {
      title: managementTitle,
      day: 21,
      start: '10:00',
      end: '11:30',
      location: roomPaijanne,
      status: 'planned',
      template: management,
      people: invited(['me', 'maija', 'juha', 'laura', 'timo']),
    },
    {
      title: t('Kehityskeskustelujen suunnittelu', 'Planning the performance reviews'),
      day: 35,
      start: '14:00',
      end: '15:00',
      location: roomSaimaa,
      status: 'planned',
      people: invited(['me', 'laura']),
    },
    {
      title: t('Ensi vuoden budjettipalaveri', 'Budget meeting for next year'),
      day: 60,
      start: '09:00',
      end: '11:00',
      location: roomPaijanne,
      status: 'planned',
      people: invited(['me', 'maija']),
    },
  ];
  return { organization: t('Esimerkki Oy', 'Example Ltd'), templates, meetings, customerContact: 'Anna Laine' };
}

function insertDemo(db: Db, caller: SessionUser, lang: Lang, tz: string, now: Date): void {
  const nowMs = now.getTime();
  const appTz = serverTimeZone();
  const today = wallClockInZone(nowMs, tz).date;
  const todayStart = startOfDayInZone(today, tz);
  /** A stored timestamp: never later than now. */
  const stamp = (ms: number) => new Date(Math.min(ms, nowMs)).toISOString();
  const at = (day: number, time: string) => instantInZone(addDays(today, day), time, tz);
  const c = content(lang);
  const createdTs = stamp(nowMs - 120 * 86_400_000);

  // Demo users: no single sign-on subject, no password, deactivated.
  const userIds = new Map<PersonKey, number | null>([['me', caller.id], ['customer', null]]);
  const insertUser = db.prepare(
    `INSERT INTO users (email, name, password_hash, role, locale, disabled, created_at, updated_at, demo)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, 1)`,
  );
  const emails = new Map<PersonKey, string>([['me', caller.email], ['customer', '']]);
  for (const [key, p] of Object.entries(PEOPLE) as [keyof typeof PEOPLE, (typeof PEOPLE)[keyof typeof PEOPLE]][]) {
    // A real user with the same address keeps it; the demo person then gets a numbered one.
    let email = p.email;
    for (let i = 2; db.prepare('SELECT 1 FROM users WHERE email = ?').get(email); i += 1) email = p.email.replace('@', `.${i}@`);
    const res = insertUser.run(email, p.name, NO_PASSWORD, p.role, lang, createdTs, createdTs);
    userIds.set(key, Number(res.lastInsertRowid));
    emails.set(key, email);
  }
  const nameOf = (key: PersonKey) => (key === 'me' ? caller.name : key === 'customer' ? c.customerContact : PEOPLE[key].name);
  const titleOf = (key: PersonKey) => (key === 'me' || key === 'customer' ? '' : PEOPLE[key].title[lang === 'fi' ? 0 : 1]);

  // An empty organization name gets the example company's, marked so that removing the demo empties it again.
  const org = db.prepare("SELECT value FROM settings WHERE key = 'organizationName'").get() as { value: string } | undefined;
  if (!org?.value) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value, demo) VALUES ('organizationName', ?, 1)").run(c.organization);
  }

  const insertTemplate = db.prepare(
    `INSERT INTO templates (name, description, default_title, default_location, duration_minutes, created_at, updated_at, demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
  );
  const insertTemplateItem = db.prepare(
    'INSERT INTO template_agenda_items (template_id, position, title, duration_minutes, demo) VALUES (?, ?, ?, ?, 1)',
  );
  const templateIds = c.templates.map((tpl) => {
    const id = Number(
      insertTemplate.run(tpl.name, tpl.description, tpl.defaultTitle, tpl.defaultLocation, tpl.durationMinutes, createdTs, createdTs).lastInsertRowid,
    );
    tpl.agenda.forEach(([title, minutes], i) => insertTemplateItem.run(id, i, title, minutes));
    return id;
  });

  const insertMeeting = db.prepare(
    `INSERT INTO meetings (title, meeting_date, start_time, end_time, location, description, notes, status, archived_at,
       template_id, created_by, created_at, updated_at, demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  );
  const insertParticipant = db.prepare(
    `INSERT INTO participants (meeting_id, position, name, email, role, attendance, user_id, demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
  );
  const insertAgenda = db.prepare(
    `INSERT INTO agenda_items (meeting_id, position, title, presenter, duration_minutes, notes, source_app, source_app_name,
       source_item_id, demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  );
  const insertDecision = db.prepare(
    'INSERT INTO decisions (meeting_id, agenda_item_id, position, text, created_at, demo) VALUES (?, ?, ?, ?, ?, 1)',
  );
  const insertAction = db.prepare(
    `INSERT INTO action_items (meeting_id, agenda_item_id, title, description, assignee_name, assignee_user_id, due_date,
       status, completed_at, created_at, updated_at, demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  );

  for (const m of c.meetings) {
    // Meeting times are wall-clock times in the server's time zone; the demo's times are in `tz`.
    let date = addDays(today, m.day);
    let start: string | null = null;
    let end: string | null = null;
    const begins = m.start ? at(m.day, m.start) : startOfDayInZone(date, tz);
    const ends = m.end ? at(m.day, m.end) : begins + 8 * 3_600_000;
    if (m.start) {
      ({ date, time: start } = wallClockInZone(begins, appTz));
      const e = m.end ? wallClockInZone(ends, appTz) : null;
      end = e && e.date === date && e.time > start ? e.time : null;
    }
    const created = stamp(Math.min(begins - 7 * 86_400_000, nowMs - 2 * 86_400_000));
    const updated = m.status === 'held' ? stamp(ends) : created;
    const template = m.template === undefined ? null : templateIds[m.template]!;
    const meetingId = Number(
      insertMeeting.run(
        m.title,
        date,
        start,
        end,
        m.location,
        m.description ?? '',
        m.notes ?? '',
        m.status,
        m.archived ? stamp(ends + 86_400_000) : null,
        template,
        userIds.get(m.createdBy ?? 'me') ?? null,
        created,
        updated,
      ).lastInsertRowid,
    );

    m.people.forEach(([key, attendance, role], i) =>
      insertParticipant.run(meetingId, i, nameOf(key), emails.get(key) ?? '', role ?? titleOf(key), attendance, userIds.get(key) ?? null),
    );

    type AgendaRow = [string, PersonKey | null, number | null, string, DemoSource?];
    const fromTemplate = m.template === undefined ? [] : c.templates[m.template]!.agenda;
    const agenda: AgendaRow[] = m.agenda ?? fromTemplate.map(([title, minutes], i): AgendaRow => [title, null, minutes, m.agendaNotes?.[i] ?? '']);
    const agendaIds = agenda.map(([title, presenter, minutes, notes, source], i) =>
      Number(
        insertAgenda.run(meetingId, i, title, presenter ? nameOf(presenter) : '', minutes, notes, source?.app ?? '', source?.appName ?? '', source?.itemId ?? '')
          .lastInsertRowid,
      ),
    );
    const agendaId = (i: number | null | undefined) => (i === null || i === undefined ? null : (agendaIds[i] ?? null));

    (m.decisions ?? []).forEach(([text, item], i) => insertDecision.run(meetingId, agendaId(item), i, text, stamp(ends)));

    for (const a of m.actions ?? []) {
      let completed: string | null = null;
      if (a.status === 'done' && a.doneAt) {
        // Done today: some minutes before now, but not before the day began.
        completed =
          'minutesAgo' in a.doneAt ? stamp(Math.max(todayStart, nowMs - a.doneAt.minutesAgo * 60_000)) : stamp(at(a.doneAt.day, '14:00'));
      }
      const createdAction = stamp(Math.min(ends, completed ? Date.parse(completed) : nowMs));
      const who = typeof a.who === 'string' ? { name: nameOf(a.who), userId: userIds.get(a.who) ?? null } : { name: a.who.name, userId: null };
      insertAction.run(
        meetingId,
        agendaId(a.agenda),
        a.title,
        a.description ?? '',
        who.name,
        who.userId,
        a.due === null ? null : addDays(today, a.due),
        a.status,
        completed,
        createdAction,
        completed ?? createdAction,
      );
    }
  }
}
