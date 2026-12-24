// Pictures from the OpenAI Images API, by plain HTTP. With reference pictures the request goes to the
// edit endpoint, which takes them as "this is what it looks like"; without, to the generation endpoint.
// The key is read from a file on the machine that runs the service and is handed to the provider only.

import type { Adapter, Ask, Made } from './adapters.ts';
import { Declined, background } from './background.ts';
import type { Spend } from './spend.ts';

export interface OpenAiOptions {
  /** Hands over the secret at the moment of a call: read from a file in development, from the platform's secrets when hosted. */
  key: () => string;
  spend: Spend;
  load: (file: string) => Promise<{ mime: string; bytes: Uint8Array } | null>;
  model?: string;
  quality?: 'low' | 'medium' | 'high';
  /** US cents one picture costs the user. */
  cents?: number;
  fetcher?: typeof fetch;
}

// US dollars per million tokens. Keep in step with the provider's price page.
const PRICE = { textIn: 5, imageIn: 8, imageOut: 30 };
/** The most one picture is expected to cost, set aside before it is asked for. */
const CEILING = 250_000;

/** Picture size for a shape. Both sides are multiples of 16 and the area is within what the model takes. */
export function pictureSize(aspect: string | undefined): string {
  switch (aspect) {
    case '9:16': return '720x1280';
    case '1:1': return '1024x1024';
    case '4:3': return '1152x864';
    case '3:4': return '864x1152';
    default: return '1280x720';
  }
}

export function openaiImage(options: OpenAiOptions): Adapter {
  const model = options.model ?? 'gpt-image-2.6-flare';
  const go = options.fetcher ?? fetch;

  const work = async (ask: Ask): Promise<Made> => {
    const key = options.key();
    const size = pictureSize(ask.aspect);
    const quality = options.quality ?? 'medium';
    const pictures: { mime: string; bytes: Uint8Array }[] = [];
    for (const ref of ask.refs) {
      const got = await options.load(ref.file);
      // Only bitmap pictures can be handed on: a stand-in drawing is left out.
      if (got && /^image\/(png|jpeg|webp)$/.test(got.mime)) pictures.push(got);
    }
    const book = await options.spend.reserve(ask.task, model, CEILING);
    let cost = CEILING;
    try {
      let res: Response;
      if (pictures.length) {
        const form = new FormData();
        form.set('model', model);
        form.set('prompt', ask.prompt);
        form.set('size', size);
        form.set('quality', quality);
        form.set('output_format', 'png');
        pictures.forEach((p, i) => form.append('image[]', new Blob([p.bytes as BlobPart], { type: p.mime }), `ref${i + 1}.${p.mime.split('/')[1]}`));
        res = await go('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form });
      } else {
        res = await go('https://api.openai.com/v1/images/generations', {
          method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model, prompt: ask.prompt, n: 1, size, quality, output_format: 'png' }),
        });
      }
      const body = (await res.json().catch(() => ({}))) as {
        data?: { b64_json?: string }[]; error?: { message?: string; code?: string };
        usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { text_tokens?: number; image_tokens?: number } };
      };
      if (!res.ok) {
        cost = 0;
        const why = body.error?.message ?? `status ${res.status}`;
        if (res.status === 400 && /moderation|safety|policy/i.test(`${body.error?.code} ${why}`)) throw new Declined(why);
        throw new Error(`the picture service answered ${res.status}: ${why}`);
      }
      const u = body.usage;
      if (u) cost = (u.input_tokens_details?.text_tokens ?? u.input_tokens ?? 0) * PRICE.textIn + (u.input_tokens_details?.image_tokens ?? 0) * PRICE.imageIn + (u.output_tokens ?? 0) * PRICE.imageOut;
      const b64 = body.data?.[0]?.b64_json;
      if (!b64) throw new Error('the picture service sent no picture');
      return { data: { size, refs: pictures.length }, file: { mime: 'image/png', encoding: 'base64', body: b64 } };
    } finally {
      await book(cost);
    }
  };

  return { name: model, limits: { refs: 8, seconds: 0 }, price: () => (options.cents ?? 4) * 10_000, ...background('image', work) };
}
