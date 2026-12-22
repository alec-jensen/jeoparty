import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';

if (existsSync('.env')) process.loadEnvFile('.env');

const port = Number(process.env.PORT || 3000);
const app = createApp({
  dataDir: process.env.DATA_DIR || 'data',
  staticDir: fileURLToPath(new URL('../../dist', import.meta.url)),
  createPassword: process.env.HOST_PASSWORD || undefined,
});

app.server.listen(port, () => console.log(`Jeoparty is running on http://localhost:${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    app.close();
    process.exit(0);
  });
}
