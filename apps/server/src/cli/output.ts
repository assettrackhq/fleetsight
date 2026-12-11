// How the CLI talks back: data on stdout, everything else on stderr, JSON when a program is
// reading, and an exit code a script can branch on without parsing a word.

/// The exit codes, documented in docs/agents/cli.md. A refusal the server explained is not a usage
/// mistake, and neither is a server that could not be reached, so a script tells the three apart.
export const EXIT = { ok: 0, refused: 1, usage: 2, unreachable: 3 } as const;

/// Variables the common agent harnesses set in the shells they run. A name here is what the audit
/// row says the call came through; the value is never read beyond being set.
const HARNESSES: readonly [string, string][] = [
  ['CLAUDECODE', 'claude-code'],
  ['CODEX_THREAD_ID', 'codex'],
  ['CODEX_SANDBOX', 'codex'],
  ['CURSOR_AGENT', 'cursor'],
  ['GEMINI_CLI', 'gemini-cli'],
  ['OPENCODE', 'opencode'],
];

/// The agent driving this process, if one says so. `AI_AGENT` is the general form: its value is
/// the name.
export function agentOf(env: NodeJS.ProcessEnv = process.env): string | null {
  const named = env.AI_AGENT?.trim();
  if (named) return named;
  return HARNESSES.find(([variable]) => env[variable])?.[1] ?? null;
}

/// JSON for a program, prose for a person. A pipe, a harness or `--json` means a program.
export function forMachine(json: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  return json || !process.stdout.isTTY || agentOf(env) !== null;
}

export interface Refusal {
  error: string;
  code: string;
  hint: string;
}

/// A refusal goes to stderr in the shape the server refuses in, so an agent parses one shape
/// whether the CLI or the server said no.
export function refuse(machine: boolean, refusal: Refusal, exit: number): never {
  process.stderr.write(
    machine ? `${JSON.stringify(refusal)}\n` : `error: ${refusal.error}\nhint: ${refusal.hint}\n`,
  );
  process.exit(exit);
}

export const usage = (machine: boolean, error: string, hint: string): never =>
  refuse(machine, { error, code: 'usage', hint }, EXIT.usage);

/// The data, and only the data, on stdout: `fleetsight call … | jq` must work.
export function answer(machine: boolean, data: unknown): void {
  process.stdout.write(`${machine ? JSON.stringify(data) : JSON.stringify(data, null, 2)}\n`);
}

export const note = (line: string) => process.stderr.write(`${line}\n`);
