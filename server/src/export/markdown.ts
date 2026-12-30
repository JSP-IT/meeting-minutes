import type { MeetingDetail } from '../services/meetings.ts';
import { formatDate, formatTimeRange, labels, type Lang } from './labels.ts';

/**
 * Escapes text so it renders literally in Markdown. Characters that could start formatting,
 * links or raw HTML are backslash-escaped; line breaks are kept.
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/([\\`*_{}[\]()<>#+!|~])/g, '\\$1')
    .replace(/^(\s*)-/gm, '$1\\-')
    .replace(/^(\s*\d+)\./gm, '$1\\.');
}

/** Escapes text for a single Markdown table cell (no line breaks). */
const cell = (text: string) => escapeMarkdown(text).replace(/\n+/g, ' ') || '–';

/** Multi-line text, indented to stay inside a list item. */
const block = (text: string, indent = '') => escapeMarkdown(text).split('\n').map((l) => (l ? indent + l : '')).join('\n');

export function meetingToMarkdown(m: MeetingDetail, lang: Lang, organizationName: string): string {
  const L = labels(lang);
  const out: string[] = [];
  out.push(`# ${L.minutes}: ${escapeMarkdown(m.title)}`, '');
  if (organizationName) out.push(`*${escapeMarkdown(organizationName)}*`, '');

  out.push(`| | |`, `|---|---|`);
  out.push(`| **${L.date}** | ${formatDate(m.meetingDate, lang)} |`);
  const time = formatTimeRange(m.startTime, m.endTime);
  if (time) out.push(`| **${L.time}** | ${time} |`);
  if (m.location) out.push(`| **${L.location}** | ${cell(m.location)} |`);
  if (m.project) out.push(`| **${L.project}** | ${cell(m.project.name)} |`);
  if (m.customer) out.push(`| **${L.customer}** | ${cell(m.customer.name)} |`);
  out.push(`| **${L.status}** | ${L.meetingStatus[m.status]}${m.archivedAt ? ` (${L.archived})` : ''} |`, '');

  if (m.description) out.push(`## ${L.purpose}`, '', block(m.description), '');

  out.push(`## ${L.participants}`, '');
  if (m.participants.length === 0) out.push(L.none, '');
  else {
    for (const p of m.participants) {
      const role = p.role ? `, ${escapeMarkdown(p.role)}` : '';
      out.push(`- ${escapeMarkdown(p.name)}${role} (${L.attendance[p.attendance]})`);
    }
    out.push('');
  }

  out.push(`## ${L.agenda}`, '');
  if (m.agenda.length === 0) out.push(L.none, '');
  m.agenda.forEach((a, i) => {
    const meta = [a.presenter && `${L.presenter}: ${escapeMarkdown(a.presenter)}`, a.durationMinutes && `${a.durationMinutes} ${L.minutesShort}`]
      .filter(Boolean)
      .join(', ');
    out.push(`### ${i + 1}. ${escapeMarkdown(a.title)}`, '');
    if (meta) out.push(`*${meta}*`, '');
    if (a.notes) out.push(block(a.notes), '');
    const decisions = m.decisions.filter((d) => d.agendaItemId === a.id);
    for (const d of decisions) out.push(`> **${L.decision}:** ${escapeMarkdown(d.text).replace(/\n/g, ' ')}`, '');
  });

  if (m.notes) out.push(`## ${L.notes}`, '', block(m.notes), '');

  out.push(`## ${L.decisions}`, '');
  if (m.decisions.length === 0) out.push(L.none, '');
  else {
    m.decisions.forEach((d, i) => {
      const lines = escapeMarkdown(d.text).split('\n');
      out.push(`${i + 1}. ${lines[0]}`, ...lines.slice(1).map((l) => (l ? `   ${l}` : '')));
    });
    out.push('');
  }

  out.push(`## ${L.actions}`, '');
  if (m.actions.length === 0) out.push(L.none, '');
  else {
    out.push(`| # | ${L.action} | ${L.responsible} | ${L.due} | ${L.state} |`, '|---|---|---|---|---|');
    m.actions.forEach((a, i) => {
      out.push(
        `| ${i + 1} | ${cell(a.title)} | ${cell(a.assigneeName)} | ${a.dueDate ? formatDate(a.dueDate, lang) : '–'} | ${L.actionState[a.state]} |`,
      );
    });
    out.push('');
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

/** A safe ASCII download file name for a meeting export. */
export function exportFileName(m: Pick<MeetingDetail, 'title' | 'meetingDate'>, ext: 'md' | 'pdf'): string {
  const slug = m.title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${m.meetingDate}-${slug || 'meeting'}.${ext}`;
}
