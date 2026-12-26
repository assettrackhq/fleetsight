import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { inspectPng } from './evidence-png.mjs';
import { testPng } from './evidence-test-image.mjs';

test('hosted navigation preserves native acceptance and a persisted session', () => {
  const flow = readFileSync(new URL('navigation.yaml', import.meta.url), 'utf8');
  assert.deepEqual(
    [...flow.matchAll(/clearState: (true|false)/g)].map((match) => match[1]),
    ['true', 'false'],
  );
  assert.match(flow, /tapOn:\n {4}text: Events/);
  assert.match(flow, /visible: "Review state"\n {4}timeout: 30000/);
});

test('a nonblank PNG is decoded, and one uniform color or malformed payload fails', () => {
  assert.equal(inspectPng(testPng(true)).differentPixels > 100, true);
  assert.throws(() => inspectPng(testPng()), /Blank/);
  assert.throws(() => inspectPng(Buffer.from('not an image')), /Not a PNG/);
  const damaged = testPng(true);
  damaged[20] ^= 1;
  assert.throws(() => inspectPng(damaged), /PNG/);
});

const script = resolve(import.meta.dirname, 'evidence-server.mjs');
const expected = [
  { method: 'POST', path: '/v1/auth/sign-in', query: [], status: 200 },
  { method: 'GET', path: '/v1/events', query: [['page', '1']], status: 200 },
];
async function collector(send, expectSuccess, observe, reads = expected, resetKind) {
  const dir = mkdtempSync(join(tmpdir(), 'routly-evidence-test-'));
  const wanted = join(dir, 'expected.json');
  writeFileSync(wanted, JSON.stringify(reads));
  const child = spawn(process.execPath, [script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      MOBILE_EVIDENCE_PORT: '0',
      MOBILE_EVIDENCE_EXPECTED: wanted,
      MOBILE_EVIDENCE_JOURNAL: join(dir, 'requests.ndjson'),
      MOBILE_EVIDENCE_TEST_TRACE: '1',
      MOBILE_EVIDENCE_TEST_RESET: resetKind,
    },
  });
  let errors = '';
  child.stderr.on('data', (data) => {
    errors += String(data);
  });
  const port = await new Promise((done, fail) => {
    child.stdout.on('data', (text) => {
      const match = String(text).match(/EVIDENCE_PORT=(\d+)/);
      if (match) done(Number(match[1]));
    });
    child.once('error', fail);
    child.once('exit', (code) => fail(new Error(`Collector exited before listening (${code}).`)));
  });
  const post = (port, path, options = {}) =>
    fetch(`http://localhost:${port}${path}`, {
      ...options,
      method: 'POST',
      signal: AbortSignal.timeout(2000),
    });
  const awaitedTraces = new Map();
  const receiving = (kind = 'EVIDENCE_RECEIVING') =>
    new Promise((done, fail) => {
      const timer = setTimeout(() => {
        awaitedTraces.delete(kind);
        fail(new Error(`Collector did not report ${kind}.`));
      }, 2000);
      awaitedTraces.set(kind, () => {
        clearTimeout(timer);
        done();
      });
    });
  child.stdout.on('data', (text) => {
    for (const [kind, done] of awaitedTraces) {
      if (String(text).includes(kind)) {
        awaitedTraces.delete(kind);
        done();
      }
    }
  });
  const isExpected = (row) =>
    expected.some(
      (expectedRow) =>
        expectedRow.method === row?.method &&
        expectedRow.path === row?.path &&
        JSON.stringify(expectedRow.query) === JSON.stringify(row?.query) &&
        (expectedRow.status === row?.status || (expectedRow.status === 200 && row?.status >= 400)),
    );
  try {
    for (const row of send) {
      assert.equal(
        (
          await post(port, '/request', {
            body: JSON.stringify(row),
          })
        ).status,
        row === 'invalid' || row.status >= 400 || !isExpected(row) ? 400 : 204,
        `collector refused ${row.method}: ${row.path}`,
      );
    }
    if (observe) await observe({ port, post, receiving });
    else await post(port, '/finish');
    const { status, output } = await new Promise((done, fail) => {
      const timer = setTimeout(
        () => fail(new Error('Collector did not exit after finalization.')),
        2000,
      );
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        done({ status: code ?? (signal ? 1 : 0), output: errors });
      });
    });
    assert.equal(status, expectSuccess ? 0 : 1, JSON.stringify({ expectSuccess, status, output }));
    const journal = JSON.parse(readFileSync(join(dir, 'requests.json'), 'utf8'));
    assert.equal(JSON.stringify(journal).includes('password'), false);
    return journal;
  } finally {
    // An incorrect harness expectation must never leave its own collector keeping the test alive.
    child.kill('SIGTERM');
  }
}
test('the collector completes only after every typed request is observed', async () => {
  const journal = await collector([...expected, ...expected], true);
  assert.equal(journal.requests.length, 4);
  assert.deepEqual(journal.missing, []);
  assert.deepEqual(journal.failures, []);
});
for (const [name, rows] of [
  ['anything missing', expected.slice(1)],
  [
    'a successful answer with a substituted query',
    [expected[0], { ...expected[1], query: [['pageSize', '25']] }],
  ],
  ['a successful answer with a substituted status', [{ ...expected[0], status: 201 }, expected[1]]],
  [
    'a successful answer outside the allow list',
    [...expected, { method: 'GET', path: '/v1/secret', query: [], status: 200 }],
  ],
  ['a request with an error', [{ ...expected[0], status: 500 }, expected[1]]],
  ['a body or non-journal shape', [...expected, 'invalid']],
]) {
  test(`the collector refuses ${name}`, async () => {
    await collector(rows, false);
  });
}

test('finalization waits for a delayed request body without losing its journal row', async () => {
  const journal = await collector(expected.slice(1), true, async ({ port, post, receiving }) => {
    const body = JSON.stringify(expected[0]);
    const pending = new Promise((done, fail) => {
      const ready = receiving();
      const sent = httpRequest(
        `http://localhost:${port}/request`,
        {
          method: 'POST',
          headers: { 'Content-Length': Buffer.byteLength(body) },
        },
        (response) => {
          response.resume();
          response.once('end', () => done(response.statusCode));
        },
      );
      sent.once('error', fail);
      sent.write(body.slice(0, 20));
      setImmediate(() => {
        void ready.then(() => {
          void post(port, '/finish');
          sent.end(body.slice(20));
        }, fail);
      });
    });
    assert.equal(await pending, 204);
  });
  assert.equal(journal.requests.length, 2);
  assert.deepEqual(journal.missing, []);
});

test('finalization drains response writes and idle connections without cancelling them', async () => {
  const journal = await collector(expected, true, async ({ port }) => {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const report = (row) =>
      new Promise((done, fail) => {
        const sent = httpRequest(
          `http://localhost:${port}/request`,
          {
            agent,
            method: 'POST',
            headers: { 'Content-Length': Buffer.byteLength(JSON.stringify(row)) },
          },
          (response) => {
            response.resume();
            response.once('end', () => done(response.statusCode));
          },
        );
        sent.once('error', fail);
        sent.end(JSON.stringify(row));
      });
    for (let round = 0; round < 10; round += 1) {
      for (const row of expected) assert.equal(await report(row), 204);
    }
    await new Promise((done, fail) => {
      const finish = httpRequest(
        `http://localhost:${port}/finish`,
        { agent, method: 'POST' },
        (response) => {
          response.resume();
          response.once('end', () => {
            if (response.statusCode === 204) done();
            else fail(new Error(`Unexpected finish status ${response.statusCode}`));
          });
        },
      );
      finish.once('error', fail);
      finish.end();
    });
  });
  assert.equal(journal.requests.length, 22);
});

test('a failed finalization closes keep-alive connections that become idle during drain', async () => {
  const journal = await collector(
    expected.slice(1),
    false,
    async ({ port, post, receiving }) => {
      const agent = new Agent({ keepAlive: true, maxSockets: 1 });
      const body = JSON.stringify(expected[0]);
      const sent = httpRequest(`http://localhost:${port}/request`, {
        agent,
        method: 'POST',
        headers: { 'Content-Length': Buffer.byteLength(body) },
      });
      const answered = Promise.race([
        new Promise((done, fail) => {
          sent.once('response', (response) => {
            response.resume();
            response.once('end', () => done(response.statusCode));
          });
          sent.once('error', fail);
        }),
        new Promise((_, fail) => {
          setTimeout(() => fail(new Error('Keep-alive request did not complete.')), 2000);
        }),
      ]);
      const started = receiving();
      sent.write(body.slice(0, 20));
      await started;
      const finishing = post(port, '/finish');
      sent.end(body.slice(20));
      assert.equal(await answered, 204);
      assert.equal((await finishing).status, 500);
    },
    [...expected, { ...expected[1], path: '/v1/hosts' }],
  );
  assert.equal(journal.requests.length, 2);
  assert.equal(journal.missing.length, 1);
});

const reset = async (port, path, body, signal) => {
  const peer = connect(port, '127.0.0.1');
  await new Promise((done, fail) => {
    peer.once('connect', done);
    peer.once('error', fail);
  });
  peer.on('error', () => {
    /* resetAndDestroy deliberately sends RST instead of a graceful FIN. */
  });
  peer.write(
    `POST ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
  // The accepted-request or finalization trace must precede the reset; flushing bytes is not a server barrier.
  await signal;
  peer.resetAndDestroy();
};

test('a reset after an accepted body preserves its journal without hanging', async () => {
  const journal = await collector(expected.slice(1), true, async ({ port, post }) => {
    const body = JSON.stringify(expected[0]);
    const answered = await new Promise((done, fail) => {
      const sent = httpRequest(
        `http://localhost:${port}/request`,
        {
          method: 'POST',
          headers: { 'Content-Length': Buffer.byteLength(body) },
        },
        (response) => {
          response.once('error', fail);
          response.resume();
          response.once('end', () => {
            sent.socket.on('error', () => {
              /* The reset follows the complete accepted response. */
            });
            sent.socket.resetAndDestroy();
            done(response.statusCode);
          });
        },
      );
      sent.once('error', fail);
      sent.setTimeout(2000, () => sent.destroy(new Error('Accepted response did not complete.')));
      sent.end(body);
    });
    assert.equal(answered, 204);
    await post(port, '/finish');
  });
  // A completed response is a client-observed barrier; the reset cannot overtake its acceptance.
  // The following incomplete-body test covers the guaranteed interruption and its rejecting exit.
  assert.equal(journal.requests.length, 2);
  assert.deepEqual(journal.missing, []);
  assert.deepEqual(journal.failures, []);
});

test('a reset of the final response still completes an invalid journal', async () => {
  const journal = await collector(
    expected,
    false,
    async ({ port, receiving }) => {
      const finishing = receiving('EVIDENCE_FINISHING');
      await reset(port, '/finish', '', finishing);
    },
    undefined,
    'finish',
  );
  assert.equal(journal.requests.length, 2);
  assert.deepEqual(journal.missing, []);
  assert.deepEqual(journal.failures, []);
});

test('an incomplete request body still invalidates the journal', async () => {
  await collector(expected.slice(1), false, async ({ port, post, receiving }) => {
    const body = JSON.stringify(expected[0]);
    const started = receiving();
    const sent = httpRequest(`http://localhost:${port}/request`, {
      method: 'POST',
      headers: { 'Content-Length': Buffer.byteLength(body) },
    });
    sent.on('error', () => {
      /* The intentionally truncated body has no valid response. */
    });
    sent.write(body.slice(0, -1));
    await started;
    sent.destroy();
    await post(port, '/finish');
  });
});
