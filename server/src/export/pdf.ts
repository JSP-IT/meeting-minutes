import PDFDocument from 'pdfkit';
import type { MeetingDetail } from '../services/meetings.ts';
import { APP_NAMES } from '../services/suite-summary.ts';
import { formatDate, formatTimeRange, labels, type Lang } from './labels.ts';

const COLORS = {
  ink: '#1c2533',
  muted: '#5b6776',
  accent: '#1f4e79',
  rule: '#d5dbe3',
  band: '#eef2f7',
  overdue: '#b42318',
  done: '#1b7a43',
};

const MARGIN = 56;

/**
 * Renders professional meeting minutes as a PDF (A4). Uses the built-in Helvetica family, whose
 * WinAnsi encoding covers Finnish and other Western European characters. Characters outside it are
 * replaced so the document always renders.
 */
export function meetingToPdf(m: MeetingDetail, lang: Lang, organizationName: string, generatedAt: Date): Promise<Buffer> {
  const L = labels(lang);
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, bottom: MARGIN + 18, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: { Title: `${L.minutes}: ${safe(m.title)}`, Author: safe(organizationName) || APP_NAMES[lang], Creator: APP_NAMES[lang] },
    lang: lang === 'fi' ? 'fi-FI' : 'en-GB',
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - MARGIN * 2;

  // Header band
  if (organizationName) {
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted).text(safe(organizationName).toUpperCase(), { characterSpacing: 1 });
    doc.moveDown(0.3);
  }
  doc.font('Helvetica').fontSize(10).fillColor(COLORS.accent).text(L.minutes.toUpperCase(), { characterSpacing: 1.2 });
  doc.font('Helvetica-Bold').fontSize(20).fillColor(COLORS.ink).text(safe(m.title));
  doc.moveDown(0.6);

  // Facts table
  const facts: [string, string][] = [[L.date, formatDate(m.meetingDate, lang)]];
  const t = formatTimeRange(m.startTime, m.endTime);
  if (t) facts.push([L.time, t]);
  if (m.location) facts.push([L.location, safe(m.location)]);
  if (m.project) facts.push([L.project, safe(m.project.name)]);
  if (m.customer) facts.push([L.customer, safe(m.customer.name)]);
  facts.push([L.status, L.meetingStatus[m.status] + (m.archivedAt ? ` (${L.archived})` : '')]);
  const factsTop = doc.y;
  const rowH = 18;
  doc.rect(MARGIN, factsTop, width, facts.length * rowH + 10).fill(COLORS.band);
  facts.forEach(([k, v], i) => {
    const y = factsTop + 6 + i * rowH;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.muted).text(k, MARGIN + 10, y, { width: 110 });
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.ink).text(v, MARGIN + 125, y, { width: width - 135, height: rowH, ellipsis: true });
  });
  doc.x = MARGIN;
  doc.y = factsTop + facts.length * rowH + 22;

  const heading = (title: string) => {
    ensureSpace(doc, 60);
    doc.moveDown(0.4);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(COLORS.accent).text(title, MARGIN, doc.y, { width });
    const y = doc.y + 2;
    doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(0.7).strokeColor(COLORS.rule).stroke();
    doc.y = y + 6;
  };
  const para = (s: string, opts: { color?: string; size?: number; indent?: number } = {}) => {
    doc
      .font('Helvetica')
      .fontSize(opts.size ?? 10.5)
      .fillColor(opts.color ?? COLORS.ink)
      .text(safe(s), MARGIN + (opts.indent ?? 0), doc.y, { width: width - (opts.indent ?? 0), lineGap: 2 });
  };
  const none = () => para(L.none, { color: COLORS.muted });

  if (m.description) {
    heading(L.purpose);
    para(m.description);
  }

  heading(L.participants);
  if (m.participants.length === 0) none();
  for (const p of m.participants) {
    ensureSpace(doc, 16);
    const role = p.role ? `, ${safe(p.role)}` : '';
    doc.font('Helvetica').fontSize(10.5).fillColor(COLORS.ink).text(`•  ${safe(p.name)}${role}`, MARGIN, doc.y, { continued: true, width });
    doc.fillColor(COLORS.muted).text(`  (${L.attendance[p.attendance]})`);
  }

  heading(L.agenda);
  if (m.agenda.length === 0) none();
  m.agenda.forEach((a, i) => {
    ensureSpace(doc, 40);
    doc.moveDown(0.2);
    doc.font('Helvetica-Bold').fontSize(11).fillColor(COLORS.ink).text(`${i + 1}.  ${safe(a.title)}`, MARGIN, doc.y, { width });
    const meta = [a.presenter && `${L.presenter}: ${safe(a.presenter)}`, a.durationMinutes && `${a.durationMinutes} ${L.minutesShort}`]
      .filter(Boolean)
      .join('  ·  ');
    if (meta) para(meta, { color: COLORS.muted, size: 9.5, indent: 16 });
    if (a.notes) {
      doc.moveDown(0.15);
      para(a.notes, { indent: 16 });
    }
    for (const d of m.decisions.filter((x) => x.agendaItemId === a.id)) {
      doc.moveDown(0.2);
      ensureSpace(doc, 24);
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.accent).text(`${L.decision}: `, MARGIN + 16, y, { continued: true, width: width - 16 });
      doc.font('Helvetica').fillColor(COLORS.ink).text(safe(d.text));
      doc.moveTo(MARGIN + 10, y - 1).lineTo(MARGIN + 10, doc.y).lineWidth(2).strokeColor(COLORS.accent).stroke();
    }
  });

  if (m.notes) {
    heading(L.notes);
    para(m.notes);
  }

  heading(L.decisions);
  if (m.decisions.length === 0) none();
  m.decisions.forEach((d, i) => {
    ensureSpace(doc, 18);
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(COLORS.accent).text(`${i + 1}.`, MARGIN, doc.y, { width: 20, continued: false });
    doc.moveUp();
    para(d.text, { indent: 22 });
    doc.moveDown(0.2);
  });

  heading(L.actions);
  if (m.actions.length === 0) none();
  else actionsTable(doc, m, lang, width);

  // Footer on every page
  const range = doc.bufferedPageRange();
  const stamp = `${L.generated} ${formatDate(generatedAt.toISOString().slice(0, 10), lang)}`;
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - MARGIN + 4;
    doc.page.margins.bottom = 0;
    doc.moveTo(MARGIN, y - 6).lineTo(doc.page.width - MARGIN, y - 6).lineWidth(0.5).strokeColor(COLORS.rule).stroke();
    doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted);
    doc.text(`${safe(m.title)}  ·  ${formatDate(m.meetingDate, lang)}`, MARGIN, y, { width: width * 0.6, lineBreak: false, ellipsis: true });
    doc.text(`${stamp}  ·  ${L.page} ${i + 1} ${L.of} ${range.count}`, MARGIN + width * 0.4, y, { width: width * 0.6, align: 'right', lineBreak: false });
  }

  doc.end();
  return done;
}

function actionsTable(doc: PDFKit.PDFDocument, m: MeetingDetail, lang: Lang, width: number): void {
  const L = labels(lang);
  const cols = [
    { title: '#', w: 22 },
    { title: L.action, w: width - 22 - 120 - 72 - 76 },
    { title: L.responsible, w: 120 },
    { title: L.due, w: 72 },
    { title: L.state, w: 76 },
  ];
  const drawHeader = () => {
    const y = doc.y;
    doc.rect(MARGIN, y, width, 18).fill(COLORS.accent);
    let x = MARGIN;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#ffffff');
    for (const c of cols) {
      doc.text(c.title, x + 5, y + 5, { width: c.w - 10, lineBreak: false, ellipsis: true });
      x += c.w;
    }
    doc.y = y + 18;
  };
  drawHeader();
  m.actions.forEach((a, i) => {
    const values = [
      String(i + 1),
      safe(a.title),
      safe(a.assigneeName) || '–',
      a.dueDate ? formatDate(a.dueDate, lang) : '–',
      L.actionState[a.state],
    ];
    doc.font('Helvetica').fontSize(9.5);
    const h = Math.max(...values.map((v, ci) => doc.heightOfString(v, { width: cols[ci]!.w - 10 }))) + 10;
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    if (i % 2 === 1) doc.rect(MARGIN, y, width, h).fill(COLORS.band);
    let x = MARGIN;
    values.forEach((v, ci) => {
      const color = ci === 4 ? (a.state === 'overdue' ? COLORS.overdue : a.state === 'done' ? COLORS.done : COLORS.ink) : COLORS.ink;
      doc
        .font(ci === 4 && a.state === 'overdue' ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(9.5)
        .fillColor(color)
        .text(v, x + 5, y + 5, { width: cols[ci]!.w - 10 });
      x += cols[ci]!.w;
    });
    doc.moveTo(MARGIN, y + h).lineTo(MARGIN + width, y + h).lineWidth(0.5).strokeColor(COLORS.rule).stroke();
    doc.x = MARGIN;
    doc.y = y + h;
  });
}

function ensureSpace(doc: PDFKit.PDFDocument, needed: number): void {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

/**
 * Keeps characters that the standard PDF fonts can encode (WinAnsi), mapping common typographic
 * characters and replacing the rest with "?". Control characters are dropped.
 */
export function safe(text: string): string {
  const map: Record<string, string> = { '−': '-', '‐': '-', '‑': '-', ' ': ' ', ' ': ' ', ' ': ' ' };
  let out = '';
  for (const ch of text.normalize('NFC')) {
    const c = ch.codePointAt(0)!;
    if (map[ch]) out += map[ch];
    else if (c === 0x0a || c === 0x09) out += ch;
    else if (c < 0x20 || c === 0x7f) continue;
    else if (c <= 0xff || WINANSI_EXTRA.has(ch)) out += ch;
    else out += '?';
  }
  return out;
}

const WINANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.split(''));
