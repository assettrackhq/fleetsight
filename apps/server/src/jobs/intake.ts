// Gateway batches from the queue into the database and the engine.
import { limits } from '../config/limits.js';
import { drainQueue, INTAKE } from '../domain/ingest/index.js';
import type { Job } from '../ports/index.js';

export const intakeJob: Job = { name: INTAKE, every: limits.intake.every, run: drainQueue };
