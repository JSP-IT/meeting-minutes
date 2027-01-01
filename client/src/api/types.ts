export type Role = 'admin' | 'editor' | 'viewer';
export type Locale = 'en' | 'fi';
export type MeetingStatus = 'planned' | 'held' | 'cancelled';
export type Attendance = 'invited' | 'present' | 'absent' | 'excused';
export type ActionStatus = 'open' | 'in_progress' | 'done';
export type ActionState = ActionStatus | 'overdue';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  locale: Locale;
}

export interface AuthStatus {
  setupRequired: boolean;
  /** The setup page also asks for the code from the server's log: there are accounts, but no administrator has a password. */
  setupCode?: boolean;
  /** Isolated mode: no outbound connections. Told to administrators only. */
  isolated?: boolean;
  user: User | null;
  organizationName?: string;
  /** Password sign-in is available; false with single sign-on only. Missing means true. */
  localLogin?: boolean;
  /** Single sign-on is on; providerName is the name for the sign-in button, or null for a generic text. */
  sso?: { providerName: string | null } | null;
  /** Address of the Business Suite dashboard, or null. */
  suiteUrl?: string | null;
  /** The signed-in user can change their own password. */
  canChangePassword?: boolean;
  /** Single sign-on only and nobody signed in: the sign-in page goes straight to single sign-on. */
  ssoAuto?: boolean;
  /** Single sign-on only and the person has just signed out: the sign-in page says so and waits for a click. */
  signedOut?: boolean;
  /** Action items can be sent as tasks to other Business Suite apps. */
  suiteTasks?: boolean;
  /** Meeting rooms can be booked from Office Booking. */
  suiteBooking?: boolean;
  /** The suite bar (notification bell and messages) may be shown: ask /api/suite-bar. */
  suiteBar?: boolean;
  /** Agenda topics can be added from the other Business Suite apps' upcoming items. */
  suiteAgenda?: boolean;
  /** A project from Project Management can be chosen for a meeting. */
  suiteProjects?: boolean;
  /** A customer from a customer directory can be chosen for a meeting. */
  suiteCustomers?: boolean;
}

/** An administrators' message of the Business Suite, shown as a banner. */
export interface SuiteBarMessage {
  id: number;
  severity: 'info' | 'warning';
  text: string;
  link: string | null;
}

/** The suite bar from /api/suite-bar: the person's unread notifications and the messages. */
export interface SuiteBarState {
  unread: number;
  unreadText: string;
  complete: boolean;
  panelUrl: string;
  messages: SuiteBarMessage[];
  /** The language the person has chosen in the suite; missing when there is none. */
  language?: Locale;
}

export interface MeetingSummary {
  id: number;
  title: string;
  meetingDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string;
  status: MeetingStatus;
  archivedAt: string | null;
  openActions: number;
  decisionCount: number;
  updatedAt: string;
}

export interface AgendaItem {
  id?: number;
  title: string;
  presenter: string;
  durationMinutes: number | null;
  notes: string;
  /** The item of another app the topic was added from; null or missing for a topic added by hand. */
  source?: AgendaSource | null;
}

/** An item of another Business Suite app's agenda. Text is plain text; `url` is '' without a link. */
export interface AgendaSource {
  app: string;
  appName: string;
  itemId: string;
  url: string;
}

/** An upcoming item of another app in the picker. Text from other apps is plain text. */
export interface UpcomingItem {
  id: string;
  date: string;
  time: string;
  allDay: boolean;
  title: string;
  detail: string;
  tone: 'neutral' | 'good' | 'warning' | 'danger';
  url: string | null;
  added: boolean;
}

/** The answer of GET /api/meetings/:id/agenda/suite-items: each configured app's upcoming items. */
export interface UpcomingItems {
  signIn: boolean;
  from: string;
  to: string;
  sources: { app: string | null; name: string; state: 'ok' | 'forbidden' | 'unsupported' | 'unavailable'; items: UpcomingItem[] }[];
}

export type AddTopicState = 'added' | 'already' | 'not_found' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable';

/** The answer of POST /api/meetings/:id/agenda/suite-items. */
export type AddTopicsResult =
  | { state: 'ok'; signIn: boolean; results: { app: string; id: string; state: AddTopicState }[]; meeting: MeetingDetail }
  | { state: 'sign_in' };

export interface Participant {
  id?: number;
  name: string;
  email: string;
  role: string;
  attendance: Attendance;
  userId: number | null;
}

export interface Decision {
  id?: number;
  text: string;
  agendaItemId: number | null;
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
  status: ActionStatus;
  state: ActionState;
  completedAt: string | null;
  /** Where the action item was sent as a task, one entry per app. */
  sentTasks?: SentTask[];
}

/** An action item sent as a task to another Business Suite app. `url` is '' when there is no link. */
export interface SentTask {
  app: string;
  appName: string;
  url: string;
  sentAt: string;
  sentBy: string | null;
  /** The task's status in the other app as it last told it; null when not known. Optional for older servers. */
  status?: 'open' | 'done' | 'cancelled' | null;
  doneAt?: string | null;
}

/** The answer of POST /api/suite-tasks/status. */
export interface TaskStatusRefresh {
  signIn: boolean;
  changed: number;
}

/** Where an action item can be sent as a task: each configured app's answer. Text from other apps is plain text. */
export interface TaskTargets {
  signIn: boolean;
  sources: {
    app: string | null;
    name: string;
    state: 'ok' | 'forbidden' | 'unsupported' | 'unavailable';
    targets: { id: string; title: string; detail: string }[];
  }[];
}

export type SendTaskState = 'ok' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable' | 'not_found' | 'unknown_app';

export interface SendTaskResult {
  state: SendTaskState;
  action?: ActionItem;
  appName?: string;
}

export interface MeetingDetail {
  id: number;
  title: string;
  meetingDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string;
  description: string;
  notes: string;
  status: MeetingStatus;
  archivedAt: string | null;
  templateId: number | null;
  updatedAt: string;
  agenda: (AgendaItem & { id: number })[];
  participants: (Participant & { id: number })[];
  decisions: (Decision & { id: number })[];
  actions: ActionItem[];
  /** The meeting room booked from Office Booking, or null. */
  roomBooking?: RoomBooking | null;
  /** The project and the customer that the meeting is about, from other apps, or null. */
  project?: SuiteReference | null;
  customer?: SuiteReference | null;
}

/** A record of another Business Suite app. Text from other apps is plain text; `url` is '' without a link. */
export interface SuiteReference {
  app: string;
  id: string;
  name: string;
  url: string;
}

/** The answer of GET /api/meetings/:id/project/options and /customer/options: what each app found. */
export interface ReferenceOptions {
  signIn: boolean;
  sources: {
    app: string | null;
    name: string;
    state: 'ok' | 'forbidden' | 'unsupported' | 'unavailable';
    items: { id: string; name: string; detail: string; businessId: string; url: string }[];
  }[];
}

export type SetReferenceState = 'not_found' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable';
export type SetReferenceResult = { state: 'ok'; meeting: MeetingDetail } | { state: SetReferenceState };

/** A meeting room booked from Office Booking. Text from Office Booking is plain text; `url` is '' without a link. */
export interface RoomBooking {
  resourceName: string;
  location: string;
  start: string;
  end: string;
  url: string;
  status: 'active' | 'cancelled';
  /** `update` or `cancel` when a change of the meeting has not reached Office Booking yet. */
  sync: 'ok' | 'update' | 'cancel';
  syncError: string;
  syncMessage: string;
  bookedAt: string;
  bookedBy: string | null;
  bookedByUserId: number | null;
}

export interface RoomOption {
  id: string;
  name: string;
  location: string;
  capacity: number | null;
  available: boolean;
  reason: string;
  message: string;
}

export type RoomAvailability =
  | { state: 'ok'; start: string; end: string; attendees: number | null; rooms: RoomOption[] }
  | { state: 'no_time' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable' | 'invalid'; message?: string };

export type RoomBookingState =
  | 'ok'
  | 'none'
  | 'no_time'
  | 'invalid'
  | 'sign_in'
  | 'forbidden'
  | 'unsupported'
  | 'unavailable'
  | 'not_bookable'
  | 'not_found'
  | 'already_booked'
  | 'not_owner';

export interface RoomBookingResult {
  state: RoomBookingState;
  reason?: string;
  message?: string;
  meeting?: MeetingDetail;
}

export interface Template {
  id: number;
  name: string;
  description: string;
  defaultTitle: string;
  defaultLocation: string;
  durationMinutes: number;
  agenda: { title: string; durationMinutes: number | null }[];
}

export interface Dashboard {
  today: string;
  upcoming: MeetingSummary[];
  stats: { open: number; inProgress: number; overdue: number; dueThisWeek: number; completedLast30Days: number; mine: number };
  overdue: ActionItem[];
  myActions: ActionItem[];
  recentDecisions: { id: number; text: string; meetingId: number; meetingTitle: string; meetingDate: string }[];
}

export interface DirectoryUser {
  id: number;
  name: string;
  email: string;
}

export interface ManagedUser extends User {
  disabled: boolean;
  createdAt: string;
}

/** A file of draft minutes as the server read it (docs/minutes-draft.md). Nothing has been saved. */
export interface DraftPreview {
  draft: {
    title: string;
    /** The day of the meeting, or null when the file does not tell it. */
    date: string | null;
    summary: string;
    participants: string[];
    topics: { title: string; notes: string }[];
    decisions: string[];
    actions: { title: string; assignee: string; dueOn: string | null }[];
  };
  /** The meeting that was made of the same draft earlier, or null. */
  imported: { id: number; title: string; meetingDate: string } | null;
}
