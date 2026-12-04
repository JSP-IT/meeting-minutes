import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../http.ts';
import { parse, requireRole, requireUser } from '../http.ts';
import { exportFileName, meetingToMarkdown } from '../export/markdown.ts';
import { meetingToPdf } from '../export/pdf.ts';
import {
  actionBody,
  actionPatchBody,
  actionsQuery,
  agendaBody,
  createMeetingBody,
  decisionsBody,
  exportQuery,
  idParams,
  isoDate,
  meetingBody,
  meetingsQuery,
  participantsBody,
  templateBody,
} from '../validation.ts';
import { getSettings } from './admin.ts';

const duplicateBody = z.object({ meetingDate: isoDate.optional() }).default({});

export async function registerMeetingRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { meetings, templates } = ctx;

  // ---- Dashboard ----
  app.get('/api/dashboard', async (req) => {
    const user = requireUser(req);
    return {
      today: ctx.today(),
      upcoming: meetings.upcoming(14, 8),
      stats: meetings.actionStats(user.id),
      overdue: meetings.listActions({ status: 'overdue', assignee: 'any', q: '' }, user.id).slice(0, 10),
      myActions: meetings.listActions({ status: 'pending', assignee: 'me', q: '' }, user.id).slice(0, 10),
      recentDecisions: meetings.recentDecisions(6),
    };
  });

  // ---- Meetings ----
  app.get('/api/meetings', async (req) => {
    requireUser(req);
    return meetings.list(parse(meetingsQuery, req.query));
  });

  app.post('/api/meetings', async (req, reply) => {
    const user = requireRole(req, 'editor');
    const body = parse(createMeetingBody, req.body);
    return reply.status(201).send(meetings.create(body, user.id));
  });

  app.get('/api/meetings/:id', async (req) => {
    requireUser(req);
    return meetings.get(parse(idParams, req.params).id);
  });

  app.put('/api/meetings/:id', async (req) => {
    requireRole(req, 'editor');
    return meetings.update(parse(idParams, req.params).id, parse(meetingBody, req.body));
  });

  app.delete('/api/meetings/:id', async (req, reply) => {
    requireRole(req, 'admin');
    meetings.delete(parse(idParams, req.params).id);
    return reply.status(204).send();
  });

  app.post('/api/meetings/:id/duplicate', async (req, reply) => {
    const user = requireRole(req, 'editor');
    const { meetingDate } = parse(duplicateBody, req.body ?? {});
    return reply.status(201).send(meetings.duplicate(parse(idParams, req.params).id, user.id, meetingDate));
  });

  app.post('/api/meetings/:id/archive', async (req) => {
    requireRole(req, 'editor');
    return meetings.setArchived(parse(idParams, req.params).id, true);
  });

  app.post('/api/meetings/:id/unarchive', async (req) => {
    requireRole(req, 'editor');
    return meetings.setArchived(parse(idParams, req.params).id, false);
  });

  app.put('/api/meetings/:id/agenda', async (req) => {
    requireRole(req, 'editor');
    return meetings.setAgenda(parse(idParams, req.params).id, parse(agendaBody, req.body).items);
  });

  app.put('/api/meetings/:id/participants', async (req) => {
    requireRole(req, 'editor');
    return meetings.setParticipants(parse(idParams, req.params).id, parse(participantsBody, req.body).items);
  });

  app.put('/api/meetings/:id/decisions', async (req) => {
    requireRole(req, 'editor');
    return meetings.setDecisions(parse(idParams, req.params).id, parse(decisionsBody, req.body).items);
  });

  app.post('/api/meetings/:id/actions', async (req, reply) => {
    requireRole(req, 'editor');
    return reply.status(201).send(meetings.createAction(parse(idParams, req.params).id, parse(actionBody, req.body)));
  });

  // ---- Exports ----
  app.get('/api/meetings/:id/export.md', async (req, reply) => {
    const user = requireUser(req);
    const m = meetings.get(parse(idParams, req.params).id);
    const lang = parse(exportQuery, req.query).lang ?? user.locale;
    const md = meetingToMarkdown(m, lang, getSettings(ctx).organizationName);
    return reply
      .type('text/markdown; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${exportFileName(m, 'md')}"`)
      .send(md);
  });

  app.get('/api/meetings/:id/export.pdf', async (req, reply) => {
    const user = requireUser(req);
    const m = meetings.get(parse(idParams, req.params).id);
    const lang = parse(exportQuery, req.query).lang ?? user.locale;
    const pdf = await meetingToPdf(m, lang, getSettings(ctx).organizationName, ctx.now());
    return reply
      .type('application/pdf')
      .header('Content-Disposition', `attachment; filename="${exportFileName(m, 'pdf')}"`)
      .send(pdf);
  });

  // ---- Action items ----
  app.get('/api/actions', async (req) => {
    const user = requireUser(req);
    return meetings.listActions(parse(actionsQuery, req.query), user.id);
  });

  app.patch('/api/actions/:id', async (req) => {
    requireRole(req, 'editor');
    return meetings.updateAction(parse(idParams, req.params).id, parse(actionPatchBody, req.body));
  });

  app.delete('/api/actions/:id', async (req, reply) => {
    requireRole(req, 'editor');
    meetings.deleteAction(parse(idParams, req.params).id);
    return reply.status(204).send();
  });

  // ---- Templates ----
  app.get('/api/templates', async (req) => {
    requireUser(req);
    return templates.list();
  });

  app.get('/api/templates/:id', async (req) => {
    requireUser(req);
    return templates.get(parse(idParams, req.params).id);
  });

  app.post('/api/templates', async (req, reply) => {
    requireRole(req, 'editor');
    return reply.status(201).send(templates.save(parse(templateBody, req.body)));
  });

  app.put('/api/templates/:id', async (req) => {
    requireRole(req, 'editor');
    return templates.save(parse(templateBody, req.body), parse(idParams, req.params).id);
  });

  app.delete('/api/templates/:id', async (req, reply) => {
    requireRole(req, 'editor');
    templates.delete(parse(idParams, req.params).id);
    return reply.status(204).send();
  });
}
