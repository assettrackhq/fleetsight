// How one try of an action ends short of done, and the per-target loop that lets the next try
// start from what this one got done.

export type Result = Record<string, unknown>;

/// A try that failed part way: `result` is what it got done, which the next try starts from.
export class Unfinished extends Error {
  constructor(
    message: string,
    readonly result: Result,
  ) {
    super(message);
  }
}

/// A try that can never succeed, so the action is recorded failed without waiting for more.
export class Hopeless extends Error {}

/// A try that must not be made, so the action is recorded skipped with the reason.
export class Skipped extends Error {}

/// Writes a result to the action's row before the action is over.
export type Keep = (result: Result) => Promise<void>;

/// Hands each target to `send` once: those an earlier try reached are in `done` and passed over.
export async function each(
  targets: string[],
  result: Result,
  send: (target: string) => Promise<boolean>,
  why: string,
): Promise<Result> {
  const done = new Set(Array.isArray(result.done) ? (result.done as string[]) : []);
  for (const target of targets) if (!done.has(target) && (await send(target))) done.add(target);
  const kept = { ...result, done: [...done] };
  if (targets.some((target) => !done.has(target))) throw new Unfinished(why, kept);
  return kept;
}
