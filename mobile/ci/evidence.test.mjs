import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { inspectPng } from './evidence-png.mjs';
import { testPng } from './evidence-test-image.mjs';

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
async function collector(send, expectSuccess, observe) {
  const dir = mkdtempSync(join(tmpdir(), 'routly-evidence-test-'));
  const wanted = join(dir, 'expected.json');
  writeFileSync(wanted, JSON.stringify(expected));
  const child = spawn(process.execPath, [script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      MOBILE_EVIDENCE_PORT: '0',
      MOBILE_EVIDENCE_EXPECTED: wanted,
      MOBILE_EVIDENCE_JOURNAL: join(dir, 'requests.ndjson'),
      MOBILE_EVIDENCE_TEST_TRACE: '1',
    },
  });
  const port = await new Promise((done, fail) => {
    child.stdout.on('data', (text) => {
      const match = String(text).match(/EVIDENCE_PORT=(\d+)/);
      if (match) done(Number(match[1]));
    });
    child.once('error', fail);
    child.once('exit', (code) => fail(new Error(`Collector exited before listening (${code}).`)));
  });
  let received;
  const post = (port, path, options = {}) =>
    fetch(`http://localhost:${port}${path}`, {
      ...options,
      method: 'POST',
      signal: AbortSignal.timeout(2000),
    });
  const receiving = () =>
    new Promise((done) => {
      received = done;
    });
  child.stdout.on('data', (text) => {
    if (String(text).includes('EVIDENCE_RECEIVING')) received?.();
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
    const { status, output } = await new Promise((done) => {
      let output = '';
      child.stderr.on('data', (data) => {
        output += String(data);
      });
      child.once('exit', (code, signal) => done({ status: code ?? (signal ? 1 : 0), output }));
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
