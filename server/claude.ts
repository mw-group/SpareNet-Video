// Text from Claude: the script of a film, in the exact shape the rest of the service builds on.
// The key is read from a file on the machine that runs the service and is handed to the provider only:
// it is never logged, never stored in the database and never sent to a browser.

import { existsSync, readFileSync } from 'node:fs';
import type { Adapter, Ask, Made } from './adapters.ts';
import { Declined, background } from './background.ts';
import type { Spend } from './spend.ts';

export interface ClaudeOptions { keyFile: string; spend: Spend; model?: string; credits?: number }

// US dollars per million tokens. Keep in step with the provider's price page.
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-opus-5-6': { input: 4, output: 20 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
};
const MAX_TOKENS = 16000;

const text = { type: 'string' } as const;
const list = (items: object) => ({ type: 'array', items }) as const;
const object = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false }) as const;

/** The script as a JSON Schema. checkScript() in steps.ts checks what the schema cannot say. */
export const SCRIPT_SCHEMA = object({
  title: text,
  characters: list(object({ id: text, name: text, look: text, voice: text })),
  scenes: list(object({ id: text, name: text, look: text })),
  shots: list(object({
    id: text, seconds: { type: 'integer' }, scene: text, characters: list(text), picture: text, camera: text,
    lines: list(object({ who: text, text: text })), sound: text, caption: text,
  })),
});

export const SCRIPT_SYSTEM = `You write the shooting script of a short film that will be produced by picture and video models, one shot at a time. Your script is the single source every later step builds on, so it has to be complete and exact.

How the film is made from your script:
- Each character gets one settled design picture, drawn from "look". Each place gets one settled picture, drawn from its "look". Later pictures reuse these as references, so describe a look once, fully and concretely: age, build, hair, face, clothes, colours, anything that must stay the same. Do not describe a look again inside a shot.
- Each shot becomes one storyboard frame (from "picture" and "camera"), and that frame is then animated into one clip with sound. A clip is one continuous take in one place: no cuts inside a shot.
- The video model produces the voices and sounds of a shot together with the picture, from "lines" and "sound".

Rules:
- ids are short and lower case: characters c1, c2, ...; scenes s1, s2, ...; shots k1, k2, ... in the order they are shown.
- Every shot is 5 to 10 seconds long, in whole seconds, and the lengths add up to the film's length as nearly as these limits allow. A film shorter than 10 seconds is a single shot.
- Use as few characters and places as the idea needs. A character or place that appears in no shot must not be listed.
- "scene" is the id of the shot's place; "characters" lists the ids of everyone visible in the shot.
- "picture" says what is seen and what happens during the shot, in one or two sentences, naming characters by their names. "camera" is the framing and movement, for example "wide shot, slow push in".
- "lines" are the words spoken in the shot, with "who" a character id. Keep them short enough to be said within the shot; a shot may have none. A narrator is a character too if one is needed.
- "sound" describes ambience and effects in a few words. "caption" is on-screen text for the shot, usually empty.
- "voice" describes how a character sounds, in a few words.
- Write "look", "picture", "camera", "sound" and "voice" in English, because the picture models follow English best. Write "title", names, "lines" and "caption" in the language of the idea.
- Follow the requested style in the looks you describe. If a change is asked for, apply it and keep everything else that worked.`;

export function claudeText(options: ClaudeOptions): Adapter {
  const model = options.model ?? 'claude-opus-5-6';
  const price = PRICES[model];
  if (!price) throw new Error(`no price is listed for the text model ${model}`);
  if (!existsSync(options.keyFile)) throw new Error(`the key file is missing: ${options.keyFile}`);
  let client: any = null;

  const work = async (ask: Ask): Promise<Made> => {
    if (ask.task !== 'script') throw new Error('the text model has no instructions for the task ' + ask.task);
    if (!client) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      client = new Anthropic({ apiKey: readFileSync(options.keyFile, 'utf8').trim() });
    }
    const input = ask.input as { idea: string; seconds: number; style: string; note?: string };
    const user = `Idea: ${input.idea}\nLength: ${input.seconds} seconds\nStyle: ${input.style}\nPicture shape: ${ask.aspect ?? '16:9'}${input.note ? `\nChange asked for: ${input.note}` : ''}`;
    // The highest this call can cost: everything going in, counted generously, plus the longest answer allowed.
    const ceiling = Math.ceil(((SCRIPT_SYSTEM.length + user.length + JSON.stringify(SCRIPT_SCHEMA).length) / 2) * price.input + MAX_TOKENS * price.output);
    const book = await options.spend.reserve('script', model, ceiling);
    let cost = ceiling;
    try {
      const message = await client.beta.messages.stream({
        model,
        max_tokens: MAX_TOKENS,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCRIPT_SCHEMA } },
        system: SCRIPT_SYSTEM,
        messages: [{ role: 'user', content: user }],
      }).finalMessage();
      const u = message.usage as Record<string, number | null | undefined>;
      const answered = PRICES[message.model] ?? price;
      cost = ((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)) * answered.input + (u.output_tokens ?? 0) * answered.output;
      if (message.stop_reason === 'refusal') throw new Declined('the text model declined this idea');
      if (message.stop_reason !== 'end_turn') throw new Error('the script was not finished: ' + message.stop_reason);
      const reply = (message.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
      return { data: JSON.parse(reply) };
    } finally {
      await book(cost);
    }
  };

  return { name: model, limits: { refs: 0, seconds: 0 }, price: () => options.credits ?? 2, ...background('text', work) };
}
