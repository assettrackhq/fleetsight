// `fleetsight tools`, `schema` and `call`: the MCP tools of a running install, from a shell. It
// speaks to /v1/mcp like any client, so it needs no database and holds no tool of its own.
import { createInterface } from 'node:readline/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { limits } from '../config/limits.js';
import { buildArgs, type Flags, type InputSchema } from './fields.js';
import { installUrl, keyFor } from './login.js';
import { agentOf, answer, EXIT, forMachine, note, refuse, usage } from './output.js';

/// The install named with or without the endpoint's path on the end.
export function endpointOf(base = installUrl()): URL {
  const url = new URL(base);
  if (!url.pathname.replace(/\/+$/, '').endsWith('/v1/mcp')) {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/v1/mcp`;
  }
  return url;
}

/**
 * Asked again on a failure to reach the server, and only for what cannot change anything: the
 * handshake and a read. A write that timed out may have landed, so it is never sent twice; an
 * `idempotencyKey` is how an agent retries one safely, and that retry is the agent's decision.
 */
async function again<T>(safe: boolean, work: () => Promise<T>): Promise<T> {
  for (let tried = 0; ; tried += 1) {
    try {
      return await work();
    } catch (err) {
      if (!safe || tried >= limits.cli.retries || !unreachable(err)) throw err;
      await wait(limits.cli.backoff * 2 ** tried);
    }
  }
}

/// A failure to reach the server, rather than one the server answered with.
const unreachable = (err: unknown) =>
  err instanceof TypeError ||
  /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|50[234]/.test(String(err));

async function connect(machine: boolean): Promise<Client> {
  const endpoint = endpointOf();
  const agent = agentOf();
  const key = keyFor(installUrl());
  const headers: Record<string, string> = {
    /// What the audit row names the call as having come through.
    'x-fleetsight-client': agent ? `fleetsight-cli (${agent})` : 'fleetsight-cli',
    ...(key ? { authorization: `Bearer ${key}` } : {}),
  };
  try {
    return await again(true, async () => {
      const client = new Client({ name: 'fleetsight-cli', version: '0.2.2' });
      await client.connect(
        new StreamableHTTPClientTransport(endpoint, { requestInit: { headers } }),
      );
      return client;
    });
  } catch (err) {
    return refuse(
      machine,
      {
        error: `could not reach ${endpoint.href}: ${err instanceof Error ? err.message : String(err)}`,
        code: 'unreachable',
        hint: 'Set FLEETSIGHT_URL to the install, e.g. https://fleet.example.com, or run `fleetsight login --url …`, and check it answers.',
      },
      EXIT.unreachable,
    );
  }
}

async function toolsOf(client: Client, machine: boolean): Promise<Tool[]> {
  const all: Tool[] = [];
  let cursor: string | undefined;
  try {
    do {
      const listed = await again(true, () => client.listTools(cursor ? { cursor } : {}));
      all.push(...listed.tools);
      cursor = listed.nextCursor;
    } while (cursor);
  } catch (err) {
    refuse(
      machine,
      {
        error: `could not list the tools: ${err instanceof Error ? err.message : String(err)}`,
        code: 'unreachable',
        hint: 'Check FLEETSIGHT_URL and that the install answers, then ask again.',
      },
      EXIT.unreachable,
    );
  }
  return all;
}

const writes = (tool: Tool) => tool.annotations?.readOnlyHint !== true;
const destructive = (tool: Tool) => tool.annotations?.destructiveHint === true;

async function find(client: Client, machine: boolean, name: string | undefined): Promise<Tool> {
  if (!name) return usage(machine, 'which tool?', '`fleetsight tools` lists them.');
  const tool = (await toolsOf(client, machine)).find((one) => one.name === name);
  return (
    tool ??
    usage(machine, `no tool ${name}`, '`fleetsight tools` lists the tools this install serves.')
  );
}

/// Each remote command and the flags it takes; any other flag is refused, not ignored.
export const REMOTE_FLAGS: Record<string, readonly string[]> = {
  tools: ['json'],
  schema: ['json'],
  login: ['json', 'url'],
  logout: ['json', 'url'],
};

export async function tools(_words: string[], flags: Flags): Promise<void> {
  const machine = forMachine(flags.json === true);
  const client = await connect(machine);
  const listed = (await toolsOf(client, machine)).map((tool) => ({
    name: tool.name,
    title: tool.title ?? tool.annotations?.title ?? tool.name,
    writes: writes(tool),
    destructive: destructive(tool),
    description: tool.description ?? '',
  }));
  await client.close();
  if (machine) return answer(true, listed);
  const wide = Math.max(...listed.map((tool) => tool.name.length));
  for (const tool of listed) {
    const kind = tool.destructive ? 'destructive' : tool.writes ? 'write' : 'read';
    process.stdout.write(`${tool.name.padEnd(wide)}  ${kind.padEnd(11)}  ${tool.title}\n`);
  }
}

export async function schema(words: string[], flags: Flags): Promise<void> {
  const machine = forMachine(flags.json === true);
  const client = await connect(machine);
  const tool = await find(client, machine, words[0]);
  await client.close();
  answer(machine, {
    name: tool.name,
    description: tool.description,
    annotations: tool.annotations,
    inputSchema: tool.inputSchema,
  });
}

/// `--input -` reads the object from stdin, for arguments too long or too nested for a flag.
async function inputOf(given: string | true | undefined): Promise<string | undefined> {
  if (given !== '-') return typeof given === 'string' ? given : undefined;
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

/**
 * A destructive call goes ahead on `--force`, or on a person typing the tool's name at a terminal.
 * With no person to ask, it is refused: an agent that wants it says `--force`, which leaves the
 * decision written in the command it ran.
 */
async function confirmed(machine: boolean, tool: Tool, flags: Flags): Promise<void> {
  if (!destructive(tool) || flags.force === true || flags['dry-run'] === true) return;
  if (machine || !process.stdin.isTTY) {
    refuse(
      machine,
      {
        error: `${tool.name} deletes and cannot be undone`,
        code: 'needs_force',
        hint: 'Run it with --dry-run to see what it would do, then again with --force.',
      },
      EXIT.usage,
    );
  }
  const asked = createInterface({ input: process.stdin, output: process.stderr });
  const typed = await asked.question(`${tool.name} cannot be undone. Type its name to go ahead: `);
  asked.close();
  if (typed.trim() !== tool.name) usage(false, 'not confirmed', 'Nothing was sent.');
}

export async function call(words: string[], flags: Flags): Promise<void> {
  const machine = forMachine(flags.json === true);
  const client = await connect(machine);
  const tool = await find(client, machine, words[0]);
  if (words.length > 1) {
    usage(machine, `unexpected ${words.slice(1).join(' ')}`, 'Arguments are flags: --field value.');
  }
  const built = buildArgs(
    tool.name,
    tool.inputSchema as InputSchema,
    flags,
    await inputOf(flags.input),
  );
  if ('error' in built) return usage(machine, built.error, built.hint);
  if (flags['dry-run'] === true) {
    if (!writes(tool))
      usage(machine, `${tool.name} only reads`, 'Drop --dry-run: a read writes nothing.');
    built.args.dryRun = true;
  }
  await confirmed(machine, tool, flags);
  const result = await again(!writes(tool), () =>
    client.callTool({ name: tool.name, arguments: built.args }),
  ).catch((err: unknown) =>
    refuse(
      machine,
      {
        error: `${tool.name} got no answer: ${err instanceof Error ? err.message : String(err)}`,
        code: 'unreachable',
        hint: writes(tool)
          ? 'It may or may not have been applied. Send it again with the same idempotencyKey, which a write that did land answers as a replay.'
          : 'Check FLEETSIGHT_URL and that the install answers, then ask again.',
      },
      EXIT.unreachable,
    ),
  );
  await client.close();
  const data = result.structuredContent as Record<string, unknown> | undefined;
  const said = (result.content as { type: string; text?: string }[] | undefined)?.find(
    (part) => part.type === 'text',
  )?.text;
  if (result.isError) {
    refuse(
      machine,
      {
        error: String(data?.error ?? said ?? 'refused'),
        code: String(data?.code ?? 'refused'),
        hint: String(data?.hint ?? ''),
      },
      EXIT.refused,
    );
  }
  if (!machine && said) note(said);
  answer(machine, data ?? { text: said ?? '' });
}
