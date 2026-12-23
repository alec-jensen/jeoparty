// Plugs the Receipts game mode into the Jeoparty server.
import type { IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { createApp } from '../../receipts/server/app';
import { HOST_COOKIE, verifyHostToken } from './auth';

/** The logged-in Jeoparty account behind a request, if there is one. */
async function account(req: IncomingMessage) {
  const token = (req.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim().split('='))
    .find(([name]) => name === HOST_COOKIE)?.[1];
  const host = token ? await verifyHostToken(token) : null;
  return host ? String(host.hostId) : null;
}

export function createReceipts() {
  return createApp({
    dataDir: process.env.RECEIPTS_DATA_DIR || 'data/receipts',
    staticDir: resolve('dist-receipts'),
    account,
    origin: process.env.PUBLIC_ORIGIN?.trim(),
    // The build copies public/ here.
    soundDir: resolve('dist/client/sounds/receipts'),
  });
}
