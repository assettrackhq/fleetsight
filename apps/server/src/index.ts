// Starts the server: the API, the built console, and the jobs.
// One process and one port, so there is nothing to orchestrate on a two-camera box.
import type { Server } from 'node:http';
import { relative, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { buildApp } from './app.js';
import { env } from './config/env.js';
import { limits } from './config/limits.js';
import { openCountries } from './infra/geoip.js';
import { failed, log, startReporting } from './infra/log.js';
import { schedule } from './jobs/index.js';
import { openDeps } from './ports/open.js';

const deps = await openDeps();
const app = buildApp(deps);

if (env.consoleDir) {
  // serveStatic resolves against the working directory, so an absolute FS_CONSOLE_DIR has to
  // be made relative to it first.
  const root = relative(process.cwd(), resolve(env.consoleDir)) || '.';
  // Every file of the build, the ones at its root too: the icons, the manifest and the push worker,
  // which a browser refuses to register when it arrives as the console's HTML.
  app.use('*', serveStatic({ root }));
  // Anything that is not the API and not a file is a route the console knows about.
  app.get('*', serveStatic({ root, path: './index.html' }));
}

// Stopping here beats serving an install whose ingest endpoint anybody can write to.
if (!env.ingestSecret && !env.unsignedIngest) {
  log.fatal('FS_INGEST_SECRET is empty: set it, or set FS_INGEST_UNSIGNED=yes on a laptop');
  process.exit(1);
}

await startReporting();
process.on('unhandledRejection', (err) => failed('unhandled rejection', err));
await openCountries(env.geoipDb);

schedule(deps.jobs);
deps.jobs.start();

/// Plain HTTP/1.1 because no createServer option is passed; the type covers HTTP/2 as well.
const server = serve({ fetch: app.fetch, port: env.port }, (info) => {
  log.info({ port: info.port }, 'routly listening');
}) as Server;
server.headersTimeout = limits.http.headersTimeout;
server.requestTimeout = limits.http.requestTimeout;
server.keepAliveTimeout = limits.http.keepAliveTimeout;

/// Docker sends SIGTERM and kills ten seconds later. In that window: stop taking requests, let the
/// ones in flight finish, and close the database last so nothing in flight loses its connection.
let stopping = false;
function stop(signal: string): void {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'stopping');
  const jobsDone = deps.jobs.stop(limits.shutdown.grace).then((ended) => {
    if (!ended) log.warn('jobs still running at the grace, closing anyway');
  });
  // An SSE stream or a held-open clip never finishes by itself: after the grace it is cut.
  setTimeout(() => server.closeAllConnections(), limits.shutdown.grace).unref();
  server.close(() => {
    void jobsDone
      .then(() => deps.database.close())
      .finally(() => {
        log.info('stopped');
        process.exit(0);
      });
  });
  server.closeIdleConnections();
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
