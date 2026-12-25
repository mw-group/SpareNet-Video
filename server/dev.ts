// The API as a piece of the website's development server, so that "npm run dev" alone gives a working
// site: same address, same port, no second program to start. Used by web/vite.config.ts only.
// Models are the stand-in ones here: nothing in development costs money.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseAccounts } from './accounts.ts';
import { applyModels } from './admin.ts';
import { CAPABILITIES, fakeAdapters, type Adapter, type Adapters, type Capability } from './adapters.ts';
import { handle, type Deps } from './app.ts';
import { claudePlanner, claudeRelook, claudeRetake, claudeSee, claudeText } from './claude.ts';
import { comfyVideo } from './comfy.ts';
import { comfyCompose } from './comfy-compose.ts';
import { ffmpegCompose } from './compose.ts';
import { ACCOUNTS, TERMS_VERSION } from './config.ts';
import { claudeGuard, type Guard } from './guard.ts';
import { tick, type Planner, type Relook, type Retake, type See } from './engine.ts';
import { localFiles } from './files.ts';
import { openLocal } from './local.ts';
import { toDollars } from './ledger.ts';
import { openaiImage } from './openai.ts';
import { spendGuard, type Spend } from './spend.ts';

/** A key kept in a file on this machine: checked to be there at start, read only at the moment of a call, never logged. */
function keyIn(file: string): () => string {
  if (!existsSync(file)) throw new Error(`the key file is missing: ${file}`);
  return () => readFileSync(file, 'utf8').trim();
}

/**
 * Which models development uses. Without a settings file everything is the stand-in and nothing costs money.
 * The file is video/.env (never committed):
 *   VIDEO_TEXT=claude          text from Claude, key file ~/keys/game-anthropic.key (VIDEO_ANTHROPIC_KEY_FILE)
 *   VIDEO_IMAGE=openai         pictures from OpenAI, key file ~/keys/game-openai.key (VIDEO_OPENAI_KEY_FILE)
 *   VIDEO_COMFY_URL=http://... clips from a ComfyUI server running MiniMax H3
 *   VIDEO_COMFY_ACCESS_FILE=~/keys/comfy-access.env   when that server is behind an access gate: a file with
 *                              CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET
 *   VIDEO_COMPOSE=comfy,ffmpeg where the final cut is joined: comfy = on the ComfyUI server with its own nodes,
 *                              comfy-ffmpeg = on the ComfyUI server by this service's node (comfy-node/), ffmpeg = on this machine;
 *                              the first one named is used, the other stays a choice in the admin pages
 *   VIDEO_SPEND_LIMIT_USD=3    the most the paid models may cost in total; without it they are not used
 *   VIDEO_ADMINS=a@x.jp,b@x.jp who may open the admin pages (admin@dev.local when not set)
 *   VIDEO_ADMIN_IPS=1.2.3.4    where those people must come from (anywhere when not set)
 * Which of the models a kind of work goes to can be switched in the admin pages; the stand-in is always one of the choices.
 */
function realOrFake(db: ReturnType<typeof openLocal>, files: ReturnType<typeof localFiles>, here: string): { adapters: Adapters; planner: Planner; relook: Relook; see?: See; guard?: Guard; retake: Retake; choices: Partial<Record<Capability, Record<string, Adapter>>>; spend: Spend; admins: string[] } {
  const env = resolve(here, '..', '.env');
  if (existsSync(env)) process.loadEnvFile(env);
  const e = process.env;
  // Three polls before a stand-in job is done, so that the page shows work in progress for a moment.
  const adapters = fakeAdapters({ polls: 3, unit: 10_000 });
  const limit = Number(e.VIDEO_SPEND_LIMIT_USD ?? 0);
  const spend = spendGuard(db, Math.round(limit * 1_000_000));
  const using: string[] = [];
  // The real model, when there is one, comes first: the first choice is the one used until an admin picks another.
  const choices: Partial<Record<Capability, Record<string, Adapter>>> = {};
  const offer = (c: Capability, real: Adapter) => { choices[c] = { [real.name]: real }; adapters[c] = real; using.push(`${c} ${real.name}`); };
  // The stand-in for bringing the script in step with a changed picture: the change is simply appended.
  let relook: Relook = async (input) => `${input.look} (${input.change})`;
  // Reading a picture needs a real model; without one the script's words are left as they are.
  let see: See | undefined;
  let guard: Guard | undefined;
  // The stand-in for the chat box: it proposes to make the script again with the sentence as the change.
  // The stand-in for other ways to film a shot: three fixed ones.
  let retake: Retake = async () => [
    { size: 'close', angle: 'eye', move: 'push', camera: '', why: 'Stand-in: closer, to see the face.' },
    { size: 'wide', angle: 'high', move: 'still', camera: '', why: 'Stand-in: from far above, to feel small.' },
    { size: 'medium', angle: 'low', move: 'follow', camera: '', why: 'Stand-in: from below, moving along.' },
  ];
  let planner: Planner = async (input) => ({ reply: 'Stand-in planner: this would make the script again.', actions: [{ key: 'script', note: input.text }] });
  if (limit > 0 && e.VIDEO_TEXT === 'claude') {
    const claude = { key: keyIn(e.VIDEO_ANTHROPIC_KEY_FILE ?? resolve(homedir(), 'keys', 'game-anthropic.key')), spend, model: e.VIDEO_TEXT_MODEL };
    offer('text', claudeText(claude));
    planner = claudePlanner(claude);
    relook = claudeRelook(claude);
    see = claudeSee(claude);
    // The content check runs on a small model of its own, whatever the text model is.
    guard = claudeGuard({ key: claude.key, spend, model: e.VIDEO_GUARD_MODEL });
    retake = claudeRetake(claude);
  }
  if (limit > 0 && e.VIDEO_IMAGE === 'openai') {
    offer('image', openaiImage({ key: keyIn(e.VIDEO_OPENAI_KEY_FILE ?? resolve(homedir(), 'keys', 'game-openai.key')), spend, load: files.get, model: e.VIDEO_IMAGE_MODEL }));
  }
  // A ComfyUI server reached over the internet stands behind an access gate. Its token is in a file of its own,
  // read here and sent as two headers; the values are never logged.
  let gate: Record<string, string> | undefined;
  if (e.VIDEO_COMFY_ACCESS_FILE) {
    const file = e.VIDEO_COMFY_ACCESS_FILE.replace(/^~(?=\/)/, homedir());
    if (existsSync(file)) process.loadEnvFile(file);
    const id = process.env.CF_ACCESS_CLIENT_ID;
    const secret = process.env.CF_ACCESS_CLIENT_SECRET;
    if (id && secret) gate = { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret };
    else console.log('video: the access token file for the video server is missing or incomplete');
  }
  if (e.VIDEO_COMFY_URL) {
    offer('video', comfyVideo({ url: e.VIDEO_COMFY_URL, load: files.get, headers: gate }));
  }
  // The final cut can be joined in two places; the first one named is used until an admin picks the other.
  const cutters = (e.VIDEO_COMPOSE ?? '').split(',').map((w) => w.trim()).flatMap((w) => (
    w === 'ffmpeg' ? [ffmpegCompose({ load: files.get })]
      : (w === 'comfy' || w === 'comfy-ffmpeg') && e.VIDEO_COMFY_URL ? [comfyCompose({ url: e.VIDEO_COMFY_URL, load: files.get, headers: gate, how: w === 'comfy' ? 'nodes' : 'ffmpeg' })] : []
  ));
  if (cutters.length) {
    offer('compose', cutters[0]!);
    choices.compose = Object.fromEntries(cutters.map((c) => [c.name, c]));
  }
  console.log(using.length ? `video: real models in use: ${using.join(', ')}${limit > 0 ? `; spending limit ${limit} USD` : ''}` : 'video: stand-in models only');
  const admins = (e.VIDEO_ADMINS ?? 'admin@dev.local').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
  // Once anything real is connected, nothing is faked any more: a kind of work without a model is simply not done.
  const absent = using.length ? CAPABILITIES.filter((c) => !choices[c]) : [];
  return { adapters, planner, relook, see, guard, retake, choices, spend, admins, absent };
}

export async function devApi(file?: string) {
  const here = dirname(fileURLToPath(import.meta.url));
  const path = file ?? resolve(here, '..', '.data', 'video.db');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = openLocal(path);
  const files = localFiles(db);
  const { adapters, planner, relook, see, guard, retake, choices, spend, admins, absent } = realOrFake(db, files, here);
  const deps: Deps = { db, adapters, planner, relook, see, guard, terms: TERMS_VERSION, retake, choices, spend, admins, absent, adminIps: (process.env.VIDEO_ADMIN_IPS ?? '').split(',').map((a) => a.trim()).filter(Boolean), files, devLogin: true, accounts: ACCOUNTS, verifyAccount: supabaseAccounts(ACCOUNTS.url, ACCOUNTS.key) };

  // Top-up in development: a Stripe key file (a test-mode key) turns it on. Stripe cannot reach this machine,
  // so a payment is put in when the user comes back from the payment page; the signing secret is optional.
  const stripeKey = process.env.VIDEO_STRIPE_KEY_FILE;
  if (stripeKey) {
    const hookFile = process.env.VIDEO_STRIPE_HOOK_FILE;
    deps.stripe = { key: keyIn(stripeKey), hook: hookFile ? keyIn(hookFile) : () => crypto.randomUUID() };
  }

  await toDollars(db);
  await applyModels(deps);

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
