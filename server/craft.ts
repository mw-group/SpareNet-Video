// What a director knows, in the form the program can use: the choices a shot is made of, the handbook the
// script model writes by, and a check of a finished script against the plainest rules of the trade.
// This file has no Node imports; the pages import it too.

/** How much of the scene the frame holds. */
export const SIZES = ['wide', 'full', 'medium', 'close', 'detail'] as const;
/** Where the camera looks from. */
export const ANGLES = ['eye', 'low', 'high', 'top', 'shoulder'] as const;
/** What the camera does during the take. */
export const MOVES = ['still', 'push', 'pull', 'pan', 'follow', 'orbit', 'handheld'] as const;
/**
 * How the shot is joined to the one before. The first five after 'cut' are made when the film is cut
 * together; the last three are filmed: the two shots are written so that they meet.
 */
export const CUTS = ['cut', 'fade', 'dissolve', 'flash', 'wipe', 'slide', 'match', 'action', 'cover'] as const;
/** Joins the final cut makes by blending the two shots over each other for a moment. */
export const BLENDS = ['dissolve', 'flash', 'wipe', 'slide'];
/** What the shot is in the film for. */
export const PURPOSES = ['place', 'action', 'feeling', 'talk', 'detail', 'ending'] as const;

export const CRAFT = { size: SIZES, angle: ANGLES, move: MOVES, cut: CUTS, purpose: PURPOSES } as const;
export type CraftField = keyof typeof CRAFT;
export const CRAFT_FIELDS = Object.keys(CRAFT) as CraftField[];

export interface Craft { size?: string; angle?: string; move?: string; cut?: string; purpose?: string; why?: string }

/** The words a picture or video model is given for each choice. */
const WORDS: Record<string, Record<string, string>> = {
  size: { wide: 'wide establishing shot showing the whole place', full: 'full shot, the figures seen head to toe', medium: 'medium shot from the waist up', close: 'close-up of the face', detail: 'extreme close-up of one detail' },
  angle: { eye: 'at eye level', low: 'from a low angle looking up', high: 'from a high angle looking down', top: "from directly above, bird's-eye view", shoulder: 'over the shoulder of the nearer figure' },
  move: { still: 'the camera stays still', push: 'the camera slowly pushes in', pull: 'the camera slowly pulls back', pan: 'the camera pans slowly across the scene', follow: 'the camera follows the movement', orbit: 'the camera circles slowly around the subject', handheld: 'slightly shaky handheld camera' },
};

/** Framing and movement of a shot as one phrase for a model: the chosen values first, the free words after. */
export function cameraWords(shot: Craft & { camera?: string }, moving = true): string {
  const parts = [WORDS.size[shot.size ?? ''], WORDS.angle[shot.angle ?? ''], moving ? WORDS.move[shot.move ?? ''] : undefined].filter(Boolean);
  const free = (shot.camera ?? '').trim();
  return [...parts, ...(free ? [free] : [])].join(', ');
}

/** What a video model is told about the ends of a shot when it is joined to its neighbours by the way it is filmed. */
const JOIN_IN: Record<string, string> = {
  match: 'The first moment repeats the shape and position on screen of what the shot before ended on, so the two pictures seem to turn into each other.',
  action: 'The shot begins in the middle of a movement that is already under way, continuing it without a pause.',
  cover: 'The shot begins with the lens fully covered by something dark and close, which moves away at once and reveals the scene.',
};
const JOIN_OUT: Record<string, string> = {
  match: 'The last moment holds on one clear shape in the middle of the frame.',
  action: 'The shot ends while a movement is still going on, before it is finished.',
  cover: 'At the very end something passes close in front of the lens and covers the whole frame.',
};
export function joinWords(shot: Craft, next?: Craft): string {
  return [JOIN_IN[shot.cut ?? ''], JOIN_OUT[next?.cut ?? '']].filter(Boolean).join(' ');
}

/** True when every craft field that is filled in holds one of its allowed values. */
export function craftOk(shot: Craft): boolean {
  return CRAFT_FIELDS.every((f) => shot[f] === undefined || shot[f] === '' || (CRAFT[f] as readonly string[]).includes(shot[f]!)) && (shot.why === undefined || typeof shot.why === 'string');
}

/** The part of the script model's instructions that makes it direct, not only narrate. */
export const HANDBOOK = `Directing. You are also the director: plan every shot the way a careful film director would, and record the plan in the shot's fields.
- "size" is how much the frame holds: "wide" (the whole place, small figures), "full" (figures head to toe), "medium" (waist up), "close" (a face), "detail" (one object, a hand, an eye).
- "angle": "eye" (level, neutral), "low" (looking up: makes the subject strong or tall), "high" (looking down: makes it small or lonely), "top" (straight down), "shoulder" (past one figure at another, for talk).
- "move": "still", "push" (slowly in: attention, feeling grows), "pull" (slowly back: reveal, ending), "pan" (across the place), "follow" (with a moving figure), "orbit" (around the subject), "handheld" (unrest).
- "cut" is how the shot is joined to the one before. Most shots use "cut" (straight on). The others are for moments that earn them, at most one or two in a short film:
  "fade" (up out of black: the first shot, or a real jump in time or place), "dissolve" (one picture melts into the next: time passing, a memory, a gentle change), "flash" (through white: a memory, a dream, a shock), "wipe" (the new picture pushes across: light, playful, meanwhile elsewhere), "slide" (the old picture is pushed out by the new: a change of place with energy),
  "match" (the new shot opens on a shape or position that repeats what the last one ended on), "action" (a movement begun in one shot is finished in the next), "cover" (something passes the lens and hides the picture; the next shot is revealed as it clears).
  For "match", "action" and "cover" both shots must be written for it: say in "picture" of the shot before what it ends on, and in "picture" of this shot what it opens on.
- "purpose" is the one job the shot does: "place" (show where we are), "action" (something is done), "feeling" (what someone feels), "talk" (people speak), "detail" (point at one thing that matters), "ending" (close the film).
- "why" is one short sentence for the film's maker, who is not a film person, saying why the shot is framed this way. Write it in the language of the idea, plainly, without trade words.
Rules of the trade to keep:
- Open each new place with a "wide" or "full" shot so the viewer knows where things are, then move closer.
- Vary the size from shot to shot. Never give three shots in a row the same size, and never follow a shot with one of the same size, angle and people in the same place: change the size by at least one step, or change the angle.
- Go "close" when a feeling matters; keep "wide" for scale, loneliness or calm. The strongest moment of the film gets the closest shot.
- Keep screen direction: once a figure is on the left and another on the right in a place, describe them on the same sides in every shot there, and keep a journey moving the same way across the frame. Say the side in "picture" when two figures share a frame.
- Join shots by what carries over: end a shot on a look, a movement or an object and begin the next on what is looked at, the movement continuing, or the same object.
- Give the film a shape: a beginning that shows who and where, a middle where something changes, an end that lands. Short shots for speed and tension, longer ones for calm and feeling.
- A shot holds one clear action and at most two short lines of speech. Sound in "sound" should support the moment, not just fill it.
- "camera" keeps any further detail of framing or movement that the fields above cannot say; it may be empty.`;

export interface Finding { code: string; shot: string | null; fix?: { shot: string; field: CraftField; value: string } }

interface ShotLike extends Craft { id: string; seconds: number; scene: string; characters: string[]; lines: { text: string }[] }

/**
 * Reads a script the way a director's assistant would and names what breaks the plainest rules. It only
 * sees what is written down: whether two figures really keep their sides can be judged on the pictures only.
 * A script written before shots had these fields is not judged on them.
 */
export function review(script: { shots: ShotLike[] }, seconds?: number): Finding[] {
  const out: Finding[] = [];
  const shots = script.shots;
  const planned = shots.some((k) => k.size);
  const step = (a?: string, b?: string) => Math.abs(SIZES.indexOf(a as never) - SIZES.indexOf(b as never));
  if (planned) {
    const seen = new Set<string>();
    shots.forEach((k, i) => {
      // The first time a place is shown, the viewer has to see where things are.
      if (!seen.has(k.scene) && k.size && k.size !== 'wide' && k.size !== 'full') out.push({ code: 'no_place', shot: k.id, fix: { shot: k.id, field: 'size', value: 'wide' } });
      seen.add(k.scene);
      const a = shots[i - 1];
      const b = shots[i - 2];
      if (a && k.size && a.size === k.size) {
        if (b && b.size === k.size) out.push({ code: 'same_size', shot: k.id, fix: { shot: k.id, field: 'size', value: SIZES[Math.min(SIZES.length - 1, SIZES.indexOf(k.size as never) + 1)] === k.size ? 'medium' : SIZES[Math.min(SIZES.length - 1, SIZES.indexOf(k.size as never) + 1)] } });
        else if (a.scene === k.scene && (a.angle ?? '') === (k.angle ?? '') && a.characters.join() === k.characters.join()) out.push({ code: 'jump', shot: k.id, fix: { shot: k.id, field: 'angle', value: k.angle === 'eye' || !k.angle ? 'shoulder' : 'eye' } });
      }
      if (i > 0 && k.cut === 'fade' && a && a.scene === k.scene) out.push({ code: 'fade_inside', shot: k.id, fix: { shot: k.id, field: 'cut', value: 'cut' } });
    });
    if (shots.length >= 4 && shots.every((k) => !k.move || k.move === 'still')) out.push({ code: 'all_still', shot: null });
    if (shots.length >= 4 && !shots.some((k) => k.size === 'close' || k.size === 'detail')) out.push({ code: 'no_close', shot: null });
    if (shots.length >= 3 && shots.every((k, i) => !i || step(k.size, shots[i - 1].size) === 0)) out.push({ code: 'flat', shot: null });
  }
  for (const k of shots) {
    // About seven letters, or three characters of Chinese or Japanese, can be said in a second.
    const said = k.lines.reduce((n, l) => n + [...l.text].reduce((m, ch) => m + (ch.charCodeAt(0) > 0x2e7f ? 2.3 : 1), 0), 0);
    if (said > k.seconds * 9) out.push({ code: 'talk_long', shot: k.id });
    if (k.lines.length > 3) out.push({ code: 'talk_many', shot: k.id });
  }
  if (seconds) {
    const total = shots.reduce((n, k) => n + k.seconds, 0);
    if (Math.abs(total - seconds) > Math.max(4, seconds * 0.25)) out.push({ code: 'length_off', shot: null });
  }
  return out;
}
