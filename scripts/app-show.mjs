// The ApplyJet app with made-up customers, to look at and press by hand (docs/APPLYJET-APP.md). Nothing in it is real and nothing leaves this computer: every request to the outside is refused.
//   node server/build.mjs && node --no-warnings scripts/app-show.mjs [port]     then open http://localhost:8874/staff/app
import { createServer } from 'node:http';
import { as, makeWorld, worker } from './data-world.mjs';
import { fillApp, fillKeys } from './app-world.mjs';
import { fillLinkedin } from './app-world-linkedin.mjs';

const port = Number(process.argv[2]) || 8874, site = await makeWorld(['use']);
await fillApp(site);
await fillKeys(site);
fillLinkedin(site);
globalThis.fetch = async () => new Response(null, { status: 503 });
const later = { waitUntil(work) { Promise.resolve(work).catch((error) => console.error('later: ' + error.message)); }, passThroughOnException() {} };
let ip = 0;
createServer(async (request, response) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const answer = await worker.fetch(new Request('http://localhost:' + port + request.url, { method: request.method, headers: { ...request.headers, ...as('owner'), 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) },
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.concat(chunks) }), site.env, later);
    // The computer of the made-up team stays on.
    site.put("UPDATE agent_keys SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), next_run_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+40 minutes')");
    site.put("UPDATE engine_runs SET beat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE state = 'working'");
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(Buffer.from(await answer.arrayBuffer()));
  } catch (error) { console.error(error); if (!response.headersSent) response.writeHead(500); response.end(); }
}).listen(port, '127.0.0.1', () => console.log('ready: http://localhost:' + port + '/staff/app'));
