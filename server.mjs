import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';

function loadDotEnv(path = '.env') {
  if (!existsSync(path)) return;

  const env = readFileSync(path, 'utf8');
  for (const line of env.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const match = trimmed.match(/^(?:export\s+)?([\w.-]+)\s*=\s*(.*)$/);
    if (!match) continue;

    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;

    const value = rawValue
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2');
    process.env[key] = value;
  }
}

loadDotEnv();

// The standalone Astro entry auto-starts its own HTTP server unless disabled.
// We disable it because this file creates and owns the HTTP server instance.
if (!process.env.ASTRO_NODE_AUTOSTART) {
  process.env.ASTRO_NODE_AUTOSTART = 'disabled';
}

const [{ handler }, { initDb }, { initWebSockets }, { createReceipts }] = await Promise.all([
  import('./dist/server/entry.mjs'),
  import('./src/lib/db.ts'),
  import('./src/lib/ws.ts'),
  import('./src/lib/receipts.ts')
]);

const port = Number(process.env.PORT || 3000);

// Initialize database (creates connection pool / SQLite file)
await initDb();
console.log('Database initialized.');

// Receipts mode lives under /receipts and keeps its own files; hosting it needs a login.
const receipts = createReceipts();

const server = createServer((req, res) => {
  if (receipts.handles(req)) return receipts.handle(req, res);
  handler(req, res);
});

initWebSockets(server);
receipts.attach(server);

// One failed request must not end everybody's game.
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));

// Save Receipts shows before stopping, so a redeploy picks up exactly where it left off.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    receipts.close();
    process.exit(0);
  });
}

server.listen(port, () => {
  console.log(`Jeoparty listening on http://localhost:${port}`);
});
