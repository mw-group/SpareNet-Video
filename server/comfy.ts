// Video from a ComfyUI server that runs MiniMax H3 (reference pictures to video, with sound).
// ComfyUI is driven through its own HTTP interface: pictures are uploaded, a graph of nodes is queued,
// and the finished clip is fetched once the history shows it. This file has no Node imports.

import type { Adapter, Ask, Progress } from './adapters.ts';
import { Unreachable } from './background.ts';

export interface ComfyOptions {
  /** Address of the ComfyUI server, for example http://192.168.1.208:8188 */
  url: string;
  /** Reads a stored picture by the address the service keeps for it. */
  load: (file: string) => Promise<{ mime: string; bytes: Uint8Array } | null>;
  /** US cents one second of video costs the user. */
  perSecond?: number;
  /** Picture area in megapixels. 0.4 is 864 x 480 for a wide picture. */
  megapixels?: number;
  /** Picture area for the larger picture. 0.9 is 1280 x 704 for a wide picture. */
  hdMegapixels?: number;
  steps?: number;
  models?: Partial<typeof MODELS>;
  /** Sent with every request, for a server behind an access gate. */
  headers?: Record<string, string>;
  fetcher?: typeof fetch;
}

const MODELS = {
  model: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
  text: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
  video: 'minimax_h3_video_vae_fp16.safetensors',
  audio: 'minimax_h3_audio_vae_fp32.safetensors',
};

const FPS = 24;
/** The larger picture: 1280 x 704 for a wide film. On a 32 GB card a clip takes about twice as long as the standard one. */
export const HD_MEGAPIXELS = 0.9;
/** The model was trained on clips of about 5 to 15 seconds. */
export const COMFY_LIMITS = { refs: 9, seconds: 15 };

/** Frame count for a length in seconds: the model takes 17k + 5 frames only, so the count is rounded up to that grid. */
export function framesFor(seconds: number): number {
  const f = Math.max(5, Math.round(seconds * FPS));
  return f + ((5 - (f % 17)) % 17 + 17) % 17;
}

/** Width and height for a picture shape such as "16:9": the wanted area, both sides a multiple of 32. */
export function sizeFor(aspect: string | undefined, megapixels: number): { width: number; height: number } {
  const m = (aspect ?? '16:9').match(/^(\d+):(\d+)$/);
  const ratio = m ? Number(m[1]) / Number(m[2]) : 16 / 9;
  const snap = (n: number) => Math.max(32, Math.round(n / 32) * 32);
  const height = Math.sqrt((megapixels * 1_000_000) / ratio);
  return { width: snap(height * ratio), height: snap(height) };
}

/** How many frames of a clip are handed to the content check. */
export const PEEKS = 4;

/** Nodes that save a few frames of the clip, spread over its length and at half size, next to the clip itself. */
function peekNodes(frames: number): Record<string, unknown> {
  const nodes: Record<string, unknown> = {};
  for (let i = 0; i < PEEKS; i++) {
    const at = Math.min(frames - 1, Math.floor(((i * 2 + 1) * frames) / (PEEKS * 2)));
    nodes['peek' + i] = { class_type: 'ImageFromBatch', inputs: { image: ['frames', 0], batch_index: at, length: 1 } };
    nodes['small' + i] = { class_type: 'ImageScaleBy', inputs: { image: ['peek' + i, 0], upscale_method: 'area', scale_by: 0.5 } };
    nodes['look' + i] = { class_type: 'SaveImage', inputs: { images: ['small' + i, 0], filename_prefix: 'video/check' } };
  }
  return nodes;
}

/** The node graph for one clip, in the form ComfyUI's /prompt takes. `pictures` are names of uploaded files. */
export function graphFor(ask: Ask, pictures: string[], o: { megapixels: number; steps: number; models: typeof MODELS; seed: number }) {
  const { width, height } = sizeFor(ask.aspect, o.megapixels);
  const refs: Record<string, unknown> = {};
  const loaders: Record<string, unknown> = {};
  pictures.forEach((name, i) => {
    loaders['ref' + i] = { class_type: 'LoadImage', inputs: { image: name } };
    refs['ref_images.ref_image_' + i] = ['ref' + i, 0];
  });
  return {
    ...loaders,
    model: { class_type: 'UNETLoader', inputs: { unet_name: o.models.model, weight_dtype: 'default' } },
    clip: { class_type: 'CLIPLoader', inputs: { clip_name: o.models.text, type: 'minimax', device: 'default' } },
    vae: { class_type: 'VAELoader', inputs: { vae_name: o.models.video } },
    avae: { class_type: 'VAELoader', inputs: { vae_name: o.models.audio } },
    cond: {
      class_type: 'MiniMaxH3ReferenceToVideo',
      inputs: { clip: ['clip', 0], vae: ['vae', 0], audio_vae: ['avae', 0], prompt: ask.prompt, width, height, length: framesFor(ask.seconds ?? 5), ref_image_size: 'match', ...refs },
    },
    noise: { class_type: 'RandomNoise', inputs: { noise_seed: o.seed } },
    guider: { class_type: 'BasicGuider', inputs: { model: ['model', 0], conditioning: ['cond', 0] } },
    sampler: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'res_multistep' } },
    sigmas: { class_type: 'BasicScheduler', inputs: { model: ['model', 0], scheduler: 'simple', steps: o.steps, denoise: 1 } },
    sample: { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['noise', 0], guider: ['guider', 0], sampler: ['sampler', 0], sigmas: ['sigmas', 0], latent_image: ['cond', 1] } },
    frames: { class_type: 'VAEDecode', inputs: { samples: ['sample', 0], vae: ['vae', 0] } },
    sound: { class_type: 'VAEDecodeAudio', inputs: { samples: ['sample', 0], vae: ['avae', 0] } },
    clipOut: { class_type: 'CreateVideo', inputs: { images: ['frames', 0], audio: ['sound', 0], fps: FPS, bit_depth: 8 } },
    save: { class_type: 'SaveVideo', inputs: { video: ['clipOut', 0], filename_prefix: 'video/service', format: 'mp4', codec: 'h264' } },
    ...peekNodes(framesFor(ask.seconds ?? 5)),
  };
}

/**
 * A fetch that adds fixed headers to every request. Used when the ComfyUI server sits behind a gate that lets
 * only callers with a token through: the token travels in headers and is never part of the address.
 */
export function withHeaders(extra: Record<string, string> | undefined, go: typeof fetch = fetch): typeof fetch {
  if (!extra || !Object.keys(extra).length) return go;
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    for (const [k, v] of Object.entries(extra)) headers.set(k, v);
    return go(input, { ...init, headers });
  }) as typeof fetch;
}

/**
 * A fetch for handing a job over: when the server does not answer, or answers that it or its gate is not
 * working, that is said as Unreachable, so that the job waits for the server instead of counting as failed.
 */
export function reaching(go: typeof fetch): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    let res: Response;
    try { res = await go(input, init); } catch (e) { throw new Unreachable('the video server cannot be reached: ' + (e instanceof Error ? e.message : String(e)).slice(0, 120)); }
    if (res.status >= 500 || res.status === 401 || res.status === 403) throw new Unreachable(`the video server cannot be reached (${res.status})`);
    return res;
  }) as typeof fetch;
}

const toBase64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/**
 * Asks the ComfyUI server how a queued job is doing and, once it is through, fetches the film or clip it saved.
 * `seconds` is the length the server measured, when it says so.
 */
export async function comfyPoll(base: string, go: typeof fetch, ticket: string): Promise<Progress & { seconds?: number }> {
  const res = await go(`${base}/history/${encodeURIComponent(ticket)}`);
  if (!res.ok) return { state: 'running' };
  const entry = ((await res.json()) as Record<string, { status?: { status_str?: string; completed?: boolean; messages?: [string, { exception_message?: string }][] }; outputs?: Record<string, Record<string, { filename: string; subfolder: string; type: string; metadata?: { duration?: number } }[]>> }>)[ticket];
  if (!entry) {
    // Not in the history yet: either it waits or runs, or the server lost it (a restart empties the queue).
    const queue = await go(base + '/queue');
    if (!queue.ok) return { state: 'running' };
    const q = (await queue.json()) as { queue_running: unknown[][]; queue_pending: unknown[][] };
    const known = [...q.queue_running, ...q.queue_pending].some((row) => row[1] === ticket);
    return known ? { state: 'running' } : { state: 'failed', error: 'lost' };
  }
  if (entry.status?.status_str === 'error') {
    const why = entry.status.messages?.find((m) => m[0] === 'execution_error')?.[1]?.exception_message ?? 'the video server reported an error';
    return { state: 'failed', error: why.slice(0, 300) };
  }
  // A node that only reads a file lists that file too, as type "input": what the job made is of type "output".
  const made = Object.values(entry.outputs ?? {}).flatMap((o) => Object.values(o).flat()).find((f) => f && typeof f.filename === 'string' && f.type === 'output' && /\.(mp4|webm)$/i.test(f.filename));
  if (!made) return entry.status?.completed ? { state: 'failed', error: 'the video server finished without a clip' } : { state: 'running' };
  const clip = await go(`${base}/view?filename=${encodeURIComponent(made.filename)}&subfolder=${encodeURIComponent(made.subfolder)}&type=${encodeURIComponent(made.type)}`);
  if (!clip.ok) return { state: 'failed', error: `the clip could not be fetched (${clip.status})` };
  const bytes = new Uint8Array(await clip.arrayBuffer());
  // The frames saved for the content check, when the graph asked for them. A frame that cannot be fetched fails the job: unchecked is not shown.
  const peek: { mime: string; encoding: 'base64'; body: string }[] = [];
  for (const f of Object.values(entry.outputs ?? {}).flatMap((o) => Object.values(o).flat()).filter((f) => f && typeof f.filename === 'string' && f.type === 'output' && /\.png$/i.test(f.filename))) {
    const got = await go(`${base}/view?filename=${encodeURIComponent(f.filename)}&subfolder=${encodeURIComponent(f.subfolder)}&type=${encodeURIComponent(f.type)}`);
    if (!got.ok) return { state: 'failed', error: `a frame of the clip could not be fetched (${got.status})` };
    peek.push({ mime: 'image/png', encoding: 'base64', body: toBase64(new Uint8Array(await got.arrayBuffer())) });
  }
  return { state: 'done', ...(made.metadata?.duration ? { seconds: made.metadata.duration } : {}), made: { file: { mime: made.filename.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4', encoding: 'base64', body: toBase64(bytes) }, ...(peek.length ? { peek } : {}) } };
}

/** Puts a file into the ComfyUI server's input folder and returns the name its loader nodes know it by. */
export async function comfyUpload(base: string, go: typeof fetch, bytes: Uint8Array, mime: string, ext: string): Promise<string> {
  const form = new FormData();
  form.set('image', new Blob([bytes as BlobPart], { type: mime }), `service-${crypto.randomUUID()}.${ext}`);
  form.set('overwrite', 'true');
  const up = await go(base + '/upload/image', { method: 'POST', body: form });
  if (!up.ok) throw new Error(`the video server did not take a file (${up.status})`);
  const saved = (await up.json()) as { name: string; subfolder?: string };
  return saved.subfolder ? `${saved.subfolder}/${saved.name}` : saved.name;
}

/** Queues a graph of nodes and returns the ticket to ask about it later. */
export async function comfyQueue(base: string, go: typeof fetch, graph: unknown): Promise<string> {
  const res = await go(base + '/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: graph, client_id: 'video-service' }) });
  const body = (await res.json().catch(() => ({}))) as { prompt_id?: string; error?: { message?: string }; node_errors?: unknown };
  if (!res.ok || !body.prompt_id) throw new Error(`the video server turned the job down: ${body.error?.message ?? res.status} ${JSON.stringify(body.node_errors ?? {}).slice(0, 400)}`);
  return body.prompt_id;
}

export function comfyVideo(options: ComfyOptions): Adapter {
  const base = options.url.replace(/\/+$/, '');
  const go = withHeaders(options.headers, options.fetcher ?? fetch);
  const settings = { megapixels: options.megapixels ?? 0.4, steps: options.steps ?? 20, models: { ...MODELS, ...options.models } };
  const perSecond = options.perSecond ?? 14;
  const hand = reaching(go);

  return {
    name: 'minimax-h3',
    limits: COMFY_LIMITS,
    hd: true,
    price: (ask) => perSecond * 10_000 * Math.ceil(ask.seconds ?? 5),

    async submit(ask) {
      const pictures: string[] = [];
      for (const ref of ask.refs.slice(0, COMFY_LIMITS.refs)) {
        const got = await options.load(ref.file);
        // ComfyUI reads bitmap pictures only: a drawing made of shapes (a stand-in picture) is left out.
        if (!got || !/^image\/(png|jpeg|webp)$/.test(got.mime)) continue;
        pictures.push(await comfyUpload(base, hand, got.bytes, got.mime, got.mime.split('/')[1]!));
      }
      const seed = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
      return comfyQueue(base, hand, graphFor(ask, pictures, { ...settings, ...(ask.quality === 'hd' ? { megapixels: options.hdMegapixels ?? HD_MEGAPIXELS } : {}), seed }));
    },

    async poll(ticket) {
      // A server that does not answer right now may answer the next time: the job stays where it is.
      let p: Awaited<ReturnType<typeof comfyPoll>>;
      try { p = await comfyPoll(base, go, ticket); } catch { return { state: 'running' }; }
      // The graph always saves frames for the content check: a clip that comes without them is not handed on.
      if (p.state === 'done' && !p.made.peek?.length) return { state: 'failed', error: 'the clip came without frames to check' };
      return p;
    },
  };
}
