// Talking to the API. Every call goes to /api/ on the site's own address and carries the session cookie.

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; }
}

/** GET when there is no body, POST when there is one, unless a method is given. */
export async function api<R = unknown>(path: string, body?: unknown, method?: 'GET' | 'POST' | 'DELETE'): Promise<R> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'offline');
  }
  let data: unknown = null;
  try { data = await res.json(); } catch { /* an empty or non-JSON answer is handled below */ }
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? 'http_' + res.status);
  return data as R;
}

/** An amount kept in millionths of a US dollar, as a person reads it: cents, and finer only when there is something finer. */
export function money(micro: number): string {
  const v = Math.abs(micro) / 1_000_000;
  const text = micro % 10_000 === 0 ? v.toFixed(2) : v.toFixed(4).replace(/0+$/, '');
  return (micro < 0 ? '-' : '') + '$' + text;
}
/** One US dollar in the unit the server counts in. */
export const DOLLAR = 1_000_000;

export interface Balance { balance: number; held: number; free: number }
export interface Me { user: { id: string; email: string; name: string; avatar?: string | null; face?: Record<string, string | boolean> | null; about?: { bio: string; country: string; city: string; role: string; use: string; level: string; joined: string; seen: string | null; by: string } } | null; balance: Balance | null; admin?: boolean; pay?: boolean;
  /** For the people who run the service: their level and the parts of the admin pages it opens. */
  level?: 'super' | 'ops' | 'finance' | null; sees?: string[];
  /** A session of such a person was found, but they are not where they must be to use it. */
  away?: boolean;
  /** The version of the terms in force, whether this user agreed to it, and whether the account was stopped by the content check. */
  terms?: string | null; agreed?: boolean; suspended?: boolean }
export interface Config { accounts: { url: string; key: string } | null; devLogin: boolean; aspects: string[]; hd?: boolean; steps: string[]; chat: boolean; retake?: boolean; terms?: string | null; notice?: Record<string, string>; drain?: boolean; maintenance?: boolean; topups?: number[] }
/** Something the check of the script points out; `fix` is the one change that would settle it. */
export interface Finding { code: string; shot: string | null; fix?: { shot: string; field: 'size' | 'angle' | 'move' | 'cut' | 'purpose'; value: string } }
/** A finished film its maker chose to show. */
export interface Work { id: string; title: string; idea: string; style: string; seconds: number; aspect: string; film: string; cover: string | null; shots: number; state: string; at: string; by?: string }

export interface ProjectLine { id: string; title: string; aspect: string; seconds: number; created_at: string; nodes: number; confirmed: number;
  /** When something was last made in it, the step it is at (null = all confirmed), a picture to show and a clip to play. */
  changed_at: string; step: string | null; cover: string | null; film: string | null }

export type Status = 'waiting' | 'ready' | 'queued' | 'running' | 'review' | 'confirmed' | 'failed' | 'stale';
export interface Version { id: string; n: number; data: any; file: string | null; mime: string | null; model: string; cost: number; note: string; created_at: string; current?: boolean }
export interface Node { id: string; step: string; kind: string; key: string; title: string; status: Status; error: string | null; price: number | null; needs: string[]; versions: number; at: { x: number; y: number } | null; version: Version | null;
  /** The user's own picture this node is made from, when it has one. */
  own: { file: string; prompt: string; exact: boolean } | null;
  /** For a node the user added by hand: its words and, for a clip, its length. */
  free: { prompt: string; seconds: number } | null;
  /** For a clip of the user's own that is in the final film: the shot it comes after ('' = before the first). */
  extra: { after: string } | null }
export interface Message { id: number; role: 'system' | 'user'; code: string; detail: Record<string, any>; created_at: string }
export interface Stage { step: string | null; state: 'ready' | 'working' | 'review' | 'waiting' | 'done'; cost: number; count: number }
export interface ProjectView {
  project: { id: string; title: string; idea: string; style: string; aspect: string; seconds: number; quality?: string; subtitles?: boolean };
  nodes: Node[]; stage: Stage; messages: Message[]; balance: Balance; advice: Finding[];
  /** Out-of-date nodes that could be made again in one go, what that costs, and how many of a running go are left. */
  refresh: { count: number; cost: number; running: number };
  /** Kinds of work whose server cannot be reached right now; their jobs wait. */
  down?: string[];
  auto: { on: boolean; cost: number; left: number };
  /** Whether the film is offered to be shown to everyone: null, 'pending', 'shown' or 'hidden'. */
  work: string | null;
}

/** Kinds of node that hold a picture and so can take one of the user's own. */
export const PICTURE_KINDS = ['character_design', 'character_turn', 'character_faces', 'scene_main', 'scene_views', 'board', 'free_image'];
/** Kinds whose result can be copied as a node of the user's own. */
export const CLIP_KINDS = ['shot', 'free_video'];
