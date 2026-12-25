// What the install runs on, handed in by whoever starts it: the server, the CLI or a test. Each port
// has one implementation here; a second (Redis, object storage, a worker process) replaces it
// without the code that calls it changing.
import type { Readable } from 'node:stream';
import type { Database } from '../db/client.js';

/**
 * Keyed values that expire. Everything a process would otherwise keep in a module-level map:
 * attempts at a password, signatures already taken, a second step being set up. Async because a
 * store shared by several processes is a network away.
 */
export interface State {
  get<T>(key: string): Promise<T | undefined>;
  /** Without `ttl` the value stays until it is deleted or the store is. */
  set<T>(key: string, value: T, ttl?: number): Promise<void>;
  /** Sets the value only when the key holds none; true when this call set it. */
  add<T>(key: string, value: T, ttl: number): Promise<boolean>;
  delete(key: string): Promise<void>;
  /**
   * One more in a fixed window that opens at the first count and closes `ttl` later: how many so
   * far, this one included, and when the window closes.
   */
  count(key: string, ttl: number): Promise<{ count: number; until: number }>;
}

export interface Job {
  name: string;
  /** Milliseconds between the starts of two runs. */
  every: number;
  /** `signal` aborts once the install is stopping: a job that loops checks it between steps. */
  run: (signal: AbortSignal) => Promise<unknown>;
}

/** Named work, one run at a time: on a timer or started on demand. */
export interface Jobs {
  add(job: Job): void;
  /**
   * Runs the job now. With a run already under way, one more starts when it ends, so the caller
   * always gets a run that began after it asked; callers asking meanwhile share that one.
   */
  run(name: string): Promise<void>;
  /**
   * Starts `work` under `name` unless that name is already running or queued to run. True when this
   * call started it. When it did not, `behind` runs once the run under way ends; callers asking
   * meanwhile share the first one queued. A failure goes to the error callback and `stop` waits for
   * either like for a job.
   */
  background(
    name: string,
    work: (signal: AbortSignal) => Promise<unknown>,
    behind?: (signal: AbortSignal) => Promise<unknown>,
  ): boolean;
  start(): void;
  /**
   * Ends the timers, tells the runs under way to stop and waits for them, at most `waitMost`
   * milliseconds, so whatever they hold can be closed after. Says whether they all ended.
   */
  stop(waitMost: number): Promise<boolean>;
}

/**
 * Files by key. A key comes from the gateway, which is not this process, so it is hostile input:
 * one that would land outside the store is refused, never clamped.
 */
export interface Media {
  /** Whether the key names a place inside the store at all. */
  holds(key: string): boolean;
  /** The file's length, or null when the key is refused or no file is there. */
  size(key: string): Promise<number | null>;
  read(key: string): Promise<Buffer | null>;
  /** Bytes `start` to `end` inclusive, or the whole file. The caller has asked `size` first. */
  open(key: string, range?: { start: number; end: number }): Readable;
  write(key: string, bytes: Uint8Array): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface Deps {
  database: Database;
  state: State;
  jobs: Jobs;
  media: Media;
  /**
   * The organisation work runs in when no caller named one: the single organisation of an install
   * that serves one. An install serving several leaves it out.
   */
  org?: string;
  /**
   * Drop what the gateway sends for a device no organisation has created, instead of filing it
   * under `org`: for an install whose `org` exists to run unnamed work, not to collect strangers.
   */
  dropUnclaimed?: boolean;
}

let installed: Deps | null = null;

/// One set per process: `db`, `state()` and the rest resolve through it on every call, so the code
/// that reads them names no implementation and a test can swap one port for its own.
export function install(deps: Deps): void {
  installed = deps;
}

export function deps(): Deps {
  if (!installed) throw new Error('nothing installed: call install(deps) before the first query');
  return installed;
}

export const state = (): State => deps().state;
export const jobs = (): Jobs => deps().jobs;
export const media = (): Media => deps().media;
