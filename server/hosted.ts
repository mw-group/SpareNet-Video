// The service put together for a hosted platform: the same parts development uses, but every setting comes
// in as a plain value (the platform's variables and secrets) and nothing is read from this machine.
// No ffmpeg here: the final cut is made on the video server. This file has no Node imports.

import { supabaseAccounts } from './accounts.ts';
import { CAPABILITIES, fakeAdapters, type Adapter, type Capability } from './adapters.ts';
import type { Deps } from './app.ts';
import { claudePlanner, claudeRelook, claudeRetake, claudeSee, claudeText } from './claude.ts';
import { comfyVideo } from './comfy.ts';
import { comfyCompose } from './comfy-compose.ts';
import { ACCOUNTS, TERMS_VERSION } from './config.ts';
import { claudeGuard } from './guard.ts';
import type { Db } from './db.ts';
import type { Files } from './engine.ts';
import { openaiImage } from './openai.ts';
import { spendGuard } from './spend.ts';

/** Everything the hosted service is told from outside. Each one is optional: what is missing falls back to a stand-in. */
export interface Settings {
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  VIDEO_TEXT_MODEL?: string;
  VIDEO_GUARD_MODEL?: string;
  VIDEO_IMAGE_MODEL?: string;
  /** Address of the ComfyUI server, and the token of the gate in front of it. */
  VIDEO_COMFY_URL?: string;
  CF_ACCESS_CLIENT_ID?: string;
  CF_ACCESS_CLIENT_SECRET?: string;
  /** The most the paid models may cost in total, in US dollars. Without it they are not used. */
  VIDEO_SPEND_LIMIT_USD?: string;
  /** E-mail addresses of the people who run the service, separated by commas. */
  VIDEO_ADMINS?: string;
  /** The addresses the people who run the service must come from, separated by commas. Empty: from anywhere. */
  VIDEO_ADMIN_IPS?: string;
  /** Stripe: the secret key and the signing secret of our own endpoint. Without both there is no top-up. */
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}

export function hosted(db: Db, files: Files, s: Settings): Deps {
  const adapters = fakeAdapters({ polls: 3, unit: 10_000 });
  const choices: Partial<Record<Capability, Record<string, Adapter>>> = {};
  // The real model, when there is one, comes first: the first choice is the one used until an admin picks another.
  const offer = (c: Capability, ...real: Adapter[]) => {
    choices[c] = Object.fromEntries(real.map((a) => [a.name, a]));
    adapters[c] = real[0]!;
  };
  const limit = Number(s.VIDEO_SPEND_LIMIT_USD ?? 0);
  const spend = spendGuard(db, Math.round((Number.isFinite(limit) ? limit : 0) * 1_000_000));
  const deps: Deps = {
    db, adapters, files, choices, spend,
    relook: async (input) => `${input.look} (${input.change})`,
    accounts: ACCOUNTS,
    terms: TERMS_VERSION,
    verifyAccount: supabaseAccounts(ACCOUNTS.url, ACCOUNTS.key),
    admins: (s.VIDEO_ADMINS ?? '').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean),
    adminIps: (s.VIDEO_ADMIN_IPS ?? '').split(',').map((a) => a.trim()).filter(Boolean),
  };

  // Once anything real is connected, nothing is faked any more: a kind of work without a model is simply not done.
  const settle = () => { deps.absent = Object.keys(choices).length ? CAPABILITIES.filter((c) => !choices[c]) : []; };

  if (s.STRIPE_SECRET_KEY && s.STRIPE_WEBHOOK_SECRET) {
    const key = s.STRIPE_SECRET_KEY;
    const hook = s.STRIPE_WEBHOOK_SECRET;
    deps.stripe = { key: () => key, hook: () => hook };
  }

  if (limit > 0 && s.ANTHROPIC_API_KEY) {
    const key = s.ANTHROPIC_API_KEY;
    const claude = { key: () => key, spend, model: s.VIDEO_TEXT_MODEL };
    offer('text', claudeText(claude));
    deps.planner = claudePlanner(claude);
    deps.relook = claudeRelook(claude);
    deps.see = claudeSee(claude);
    deps.guard = claudeGuard({ key: () => key, spend, model: s.VIDEO_GUARD_MODEL });
    deps.retake = claudeRetake(claude);
  }
  if (limit > 0 && s.OPENAI_API_KEY) {
    const key = s.OPENAI_API_KEY;
    offer('image', openaiImage({ key: () => key, spend, load: files.get, model: s.VIDEO_IMAGE_MODEL }));
  }
  if (s.VIDEO_COMFY_URL) {
    const headers = s.CF_ACCESS_CLIENT_ID && s.CF_ACCESS_CLIENT_SECRET ? { 'CF-Access-Client-Id': s.CF_ACCESS_CLIENT_ID, 'CF-Access-Client-Secret': s.CF_ACCESS_CLIENT_SECRET } : undefined;
    const url = s.VIDEO_COMFY_URL;
    offer('video', comfyVideo({ url, load: files.get, headers }));
    offer('compose', comfyCompose({ url, load: files.get, headers, how: 'ffmpeg' }), comfyCompose({ url, load: files.get, headers, how: 'nodes' }));
  }
  settle();
  return deps;
}
