// Video from a ComfyUI server that runs MiniMax H3 (reference pictures to video, with sound).
// ComfyUI is driven through its own HTTP interface: pictures are uploaded, a graph of nodes is queued,
// and the finished clip is fetched once the history shows it. This file has no Node imports.

import type { Adapter, Ask, Progress } from './adapters.ts';

export interface ComfyOptions {
  /** Address of the ComfyUI server, for example http://192.168.1.208:8188 */
  url: string;
  /** Reads a stored picture by the address the service keeps for it. */
  load: (file: string) => Promise<{ mime: string; bytes: Uint8Array } | null>;
  /** Credits one second of video costs the user. */
  perSecond?: number;
  /** Picture area in megapixels. 0.4 is 864 x 480 for a wide picture. */
  megapixels?: number;
  steps?: number;
  models?: Partial<typeof MODELS>;
  fetcher?: typeof fetch;
}

const MODELS = {
  model: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
  text: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
  video: 'minimax_h3_video_vae_fp16.safetensors',
  audio: 'minimax_h3_audio_vae_fp32.safetensors',
};

const FPS = 24;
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
  };
}

const toBase64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export function comfyVideo(options: ComfyOptions): Adapter {
  const base = options.url.replace(/\/+$/, '');
  const go = options.fetcher ?? fetch;
  const settings = { megapixels: options.megapixels ?? 0.4, steps: options.steps ?? 20, models: { ...MODELS, ...options.models } };
  const perSecond = options.perSecond ?? 14;

  return {
    name: 'minimax-h3',
    limits: COMFY_LIMITS,
    price: (ask) => perSecond * Math.ceil(ask.seconds ?? 5),

    async submit(ask) {
      const pictures: string[] = [];
      for (const ref of ask.refs.slice(0, COMFY_LIMITS.refs)) {
        const got = await options.load(ref.file);
        // ComfyUI reads bitmap pictures only: a drawing made of shapes (a stand-in picture) is left out.
        if (!got || !/^image\/(png|jpeg|webp)$/.test(got.mime)) continue;
        const form = new FormData();
        form.set('image', new Blob([got.bytes as BlobPart], { type: got.mime }), `service-${crypto.randomUUID()}.${got.mime.split('/')[1]}`);
        form.set('overwrite', 'true');
        const up = await go(base + '/upload/image', { method: 'POST', body: form });
        if (!up.ok) throw new Error(`the video server did not take a picture (${up.status})`);
        const saved = (await up.json()) as { name: string; subfolder?: string };
        pictures.push(saved.subfolder ? `${saved.subfolder}/${saved.name}` : saved.name);
      }
      const seed = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
      const res = await go(base + '/prompt', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: graphFor(ask, pictures, { ...settings, seed }), client_id: 'video-service' }),
      });
      const body = (await res.json().catch(() => ({}))) as { prompt_id?: string; error?: { message?: string }; node_errors?: unknown };
      if (!res.ok || !body.prompt_id) throw new Error(`the video server turned the job down: ${body.error?.message ?? res.status} ${JSON.stringify(body.node_errors ?? {}).slice(0, 400)}`);
      return body.prompt_id;
    },

    async poll(ticket): Promise<Progress> {
      const res = await go(`${base}/history/${encodeURIComponent(ticket)}`);
      if (!res.ok) return { state: 'running' };
      const entry = ((await res.json()) as Record<string, { status?: { status_str?: string; completed?: boolean; messages?: [string, { exception_message?: string }][] }; outputs?: Record<string, Record<string, { filename: string; subfolder: string; type: string }[]>> }>)[ticket];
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
      const made = Object.values(entry.outputs ?? {}).flatMap((o) => Object.values(o).flat()).find((f) => f && typeof f.filename === 'string' && /\.(mp4|webm)$/i.test(f.filename));
      if (!made) return entry.status?.completed ? { state: 'failed', error: 'the video server finished without a clip' } : { state: 'running' };
      const clip = await go(`${base}/view?filename=${encodeURIComponent(made.filename)}&subfolder=${encodeURIComponent(made.subfolder)}&type=${encodeURIComponent(made.type)}`);
      if (!clip.ok) return { state: 'failed', error: `the clip could not be fetched (${clip.status})` };
      const bytes = new Uint8Array(await clip.arrayBuffer());
      return { state: 'done', made: { file: { mime: made.filename.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4', encoding: 'base64', body: toBase64(bytes) } } };
    },
  };
}
