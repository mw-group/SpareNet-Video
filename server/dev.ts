// The API as a piece of the website's development server, so that "npm run dev" alone gives a working
// site: same address, same port, no second program to start. Used by web/vite.config.ts only.
// Models are the stand-in ones here: nothing in development costs money.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseAccounts } from './accounts.ts';
import { fakeAdapters, type Adapters } from './adapters.ts';
import { handle, type Deps } from './app.ts';
import { claudePlanner, claudeText } from './claude.ts';
import { comfyVideo } from './comfy.ts';
import { ffmpegCompose } from './compose.ts';
import { ACCOUNTS } from './config.ts';
import { tick, type Planner } from './engine.ts';
import { localFiles } from './files.ts';
import { openLocal } from './local.ts';
import { openaiImage } from './openai.ts';
import { spendGuard } from './spend.ts';

/**
 * Which models development uses. Without a settings file everything is the stand-in and nothing costs money.
 * The file is video/.env (never committed):
 *   VIDEO_TEXT=claude          text from Claude, key file ~/keys/game-anthropic.key (VIDEO_ANTHROPIC_KEY_FILE)
 *   VIDEO_IMAGE=openai         pictures from OpenAI, key file ~/keys/game-openai.key (VIDEO_OPENAI_KEY_FILE)
 *   VIDEO_COMFY_URL=http://... clips from a ComfyUI server running MiniMax H3
 *   VIDEO_COMPOSE=ffmpeg       the final cut joined by ffmpeg on this machine
 *   VIDEO_SPEND_LIMIT_USD=3    the most the paid models may cost in total; without it they are not used
 */
function realOrFake(db: ReturnType<typeof openLocal>, files: ReturnType<typeof localFiles>, here: string): { adapters: Adapters; planner: Planner } {
  const env = resolve(here, '..', '.env');
  if (existsSync(env)) process.loadEnvFile(env);
  const e = process.env;
  // Three polls before a stand-in job is done, so that the page shows work in progress for a moment.
  const adapters = fakeAdapters({ polls: 3 });
  const limit = Number(e.VIDEO_SPEND_LIMIT_USD ?? 0);
  const spend = spendGuard(db, Math.round(limit * 1_000_000));
  const using: string[] = [];
  // The stand-in for the chat box: it proposes to make the script again with the sentence as the change.
  let planner: Planner = async (input) => ({ reply: 'Stand-in planner: this would make the script again.', actions: [{ key: 'script', note: input.text }] });
  if (limit > 0 && e.VIDEO_TEXT === 'claude') {
    adapters.text = claudeText({ keyFile: e.VIDEO_ANTHROPIC_KEY_FILE ?? resolve(homedir(), 'keys', 'game-anthropic.key'), spend, model: e.VIDEO_TEXT_MODEL });
    using.push('text ' + adapters.text.name);
    planner = claudePlanner({ keyFile: e.VIDEO_ANTHROPIC_KEY_FILE ?? resolve(homedir(), 'keys', 'game-anthropic.key'), spend, model: e.VIDEO_TEXT_MODEL });
  }
  if (limit > 0 && e.VIDEO_IMAGE === 'openai') {
    adapters.image = openaiImage({ keyFile: e.VIDEO_OPENAI_KEY_FILE ?? resolve(homedir(), 'keys', 'game-openai.key'), spend, load: files.get, model: e.VIDEO_IMAGE_MODEL });
    using.push('image ' + adapters.image.name);
  }
  if (e.VIDEO_COMFY_URL) {
    adapters.video = comfyVideo({ url: e.VIDEO_COMFY_URL, load: files.get });
    using.push('video ' + adapters.video.name);
  }
  if (e.VIDEO_COMPOSE === 'ffmpeg') {
    adapters.compose = ffmpegCompose({ load: files.get });
    using.push('compose ffmpeg');
  }
  console.log(using.length ? `video: real models in use: ${using.join(', ')}${limit > 0 ? `; spending limit ${limit} USD` : ''}` : 'video: stand-in models only');
  return { adapters, planner };
}

export async function devApi(file?: string) {
  const here = dirname(fileURLToPath(import.meta.url));
  const path = file ?? resolve(here, '..', '.data', 'video.db');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = openLocal(path);
  const files = localFiles(db);
  const { adapters, planner } = realOrFake(db, files, here);
  const deps: Deps = { db, adapters, planner, files, devLogin: true, accounts: ACCOUNTS, verifyAccount: supabaseAccounts(ACCOUNTS.url, ACCOUNTS.key) };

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
