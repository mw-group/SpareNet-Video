// The final cut made on the ComfyUI server instead of on the machine that runs the service: the clips are
// uploaded, joined in order by the server's own video nodes, and the film is fetched back. Nothing but the
// ComfyUI address is needed, so the service itself can run where no ffmpeg is. This file has no Node imports.
//
// What it does not do yet, compared with the ffmpeg cut: a shot marked to fade only comes up out of black
// (the shot before it is not taken down, and the sound is not faded), and clips are expected to share one
// size and frame rate, as the clips this service makes do.

import type { Adapter, Ask } from './adapters.ts';
import { HD_MEGAPIXELS, comfyPoll, comfyQueue, comfyUpload, reaching, sizeFor, withHeaders } from './comfy.ts';

export interface ComfyComposeOptions {
  url: string;
  /**
   * 'nodes' joins with the nodes ComfyUI ships (nothing to install there, but only the simple fade).
   * 'ffmpeg' hands the plan to this service's own node (comfy-node/video_service_cut), which runs ffmpeg on that
   * machine and so cuts exactly like the ffmpeg cut on this machine: both halves of a fade, faded sound, looped music.
   */
  how?: 'nodes' | 'ffmpeg';
  /** Sent with every request, for a server behind an access gate. */
  headers?: Record<string, string>;
  load: (file: string) => Promise<{ mime: string; bytes: Uint8Array } | null>;
  fetcher?: typeof fetch;
}

/** Frames a shot takes to come up out of black: 0.4 s at 24 frames a second. */
const FADE_FRAMES = 10;
/** How far below the voices the music lies, in decibels. */
const MUSIC_DB = -12;

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

/** The node graph for one film. `clips` and `music` are names of uploaded files; `fade` marks a clip that comes up out of black. */
export function composeGraph(clips: { name: string; fade?: boolean }[], music: string | null, seconds: number): Graph {
  const g: Graph = {};
  const joined: Record<string, unknown> = {};
  if (clips.some((c) => c.fade)) g.black = { class_type: 'EmptyImage', inputs: { width: 64, height: 64, batch_size: 1, color: 0 } };
  clips.forEach((clip, i) => {
    g[`in${i}`] = { class_type: 'LoadVideo', inputs: { file: clip.name } };
    let from = `in${i}`;
    if (clip.fade) {
      // The first frames are taken out one by one, each mixed with black a little less than the one before,
      // and put back in front of the rest. Only this clip is unpacked into frames; the others stay as they are.
      g[`p${i}`] = { class_type: 'GetVideoComponents', inputs: { video: [from, 0] } };
      let head = '';
      for (let f = 0; f < FADE_FRAMES; f++) {
        g[`f${i}_${f}`] = { class_type: 'ImageFromBatch', inputs: { image: [`p${i}`, 0], batch_index: f, length: 1 } };
        g[`d${i}_${f}`] = { class_type: 'ImageBlend', inputs: { image1: [`f${i}_${f}`, 0], image2: ['black', 0], blend_factor: Number((1 - (f + 0.5) / FADE_FRAMES).toFixed(3)), blend_mode: 'normal' } };
        if (head) g[`h${i}_${f}`] = { class_type: 'ImageBatch', inputs: { image1: [head, 0], image2: [`d${i}_${f}`, 0] } };
        head = head ? `h${i}_${f}` : `d${i}_${f}`;
      }
      g[`r${i}`] = { class_type: 'ImageFromBatch', inputs: { image: [`p${i}`, 0], batch_index: FADE_FRAMES, length: 4096 } };
      g[`a${i}`] = { class_type: 'ImageBatch', inputs: { image1: [head, 0], image2: [`r${i}`, 0] } };
      g[`v${i}`] = { class_type: 'CreateVideo', inputs: { images: [`a${i}`, 0], audio: [`p${i}`, 1], fps: [`p${i}`, 2] } };
      from = `v${i}`;
    }
    joined[`videos.video${i}`] = [from, 0];
  });
  g.join = { class_type: 'ConcatenateVideo', inputs: { ...joined, codec: 'h264' } };
  let film = 'join';
  if (music) {
    // The music is cut to the film's length, turned down and laid under the sound the clips carry.
    g.parts = { class_type: 'GetVideoComponents', inputs: { video: ['join', 0] } };
    g.music = { class_type: 'LoadAudio', inputs: { audio: music } };
    g.cut = { class_type: 'TrimAudioDuration', inputs: { audio: ['music', 0], start_index: 0, duration: Number(seconds.toFixed(2)) } };
    g.quiet = { class_type: 'AudioAdjustVolume', inputs: { audio: ['cut', 0], volume: MUSIC_DB } };
    g.mix = { class_type: 'AudioMerge', inputs: { audio1: ['parts', 1], audio2: ['quiet', 0], merge_method: 'add' } };
    g.film = { class_type: 'ConcatenateVideo', inputs: { 'videos.video0': ['join', 0], codec: 'h264', complete_audio: ['mix', 0] } };
    film = 'film';
  }
  g.save = { class_type: 'SaveVideo', inputs: { video: [film, 0], filename_prefix: 'video/service-film', format: 'mp4', codec: 'h264' } };
  return g;
}

/** The request to this service's own node: the whole plan as one piece of text. */
export function ffmpegGraph(clips: { name: string; fade?: boolean; how?: string; lines?: string[]; caption?: string }[], music: string | null, size: { width: number; height: number }, subtitles = false): Graph {
  return { save: { class_type: 'VideoServiceCut', inputs: { plan: JSON.stringify({ cuts: clips.map((c) => ({ file: c.name, fade: !!c.fade, ...(c.how ? { how: c.how } : {}), ...(subtitles && c.lines?.length ? { lines: c.lines } : {}), ...(subtitles && c.caption ? { caption: c.caption } : {}) })), music, ...size, ...(subtitles ? { subtitles: true } : {}) }) } } };
}

const EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/flac': 'flac', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };

export function comfyCompose(options: ComfyComposeOptions): Adapter {
  const base = options.url.replace(/\/+$/, '');
  const go = withHeaders(options.headers, options.fetcher ?? fetch);
  const hand = reaching(go);
  // What the finished film is made of, remembered from the moment it was queued until it is fetched.
  const facts = new Map<string, { shots: number; music: boolean; seconds: number }>();

  return {
    name: options.how === 'ffmpeg' ? 'comfy-ffmpeg' : 'comfy-cut',
    limits: { refs: 0, seconds: 0 },
    price: () => 0,

    async submit(ask: Ask) {
      const input = ask.input as { cuts: { shot: string; seconds: number; file: string | null; fade?: boolean; how?: string; lines?: string[]; caption?: string }[]; music: string | null; subtitles?: boolean };
      const clips: { name: string; fade?: boolean; how?: string; lines?: string[]; caption?: string }[] = [];
      for (const [i, cut] of input.cuts.entries()) {
        const got = cut.file ? await options.load(cut.file) : null;
        if (!got || !got.mime.startsWith('video/')) throw new Error(`shot ${cut.shot} has no clip to join`);
        // The first shot never fades: there is nothing before it to part from.
        clips.push({ name: await comfyUpload(base, hand, got.bytes, got.mime, EXT[got.mime] ?? 'mp4'), fade: !!cut.fade && i > 0, ...(cut.how && i > 0 ? { how: cut.how } : {}), lines: cut.lines, caption: cut.caption });
      }
      // Music is laid under the film only when it is real sound; a stand-in picture is not.
      const sound = input.music ? await options.load(input.music) : null;
      const music = sound && sound.mime.startsWith('audio/') ? await comfyUpload(base, hand, sound.bytes, sound.mime, EXT[sound.mime] ?? 'mp3') : null;
      const seconds = input.cuts.reduce((n, c) => n + c.seconds, 0);
      const ticket = await comfyQueue(base, hand, options.how === 'ffmpeg' ? ffmpegGraph(clips, music, sizeFor(ask.aspect, ask.quality === 'hd' ? HD_MEGAPIXELS : 0.4), !!input.subtitles) : composeGraph(clips, music, seconds));
      facts.set(ticket, { shots: clips.length, music: !!music, seconds });
      return ticket;
    },

    async poll(ticket) {
      let now: Awaited<ReturnType<typeof comfyPoll>>;
      try { now = await comfyPoll(base, go, ticket); } catch { return { state: 'running' }; }
      if (now.state !== 'done') { if (now.state === 'failed') facts.delete(ticket); return now; }
      const known = facts.get(ticket);
      facts.delete(ticket);
      return { state: 'done', made: { ...now.made, data: { seconds: now.seconds ?? known?.seconds ?? 0, shots: known?.shots ?? 0, music: known?.music ?? false } } };
    },
  };
}
