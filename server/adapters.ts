// Models behind one shape. The service never talks to a model company directly: it hands an Ask to an
// adapter and gets a ticket back, then asks about the ticket until the work is done.
// This file has no Node imports.

export type Capability = 'text' | 'image' | 'video' | 'sound' | 'compose';
export const CAPABILITIES: Capability[] = ['text', 'image', 'video', 'sound', 'compose'];

/** A picture handed to a model as "this is what X looks like". */
export interface Ref { file: string; label: string }

export interface Ask {
  capability: Capability;
  /** What is being made, for example "script" or "board". Adapters may shape their request by it. */
  task: string;
  prompt: string;
  refs: Ref[];
  seconds?: number;
  aspect?: string;
  /** 'hd' asks for the larger picture where the model has one; left out, the standard size is made. */
  quality?: 'hd';
  /** Structured input for tasks that need more than a prompt (the script task, the final cut). */
  input?: unknown;
}

export interface MadeFile { mime: string; encoding: 'utf8' | 'base64'; body: string }
/** `peek` are a few frames of a clip, handed along so that the clip can be looked at without decoding it. They are never stored. */
export interface Made { data?: unknown; file?: MadeFile; peek?: MadeFile[] }

export type Progress =
  | { state: 'running' }
  | { state: 'done'; made: Made }
  /** refused = the model company turned the content down; trying again would not help. */
  | { state: 'failed'; error: string; refused?: boolean };

export interface Adapter {
  name: string;
  /** What this model can take, so that the service cuts its requests to fit. */
  limits: { refs: number; seconds: number };
  /** True for a video model that can also make the larger picture. */
  hd?: boolean;
  /** What one Ask costs the user, in millionths of a US dollar, known before it runs. */
  price(ask: Ask): number;
  submit(ask: Ask): Promise<string>;
  poll(ticket: string): Promise<Progress>;
}

export type Adapters = Record<Capability, Adapter>;

// ---------------------------------------------------------------------------------------------------
// The stand-in model: costs nothing to us, answers after a few polls, and draws labelled placeholders.
// Everything else in the service is built and tested against it before a real model is connected.

export interface FakeOptions {
  /** How many times poll() says "running" before the work is done. */
  polls?: number;
  /** What the stand-in prices are multiplied by. Tests count in ones; a page wants amounts that look like money. */
  unit?: number;
  /** Return a reason to make an Ask fail. */
  fail?: (ask: Ask) => { error: string; refused?: boolean } | null;
}

const PRICE: Record<Capability, (ask: Ask) => number> = {
  text: () => 2,
  image: () => 4,
  video: (a) => 14 * (a.seconds ?? 5),
  sound: () => 7,
  compose: () => 0,
};

export function fakeAdapters(options: FakeOptions = {}): Adapters {
  const one = (capability: Capability): Adapter => {
    const open = new Map<string, { ask: Ask; left: number }>();
    let count = 0;
    return {
      name: 'fake-' + capability,
      limits: { refs: 4, seconds: 10 },
      price: (ask) => PRICE[capability](ask) * (options.unit ?? 1),
      async submit(ask) {
        const ticket = `${capability}-${++count}`;
        open.set(ticket, { ask, left: options.polls ?? 0 });
        return ticket;
      },
      async poll(ticket) {
        const job = open.get(ticket);
        // A ticket this program does not know: it was started before a restart.
        if (!job) return { state: 'failed', error: 'lost' };
        if (job.left > 0) { job.left -= 1; return { state: 'running' }; }
        open.delete(ticket);
        const bad = options.fail?.(job.ask);
        if (bad) return { state: 'failed', ...bad };
        return { state: 'done', made: fakeMade(job.ask) };
      },
    };
  };
  return { text: one('text'), image: one('image'), video: one('video'), sound: one('sound'), compose: one('compose') };
}

function fakeMade(ask: Ask): Made {
  if (ask.task === 'script') return { data: fakeScript(ask.input as { idea: string; seconds: number }) };
  if (ask.capability === 'sound') return { data: { seconds: ask.seconds ?? 0 }, file: card('#3b2f63', 'SOUND', ask, '1:1') };
  if (ask.capability === 'compose') return { data: ask.input, file: card('#1f4d3a', 'FINAL', ask, ask.aspect) };
  if (ask.capability === 'video') return { data: { seconds: ask.seconds }, file: card('#5b2333', 'VIDEO', ask, ask.aspect) };
  return { data: {}, file: card('#22405e', 'IMAGE', ask, ask.aspect) };
}

/** A labelled placeholder picture: what was asked for and which reference pictures went in. */
function card(color: string, kind: string, ask: Ask, aspect = '16:9'): MadeFile {
  const [aw, ah] = aspect.split(':').map(Number);
  const w = 640;
  const h = Math.round((w * (ah || 9)) / (aw || 16));
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  const lines = [`${kind} · ${ask.task}${ask.seconds ? ` · ${ask.seconds}s` : ''}`, ...ask.refs.map((r, i) => `ref ${i + 1}: ${r.label}`)];
  const text = lines.map((l, i) => `<text x="24" y="${48 + i * 30}" font-size="${i ? 18 : 24}" fill="#fff" font-family="sans-serif">${esc(l.slice(0, 60))}</text>`).join('');
  return { mime: 'image/svg+xml', encoding: 'utf8', body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/>${text}</svg>` };
}

/** A small but complete script, always the same for the same idea, in the shape checkScript() asks for. */
function fakeScript(input: { idea: string; seconds: number }) {
  const count = Math.max(2, Math.min(8, Math.round(input.seconds / 5)));
  const each = Math.max(3, Math.round(input.seconds / count));
  const characters = [
    { id: 'c1', name: 'Hero', look: 'placeholder lead character', voice: 'bright' },
    { id: 'c2', name: 'Friend', look: 'placeholder second character', voice: 'calm' },
  ];
  const scenes = [
    { id: 's1', name: 'First place', look: 'placeholder opening place' },
    { id: 's2', name: 'Second place', look: 'placeholder closing place' },
  ];
  const shots = Array.from({ length: count }, (_, i) => ({
    id: 'k' + (i + 1),
    seconds: each,
    scene: i < count / 2 ? 's1' : 's2',
    characters: i % 3 === 2 ? ['c1'] : ['c1', 'c2'],
    picture: `Shot ${i + 1} of "${input.idea}"`,
    camera: '',
    size: i === 0 || i === Math.ceil(count / 2) ? 'wide' : i % 2 ? 'medium' : 'close',
    angle: 'eye',
    move: i % 2 ? 'push' : 'still',
    cut: i === 0 ? 'fade' : 'cut',
    purpose: i === 0 ? 'place' : i === count - 1 ? 'ending' : 'talk',
    why: `Why shot ${i + 1} looks this way.`,
    lines: [{ who: 'c1', text: `Line ${i + 1}.` }, ...(i % 3 === 2 ? [] : [{ who: 'c2', text: 'Reply.' }])],
    sound: '',
    caption: '',
  }));
  return { title: input.idea.slice(0, 40), characters, scenes, shots };
}
