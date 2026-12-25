#!/usr/bin/env node
// The `routly` command: migrate, seed, backup, issue a key, and serve MCP over stdio.
// The same domain the console and the HTTP endpoint use, so a box with no browser is enough.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readApiKey } from '../access/apikey.js';
import { createFleetMcpServer } from '../mcp/server.js';
import { deps, install } from '../ports/index.js';
import { openDeps } from '../ports/open.js';
import {
  askRecompute,
  backupTo,
  clearTwoFactor,
  defaultBackupTarget,
  issueKey,
  parse,
  restoreOrganization,
  retryIntake,
  seedOwner,
  setPassword,
} from './commands.js';
import type { Flags } from './fields.js';
import { login, logout } from './login.js';
import { EXIT, forMachine, usage } from './output.js';
import { call, REMOTE_FLAGS, schema, tools } from './remote.js';

const HELP = `routly — one fleet, one box

  routly migrate                  bring the database up to date
  routly seed [--email] [--password] [--ident] [--vehicle]
                                      the owner an install needs, and a first vehicle
  routly password <email> [--password]
                                      a new password for someone; made up and shown once
                                      if not given, and their sessions end
  routly twostep clear <email>    take somebody's second step away when their
                                        authenticator is gone; their sessions end
  routly demo [--units N] [--days N] [--seed N]
                                      fill this install with a believable fleet and its
                                      history; the same seed builds the same stand twice
  routly backup [target]          a checked copy of the database
  routly key issue <name> --owner <email>
                                      a key for an agent, acting as that person with
                                      their role; the token is shown once
  routly mcp [--key fsk_…]        speak MCP on stdin and stdout
  routly org restore <id>        restore a soft-deleted organization with its users,
                                      keys and settings, and the fleet data retention has
                                      not deleted since: it keeps running meanwhile
  routly intake retry             put the gateway batches set aside back in the
                                      queue, once what failed them is fixed
  routly recompute <unit>         work a unit's trips out again from every fix kept,
                                      on the server's next sweep; by id, ident or name

A running install, over its MCP endpoint (ROUTLY_URL, ROUTLY_KEY):

  routly login [--url <install>]  print a code to approve in the console, then keep the
                                      key it hands back in ~/.config/routly (mode 0600);
                                      ROUTLY_KEY still wins over it
  routly logout [--url <install>] forget the stored key; revoking it is the console's
  routly tools                    the tools it serves, and which of them write
  routly schema <tool>            what a tool takes, as JSON Schema
  routly call <tool> [--field value …] [--input '{…}' | --input -]
                     [--dry-run] [--force]
                                      call a tool; --dry-run answers what a write would
                                      do and writes nothing; a destructive tool needs
                                      --force or a person typing its name

Output is JSON when stdout is not a terminal, when an agent runs it, or with --json.
Exit codes: 0 done, 1 refused by the server, 2 usage, 3 the server did not answer.

Environment: FS_DATABASE_URL or FS_DATABASE_DIR, FS_PUBLIC_HOST, ROUTLY_KEY, ROUTLY_URL.`;

/// Anything that is not the protocol goes to stderr: `routly mcp` owns stdout, and a single
/// stray line on it is a client that cannot parse the handshake.
const say = (line: string) => process.stderr.write(`${line}\n`);

function stop(line: string, exit: number = EXIT.refused): never {
  say(line);
  process.exit(exit);
}

function misuse(line: string): never {
  stop(line, EXIT.usage);
}

/**
 * MCP on a pipe, for a client that starts this process itself. The key is resolved the same way the
 * HTTP endpoint resolves a bearer, because a person at a terminal is still a caller: without one
 * every tool would answer `no_key`, which is a worse way to learn that a key is needed.
 */
async function speakMcp(given: string | true | undefined): Promise<void> {
  const token = typeof given === 'string' ? given : (process.env.ROUTLY_KEY ?? '');
  if (!token) stop('No key. Issue one with `routly key issue <name> --owner <email>`.');
  const found = await readApiKey(token);
  if (!found || !('key' in found)) stop('That key is not known here, or it was revoked.');
  /// The pipe speaks for one key, so the whole process runs as the key's organisation: a tool call
  /// arrives from stdin, outside any context this function could set.
  install({ ...deps(), org: found.org });

  const server = createFleetMcpServer(async () => {
    const now = await readApiKey(token);
    return now && 'key' in now
      ? { key: now.key }
      : { key: null, unresolved: now?.unresolved ?? null };
  });
  await server.connect(new StdioServerTransport());
  /// The transport watches stdin for data, not for its end: when the client goes away the pipe
  /// closes but an external Postgres pool keeps the event loop alive, so the process would linger.
  let leaving = false;
  const leave = () => {
    if (leaving) return;
    leaving = true;
    void deps()
      .database.close()
      .finally(() => process.exit(0));
  };
  process.stdin.once('end', leave);
  process.stdin.once('close', leave);
  server.server.onclose = leave;
  say(`routly mcp ready as ${found.key.name} (${found.key.role})`);
}

/// Opening the database ran the migrations; there is nothing else to do and saying so is the whole
/// point of the subcommand.
async function migrate(): Promise<void> {
  const { rawQuery } = await import('../db/client.js');
  const { rows } = await rawQuery(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'",
  );
  say(`${deps().database.where}  up to date, ${rows[0]?.n ?? 0} tables`);
}

async function seed(_words: string[], flags: Flags): Promise<void> {
  const made = await seedOwner({
    ...(typeof flags.email === 'string' ? { email: flags.email } : {}),
    ...(typeof flags.password === 'string' ? { password: flags.password } : {}),
    ...(typeof flags.ident === 'string' ? { ident: flags.ident } : {}),
    ...(typeof flags.vehicle === 'string' ? { vehicle: flags.vehicle } : {}),
  }).catch((refused: Error) => stop(refused.message));
  if (made.password === null) {
    say(`owner ${made.email} already exists, nothing to do`);
  } else {
    say(`owner     ${made.email}`);
    // A caller-supplied password is already in its own input; repeating it would retain it in a pipe or CI log.
    if (typeof flags.password !== 'string') say(`password  ${made.password}`);
    say('This is the only time it is shown.');
  }
  if (made.vehicle) say(`vehicle   ${made.vehicle} waiting for its camera`);
}

async function password(words: string[], flags: Flags): Promise<void> {
  const email = (words[0] ?? '').trim();
  if (!email) misuse('Whose? `routly password <email> [--password …]`');
  const done = await setPassword(
    email,
    typeof flags.password === 'string' ? flags.password : undefined,
  );
  if (!done.ok) stop(done.why);
  say(`${email.toLowerCase()}  password changed, signed out everywhere`);
  if (typeof flags.password !== 'string') {
    process.stdout.write(`${done.password}\n`);
    say('Shown once.');
  }
}

async function twostep(words: string[]): Promise<void> {
  const email = (words[1] ?? '').trim();
  if (words[0] !== 'clear' || !email) misuse('`routly twostep clear <email>`');
  const done = await clearTwoFactor(email);
  if (!done.ok) stop(done.why);
  say(`${email.toLowerCase()}  two-step off, signed out everywhere`);
}

/// A whole number above zero, or nothing when the flag was not given; anything else is a typo.
const positive = (name: string, given: string | true | undefined): number | undefined => {
  if (given === undefined) return undefined;
  const n = Number(given);
  if (typeof given === 'string' && Number.isInteger(n) && n > 0) return n;
  misuse(`--${name} takes a whole number above zero`);
};

/// A stand, not a fixture: everything goes in through the same intake a camera is read by, so what
/// the console shows here is what it would show on a real fleet.
async function demo(_words: string[], flags: Flags): Promise<void> {
  const { fillDemo } = await import('../demo/index.js');
  const units = positive('units', flags.units);
  const days = positive('days', flags.days);
  const seed = positive('seed', flags.seed);
  const filled = await fillDemo({
    ...(units === undefined ? {} : { units }),
    ...(days === undefined ? {} : { days }),
    ...(seed === undefined ? {} : { seed }),
    onDay: (day, of) => say(`day ${day}/${of}`),
  });
  say(
    `${filled.units} units, ${filled.days} days, ${filled.positions} reports, ` +
      `${filled.events} events, ${filled.media} clips, ${filled.trips} trips, ` +
      `${filled.parkings} parkings`,
  );
}

async function backup(words: string[]): Promise<void> {
  const made = await backupTo(words[0] ?? defaultBackupTarget());
  if ('error' in made) stop(made.error);
  say(`${made.target}  ${made.vehicles} vehicles, ${made.events} events, read back ok`);
}

async function key(words: string[], flags: Flags): Promise<void> {
  if (words[0] !== 'issue') misuse('Only `routly key issue <name> --owner <email>` for now.');
  const name = (words[1] ?? '').trim();
  if (!name) misuse('A key needs a name: the thing that will carry it.');
  if (typeof flags.owner !== 'string' || !flags.owner) {
    misuse('--owner must be the email of the person the key acts for.');
  }
  const made = await issueKey(name, flags.owner).catch((error: Error) => stop(error.message));
  say(`${name}  ${flags.owner}  ${made.prefix}…`);
  /// The token is the one thing a person came here to copy, so it goes to stdout on its own line
  /// and nothing else does: `routly key issue … | pbcopy` has to work.
  process.stdout.write(`${made.token}\n`);
  say('Shown once. Paste it into the client now.');
}

async function org(words: string[]): Promise<void> {
  const id = (words[1] ?? '').trim();
  if (words[0] !== 'restore' || !id || words.length !== 2)
    misuse('`routly org restore <organization-id>`');
  const done = await restoreOrganization(id);
  if (!done.ok) stop(done.why);
  say(`${done.name}  restored; its people and keys can sign in again`);
}

async function intake(words: string[]): Promise<void> {
  if (words[0] !== 'retry') misuse('Only `routly intake retry` for now.');
  const back = await retryIntake();
  say(`${back} batches back in the queue; the server's intake takes them on its next tick`);
}

async function recompute(words: string[]): Promise<void> {
  const word = (words[0] ?? '').trim();
  if (!word) misuse('Which unit? `routly recompute <id, ident or name>`');
  const asked = await askRecompute(word);
  if (!asked.ok) stop(asked.why);
  say(`${asked.name}  recompute asked; the server's next sweep starts it`);
}

function help(): void {
  say(HELP);
}

const COMMANDS: Record<string, (words: string[], flags: Flags) => void | Promise<void>> = {
  migrate,
  seed,
  password,
  twostep,
  demo,
  backup,
  key,
  org,
  intake,
  recompute,
  mcp: (_words, flags) => speakMcp(flags.key),
  '': help,
  help,
};

/// The flags each command takes; any other is refused rather than ignored, because a misspelt
/// flag that is quietly dropped runs a different command from the one that was typed.
const FLAGS: Record<string, readonly string[]> = {
  seed: ['email', 'password', 'ident', 'vehicle'],
  password: ['password'],
  demo: ['units', 'days', 'seed'],
  key: ['owner'],
  mcp: ['key'],
  ...REMOTE_FLAGS,
};

/// The commands that talk to a running install and never open a database of their own.
const REMOTE: Record<string, (words: string[], flags: Flags) => Promise<void>> = {
  tools,
  schema,
  call,
  login,
  logout,
};

/// A malformed --url or ROUTLY_URL throws from `new URL` wherever it is first read; it is the
/// caller's typo, not a crash.
const typo =
  (machine: boolean) =>
  (err: unknown): never => {
    const bad = err as { code?: string; input?: string };
    if (bad?.code !== 'ERR_INVALID_URL') throw err;
    return usage(machine, `not a URL: ${bad.input}`, 'e.g. https://fleet.example.com');
  };

const { command, words, flags } = parse(process.argv.slice(2));
const strayFlag = () => Object.keys(flags).find((name) => !(FLAGS[command] ?? []).includes(name));
if (Object.hasOwn(REMOTE, command)) {
  const machine = forMachine(flags.json === true);
  /// `call` takes the tool's own fields too, and checks them against the schema it fetches.
  const stray = command === 'call' ? undefined : strayFlag();
  if (stray) usage(machine, `${command} takes no --${stray}`, `\`routly help\` lists its flags.`);
  await REMOTE[command]?.(words, flags).catch(typo(machine));
  process.exit(EXIT.ok);
}
const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
if (!run) misuse(`No such command: ${command}\n\n${HELP}`);
const stray = strayFlag();
if (stray) misuse(`${command || 'help'} takes no --${stray}. \`routly help\` lists the flags.`);
const opened = run === help ? null : await openDeps();
if (opened) install(opened);
await Promise.resolve(run(words, flags)).catch(typo(forMachine(flags.json === true)));
/// PGlite's Postgres can leave a timer of its own armed (after `demo`, for one), which holds the
/// process open; every command but `mcp`, which goes on serving its pipe, is done once it returns.
if (opened && command !== 'mcp') await opened.database.close();
