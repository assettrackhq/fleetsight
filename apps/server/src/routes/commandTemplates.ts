// Saved commands for the console. The key guard in `may`/`signedIn` deliberately leaves this
// surface unavailable to API keys, and no corresponding MCP write tool is registered.
import {
  COMMAND_ACTION,
  type CommandTemplateRun,
  commandTemplatePatch,
  commandTemplateRunBody,
  newCommandTemplate,
  parseTemplateQuestion,
  templateQuery,
  templateResultsQuery,
} from '@routly/contract';
import { Hono } from 'hono';
import { can } from '../access/rbac.js';
import { limits } from '../config/limits.js';
import {
  listTemplates,
  readTemplate,
  removeTemplate,
  runTemplate,
  saveTemplate,
  TemplateConflictError,
  TemplateTargetLimitError,
  templateAnswer,
  templateResults,
  templateRun,
  updateTemplate,
} from '../domain/commands/index.js';
import { audited, bodyOf, may, pageOf, signedIn, type Vars } from './kit.js';

export const commandTemplates = new Hono<Vars>();

function domainInput(question: { command: string; protocol: string; properties?: unknown }) {
  const parsed = parseTemplateQuestion(question);
  if ('error' in parsed) return { error: parsed.error };
  return {
    data: {
      ...parsed.data,
      protocol: parsed.data.protocol,
    },
  };
}

commandTemplates.get('/templates/results/:id', signedIn, async (c) => {
  const row = await templateRun(c.req.param('id'));
  return row ? c.json<CommandTemplateRun>(row) : c.json({ error: 'no such submission' }, 404);
});

commandTemplates.get('/templates', signedIn, async (c) => {
  const query = templateQuery.safeParse(c.req.query());
  if (!query.success)
    return c.json({ error: query.error.issues[0]?.message ?? 'invalid query' }, 400);
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const result = await listTemplates(page, pageSize, query.data.q);
  return c.json({ ...result, templates: result.templates.map(templateAnswer) });
});

commandTemplates.get('/templates/results', signedIn, async (c) => {
  const query = templateResultsQuery.safeParse(c.req.query());
  if (!query.success) return c.json({ error: 'invalid query' }, 400);
  const selected = query.data.runId !== undefined;
  const page = pageOf(
    c,
    selected
      ? { size: limits.commandTemplateResults, most: limits.commandTemplateResults }
      : limits.pages.listing,
  );
  return c.json(
    await templateResults(query.data.templateId, page.page, page.pageSize, query.data.runId),
  );
});

commandTemplates.get('/templates/:id', signedIn, async (c) => {
  const row = await readTemplate(c.req.param('id'));
  return row ? c.json(templateAnswer(row)) : c.json({ error: 'no such template' }, 404);
});

commandTemplates.post('/templates', may('commands.template.write'), async (c) => {
  const body = newCommandTemplate.safeParse(await bodyOf<object>(c));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'invalid body' }, 400);
  const question = domainInput(body.data.question);
  if ('error' in question) return c.json({ error: question.error }, 400);
  const me = c.get('user')!;
  const row = await saveTemplate({ ...question.data, templateName: body.data.name }, me);
  await audited(c, 'commands.template.write', row.id, {
    template: 'created',
    name: row.name,
    revision: row.revision,
    profile: row.profile,
    command: row.command,
    protocol: row.protocol,
    properties: row.properties,
    compatible: true,
  });
  return c.json(templateAnswer(row), 201);
});

commandTemplates.patch('/templates/:id', may('commands.template.write'), async (c) => {
  const body = commandTemplatePatch.safeParse(await bodyOf<object>(c));
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'invalid body' }, 400);
  const question = body.data.question === undefined ? null : domainInput(body.data.question);
  if (question && 'error' in question) return c.json({ error: question.error }, 400);
  try {
    const row = await updateTemplate(
      c.req.param('id'),
      { templateName: body.data.name, ...question?.data },
      body.data.revision,
      c.get('user')!,
    );
    if (!row) return c.json({ error: 'no such template' }, 404);
    await audited(c, 'commands.template.write', row.id, {
      template: 'updated',
      name: row.name,
      previousRevision: body.data.revision,
      revision: row.revision,
      profile: row.profile,
      command: row.command,
      protocol: row.protocol,
      properties: row.properties,
      compatible: true,
    });
    return c.json(templateAnswer(row));
  } catch (error) {
    if (error instanceof TemplateConflictError) return c.json({ error: error.message }, 409);
    throw error;
  }
});

commandTemplates.delete('/templates/:id', may('commands.template.write'), async (c) => {
  const body = commandTemplatePatch.shape.revision.safeParse(
    (await bodyOf<{ revision?: unknown }>(c)).revision,
  );
  if (!body.success) return c.json({ error: 'a positive revision is required' }, 400);
  try {
    const row = await removeTemplate(c.req.param('id'), body.data, c.get('user')!);
    if (!row) return c.json({ error: 'no such template' }, 404);
    await audited(c, 'commands.template.write', row.id, {
      template: 'deleted',
      name: row.name,
      revision: row.revision,
    });
    return c.json(templateAnswer(row));
  } catch (error) {
    if (error instanceof TemplateConflictError) return c.json({ error: error.message }, 409);
    throw error;
  }
});

commandTemplates.post('/templates/:id/run', may('unit.control'), async (c) => {
  const parsed = commandTemplateRunBody.safeParse(await bodyOf<object>(c));
  if (!parsed.success)
    return c.json({ error: parsed.error.issues[0]?.message ?? 'invalid body' }, 400);
  const me = c.get('user')!;
  const template = await readTemplate(c.req.param('id'));
  if (!template) return c.json({ error: 'no such template' }, 404);
  const action = COMMAND_ACTION[template.command];
  if (!can(me.role, action)) return c.json({ error: `not allowed: ${action}` }, 403);
  try {
    const submitted = await runTemplate(template.id, parsed.data, parsed.data.revision, me);
    if (!submitted) return c.json({ error: 'no such unit or group' }, 404);
    const { run, audit } = submitted;
    await audited(c, 'commands.template.run', run.id, {
      templateId: template.id,
      templateName: template.name,
      revision: template.revision,
      command: template.command,
      protocol: template.protocol,
      properties: template.properties,
      profile: template.profile,
      target:
        parsed.data.kind === 'unit'
          ? { unitId: parsed.data.unitId }
          : { groupId: parsed.data.groupId },
      targets: audit.targets.map(
        ({ unitId, unitName, protocol, compatible, refusal, commandId, state }) => ({
          unitId,
          unitName,
          protocol,
          compatible,
          refusal,
          commandId,
          state,
        }),
      ),
      unitIds: run.unitIds,
    });
    return c.json(run, 201);
  } catch (error) {
    if (error instanceof TemplateTargetLimitError) return c.json({ error: error.message }, 413);
    if (error instanceof TemplateConflictError) return c.json({ error: error.message }, 409);
    throw error;
  }
});
