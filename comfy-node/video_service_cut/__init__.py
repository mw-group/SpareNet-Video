"""The final cut of the video service, made with ffmpeg on the machine that runs ComfyUI.

One node, "VideoServiceCut". It takes a plan (which uploaded clips, in which order, which of them fade,
which music) and writes one film into ComfyUI's output folder. It runs ffmpeg with a fixed set of
arguments built here: nothing in the plan is ever passed on as a command or as a filter, and a file is
only read when it is one this service uploaded into the input folder.

Install: copy this folder into ComfyUI/custom_nodes/ and restart ComfyUI. ffmpeg and ffprobe must be
on the PATH (or name them with the environment variables VIDEO_SERVICE_FFMPEG / VIDEO_SERVICE_FFPROBE).
"""

import json
import os
import re
import subprocess
import uuid

# Seconds a fade into or out of black takes.
FADE = 0.4
# How far the music lies below the voices (a plain factor, as ffmpeg's volume filter takes it).
MUSIC_VOLUME = 0.25
# Only files this service uploaded are read: "service-<uuid>.<ext>" directly in the input folder.
NAME = re.compile(r"^service-[0-9a-f-]{36}\.(mp4|webm|mp3|wav|flac|ogg|m4a)$")
MOST_CLIPS = 100


class PlanError(Exception):
    pass


def _run(program, args):
    done = subprocess.run([program, *args], capture_output=True, text=True, timeout=1800)
    if done.returncode != 0:
        raise RuntimeError(program + ": " + " | ".join(done.stderr.strip().split("\n")[-3:]))
    return done.stdout


def _even(n, low, high):
    if not isinstance(n, int) or isinstance(n, bool) or not low <= n <= high:
        raise PlanError("the picture size is out of range")
    return n - n % 2


def cut(plan, input_dir, output_dir, ffmpeg="ffmpeg", ffprobe="ffprobe", keep=False):
    """Joins the plan's clips into one film and returns (file name inside output_dir, seconds).

    plan = {"cuts": [{"file": "service-….mp4", "fade": bool}, …], "music": "service-….mp3" or None,
            "width": 832, "height": 480}
    """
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
        clips.append({"path": path, "sound": "audio" in streams, "seconds": seconds, "fade": bool(one.get("fade"))})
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
        picture = "scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p" % (width, height, width, height)
        if into:
            picture += ",fade=t=in:st=0:d=%s" % FADE
        if out_of:
            picture += ",fade=t=out:st=%s:d=%s" % (start, FADE)
        parts.append("[%d:v]%s[v%d]" % (i, picture, i))
        if c["sound"]:
            sound = "aresample=48000,aformat=channel_layouts=stereo"
            if into:
                sound += ",afade=t=in:st=0:d=%s" % FADE
            if out_of:
                sound += ",afade=t=out:st=%s:d=%s" % (start, FADE)
            parts.append("[%d:a]%s[a%d]" % (i, sound, i))
        else:
            # A silent clip gets silence of its own length, so that sound and picture stay in step after the join.
            parts.append("anullsrc=r=48000:cl=stereo,atrim=0:%.3f[a%d]" % (c["seconds"], i))
    parts.append("".join("[v%d][a%d]" % (i, i) for i in range(len(clips))) + "concat=n=%d:v=1:a=1[v][voice]" % len(clips))
    if music:
        parts.append("[%d:a]aresample=48000,volume=%s[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=0[a]" % (len(clips), MUSIC_VOLUME))

    folder = os.path.join(output_dir, "video")
    os.makedirs(folder, exist_ok=True)
    name = "service-film-%s.mp4" % uuid.uuid4()
    out = os.path.join(folder, name)
    args += ["-filter_complex", ";".join(parts), "-map", "[v]", "-map", "[a]" if music else "[voice]",
             "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out]
    _run(ffmpeg, args)
    seconds = float(_run(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).strip() or 0)
    if not keep:
        # The uploads were only for this film: they are taken away again so the input folder does not fill up.
        for path in {c["path"] for c in clips} | ({music} if music else set()):
            try:
                os.remove(path)
            except OSError:
                pass
    return "video/" + name, seconds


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
        subfolder, filename = made.split("/")
        # The same shape ComfyUI's own video saving reports, so one reader serves both.
        return {"ui": {"images": [{"filename": filename, "subfolder": subfolder, "type": "output", "metadata": {"kind": "video", "duration": seconds}}], "animated": (True,)}}

    @classmethod
    def IS_CHANGED(cls, plan):
        # Every request is a new film, even with the same plan: the uploads are gone after the first.
        return float("nan")


NODE_CLASS_MAPPINGS = {"VideoServiceCut": VideoServiceCut}
NODE_DISPLAY_NAME_MAPPINGS = {"VideoServiceCut": "Video service: final cut (ffmpeg)"}
