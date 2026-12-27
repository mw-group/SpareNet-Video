"""The final cut of the video service, made with ffmpeg on the machine that runs ComfyUI.

One node, "VideoServiceCut". It takes a plan (which uploaded clips, in which order, how each is joined to the one before,
which music) and writes one film into ComfyUI's output folder. It runs ffmpeg with a fixed set of
arguments built here: nothing in the plan is ever passed on as a command or as a filter, and a file is
only read when it is one this service uploaded into the input folder.

Install: copy this folder into ComfyUI/custom_nodes/ and restart ComfyUI. ffmpeg and ffprobe must be
on the PATH (or name them with the environment variables VIDEO_SERVICE_FFMPEG / VIDEO_SERVICE_FFPROBE).
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import uuid

# Seconds a fade into or out of black takes.
FADE = 0.4
# Seconds two shots lie over each other in a blend, and what each blend is called by ffmpeg's xfade.
BLEND = 0.5
BLENDS = {"dissolve": "fade", "flash": "fadewhite", "wipe": "wipeleft", "slide": "slideleft"}
# How far the music lies below the voices (a plain factor, as ffmpeg's volume filter takes it).
MUSIC_VOLUME = 0.25
# Only files this service uploaded are read: "service-<uuid>.<ext>" directly in the input folder.
NAME = re.compile(r"^service-[0-9a-f-]{36}\.(mp4|webm|mp3|wav|flac|ogg|m4a)$")
MOST_CLIPS = 100
# Subtitles: how they look (fixed here, never taken from the plan), and how much text one shot may carry.
SUBS_NAME = "subs.srt"
SUBS_STYLE = "FontSize=15,Outline=1.2,Shadow=0,MarginV=16,MarginL=24,MarginR=24"
MOST_LINES = 12
MOST_LETTERS = 300
# What the service left in ComfyUI's output/video folder (clips, films, frames for the content check) is taken
# away after this many hours: the service fetched its copy within minutes of each one being made.
KEEP_HOURS = 24
LEFT = re.compile(r"^(service_\d+_?\.(mp4|webm)|service-film-[0-9a-f-]{36}\.mp4|check_\d+_?\.png)$")


class PlanError(Exception):
    pass


def _run(program, args, cwd=None):
    done = subprocess.run([program, *args], capture_output=True, text=True, timeout=1800, cwd=cwd)
    if done.returncode != 0:
        raise RuntimeError(program + ": " + " | ".join(done.stderr.strip().split("\n")[-3:]))
    return done.stdout


def _even(n, low, high):
    if not isinstance(n, int) or isinstance(n, bool) or not low <= n <= high:
        raise PlanError("the picture size is out of range")
    return n - n % 2


def _words(value):
    """One line of subtitle text as it may be written into the file: no line breaks, nothing the renderer reads as a command."""
    if not isinstance(value, str):
        return ""
    text = " ".join(value.replace("{", "(").replace("}", ")").replace("\\", "/").replace("<", "‹").replace(">", "›").split())
    return text[:MOST_LETTERS]


def _stamp(seconds):
    ms = max(0, int(round(seconds * 1000)))
    return "%02d:%02d:%02d,%03d" % (ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, ms % 1000)


def subtitles(shown):
    """The subtitle file for a film. shown = [(start, seconds, lines, caption)] per shot, in film time.

    What is said in a shot goes along the bottom, one line after another for equal parts of the shot;
    the shot's on-screen text stays at the top for the whole shot. Returns "" when there is nothing to show.
    """
    out = []
    for start, seconds, lines, caption in shown:
        if caption:
            # {\an8} puts this one at the top; it is written by this file, never taken from the plan.
            out.append((start, start + seconds, "{\\an8}" + caption))
        each = seconds / len(lines) if lines else 0
        for n, line in enumerate(lines):
            out.append((start + n * each, start + (n + 1) * each - 0.05, line))
    out.sort(key=lambda e: e[0])
    return "".join("%d\n%s --> %s\n%s\n\n" % (n + 1, _stamp(a), _stamp(max(b, a + 0.2)), text) for n, (a, b, text) in enumerate(out))


def cut(plan, input_dir, output_dir, ffmpeg="ffmpeg", ffprobe="ffprobe", keep=False):
    """Joins the plan's clips into one film and returns (file name inside output_dir, seconds).

    plan = {"cuts": [{"file": "service-….mp4", "fade": bool, "how": "dissolve" | "flash" | "wipe" | "slide" (optional),
                      "lines": ["what is said", …] (optional), "caption": "text on screen" (optional)}, …],
            "music": "service-….mp3" or None, "width": 832, "height": 480, "subtitles": bool (optional)}
    """
    # ffmpeg may be started inside another folder (see the subtitles below), so every path is a full one.
    input_dir, output_dir = os.path.abspath(input_dir), os.path.abspath(output_dir)
    cuts = plan.get("cuts")
    if not isinstance(cuts, list) or not 1 <= len(cuts) <= MOST_CLIPS:
        raise PlanError("the plan needs between 1 and %d clips" % MOST_CLIPS)
    width = _even(plan.get("width", 832), 64, 4096)
    height = _even(plan.get("height", 480), 64, 4096)

    def path_of(name):
        if not isinstance(name, str) or not NAME.match(name):
            raise PlanError("not a file of this service")
        path = os.path.join(input_dir, name)
        if not os.path.isfile(path):
            raise PlanError("a file of the plan is missing")
        return path

    clips = []
    for one in cuts:
        path = path_of(one.get("file"))
        streams = _run(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", path])
        if "video" not in streams:
            raise PlanError("a clip has no picture")
        seconds = float(_run(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]).strip() or 0)
        # Whole frames only, so that the lengths added up here are the lengths ffmpeg makes.
        seconds = max(1, round(seconds * 24)) / 24
        how = one.get("how")
        said = one.get("lines")
        lines = [w for w in (_words(l) for l in (said if isinstance(said, list) else [])[:MOST_LINES]) if w]
        clips.append({"path": path, "sound": "audio" in streams, "seconds": seconds, "fade": bool(one.get("fade")), "how": how if isinstance(how, str) else "",
                      "lines": lines, "caption": _words(one.get("caption"))})
    music = path_of(plan["music"]) if plan.get("music") else None

    args = ["-v", "error", "-y"]
    for c in clips:
        args += ["-i", c["path"]]
    if music:
        args += ["-stream_loop", "-1", "-i", music]
    parts = []
    for i, c in enumerate(clips):
        # A shot marked to fade comes up out of black, and the one before it goes down into black.
        into = c["fade"] and i > 0
        out_of = i + 1 < len(clips) and clips[i + 1]["fade"] and c["seconds"] > FADE * 2
        start = "%.3f" % (c["seconds"] - FADE)
        # Every clip is brought to one size, one frame rate and exactly its own length, so that sound and
        # picture stay in step however the clips are joined.
        picture = "scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p" % (width, height, width, height)
        picture += ",tpad=stop_mode=clone:stop_duration=1,trim=duration=%.3f,setpts=PTS-STARTPTS,settb=AVTB" % c["seconds"]
        if into:
            picture += ",fade=t=in:st=0:d=%s" % FADE
        if out_of:
            picture += ",fade=t=out:st=%s:d=%s" % (start, FADE)
        parts.append("[%d:v]%s[v%d]" % (i, picture, i))
        if c["sound"]:
            sound = "aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=%.3f,asetpts=PTS-STARTPTS" % c["seconds"]
            if into:
                sound += ",afade=t=in:st=0:d=%s" % FADE
            if out_of:
                sound += ",afade=t=out:st=%s:d=%s" % (start, FADE)
            parts.append("[%d:a]%s[a%d]" % (i, sound, i))
        else:
            # A silent clip gets silence of its own length.
            parts.append("anullsrc=r=48000:cl=stereo,atrim=0:%.3f[a%d]" % (c["seconds"], i))
    # The clips are joined one after another. A blend lays the start of a clip over the end of the film so
    # far for a moment (the film gets that much shorter); every other join is end to start.
    picture, sound, length = "v0", "a0", clips[0]["seconds"]
    # Where in the film each shot begins, for the subtitles.
    starts = [0.0]
    for i in range(1, len(clips)):
        c = clips[i]
        over = min(BLEND, clips[i - 1]["seconds"] / 2, c["seconds"] / 2)
        if c["how"] in BLENDS and over >= 0.1:
            parts.append("[%s][v%d]xfade=transition=%s:duration=%.3f:offset=%.3f,settb=AVTB[xv%d]" % (picture, i, BLENDS[c["how"]], over, length - over, i))
            parts.append("[%s][a%d]acrossfade=d=%.3f[xa%d]" % (sound, i, over, i))
            starts.append(length - over)
            length += c["seconds"] - over
        else:
            parts.append("[%s][%s][v%d][a%d]concat=n=2:v=1:a=1[cv%d][xa%d];[cv%d]settb=AVTB[xv%d]" % (picture, sound, i, i, i, i, i, i))
            starts.append(length)
            length += c["seconds"]
        picture, sound = "xv%d" % i, "xa%d" % i
    # The subtitles are written into a file of their own in a fresh folder and burnt in from there: ffmpeg is
    # started inside that folder and told only the fixed file name, so no text of the plan ever becomes part of a filter.
    text = subtitles([(starts[i], c["seconds"], c["lines"], c["caption"]) for i, c in enumerate(clips)]) if plan.get("subtitles") else ""
    # An ffmpeg built without the subtitle renderer still makes the film, only without the text.
    if text and " subtitles " not in _run(ffmpeg, ["-hide_banner", "-filters"]):
        text = ""
    work = tempfile.mkdtemp(prefix="video-service-") if text else None
    if work:
        with open(os.path.join(work, SUBS_NAME), "w", encoding="utf-8") as f:
            f.write(text)
    parts.append("[%s]%s[v];[%s]anull[voice]" % (picture, "subtitles=%s:force_style='%s'" % (SUBS_NAME, SUBS_STYLE) if work else "null", sound))
    if music:
        parts.append("[%d:a]aresample=48000,volume=%s[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=0[a]" % (len(clips), MUSIC_VOLUME))

    folder = os.path.join(output_dir, "video")
    os.makedirs(folder, exist_ok=True)
    name = "service-film-%s.mp4" % uuid.uuid4()
    out = os.path.join(folder, name)
    args += ["-filter_complex", ";".join(parts), "-map", "[v]", "-map", "[a]" if music else "[voice]",
             "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out]
    try:
        _run(ffmpeg, args, cwd=work)
    finally:
        if work:
            shutil.rmtree(work, True)
    seconds = float(_run(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).strip() or 0)
    if not keep:
        # The uploads were only for this film: they are taken away again so the input folder does not fill up.
        for path in {c["path"] for c in clips} | ({music} if music else set()):
            try:
                os.remove(path)
            except OSError:
                pass
    return "video/" + name, seconds


def sweep(output_dir, now=None, keep_hours=KEEP_HOURS):
    """Deletes the service's own old files directly in output_dir/video and returns how many went.

    Only names this service's graphs write are touched, never a folder, never anything else in ComfyUI.
    """
    folder = os.path.join(output_dir, "video")
    oldest = (time.time() if now is None else now) - keep_hours * 3600
    gone = 0
    try:
        names = os.listdir(folder)
    except OSError:
        return 0
    for name in names:
        path = os.path.join(folder, name)
        try:
            if LEFT.match(name) and os.path.isfile(path) and not os.path.islink(path) and os.path.getmtime(path) < oldest:
                os.remove(path)
                gone += 1
        except OSError:
            pass
    return gone


class VideoServiceCut:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"plan": ("STRING", {"multiline": True, "default": "{}"})}}

    RETURN_TYPES = ()
    FUNCTION = "run"
    OUTPUT_NODE = True
    CATEGORY = "video service"

    def run(self, plan):
        import folder_paths  # ComfyUI's own module: present only inside ComfyUI.

        try:
            asked = json.loads(plan)
        except ValueError:
            raise PlanError("the plan is not JSON")
        if not isinstance(asked, dict):
            raise PlanError("the plan is not an object")
        made, seconds = cut(
            asked, folder_paths.get_input_directory(), folder_paths.get_output_directory(),
            os.environ.get("VIDEO_SERVICE_FFMPEG", "ffmpeg"), os.environ.get("VIDEO_SERVICE_FFPROBE", "ffprobe"),
        )
        # Tidying up comes after the film, and a problem there never fails the film.
        try:
            sweep(folder_paths.get_output_directory())
        except Exception:
            pass
        subfolder, filename = made.split("/")
        # The same shape ComfyUI's own video saving reports, so one reader serves both.
        return {"ui": {"images": [{"filename": filename, "subfolder": subfolder, "type": "output", "metadata": {"kind": "video", "duration": seconds}}], "animated": (True,)}}

    @classmethod
    def IS_CHANGED(cls, plan):
        # Every request is a new film, even with the same plan: the uploads are gone after the first.
        return float("nan")


NODE_CLASS_MAPPINGS = {"VideoServiceCut": VideoServiceCut}
NODE_DISPLAY_NAME_MAPPINGS = {"VideoServiceCut": "Video service: final cut (ffmpeg)"}
