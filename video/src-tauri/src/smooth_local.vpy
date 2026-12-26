# Kaona Video, « Mode Smooth 60 i/s » en local (mpv.rs, smooth_local_*): the VapourSynth script that mpv's
# `vf=vapoursynth` runs between the decoder and gpu-next. Shipped inside the app (include_str! in mpv.rs) and
# written out beside its settings (kaona_smooth.json) before each use; mpv evaluates it again at every seek.
#
#   - « rife »: RIFE v4.6 through vs-mlrt's TensorRT backend (vstrt.dll, fp16, scale 1.0), on one engine for
#     everything: the picture is brought within 1920x1088 (a 4K film is downscaled to 1920 wide), then padded
#     to exactly 1920x1088. The engine is built beforehand, out of band (`--prepare`, below): during playback
#     this script never lets vs-mlrt start trtexec; without the engine it goes to MVTools instead.
#   - « mv »: MVTools (FlowFPS), on the processor, when there is no Nvidia card or no engine yet.
#   - 24000/1001 -> 60000/1001 (and 30000/1001), 24 / 25 / 30 -> 60; a film already above 47 i/s is left as is.
#   - a scene change repeats the source picture (no blend across a cut): _SceneChangeNext from a luma difference.
#   - the frames are computed ahead of the playback and kept in memory (Lead, below), paused or not, up to a bound
#     drawn from the memory that is free. What is written in the state block for mpv.rs is counted, never estimated.
#
# Run by the pack's own python.exe with `--prepare <settings.json>` it builds the TensorRT engine and writes
# the manifest (kaona-rife.json in the engines folder) that mpv.rs and this script read.
#
# The settings path is written below by mpv.rs (the embedded interpreter lives across evaluations and its
# environment is frozen at its start: a file is the only reliable channel).
KS_SETTINGS = r'@KAONA_SMOOTH_SETTINGS@'

import ctypes
import json
import os
import sys
import threading
import time
from fractions import Fraction

import vapoursynth as vs

# An app without a console has neither sys.stdout nor sys.stderr. VapourSynth flushes both when mpv drops the script (a
# seek, the mode off): without them it stops there, and the script stays in memory with its engine (1.8 GB each time).
for _name in ('stdout', 'stderr'):
    if getattr(sys, _name) is None:
        setattr(sys, _name, open(os.devnull, 'w', encoding='utf-8'))

core = vs.core

MANIFEST = 'kaona-rife.json'
PAD_W, PAD_H = 1920, 1088
# MVTools on the processor: never on a source wider than this (4K): plain playback instead (mpv.rs, same limit).
MV_MAX_W = 1920


def settings(path=None):
    with open(path or KS_SETTINGS, encoding='utf-8') as f:
        return json.load(f)


def engine_key(cfg):
    return f"{cfg.get('model', 'v4_6')}_{PAD_W}x{PAD_H}_fp16_scale1"


def target_fps(src):
    """The output rate: 60000/1001 for the NTSC family (23.976, 29.97), 60/1 otherwise; None: already fluid."""
    if src <= 0 or src > 47:
        return None
    return Fraction(60000, 1001) if src.denominator == 1001 else Fraction(60, 1)


def source_fps(container_fps_value, clip):
    if container_fps_value:
        f = Fraction(container_fps_value).limit_denominator(1001)
        # 23.976023 -> 24000/1001, 29.97 -> 30000/1001
        for n in (24000, 30000, 48000, 60000):
            if abs(float(f) - n / 1001) < 0.0005:
                return Fraction(n, 1001)
        return f
    if clip.fps_num and clip.fps_den:
        return Fraction(clip.fps_num, clip.fps_den)
    return Fraction(24000, 1001)


def fit_within(clip, max_w=PAD_W, max_h=PAD_H):
    """Downscale (never up) so that the picture fits within max_w x max_h, keeping its shape, even sizes."""
    w, h = clip.width, clip.height
    if w <= max_w and h <= max_h:
        return clip
    k = min(max_w / w, max_h / h)
    nw = max(2, int(w * k) // 2 * 2)
    nh = max(2, int(round(h * k / 2)) * 2)
    nw, nh = min(nw, max_w), min(nh, max_h)
    return core.resize.Spline36(clip, nw, nh)


def scene_flags(clip, thr=0.12):
    small = core.resize.Bilinear(clip, 320, 180, format=vs.GRAY8)
    st = core.std.PlaneStats(small, small[1:] + small[-1])
    return core.akarin.PropExpr([clip, st], lambda: {'_SceneChangeNext': f'y.PlaneStatsDiff {thr} > 1 0 ?'})


def load_vsmlrt(cfg, allow_build=False):
    vsmlrt_dir = cfg['vsmlrt']
    if not hasattr(core, 'trt'):
        core.std.LoadPlugin(os.path.join(vsmlrt_dir, 'vstrt.dll'))
    if vsmlrt_dir not in sys.path:
        sys.path.insert(0, vsmlrt_dir)
    import vsmlrt
    if not allow_build:
        # During playback trtexec is never started: an engine missing here would block the film for minutes.
        class _NoBuild:
            @staticmethod
            def run(*_a, **_k):
                raise RuntimeError('kaona: moteur TensorRT non préparé')
        vsmlrt.subprocess = _NoBuild
    return vsmlrt


def rife_backend(vsmlrt, cfg):
    return vsmlrt.Backend.TRT(fp16=True, num_streams=int(cfg.get('streams', 2)), engine_folder=cfg['engines'],
                              output_format=1, use_cuda_graph=False, log=True)


def rife_on_padded(vsmlrt, cfg, rgb, multi):
    """RIFE on an RGBH clip already padded to PAD_W x PAD_H: the one call shared by playback and --prepare,
    so that both name the same engine."""
    model = getattr(vsmlrt.RIFEModel, cfg.get('model', 'v4_6'))
    return vsmlrt.RIFE(rgb, multi=multi, scale=1.0, model=model, backend=rife_backend(vsmlrt, cfg), video_player=True)


def matrix_of(cfg):
    m = str(cfg.get('matrix', '709'))
    return m if m in ('709', '2020ncl', '170m', '470bg') else '709'


def rife(clip, src, dst, cfg):
    vsmlrt = load_vsmlrt(cfg)
    clip = core.std.AssumeFPS(clip, fpsnum=src.numerator, fpsden=src.denominator)
    clip = fit_within(clip)
    if cfg.get('sceneChange', True):
        clip = scene_flags(clip, float(cfg.get('sceneThreshold', 0.12)))
    w, h = clip.width, clip.height
    mat = matrix_of(cfg)
    rgb = core.resize.Bicubic(clip, format=vs.RGBH, matrix_in_s=mat, range_in_s='limited')
    pw, ph = PAD_W - w, PAD_H - h
    if pw or ph:
        rgb = core.std.AddBorders(rgb, right=pw, bottom=ph)
    out = rife_on_padded(vsmlrt, cfg, rgb, Fraction(dst) / Fraction(src))
    if pw or ph:
        out = core.std.Crop(out, right=pw, bottom=ph)
    return core.resize.Bicubic(out, format=clip.format.id, matrix_s=mat, range_s='limited')


def mvflow(clip, src, dst):
    clip = core.std.AssumeFPS(clip, fpsnum=src.numerator, fpsden=src.denominator)
    clip = fit_within(clip)
    sup = core.mv.Super(clip, pel=2, hpad=16, vpad=16)
    bv = core.mv.Analyse(sup, blksize=16, isb=True, chroma=True, search=3, searchparam=2)
    fv = core.mv.Analyse(sup, blksize=16, isb=False, chroma=True, search=3, searchparam=2)
    return core.mv.FlowFPS(clip, sup, bv, fv, num=dst.numerator, den=dst.denominator, mask=2)


# ── The lead: the frames computed before mpv asks for them ──
# mpv keeps only its few concurrent requests ahead. Lead asks for the next frames itself, in order, and hands them
# over when mpv comes to them. mpv goes on feeding the filter while the film is paused: so does the lead, up to its
# bound, then nothing runs any more. A seek makes mpv evaluate this script again: a new Lead starts, empty.
#
# mpv ties each picture to a record (_MP_IMAGE) that points into the film's own picture, which it frees once its input
# window has gone past it. A frame kept longer therefore carries another record, one that points nowhere (safe_record).
# What a picture carries of its own (Dolby Vision, HDR10+, film grain) is lost that way: mpv.rs allows the lead only for
# the films that have none of it (`allowed`). Otherwise nothing is kept and every frame goes with its own record.

# The state block, 64-bit integers shared with mpv.rs (SmoothState), in this order: written here, but for `allowed`.
STATE = ('generation', 'engine', 'fps_num', 'fps_den', 'asked', 'lead', 'limit', 'frame_bytes', 'made', 'held', 'allowed')
ENGINES = {'': 0, 'mv': 1, 'rife': 2}
HELD_MEMORY, HELD_BATTERY = 1, 2

LEAD_MAX_BYTES = 4 << 30    # never more than this for the frames kept
LEAD_MAX_SECONDS = 30
LEAD_MIN_SECONDS = 0.5      # less room than this: no lead at all
LEAD_FREE_FLOOR = 2 << 30   # below this much free memory, nothing more is kept
LOW_BATTERY = 30            # per cent, unplugged
IN_FLIGHT = 8               # frames computed at once for the lead
SPAN = 24                   # the furthest frame asked for beyond the oldest one not done: mpv's input window


class _Memory(ctypes.Structure):
    _fields_ = [('size', ctypes.c_uint32), ('load', ctypes.c_uint32)] + [
        (n, ctypes.c_uint64) for n in ('total', 'free', 'page_total', 'page_free', 'virt_total', 'virt_free', 'ext')]


class _Power(ctypes.Structure):
    _fields_ = [(n, ctypes.c_uint8) for n in ('plugged', 'battery', 'percent', 'saver')] + [
        ('left', ctypes.c_uint32), ('full', ctypes.c_uint32)]


def memory():
    """(total, free) physical memory in bytes; (0, 0) when Windows does not say."""
    m = _Memory()
    m.size = ctypes.sizeof(m)
    return (m.total, m.free) if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)) else (0, 0)


def on_low_battery():
    p = _Power()
    if not ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(p)):
        return False
    return p.plugged == 0 and (p.saver == 1 or p.percent <= LOW_BATTERY)


def lead_limit(total, free, frame_bytes, fps):
    """How many frames may be kept: a quarter of the free memory, an eighth of the machine's, never over the caps."""
    if frame_bytes <= 0 or fps <= 0 or free <= LEAD_FREE_FLOOR:
        return 0
    n = int(min(free // 4, total // 8, LEAD_MAX_BYTES) // frame_bytes)
    return 0 if n < fps * LEAD_MIN_SECONDS else min(n, int(fps * LEAD_MAX_SECONDS))


def frame_size(clip):
    f = clip.format
    chroma = 2 * (clip.width >> f.subsampling_w) * (clip.height >> f.subsampling_h) if f.num_planes > 1 else 0
    return (clip.width * clip.height + chroma) * f.bytes_per_sample


def state_block(cfg):
    """mpv.rs's block, in this same process; a block of our own when the settings are another process's."""
    block = ctypes.c_int64 * len(STATE)
    if cfg.get('state') and cfg.get('pid') == os.getpid():
        return block.from_address(int(cfg['state']))
    return block()


def safe_record(source):
    """The record of the blank picture mpv gives while it evaluates the script (any number: the last one is never
    played): the film's size and colours, and no picture to point to. None in Dolby Vision, where the colours
    themselves point into the first picture: mpv then names no colour matrix (2, unspecified)."""
    try:
        props = source.get_frame(source.num_frames - 1).props
        return props['_MP_IMAGE'] if props.get('_ColorSpace', 2) != 2 else None
    except (vs.Error, KeyError):
        return None


class Lead:
    def __init__(self, clip, fps, state, source):
        self.clip, self.fps, self.state = clip, float(fps), state
        record = safe_record(source)
        # What the lead asks for. A frame asked for from outside is never shared by VapourSynth with the same one asked
        # for by a filter: through this filter, a frame being computed for the lead is not computed again when mpv
        # comes to it.
        self.ahead = core.std.SetFrameProps(clip, _MP_IMAGE=record) if record else None
        self.env = vs.get_current_environment()
        self.lock = threading.Condition()
        self.kept = {}          # number -> frame, not asked for yet
        self.pending = set()    # asked for by the lead, not done
        self.asked = -1         # the last frame mpv asked for
        self.next = 0
        self.stopped = False    # no new frame ahead: the end of the film, or the script is going away
        self.bytes = frame_size(clip)
        self.limit = lead_limit(*memory(), self.bytes, self.fps) if self.ahead else 0
        self.held = 0
        self.checked = 0.0
        # This module's names are already cleared when mpv drops the script: close() holds what it calls.
        self.clock, self.memory, self.on_low_battery = time.monotonic, memory, on_low_battery
        self.slot = {name: i for i, name in enumerate(STATE)}
        self.put(asked=0, lead=0, limit=self.limit, frame_bytes=self.bytes, made=0, held=0)

    def allowed(self):
        return self.state[self.slot['allowed']] == 1

    def put(self, **values):
        for name, value in values.items():
            self.state[self.slot[name]] = int(value)

    def output(self):
        """The clip for mpv: a frame kept when there is one, else the filter itself (no thread ever waits here). A frame
        the lead has asked for never goes out with its own record; without a lead, all do."""
        if not self.limit:
            return core.std.FrameEval(self.clip, self.plain)
        # The few frames just done, for the one mpv asks for at that very moment.
        core.std.SetVideoCache(self.clip, mode=1, fixedsize=1, maxsize=IN_FLIGHT, maxhistory=0)
        blank = core.std.BlankClip(width=16, height=16, format=vs.GRAY8, length=self.clip.num_frames, keep=1)
        kept = core.std.ModifyFrame(self.clip, blank, lambda n, f: self.take(n))
        vs.register_on_destroy(self.close)
        return core.std.FrameEval(self.clip, lambda n: self.pick(n, kept))

    def plain(self, n):
        self.asked = max(self.asked, n)
        self.put(asked=self.asked + 1)
        return self.clip

    def pick(self, n, kept):
        with self.lock:
            self.asked = max(self.asked, n)
            have = n in self.kept
            own = n >= self.next and not self.allowed()
            self.count()
        self.fill()
        return kept if have else self.clip if own else self.ahead

    def take(self, n):
        with self.lock:
            return self.kept.pop(n)

    def count(self):
        """The frames ready right after the last one mpv asked for, without a gap."""
        k = self.asked + 1
        while k in self.kept:
            k += 1
        self.put(asked=self.asked + 1, lead=k - self.asked - 1, held=self.held)

    def check(self):
        """Once a second: the memory left, the battery."""
        now = self.clock()
        if now - self.checked < 1:
            return
        self.checked = now
        total, free = self.memory()
        self.held = (HELD_MEMORY if total and free < LEAD_FREE_FLOOR else 0) | (HELD_BATTERY if self.on_low_battery() else 0)
        self.put(held=self.held)

    def fill(self):
        while True:
            with self.lock:
                if self.stopped or self.asked < 0 or not self.allowed():
                    return
                self.check()
                self.next = max(self.next, self.asked + 1)
                n = self.next
                if self.held or len(self.pending) >= IN_FLIGHT or n > self.asked + self.limit or n >= self.clip.num_frames:
                    return
                if self.pending and n - min(self.pending) > SPAN:
                    return
                self.next = n + 1
                self.pending.add(n)
            self.ahead.get_frame_async(n).add_done_callback(lambda done, n=n: self.done(n, done))

    def done(self, n, future):
        failed = future.exception() is not None
        with self.lock:
            self.pending.discard(n)
            if failed:
                self.stopped = True
            elif not self.stopped and n > self.asked:
                self.kept[n] = future.result()
                self.state[self.slot['made']] += 1
                self.count()
            stopped = self.stopped
            self.lock.notify_all()
        if not stopped:
            with self.env.use():
                self.fill()

    def close(self):
        """mpv drops the script (seek, film closed, mode off): nothing more is asked for, and what is being computed
        is waited for, so that nothing outlives the filter."""
        with self.lock:
            self.stopped = True
            self.kept.clear()
            self.put(lead=0)
            until = self.clock() + 5
            while self.pending and self.clock() < until:
                self.lock.wait(0.05)
            self.kept.clear()


def engine_ready(cfg):
    try:
        with open(os.path.join(cfg['engines'], MANIFEST), encoding='utf-8') as f:
            man = json.load(f)
        return man.get('key') == engine_key(cfg) and os.path.getsize(os.path.join(cfg['engines'], man['engine'])) >= 1024
    except Exception:
        return False


def for_mpv(clip, container_fps_value):
    cfg = settings()
    state = state_block(cfg)
    src = source_fps(container_fps_value, clip)
    dst = target_fps(src)

    def start(engine, out, fps):
        for i in range(1, STATE.index('allowed')):
            state[i] = 0
        state[STATE.index('engine')] = ENGINES[engine]
        state[STATE.index('fps_num')], state[STATE.index('fps_den')] = fps.numerator, fps.denominator
        state[STATE.index('generation')] += 1
        return Lead(out, fps, state, clip).output() if engine else out

    if dst is None:
        return start('', clip, src)
    if cfg.get('engine') == 'rife' and engine_ready(cfg):
        try:
            return start('rife', rife(clip, src, dst, cfg), dst)
        except Exception as e:  # no CUDA, engine refused: the light engine rather than no picture
            print(f'kaona smooth: RIFE indisponible ({e}), MVTools à la place', file=sys.stderr)
    if clip.width > MV_MAX_W:
        print('kaona smooth: 4K sans RIFE, lecture normale (MVTools trop lent)', file=sys.stderr)
        return start('', clip, src)
    return start('mv', mvflow(clip, src, dst), dst)


# ── --prepare: the TensorRT engine, built out of band by the pack's python.exe (mpv.rs, smooth_local_prepare) ──
def prepare(settings_path):
    cfg = settings(settings_path)
    t0 = time.time()
    vsmlrt = load_vsmlrt(cfg, allow_build=True)
    built = []
    real_trtexec = vsmlrt.trtexec

    def trtexec(*a, **k):
        path = real_trtexec(*a, **k)
        built.append(path)
        return path

    vsmlrt.trtexec = trtexec
    print('kaona-prepare: start', flush=True)
    rgb = core.std.BlankClip(width=PAD_W, height=PAD_H, format=vs.RGBH, length=8, fpsnum=24000, fpsden=1001)
    out = rife_on_padded(vsmlrt, cfg, rgb, Fraction(60000, 1001) / Fraction(24000, 1001))
    out.get_frame(1)  # the engine loads and runs once
    if not built:
        raise RuntimeError('aucun moteur TensorRT rendu par vs-mlrt')
    engine = os.path.basename(built[-1])
    manifest = {
        'key': engine_key(cfg),
        'engine': engine,
        'model': cfg.get('model', 'v4_6'),
        'width': PAD_W,
        'height': PAD_H,
        'seconds': round(time.time() - t0, 1),
        'builtAt': int(time.time()),
    }
    tmp = os.path.join(cfg['engines'], MANIFEST + '.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(manifest, f)
    os.replace(tmp, os.path.join(cfg['engines'], MANIFEST))
    print('kaona-prepare: done ' + json.dumps(manifest), flush=True)


if __name__ == '__main__':
    if len(sys.argv) >= 3 and sys.argv[1] == '--prepare':
        try:
            prepare(sys.argv[2])
        except Exception as e:
            print(f'kaona-prepare: error {e}', file=sys.stderr, flush=True)
            sys.exit(1)
        sys.exit(0)
    print('usage: python kaona_smooth.vpy --prepare <settings.json>', file=sys.stderr)
    sys.exit(2)
else:
    for_mpv(video_in, globals().get('container_fps')).set_output()  # noqa: F821 (mpv's globals)
