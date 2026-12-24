// The gateway's only endpoint: one signed batch in, queued for the engine.
import type { IngestBatch } from '@routly/contract';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { DeletedOrganization, queueBatch } from '../domain/ingest/index.js';
import { failed } from '../infra/log.js';
import { firstTime, forget, verify } from '../infra/signature.js';
import type { Vars } from './kit.js';

export const ingest = new Hono<Vars>();

const rows = z.array(z.looseObject({ ident: z.string() })).optional();

/**
 * What a batch has to be for the queue to take it: the frame every row is found and keyed by. A
 * wrong value inside a row is the domain's to drop, row by row, as it does a usage row it cannot
 * trust, because the gateway files a refused batch away and the good rows in it would go too.
 * The whole shape is `ingestBatch` in the contract.
 */
const batchFrame = z.looseObject({
  positions: rows,
  events: rows,
  media: rows,
  health: rows,
  usage: rows,
  log: rows,
  uploads: z.array(z.unknown()).optional(),
});

// The gateway is not a person and has no role: the HMAC over the bytes is the whole of its
// authorisation, so the raw body is read before anything parses it.
// The cap comes before the handler because the handler's first act is to hold the whole body in
// memory: nothing can be checked about a batch until its bytes are there to hash.
ingest.post(
  '/',
  bodyLimit({
    maxSize: limits.ingest.mostBytes,
    onError: (c) => c.json({ error: 'batch too large' }, 413),
  }),
  async (c) => {
    const raw = Buffer.from(await c.req.arrayBuffer());
    // A secretless install refuses batches; FS_INGEST_UNSIGNED=yes is a laptop saying out loud
    // that it wants them anyway, and is the only way past the check.
    const unsigned = env.unsignedIngest && !env.ingestSecret;
    const ok = unsigned
      ? { ok: true as const }
      : verify(
          env.ingestSecret,
          c.req.header('x-routly-timestamp'),
          c.req.header('x-routly-signature'),
          raw,
        );
    if (!ok.ok) return c.json({ error: ok.why }, 401);
    // One signature, one batch: the same signed bytes replayed inside the skew window are refused
    // rather than applied again on the strength of a signature that is still valid.
    const signature = c.req.header('x-routly-signature');
    if (!unsigned && signature && !(await firstTime(signature)))
      return c.json({ error: 'signature already used' }, 401);

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      return c.json({ error: 'not json' }, 400);
    }
    /// A 4xx is final for the gateway, which files the batch away instead of resending it: right
    /// for a shape no retry will change, and the queue is spared a batch that could never go in.
    const batch = batchFrame.safeParse(parsed);
    if (!batch.success) {
      const first = batch.error.issues[0];
      return c.json({ error: `not a batch: ${first?.path.join('.')} ${first?.message}` }, 400);
    }

    /// The answer waits for the row and not for the engine: a gateway that hears 2xx drops the
    /// batch from its own buffer, so the batch has to be kept by then, and nothing more.
    try {
      return c.json(await queueBatch(parsed as IngestBatch), 202);
    } catch (err) {
      if (err instanceof DeletedOrganization) return c.json({ error: err.message }, 403);
      failed('batch not stored', err);
      /// The gateway resends a batch it got a 5xx for, and may sign it within the same second:
      /// a signature kept for a batch that was never stored would refuse that resend for good.
      if (!unsigned && signature) await forget(signature);
      return c.json({ error: 'batch not stored, send it again' }, 503);
    }
  },
);
