// The final cut: the confirmed clips joined in order into one film, with ffmpeg on the machine that
// runs the service. Every clip is brought to the same size and frame rate first, so clips of different
// origin join cleanly; a clip without sound gets silence. Costs nothing but time.

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Adapter, Ask, Made } from './adapters.ts';
import { background } from './background.ts';
import { HD_MEGAPIXELS, sizeFor } from './comfy.ts';

export interface ComposeOptions {
  load: (file: string) => Promise<{ mime: string; bytes: Uint8Array } | null>;
  ffmpeg?: string;
  ffprobe?: string;
}

/** Seconds a fade into or out of black takes. */
const FADE = 0.4;

const run = (program: string, args: string[]) => new Promise<string>((resolve, reject) => {
  execFile(program, args, { maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => (error ? reject(new Error(`${program}: ${String(stderr).trim().split('\n').slice(-3).join(' | ')}`)) : resolve(String(stdout))));
});

export function ffmpegCompose(options: ComposeOptions): Adapter {
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  const ffprobe = options.ffprobe ?? 'ffprobe';

  const work = async (ask: Ask): Promise<Made> => {
    const input = ask.input as { cuts: { shot: string; seconds: number; file: string | null; fade?: boolean }[]; music: string | null };
    const dir = await mkdtemp(join(tmpdir(), 'video-cut-'));
    try {
      const clips: { path: string; sound: boolean; seconds: number }[] = [];
      for (const [i, cut] of input.cuts.entries()) {
        const got = cut.file ? await options.load(cut.file) : null;
        if (!got || !got.mime.startsWith('video/')) throw new Error(`shot ${cut.shot} has no clip to join`);
        const path = join(dir, `clip${i}.${got.mime === 'video/webm' ? 'webm' : 'mp4'}`);
        await writeFile(path, got.bytes);
        const streams = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', path]);
        const seconds = Number((await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path])).trim()) || cut.seconds;
        clips.push({ path, sound: streams.includes('audio'), seconds });
      }
      // Music is laid under the film only when it is real sound; a stand-in picture is not.
      const music = input.music ? await options.load(input.music) : null;
      const hasMusic = !!music && music.mime.startsWith('audio/');
      if (hasMusic) await writeFile(join(dir, 'music'), music!.bytes);

      const { width, height } = sizeFor(ask.aspect, ask.quality === 'hd' ? HD_MEGAPIXELS : 0.4);
      const args: string[] = ['-v', 'error', '-y'];
      for (const c of clips) args.push('-i', c.path);
      if (hasMusic) args.push('-stream_loop', '-1', '-i', join(dir, 'music'));
      const parts: string[] = [];
      clips.forEach((c, i) => {
        // A shot marked to fade comes up out of black, and the one before it goes down into black.
        const into = input.cuts[i]?.fade ? `,fade=t=in:st=0:d=${FADE}` : '';
        const outOf = input.cuts[i + 1]?.fade && c.seconds > FADE * 2 ? `,fade=t=out:st=${(c.seconds - FADE).toFixed(3)}:d=${FADE}` : '';
        const quiet = (input.cuts[i]?.fade ? `,afade=t=in:st=0:d=${FADE}` : '') + (outOf ? `,afade=t=out:st=${(c.seconds - FADE).toFixed(3)}:d=${FADE}` : '');
        parts.push(`[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p${into}${outOf}[v${i}]`);
        // A silent clip gets silence of its own length, so that sound and picture stay in step after the join.
        parts.push(c.sound ? `[${i}:a]aresample=48000,aformat=channel_layouts=stereo${quiet}[a${i}]` : `anullsrc=r=48000:cl=stereo,atrim=0:${c.seconds.toFixed(3)}[a${i}]`);
      });
      parts.push(clips.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${clips.length}:v=1:a=1[v][voice]`);
      if (hasMusic) parts.push(`[${clips.length}:a]aresample=48000,volume=0.25[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=0[a]`);
      const out = join(dir, 'film.mp4');
      args.push('-filter_complex', parts.join(';'), '-map', '[v]', '-map', hasMusic ? '[a]' : '[voice]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out);
      await run(ffmpeg, args);
      const seconds = Number((await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out])).trim());
      return { data: { seconds, shots: clips.length, music: hasMusic }, file: { mime: 'video/mp4', encoding: 'base64', body: (await readFile(out)).toString('base64') } };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  return { name: 'ffmpeg', limits: { refs: 0, seconds: 0 }, price: () => 0, ...background('compose', work) };
}
