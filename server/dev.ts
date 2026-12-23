// The API as a piece of the website's development server, so that "npm run dev" alone gives a working
// site: same address, same port, no second program to start. Used by web/vite.config.ts only.
// Models are the stand-in ones here: nothing in development costs money.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseAccounts } from './accounts.ts';
import { fakeAdapters } from './adapters.ts';
import { handle, type Deps } from './app.ts';
import { ACCOUNTS } from './config.ts';
import { tick } from './engine.ts';
import { localFiles } from './files.ts';
import { openLocal } from './local.ts';

export async function devApi(file?: string) {
  const here = dirname(fileURLToPath(import.meta.url));
  const path = file ?? resolve(here, '..', '.data', 'video.db');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = openLocal(path);
  // Three polls before a stand-in job is done, so that the page shows work in progress for a moment.
  const deps: Deps = { db, adapters: fakeAdapters({ polls: 3 }), files: localFiles(db), devLogin: true, accounts: ACCOUNTS, verifyAccount: supabaseAccounts(ACCOUNTS.url, ACCOUNTS.key) };

  // The worker: one round of the job queue every half second, never two rounds at once.
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tick(deps); } catch (e) { console.error('worker round failed:', e); } finally { busy = false; }
  }, 500);
  timer.unref();

  return async (req: IncomingMessage, res: ServerResponse, url: string) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const out = await handle(new Request(`http://${req.headers.host ?? '127.0.0.1'}${url}`, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }), deps);
    res.statusCode = out.status;
    out.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(Buffer.from(await out.arrayBuffer()));
  };
}
