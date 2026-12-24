// Text from Claude: the script of a film, in the exact shape the rest of the service builds on.
// The key is read from a file on the machine that runs the service and is handed to the provider only:
// it is never logged, never stored in the database and never sent to a browser.

import { existsSync, readFileSync } from 'node:fs';
import type { Adapter, Ask, Made } from './adapters.ts';
import type { Plan, PlanInput, Planner, Relook, Retake, See, Take } from './engine.ts';
import { Declined, background } from './background.ts';
import type { Spend } from './spend.ts';
import { ANGLES, CUTS, HANDBOOK, MOVES, PURPOSES, SIZES } from './craft.ts';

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
    id: text, seconds: { type: 'integer' }, scene: text, characters: list(text), picture: text,
    size: { type: 'string', enum: SIZES }, angle: { type: 'string', enum: ANGLES }, move: { type: 'string', enum: MOVES }, cut: { type: 'string', enum: CUTS }, purpose: { type: 'string', enum: PURPOSES }, why: text, camera: text,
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
- "picture" says what is seen and what happens during the shot, in one or two sentences, naming characters by their names.
- "lines" are the words spoken in the shot, with "who" a character id. Keep them short enough to be said within the shot; a shot may have none. A narrator is a character too if one is needed.
- "sound" describes ambience and effects in a few words. "caption" is on-screen text for the shot, usually empty.
- "voice" describes how a character sounds, in a few words.
- Write "look", "picture", "camera", "sound" and "voice" in English, because the picture models follow English best. Write "title", names, "lines" and "caption" in the language of the idea.
- Follow the requested style in the looks you describe. If a change is asked for, apply it and keep everything else that worked.
- The idea may come with notes on who the film is for, the feeling it should leave, the lead and what the lead wants, the ending, pictures that must appear, and a way of telling the story ("Storytelling"). Treat them as the maker's wishes and build the film around them; a way of telling that is asked for shapes the order and content of the shots.
- The idea may also come with a "Blueprint": the shot plan of a film the maker liked, as numbered entries "seconds size/angle/move/cut/purpose". Follow it: the same number of shots in the same order, each with the planned size, angle, move, cut and purpose, and the planned lengths (scaled in proportion when the film's length differs). The blueprint says nothing about content: every character, place, action and line comes from the idea alone.

${HANDBOOK}`;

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
    const input0 = input as typeof input & { previous?: unknown };
    const user = `Idea: ${input.idea}\nLength: ${input.seconds} seconds\nStyle: ${input.style}\nPicture shape: ${ask.aspect ?? '16:9'}`
      + (input0.previous ? `\n\nThe script as it is now:\n${JSON.stringify(input0.previous)}\n\nChange asked for: ${input.note}\nReturn the whole script again. Change only what the request needs; keep every other id, look, shot and line exactly as it is, word for word, because pictures already made from them stay in use.` : input.note ? `\nChange asked for: ${input.note}` : '');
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

// ---------------------------------------------------------------------------------------------------
// The planner: reads one sentence of the user and proposes which nodes to make again. It decides nothing
// about order or credits; the service checks its answer and the user applies it.

export const PLAN_SCHEMA = object({ reply: text, actions: list(object({ key: text, note: text })) });

export const PLAN_SYSTEM = `You help a person revise a short film that is produced step by step by picture and video models. The film is a set of nodes; each node is one made thing. You are given the film's script, the list of nodes with their keys, and one message from the person. Answer with a short reply to the person and the list of nodes to make again.

Node keys:
- "script": the whole shooting script. Everything else is built from it.
- "char:<id>:design": the settled look of a character. "char:<id>:turn" its three views, "char:<id>:faces" its expressions.
- "scene:<id>:main": the settled look of a place. "scene:<id>:views" other angles of it.
- "shot:<id>:board": the opening frame of a shot. "shot:<id>:video": the clip animated from that frame.
- "music": background music. "final": the finished film joined from the clips.

How to choose:
- Pick the fewest nodes that carry out the request, and the earliest one in the chain: a changed character look is "char:<id>:design" only; a changed place is "scene:<id>:main" only; a changed picture of one shot is that shot's "board"; a change of movement, speech or sound within a shot is that shot's "video". Everything made from a node you pick is marked out of date automatically and the person decides what to make again, so do not list those nodes yourself.
- Use "script" when the story itself changes: a shot added, removed, reordered or retimed, lines of dialogue rewritten, what happens in a shot rewritten, a character or place added or removed. The script is then written again with only that change; the person looks at it and confirms it, and only what the change touches is marked out of date: new shots, characters and places appear as new things to make, removed ones disappear, and everything else stays as it is. In the note name shots by their number and their id, say where a new shot goes and how long it is, and say that everything else stays word for word.
- A request that changes both the story and a look is done in two rounds, because nothing can be drawn while the script is open: return only "script" for the story now, and say in the reply that the look can be changed with a second message once the new script is confirmed. Do not put a change of look into the script action.
- Never pick "final"; it is made again from the clips by the person.
- Only use keys from the list you were given. A node that was never made cannot be changed; say so instead.
- If the message is a question, answer it in the reply and return no actions. If it is unclear which character, place or shot is meant, ask in the reply and return no actions.

Turning a feeling into a change. The person is usually not a film person and says things like "it is flat", "too fast", "I do not feel anything at the end". Work out what a director would change and put exactly that into the note, in the terms of the script: each shot has "size" (wide, full, medium, close, detail), "angle" (eye, low, high, top, shoulder), "move" (still, push, pull, pan, follow, orbit, handheld), "cut" (cut, fade), "seconds", "picture", "lines" and "sound". For example: flat or boring means more contrast between shot sizes, a close shot at the strongest moment, a moving camera where everything stands still; too fast means longer shots or one shot fewer; too slow means shorter shots or a shot removed; no feeling means a close shot held longer on the face, fewer words, quieter sound; confusing means a wide shot first in each place and the figures kept on their sides; a weak ending means a last shot that pulls back or holds. These are changes of the script, so use "script" for them, name the shots, and say in the reply in plain words what you would change and why, so that the person learns from it.

For each action write "note": the change as one or two plain sentences in English for the model that will make the node again, saying exactly what should be different and what should stay.
Write "reply" in the language of the person's message, in one to three sentences: what will be made again and what will be marked out of date as a result. Do not mention keys or internal words; use the names of characters, places and shot numbers.`;

export function claudePlanner(options: ClaudeOptions): Planner {
  const model = options.model ?? 'claude-opus-5-6';
  const price = PRICES[model];
  if (!price) throw new Error(`no price is listed for the text model ${model}`);
  if (!existsSync(options.keyFile)) throw new Error(`the key file is missing: ${options.keyFile}`);
  let client: any = null;
  return async (input: PlanInput): Promise<Plan> => {
    if (!client) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      client = new Anthropic({ apiKey: readFileSync(options.keyFile, 'utf8').trim() });
    }
    const user = `The film: ${JSON.stringify(input.project)}\n\nScript:\n${JSON.stringify(input.script)}\n\nNodes:\n${input.nodes.map((n) => `${n.key} | ${n.title} | ${n.made ? 'made' : 'not made yet'} | ${n.status}`).join('\n')}\n\nMessage from the person:\n${input.text}`;
    const maxTokens = 4000;
    const ceiling = Math.ceil(((PLAN_SYSTEM.length + user.length) / 2) * price.input + maxTokens * price.output);
    const book = await options.spend.reserve('plan', model, ceiling);
    let cost = ceiling;
    try {
      const message = await client.beta.messages.stream({
        model,
        max_tokens: maxTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'low', format: { type: 'json_schema', schema: PLAN_SCHEMA } },
        system: PLAN_SYSTEM,
        messages: [{ role: 'user', content: user }],
      }).finalMessage();
      const u = message.usage as Record<string, number | null | undefined>;
      const answered = PRICES[message.model] ?? price;
      cost = ((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)) * answered.input + (u.output_tokens ?? 0) * answered.output;
      if (message.stop_reason !== 'end_turn') throw new Error('no usable answer: ' + message.stop_reason);
      const reply = (message.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
      return JSON.parse(reply) as Plan;
    } finally {
      await book(cost);
    }
  };
}

// ---------------------------------------------------------------------------------------------------
// Keeping the script's words in step with a picture that was changed by a request in words.

const RELOOK_SYSTEM = `A film script holds a written description of each character and place. A picture model draws them from that description. The picture of one of them has just been changed on request, and the description has to say the same as the picture again.

You are given the description as it is and the change that was made to the picture. Return the description with the change worked in: replace what the change replaces, add what it adds, and keep every other detail and the wording around it. Write in English, as one paragraph, about the same length as before. Return the description only, with no introduction and no quotation marks.`;

export function claudeRelook(options: ClaudeOptions): Relook {
  const model = options.model ?? 'claude-opus-5-6';
  const price = PRICES[model];
  if (!price) throw new Error(`no price is listed for the text model ${model}`);
  if (!existsSync(options.keyFile)) throw new Error(`the key file is missing: ${options.keyFile}`);
  let client: any = null;
  return async (input) => {
    if (!client) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      client = new Anthropic({ apiKey: readFileSync(options.keyFile, 'utf8').trim() });
    }
    const user = `The ${input.what}: ${input.name}\n\nDescription as it is:\n${input.look}\n\nChange made to the picture:\n${input.change}`;
    const maxTokens = 2000;
    const ceiling = Math.ceil(((RELOOK_SYSTEM.length + user.length) / 2) * price.input + maxTokens * price.output);
    const book = await options.spend.reserve('look', model, ceiling);
    let cost = ceiling;
    try {
      const message = await client.beta.messages.stream({
        model,
        max_tokens: maxTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'low' },
        system: RELOOK_SYSTEM,
        messages: [{ role: 'user', content: user }],
      }).finalMessage();
      const u = message.usage as Record<string, number | null | undefined>;
      const answered = PRICES[message.model] ?? price;
      cost = ((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)) * answered.input + (u.output_tokens ?? 0) * answered.output;
      if (message.stop_reason !== 'end_turn') throw new Error('no usable answer: ' + message.stop_reason);
      return (message.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('').trim();
    } finally {
      await book(cost);
    }
  };
}

// ---------------------------------------------------------------------------------------------------
// Writing the look of a character or place from a picture the user supplied.

const SEE_SYSTEM = `A film script holds a written description of each character and place; a picture model draws them from it. The user has replaced the picture of one of them with a picture of their own, and the description has to say what that picture shows.

You are given the picture and the description as it was. Write the description anew from the picture: for a character the age, build, hair, face, clothes and colours, anything that must stay the same from picture to picture; for a place what it is, what stands where, the light and the colours. Describe the drawing style in a few words at the start, as the old description does. Do not describe the pose, the expression of the moment or the plain background of a design sheet. Keep from the old description only what the picture does not contradict and cannot show (for example the age). Write in English, as one paragraph of about the same length as before. Return the description only, with no introduction and no quotation marks.`;

export function claudeSee(options: ClaudeOptions): See {
  const model = options.model ?? 'claude-opus-5-6';
  const price = PRICES[model];
  if (!price) throw new Error(`no price is listed for the text model ${model}`);
  if (!existsSync(options.keyFile)) throw new Error(`the key file is missing: ${options.keyFile}`);
  let client: any = null;
  return async (input) => {
    if (!client) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      client = new Anthropic({ apiKey: readFileSync(options.keyFile, 'utf8').trim() });
    }
    const user = `The ${input.what}: ${input.name}\n\nDescription as it was:\n${input.look}`;
    const maxTokens = 2000;
    // A picture counts as a few thousand tokens at most, whatever its size in bytes.
    const ceiling = Math.ceil(((SEE_SYSTEM.length + user.length) / 2 + 8000) * price.input + maxTokens * price.output);
    const book = await options.spend.reserve('see', model, ceiling);
    let cost = ceiling;
    try {
      const message = await client.beta.messages.stream({
        model,
        max_tokens: maxTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'low' },
        system: SEE_SYSTEM,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: input.picture.mime, data: Buffer.from(input.picture.bytes).toString('base64') } },
          { type: 'text', text: user },
        ] }],
      }).finalMessage();
      const u = message.usage as Record<string, number | null | undefined>;
      const answered = PRICES[message.model] ?? price;
      cost = ((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)) * answered.input + (u.output_tokens ?? 0) * answered.output;
      if (message.stop_reason !== 'end_turn') throw new Error('no usable answer: ' + message.stop_reason);
      return (message.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('').trim();
    } finally {
      await book(cost);
    }
  };
}

// ---------------------------------------------------------------------------------------------------
// Other ways to film one shot, for a maker who does not know the trade to choose from.

const TAKE_SCHEMA = object({ takes: list(object({ size: { type: 'string', enum: SIZES }, angle: { type: 'string', enum: ANGLES }, move: { type: 'string', enum: MOVES }, camera: text, why: text })) });

const TAKE_SYSTEM = `You are the director of a short film that is produced shot by shot by picture and video models. The maker of the film is not a film person and wants to see other ways one shot could be filmed. You are given the film, its whole script and the id of the shot.

Propose exactly three ways to film that shot that differ clearly from how it is planned now and from each other, each one a sound choice for what the shot has to do in the film and for the shots before and after it. What happens in the shot, who is in it, the place and the words spoken stay as they are: only framing, angle and camera movement change.

${HANDBOOK}

For each way give "size", "angle" and "move" from the values above, "camera" with any further detail in English (it may be empty), and "why": one or two short sentences in the language of the film's idea, in plain words without trade terms, saying what the viewer will feel or notice with this way of filming. Do not write a "cut", "purpose" or anything else.`;

export function claudeRetake(options: ClaudeOptions): Retake {
  const model = options.model ?? 'claude-opus-5-6';
  const price = PRICES[model];
  if (!price) throw new Error(`no price is listed for the text model ${model}`);
  if (!existsSync(options.keyFile)) throw new Error(`the key file is missing: ${options.keyFile}`);
  let client: any = null;
  return async (input) => {
    if (!client) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      client = new Anthropic({ apiKey: readFileSync(options.keyFile, 'utf8').trim() });
    }
    const user = `The film: ${JSON.stringify(input.project)}\n\nScript:\n${JSON.stringify(input.script)}\n\nThe shot to film another way: ${input.shot}`;
    const maxTokens = 3000;
    const ceiling = Math.ceil(((TAKE_SYSTEM.length + user.length) / 2) * price.input + maxTokens * price.output);
    const book = await options.spend.reserve('retake', model, ceiling);
    let cost = ceiling;
    try {
      const message = await client.beta.messages.stream({
        model,
        max_tokens: maxTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'low', format: { type: 'json_schema', schema: TAKE_SCHEMA } },
        system: TAKE_SYSTEM,
        messages: [{ role: 'user', content: user }],
      }).finalMessage();
      const u = message.usage as Record<string, number | null | undefined>;
      const answered = PRICES[message.model] ?? price;
      cost = ((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)) * answered.input + (u.output_tokens ?? 0) * answered.output;
      if (message.stop_reason !== 'end_turn') throw new Error('no usable answer: ' + message.stop_reason);
      const reply = (message.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
      return (JSON.parse(reply) as { takes: Take[] }).takes;
    } finally {
      await book(cost);
    }
  };
}
