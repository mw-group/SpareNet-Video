// What gets made, in which order, and what goes into each request. The order is fixed here, in the
// program: a model fills in the content of one node at a time and never decides what comes next.
// This file has no Node imports.

import type { Ask, Capability, Ref } from './adapters.ts';
import { BLENDS, cameraWords, craftOk, joinWords } from './craft.ts';

export const STEPS = ['script', 'characters', 'scenes', 'storyboard', 'videos', 'sound', 'final'] as const;
export type Step = (typeof STEPS)[number];

export interface Script {
  title: string;
  characters: { id: string; name: string; look: string; voice: string }[];
  scenes: { id: string; name: string; look: string }[];
  shots: {
    id: string;
    seconds: number;
    scene: string;
    characters: string[];
    picture: string;
    camera: string;
    /** The director's choices for the shot (see craft.ts). Scripts written before these existed have none. */
    size?: string; angle?: string; move?: string; cut?: string; purpose?: string; why?: string;
    lines: { who: string; text: string }[];
    sound: string;
    caption: string;
  }[];
}

/**
 * Checks what a model returned for the script before anything is built on it. Returns the reason when it
 * is not usable. A real model's answer goes through the same check as the stand-in's.
 */
export function checkScript(value: unknown): string | null {
  const s = value as Script;
  const text = (v: unknown) => typeof v === 'string';
  const id = (v: unknown) => typeof v === 'string' && /^[a-z0-9_-]{1,24}$/i.test(v);
  if (!s || typeof s !== 'object') return 'not an object';
  if (!text(s.title)) return 'title missing';
  if (!Array.isArray(s.characters) || !Array.isArray(s.scenes) || !Array.isArray(s.shots)) return 'lists missing';
  if (!s.scenes.length || !s.shots.length) return 'no scenes or no shots';
  if (s.characters.length > 12 || s.scenes.length > 12 || s.shots.length > 40) return 'too long';
  const unique = (list: { id: string }[]) => new Set(list.map((x) => x.id)).size === list.length;
  for (const c of s.characters) if (!id(c.id) || !text(c.name) || !text(c.look)) return 'bad character';
  for (const c of s.scenes) if (!id(c.id) || !text(c.name) || !text(c.look)) return 'bad scene';
  if (!unique(s.characters) || !unique(s.scenes) || !unique(s.shots)) return 'ids repeat';
  const chars = new Set(s.characters.map((c) => c.id));
  const scenes = new Set(s.scenes.map((c) => c.id));
  for (const k of s.shots) {
    if (!id(k.id) || !text(k.picture)) return 'bad shot';
    if (!Number.isFinite(k.seconds) || k.seconds < 1 || k.seconds > 60) return 'bad shot length';
    if (!scenes.has(k.scene)) return 'shot in unknown scene';
    if (!Array.isArray(k.characters) || k.characters.some((c) => !chars.has(c))) return 'shot with unknown character';
    if (!Array.isArray(k.lines) || k.lines.some((l) => !text(l.text))) return 'bad lines';
    if (!craftOk(k)) return 'bad shot plan';
  }
  return null;
}

export interface NodeSpec {
  key: string;
  step: Step;
  kind: string;
  title: string;
  /** Keys of the nodes that must be confirmed first. */
  needs: string[];
}

export const SCRIPT_KEY = 'script';

/** How many lines each character speaks: the lead is the one who speaks most. */
function spoken(script: Script): Map<string, number> {
  const n = new Map<string, number>(script.characters.map((c) => [c.id, 0]));
  for (const k of script.shots) for (const l of k.lines) n.set(l.who, (n.get(l.who) ?? 0) + 1);
  return n;
}

/** A shot's characters, the most talkative first. */
function cast(script: Script, shot: Script['shots'][number]): string[] {
  const n = spoken(script);
  return [...shot.characters].sort((a, b) => (n.get(b) ?? 0) - (n.get(a) ?? 0));
}

/** Every node a confirmed script leads to. The script node itself is not in the list. */
/** `music` false leaves the music out: there is nothing that can make it, and the film is cut without it. */
export function expand(script: Script, music = true): NodeSpec[] {
  const out: NodeSpec[] = [];
  for (const c of script.characters) {
    out.push({ key: `char:${c.id}:design`, step: 'characters', kind: 'character_design', title: c.name, needs: [SCRIPT_KEY] });
    out.push({ key: `char:${c.id}:turn`, step: 'characters', kind: 'character_turn', title: c.name, needs: [`char:${c.id}:design`] });
    out.push({ key: `char:${c.id}:faces`, step: 'characters', kind: 'character_faces', title: c.name, needs: [`char:${c.id}:design`] });
  }
  for (const s of script.scenes) {
    out.push({ key: `scene:${s.id}:main`, step: 'scenes', kind: 'scene_main', title: s.name, needs: [SCRIPT_KEY] });
    out.push({ key: `scene:${s.id}:views`, step: 'scenes', kind: 'scene_views', title: s.name, needs: [`scene:${s.id}:main`] });
  }
  script.shots.forEach((k, i) => {
    const people = cast(script, k);
    const needs = [`scene:${k.scene}:main`, ...people.map((c) => `char:${c}:design`)];
    if (people[0]) needs.push(`char:${people[0]}:turn`);
    out.push({ key: `shot:${k.id}:board`, step: 'storyboard', kind: 'board', title: String(i + 1), needs });
    out.push({ key: `shot:${k.id}:video`, step: 'videos', kind: 'shot', title: String(i + 1), needs: [`shot:${k.id}:board`] });
  });
  if (music) out.push({ key: 'music', step: 'sound', kind: 'music', title: '', needs: [SCRIPT_KEY] });
  out.push({ key: 'final', step: 'final', kind: 'final', title: '', needs: [...(music ? ['music'] : []), ...script.shots.map((k) => `shot:${k.id}:video`)] });
  return out;
}

export const CAPABILITY: Record<string, Capability> = {
  script: 'text', character_design: 'image', character_turn: 'image', character_faces: 'image',
  scene_main: 'image', scene_views: 'image', board: 'image', shot: 'video', music: 'sound', final: 'compose',
  // Nodes the user adds by hand. A note is not made by a model and has no entry.
  free_image: 'image', free_video: 'video',
};

export interface Project { idea: string; style: string; aspect: string; seconds: number; quality?: string | null; plain?: number | null }
/** The current picture or clip of a needed node, by that node's key. */
export type Upstream = Map<string, { file: string | null }>;

/**
 * Reference pictures for a request, cut to what the model can take. The order is the order of importance:
 * what comes first survives the cut.
 */
function refs(wanted: { key: string; label: string }[], up: Upstream, limit: number): Ref[] {
  const out: Ref[] = [];
  for (const w of wanted) {
    const file = up.get(w.key)?.file;
    if (file && out.length < limit) out.push({ file, label: w.label });
  }
  return out;
}

/** "Picture 1 is ...". Always the same wording, so a model is never left to guess which picture is whom. */
function named(list: Ref[]): string {
  return list.map((r, i) => `Picture ${i + 1} is ${r.label}.`).join(' ');
}

/**
 * The request for one node. Consistency lives here: a character or place is settled once, and every later
 * request carries the settled pictures as references instead of describing the look again in words.
 */
export function buildAsk(key: string, kind: string, project: Project, script: Script | null, up: Upstream, limits: { refs: number; seconds: number }, note = ''): Ask {
  const style = `Style: ${project.style}.`;
  const extra = note ? ` Change asked for: ${note}` : '';
  const base = { capability: CAPABILITY[kind], task: kind, aspect: project.aspect, ...(project.quality === 'hd' ? { quality: 'hd' as const } : {}) };
  if (kind === 'script') {
    return { ...base, prompt: `Write a shot-by-shot script for a ${project.seconds} second film. Idea: ${project.idea}. ${style}${extra}`, refs: [], input: { idea: project.idea, seconds: project.seconds, style: project.style, note } };
  }
  if (!script) throw new Error('no script');
  const [, id] = key.split(':');
  const char = script.characters.find((c) => c.id === id);
  const scene = script.scenes.find((s) => s.id === id);
  const shot = script.shots.find((k) => k.id === id);

  if (kind === 'character_design' && char) {
    return { ...base, aspect: '3:4', prompt: `${style} Full-body design of the character "${char.name}": ${char.look}. Plain background.${extra}`, refs: [] };
  }
  if ((kind === 'character_turn' || kind === 'character_faces') && char) {
    const r = refs([{ key: `char:${char.id}:design`, label: `the character "${char.name}"` }], up, limits.refs);
    const what = kind === 'character_turn' ? 'Front, side and back view of the same character, same clothes, same proportions.' : 'Six facial expressions of the same character: happy, sad, angry, surprised, shy, determined.';
    return { ...base, aspect: '16:9', prompt: `${style} ${named(r)} ${what} Plain background.${extra}`, refs: r };
  }
  if (kind === 'scene_main' && scene) {
    return { ...base, prompt: `${style} The place "${scene.name}": ${scene.look}. No people.${extra}`, refs: [] };
  }
  if (kind === 'scene_views' && scene) {
    const r = refs([{ key: `scene:${scene.id}:main`, label: `the place "${scene.name}"` }], up, limits.refs);
    return { ...base, prompt: `${style} ${named(r)} The same place seen from four other angles. No people.${extra}`, refs: r };
  }
  if (kind === 'board' && shot) {
    const people = cast(script, shot);
    const name = (c: string) => script.characters.find((x) => x.id === c)?.name ?? c;
    const place = script.scenes.find((s) => s.id === shot.scene);
    // The place first, then every character's settled design, then the lead's three views if room is left.
    const wanted = [
      { key: `scene:${shot.scene}:main`, label: `the place "${place?.name ?? shot.scene}"` },
      ...people.map((c) => ({ key: `char:${c}:design`, label: `the character "${name(c)}"` })),
      ...(people[0] ? [{ key: `char:${people[0]}:turn`, label: `the character "${name(people[0])}" from three sides` }] : []),
    ];
    const r = refs(wanted, up, limits.refs);
    return { ...base, prompt: `${style} ${named(r)} The opening frame of one film shot, as a single full-frame picture of one moment: no panels, no split screen, no sequence of poses, no text or lettering. What happens in the shot: ${shot.picture} Show only how the shot begins. Camera: ${cameraWords(shot, false)}. Keep every character and the place exactly as in the pictures.${extra}`, refs: r };
  }
  if (kind === 'shot' && shot) {
    const r = refs([{ key: `shot:${shot.id}:board`, label: 'the opening frame of the shot; keep its characters, place and drawing style' }], up, limits.refs);
    const joined = joinWords(shot, script.shots[script.shots.indexOf(shot) + 1]);
    const said = shot.lines.map((l) => `${script.characters.find((c) => c.id === l.who)?.name ?? l.who}: ${l.text}`).join(' ');
    return { ...base, seconds: Math.min(shot.seconds, limits.seconds), prompt: `${style} ${named(r)} Animate it as one continuous take: ${shot.picture} Camera: ${cameraWords(shot)}.${joined ? ' ' + joined : ''} No subtitles, captions or other text on screen.${said ? ` Spoken: ${said}` : ' Nobody speaks.'}${shot.sound ? ` Sound: ${shot.sound}.` : ''}${extra}`, refs: r };
  }
  if (kind === 'music') {
    const seconds = script.shots.reduce((n, k) => n + k.seconds, 0);
    return { ...base, seconds, prompt: `Background music for a ${seconds} second film: ${project.idea}. ${style}${extra}`, refs: [] };
  }
  if (kind === 'final') {
    const cuts = script.shots.map((k) => ({ shot: k.id, seconds: k.seconds, file: up.get(`shot:${k.id}:video`)?.file ?? null, caption: k.caption, lines: k.lines.map((l) => l.text), ...(k.cut === 'fade' ? { fade: true } : {}), ...(BLENDS.includes(k.cut ?? '') ? { how: k.cut } : {}) }));
    return { ...base, prompt: 'Join the shots in order, lay the music under them.', refs: [], input: { cuts, music: up.get('music')?.file ?? null, subtitles: !project.plain } };
  }
  throw new Error('unknown node ' + key);
}
