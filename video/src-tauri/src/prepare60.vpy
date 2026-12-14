# Kaona Video, « Préparer en 60 i/s » (prepare60.rs): the VapourSynth script of one chunk of a pre-render, run by
# the pack's vspipe between two ffmpeg (decode on the card, encode with NVENC):
#
#   ffmpeg (-ss to the chunk's first source frame, -frames:v infr, already within 1920x1088)
#     | vspipe -c y4m -a infr=<n> -a outfr=<m> -a dst=60000/1001 -a settings=<json> prepare60.vpy -
#     | ffmpeg (hevc_nvenc main10, -frames:v outfr)
#
# The input is the y4m of the first ffmpeg on stdin (VapourSynth has no « y4m from a pipe » source: a reading thread
# keeps the last RING frames, as in kaona-api's smooth/smooth.vpy, which this reader comes from). `infr` is the
# chunk's source frames plus one look-ahead frame (the next chunk's first), so that the chunk's last interval is
# interpolated too; `outfr` is exactly the chunk's output frames (chunk length × dst/src, an integer: prepare60.rs
# cuts chunks on multiples of the ratio's denominator), so that chunks put end to end make one even 59.94 stream.
#
# RIFE v4.6 through vs-mlrt (TensorRT, fp16) on the same 1920x1088 engine as the live mode (smooth_local.vpy): never
# built here (the engine is prepared beforehand). « mv »: MVTools FlowFPS on the processor.
# A scene change repeats the source picture (no blend across a cut).

import json
import os
import sys
import threading
from fractions import Fraction

import numpy as np
import vapoursynth as vs

core = vs.core

g = globals()
arg = lambda k, d='': str(g.get(k, d) or d)

with open(arg('settings'), encoding='utf-8') as _f:
    cfg = json.load(_f)

infr = int(arg('infr', '0'))
outfr = int(arg('outfr', '0'))
dst = Fraction(arg('dst', '60000/1001'))
PAD_W, PAD_H = 1920, 1088
RING = 48
AHEAD = 12


class Y4mPipe:
    """The y4m on stdin, read in order by a thread of its own; the RING last frames kept."""

    def __init__(self, f):
        self.f = f
        header = f.readline().decode('ascii', 'replace').split()
        if not header or header[0] != 'YUV4MPEG2':
            raise vs.Error('prepare60.vpy : l’entrée n’est pas du y4m')
        p = {t[0]: t[1:] for t in header[1:]}
        self.w, self.h = int(p['W']), int(p['H'])
        n, d = p['F'].split(':')
        self.fps = (int(n), int(d))
        c = p.get('C', '420jpeg')
        if c.startswith('420p10'):
            self.dtype, self.format = np.uint16, vs.YUV420P10
        elif c.startswith('420'):
            self.dtype, self.format = np.uint8, vs.YUV420P8
        else:
            raise vs.Error(f'prepare60.vpy : format y4m non pris en charge ({c})')
        bps = np.dtype(self.dtype).itemsize
        cw, ch = self.w // 2, self.h // 2
        shapes = [(self.h, self.w), (ch, cw), (ch, cw)]
        self.frame_bytes = (self.w * self.h + 2 * cw * ch) * bps
        self.pool = []
        for _ in range(RING):
            buf = bytearray(self.frame_bytes)
            arr = np.frombuffer(buf, dtype=self.dtype)
            views, at = [], 0
            for shape in shapes:
                size = shape[0] * shape[1]
                views.append(arr[at:at + size].reshape(shape))
                at += size
            self.pool.append((buf, views))
        self.free = list(range(RING))
        self.slot = {}
        self.next = 0
        self.wanted = AHEAD
        self.eof = False
        self.error = None
        self.cond = threading.Condition()
        threading.Thread(target=self._run, name='y4m', daemon=True).start()

    def _fill(self, buf):
        mv = memoryview(buf)
        got = 0
        while got < self.frame_bytes:
            n = self.f.readinto(mv[got:])
            if not n:
                return False
            got += n
        return True

    def _run(self):
        try:
            while True:
                with self.cond:
                    while self.next >= self.wanted:
                        self.cond.wait()
                    if not self.free:
                        oldest = self.next - RING
                        self.free.append(self.slot.pop(oldest))
                    i = self.free.pop()
                line = self.f.readline()
                ok = line.startswith(b'FRAME') and self._fill(self.pool[i][0])
                with self.cond:
                    if not ok:
                        self.free.append(i)
                        self.eof = True
                        self.cond.notify_all()
                        return
                    self.slot[self.next] = i
                    self.next += 1
                    self.cond.notify_all()
        except Exception as e:
            with self.cond:
                self.error = e
                self.eof = True
                self.cond.notify_all()

    def copy_into(self, n, out):
        with self.cond:
            if n + AHEAD + 1 > self.wanted:
                self.wanted = n + AHEAD + 1
                self.cond.notify_all()
            while n >= self.next and not self.eof:
                self.cond.wait()
            if n not in self.slot:
                if n >= self.next and self.slot:
                    n = self.next - 1  # the pipe ended early (the film's last frames): the last one again
                elif self.error is not None:
                    raise vs.Error(f'prepare60.vpy : lecture du tube ({self.error})')
                else:
                    raise vs.Error(f'prepare60.vpy : image {n} déjà sortie de la mémoire (RING={RING})')
            views = self.pool[self.slot[n]][1]
            for p in range(3):
                np.copyto(np.asarray(out[p]), views[p])


def pipe_source():
    pipe = Y4mPipe(sys.stdin.buffer)
    length = infr if infr > 0 else 1
    blank = core.std.BlankClip(format=pipe.format, width=pipe.w, height=pipe.h, length=length,
                               fpsnum=pipe.fps[0], fpsden=pipe.fps[1], keep=True)

    def _frame(n, f):
        out = f.copy()
        pipe.copy_into(n, out)
        return out

    return core.std.ModifyFrame(blank, blank, _frame)


def scene_flags(clip, thr):
    small = core.resize.Bilinear(clip, 320, 180, format=vs.GRAY8)
    st = core.std.PlaneStats(small, small[1:] + small[-1])
    return core.akarin.PropExpr([clip, st], lambda: {'_SceneChangeNext': f'y.PlaneStatsDiff {thr} > 1 0 ?'})


def matrix_of():
    m = str(cfg.get('matrix', '709'))
    return m if m in ('709', '2020ncl', '170m', '470bg') else '709'


def rife(clip, multi):
    vsmlrt_dir = cfg['vsmlrt']
    if not hasattr(core, 'trt'):
        core.std.LoadPlugin(os.path.join(vsmlrt_dir, 'vstrt.dll'))
    if vsmlrt_dir not in sys.path:
        sys.path.insert(0, vsmlrt_dir)
    import vsmlrt

    class _NoBuild:  # the engine is prepared beforehand: never trtexec in the middle of a pre-render
        @staticmethod
        def run(*_a, **_k):
            raise RuntimeError('kaona: moteur TensorRT non préparé')

    if not cfg.get('allowBuild'):  # only the trials build (kaona-spike); the app prepares its engines beforehand
        vsmlrt.subprocess = _NoBuild
    if cfg.get('sceneChange', True):
        clip = scene_flags(clip, float(cfg.get('sceneThreshold', 0.12)))
    w, h = clip.width, clip.height
    mat = matrix_of()
    rgb = core.resize.Bicubic(clip, format=vs.RGBH, matrix_in_s=mat, range_in_s='limited')
    pw, ph = PAD_W - w, PAD_H - h
    if pw or ph:
        rgb = core.std.AddBorders(rgb, right=pw, bottom=ph)
    backend = vsmlrt.Backend.TRT(fp16=True, num_streams=int(cfg.get('streams', 2)), engine_folder=cfg['engines'],
                                 output_format=1, use_cuda_graph=False, log=True)
    model = getattr(vsmlrt.RIFEModel, cfg.get('model', 'v4_6'))
    out = vsmlrt.RIFE(rgb, multi=multi, scale=float(cfg.get('scale', 1.0)), model=model, backend=backend, video_player=True)
    if pw or ph:
        out = core.std.Crop(out, right=pw, bottom=ph)
    return core.resize.Bicubic(out, format=clip.format.id, matrix_s=mat, range_s='limited', dither_type='ordered')


def mvflow(clip):
    sup = core.mv.Super(clip, pel=2, hpad=16, vpad=16)
    bv = core.mv.Analyse(sup, blksize=16, overlap=8, isb=True, chroma=True, search=3, searchparam=2, truemotion=True)
    fv = core.mv.Analyse(sup, blksize=16, overlap=8, isb=False, chroma=True, search=3, searchparam=2, truemotion=True)
    return core.mv.FlowFPS(clip, sup, bv, fv, num=dst.numerator, den=dst.denominator, mask=2, thscd1=400, thscd2=130)


src = pipe_source()
src = core.std.SetFrameProps(src, _FieldBased=0)
src_fps = Fraction(src.fps_num, src.fps_den)
if src.width > PAD_W or src.height > PAD_H:
    raise vs.Error(f'prepare60.vpy : image {src.width}x{src.height} au-delà de {PAD_W}x{PAD_H}')
out = rife(src, dst / src_fps) if cfg.get('engine') == 'rife' else mvflow(src)
out = core.std.AssumeFPS(out, fpsnum=dst.numerator, fpsden=dst.denominator)
if outfr > 0:
    if out.num_frames >= outfr:
        out = out[:outfr]
    else:  # the film's very end: the last picture held
        out = out + out[-1] * (outfr - out.num_frames)
print(f'kaona-prepare60: {src.width}x{src.height} {src_fps} -> {dst}, in {infr}, out {out.num_frames}', file=sys.stderr, flush=True)
out.set_output()
