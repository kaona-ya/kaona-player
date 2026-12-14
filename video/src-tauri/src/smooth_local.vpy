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
#
# Run by the pack's own python.exe with `--prepare <settings.json>` it builds the TensorRT engine and writes
# the manifest (kaona-rife.json in the engines folder) that mpv.rs and this script read.
#
# The settings path is written below by mpv.rs (the embedded interpreter lives across evaluations and its
# environment is frozen at its start: a file is the only reliable channel).
KS_SETTINGS = r'@KAONA_SMOOTH_SETTINGS@'

import json
import os
import sys
import time
from fractions import Fraction

import vapoursynth as vs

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


def engine_ready(cfg):
    try:
        with open(os.path.join(cfg['engines'], MANIFEST), encoding='utf-8') as f:
            man = json.load(f)
        return man.get('key') == engine_key(cfg) and os.path.getsize(os.path.join(cfg['engines'], man['engine'])) >= 1024
    except Exception:
        return False


def for_mpv(clip, container_fps_value):
    cfg = settings()
    src = source_fps(container_fps_value, clip)
    dst = target_fps(src)
    if dst is None:
        return clip
    if cfg.get('engine') == 'rife' and engine_ready(cfg):
        try:
            return rife(clip, src, dst, cfg)
        except Exception as e:  # no CUDA, engine refused: the light engine rather than no picture
            print(f'kaona smooth: RIFE indisponible ({e}), MVTools à la place', file=sys.stderr)
    if clip.width > MV_MAX_W:
        print('kaona smooth: 4K sans RIFE, lecture normale (MVTools trop lent)', file=sys.stderr)
        return clip
    return mvflow(clip, src, dst)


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
