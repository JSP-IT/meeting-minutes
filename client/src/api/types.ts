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
  user: User | null;
  organizationName?: string;
  /** Password sign-in is available; false with single sign-on only. Missing means true. */
  localLogin?: boolean;
  /** Single sign-on is on; providerName is the name for the sign-in button, or null for a generic text. */
  sso?: { providerName: string | null } | null;
  /** Address of the JSP-IT Business Suite dashboard, or null. */
  suiteUrl?: string | null;
  /** The signed-in user can change their own password. */
  canChangePassword?: boolean;
  /** Single sign-on only and nobody signed in: the sign-in page goes straight to single sign-on. */
  ssoAuto?: boolean;
  /** Single sign-on only and the person has just signed out: the sign-in page says so and waits for a click. */
  signedOut?: boolean;
  /** Action items can be sent as tasks to other JSP-IT Business Suite apps. */
  suiteTasks?: boolean;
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
}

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

/** An action item sent as a task to another JSP-IT Business Suite app. `url` is '' when there is no link. */
export interface SentTask {
  app: string;
  appName: string;
  url: string;
  sentAt: string;
  sentBy: string | null;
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
