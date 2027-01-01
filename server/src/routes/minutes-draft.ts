import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { parse, requireRole } from '../http.ts';
import { createFromDraft, DRAFT_IMPORT_BODY_LIMIT, importedMeeting, MAX_DRAFT_BYTES, parseDraftFile } from '../services/minutes-draft.ts';
import { draftImportBody, draftPreviewBody } from '../validation.ts';

/** A meeting from a file of draft minutes: a preview that changes nothing, and the import of what the person left. */
export async function registerMinutesDraftRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.post('/api/minutes-draft/preview', { bodyLimit: MAX_DRAFT_BYTES + 1024 }, async (req) => {
    const user = requireRole(req, 'editor');
    const body = parse(draftPreviewBody, req.body);
    const { id, title, date, summary, participants, topics, decisions, actions } = parseDraftFile(body.file, body.lang ?? user.locale);
    return { draft: { title, date, summary, participants, topics, decisions, actions }, imported: importedMeeting(ctx.db, id) };
  });

  app.post('/api/minutes-draft/import', { bodyLimit: DRAFT_IMPORT_BODY_LIMIT }, async (req, reply) => {
    const user = requireRole(req, 'editor');
    const body = parse(draftImportBody, req.body);
    const file = parseDraftFile(body.file, body.lang ?? user.locale);
    return reply.status(201).send(createFromDraft(ctx, file.id, body.meeting, user.id));
  });
}
