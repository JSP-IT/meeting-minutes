export type Lang = 'en' | 'fi';

const en = {
  minutes: 'Meeting minutes',
  date: 'Date',
  time: 'Time',
  location: 'Location',
  project: 'Project',
  customer: 'Customer',
  status: 'Status',
  purpose: 'Purpose',
  participants: 'Participants',
  agenda: 'Agenda',
  notes: 'General notes',
  decisions: 'Decisions',
  decision: 'Decision',
  actions: 'Action items',
  action: 'Action',
  responsible: 'Responsible',
  due: 'Due',
  state: 'State',
  presenter: 'Presenter',
  minutesShort: 'min',
  none: 'None recorded.',
  generated: 'Generated',
  page: 'Page',
  of: 'of',
  archived: 'Archived',
  attendance: { invited: 'invited', present: 'present', absent: 'absent', excused: 'excused' },
  meetingStatus: { planned: 'Planned', held: 'Held', cancelled: 'Cancelled' },
  actionState: { open: 'Open', in_progress: 'In progress', done: 'Done', overdue: 'Overdue' },
} as const;

type Labels = { [K in keyof typeof en]: (typeof en)[K] extends string ? string : { [P in keyof (typeof en)[K]]: string } };

const fi: Labels = {
  minutes: 'Kokouspöytäkirja',
  date: 'Päivämäärä',
  time: 'Aika',
  location: 'Paikka',
  project: 'Projekti',
  customer: 'Asiakas',
  status: 'Tila',
  purpose: 'Tarkoitus',
  participants: 'Osallistujat',
  agenda: 'Esityslista',
  notes: 'Yleiset muistiinpanot',
  decisions: 'Päätökset',
  decision: 'Päätös',
  actions: 'Toimenpiteet',
  action: 'Toimenpide',
  responsible: 'Vastuuhenkilö',
  due: 'Määräpäivä',
  state: 'Tila',
  presenter: 'Esittelijä',
  minutesShort: 'min',
  none: 'Ei kirjauksia.',
  generated: 'Luotu',
  page: 'Sivu',
  of: '/',
  archived: 'Arkistoitu',
  attendance: { invited: 'kutsuttu', present: 'läsnä', absent: 'poissa', excused: 'estynyt' },
  meetingStatus: { planned: 'Suunniteltu', held: 'Pidetty', cancelled: 'Peruttu' },
  actionState: { open: 'Avoin', in_progress: 'Työn alla', done: 'Valmis', overdue: 'Myöhässä' },
};

export function labels(lang: Lang): Labels {
  return lang === 'fi' ? fi : en;
}

/** Formats YYYY-MM-DD for display: 2026-03-09 → "9.3.2026" (fi) or "9 Mar 2026" (en). */
export function formatDate(date: string, lang: Lang): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  if (lang === 'fi') return `${d}.${m}.${y}`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${months[m - 1]} ${y}`;
}

export function formatTimeRange(start: string | null, end: string | null): string {
  if (start && end) return `${start}–${end}`;
  return start ?? '';
}
