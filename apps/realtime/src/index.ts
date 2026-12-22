/**
 * Realtime service placeholder. E9 (docs/12-inbox-realtime.md) owns this app.
 *
 * E1 ships only the health endpoint, so the compose file, the deploy target and the CI
 * shape are real from the start and E9 adds Socket.IO to a service that already exists
 * rather than introducing a new one late.
 */
import { createServer } from 'node:http';

const PORT = Number(process.env['REALTIME_PORT'] ?? 3002);

const server = createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'realtime', implemented: false, owner: 'E9' }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console -- no logger wiring until E9
  console.log(`realtime placeholder listening on ${PORT}`);
});
