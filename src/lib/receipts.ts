// Plugs the Receipts game mode into the Jeoparty server.
import type { IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { createApp } from '../../receipts/server/app';
import { HOST_COOKIE, verifyHostToken } from './auth';

async function isHost(req: IncomingMessage) {
  const token = (req.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim().split('='))
    .find(([name]) => name === HOST_COOKIE)?.[1];
  return !!token && !!(await verifyHostToken(token));
}

export function createReceipts() {
  return createApp({
    dataDir: process.env.RECEIPTS_DATA_DIR || 'data/receipts',
    staticDir: resolve('dist-receipts'),
    canCreate: isHost,
  });
}
