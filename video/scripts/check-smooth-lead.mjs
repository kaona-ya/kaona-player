// L'avance du mode fluide local (src-tauri/src/smooth_local.vpy, Lead) avec un VapourSynth de papier : l'ordre des images,
// la limite de mémoire, le saut, la batterie faible, l'arrêt, et la fiche que porte chaque image (_MP_IMAGE) : celle d'une
// image gardée n'est jamais celle que mpv a donnée avec l'image du film. Sauté quand Python n'est pas installé. Importé
// par check.mjs.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../src-tauri/src/smooth_local.vpy', import.meta.url));
const code = `
import sys, types, threading
sys.dont_write_bytecode = True

class Future:
    def __init__(self, n): self.n, self.calls, self.finished = n, [], False
    def add_done_callback(self, f): f(self) if self.finished else self.calls.append(f)
    def exception(self): return None
    def result(self): return Frame(self.n, **self.props)
    def finish(self):
        self.finished = True
        for f in self.calls: f(self)

class Frame:
    def __init__(self, n, **props): self.n, self.props = n, props
    def __eq__(self, other): return isinstance(other, Frame) and self.n == other.n and self.props == other.props

# Ce que mpv donne : chaque image avec sa fiche ; pendant qu'il évalue le script, une image vide, avec une fiche à elle.
BLANK = b'fiche vide'
class Clip:
    def __init__(self, frames=2000, matrix=1): self.num_frames, self.width, self.height, self.asked, self.matrix = frames, 1920, 1080, [], matrix
    format = types.SimpleNamespace(subsampling_w=1, subsampling_h=1, num_planes=3, bytes_per_sample=1)
    def get_frame(self, n): return Frame(n, _MP_IMAGE=BLANK, _ColorSpace=self.matrix)
    def record(self, n): return b'fiche du film, image %d' % n

class Ahead(Clip):
    def __init__(self): super().__init__(); self.source, self.props = None, {}
    def record(self, n): return self.props.get('_MP_IMAGE', self.source.record(n))
    def get_frame_async(self, n):
        f = Future(n); f.props = {'_MP_IMAGE': self.record(n)}; self.asked.append(f); return f
def with_props(clip, **props):
    ahead.source, ahead.props = clip, props
    return ahead

ahead = Ahead()
class Env:
    def use(self): return self
    def __enter__(self): return self
    def __exit__(self, *a): return False
std = types.SimpleNamespace(SetFrameProps=with_props, SetVideoCache=lambda *a, **k: None, BlankClip=lambda **k: 'vide',
    ModifyFrame=lambda c, clips, selector: selector, FrameEval=lambda c, f: f)
vs = types.ModuleType('vapoursynth')
vs.core, vs.GRAY8, vs.get_current_environment, vs.register_on_destroy = types.SimpleNamespace(std=std), 0, Env, lambda f: ends.append(f)
vs.Error = type('Error', (Exception,), {})
ends = []
sys.modules['vapoursynth'] = vs
g = {'__name__': 'essai'}
source = open(sys.argv[1], encoding='utf-8').read().split("if __name__ == '__main__':")[0]
# L'appli n'a pas de console : le script donne une sortie à Python, sans quoi VapourSynth ne le libère pas.
console, sys.stdout, sys.stderr = (sys.stdout, sys.stderr), None, None
exec(compile(source, 'smooth_local.vpy', 'exec'), g)
assert sys.stdout is not None and sys.stderr is not None, 'pas de sortie : le script resterait en mémoire'
sys.stdout.flush(); sys.stderr.flush()
sys.stdout, sys.stderr = console

GB = 1 << 30
limit = g['lead_limit']
HD = 1920 * 1080 * 3 // 2
assert g['frame_size'](Clip()) == HD
assert limit(64 * GB, 40 * GB, HD, 60) * HD <= 4 * GB, 'jamais plus de 4 Go'
assert limit(16 * GB, 8 * GB, HD, 60) * HD <= 2 * GB, 'un huitième de la machine, un quart de ce qui est libre'
assert limit(8 * GB, 3 * GB, HD, 60) * HD <= GB
assert limit(8 * GB, 2 * GB, HD, 60) == 0, 'mémoire trop juste : aucune avance'
assert limit(0, 0, HD, 60) == 0, 'mémoire inconnue : aucune avance'
assert limit(512 * GB, 400 * GB, HD // 100, 60) == 1800, 'trente secondes au plus'

now = {'low': False, 'free': 40 * GB}
g['memory'] = lambda: (64 * GB, now['free'])
g['on_low_battery'] = lambda: now['low']
names = g['STATE']
def make(allowed=1, matrix=1):
    ahead.asked.clear()
    state = [0] * len(names)
    state[names.index('allowed')] = allowed
    lead = g['Lead'](Clip(), 60, state, Clip(matrix=matrix))
    if lead.limit: lead.limit = 20
    lead.checked = -10
    lead.clock = iter(range(0, 10 ** 6, 2)).__next__
    s = lambda k: state[names.index(k)]
    s.set = lambda k, v: state.__setitem__(names.index(k), v)
    return lead, lead.output(), s

lead, pick, s = make()
assert pick(0).record(0) == BLANK, 'une image demandée pendant que l’avance tourne ne porte plus la fiche du film'
assert [f.n for f in ahead.asked] == list(range(1, 9)), 'huit images à la fois, dans l’ordre'
ahead.asked[1].finish()
assert s('lead') == 0, 'la 2 est prête, pas la 1 : aucune avance comptée'
ahead.asked[0].finish()
assert s('lead') == 2
while any(not f.finished for f in ahead.asked):
    next(f for f in ahead.asked if not f.finished).finish()
assert s('lead') == 20 and len(ahead.asked) == 20, 'la limite atteinte, plus rien ne se calcule'
kept = pick(1)
assert callable(kept) and kept(1, None).n == 1, 'une image gardée est rendue sans être recalculée'
assert all(frame.props['_MP_IMAGE'] == BLANK for frame in lead.kept.values()), 'une image gardée ne porte pas la fiche du film'
assert s('lead') == 19 and ahead.asked[-1].n == 21, 'une place libre, une image de plus'

# Batterie faible ou mémoire presque pleine : plus une image d'avance.
for key, value, held in (('low', True, 2), ('free', GB, 1)):
    was = now[key]; now[key] = value
    n = len(ahead.asked); [f.finish() for f in ahead.asked if not f.finished]; pick(2 if held == 2 else 3)
    assert len(ahead.asked) == n and s('held') == held, (key, s('held'))
    now[key] = was

# Le film fermé ou un saut : tout est rendu, plus rien n'est demandé, même quand une image finit après.
lead, pick, s = make()
ends.clear()
pick = lead.output()
pick(0)
late = list(ahead.asked)
closing = threading.Thread(target=ends[-1]); closing.start()
[f.finish() for f in late]
closing.join(3)
assert not closing.is_alive() and not lead.kept and s('lead') == 0 and len(ahead.asked) == len(late)

# mpv.rs ne le permet pas (ou plus) : rien ne se calcule d'avance, et chaque image garde sa fiche et ses données.
lead, pick, s = make(allowed=0)
assert pick(0) is lead.clip and pick(1) is lead.clip and not ahead.asked and s('lead') == 0
s.set('allowed', 1)
assert pick(2).record(2) == BLANK and len(ahead.asked) == 8, 'permis en route : l’avance part de là'
[f.finish() for f in ahead.asked[:4]]
n = len(ahead.asked)
s.set('allowed', 0)
assert pick(3)(3, None).n == 3 and len(ahead.asked) == n, 'plus permis : ce qui est gardé sert, rien de plus ne se calcule'
assert pick(n + 2).record(n + 2) == BLANK, 'déjà demandée par l’avance'
assert pick(n + 3) is lead.clip, 'au-delà : l’image du film, avec ses données'
# Dolby Vision : mpv ne nomme aucune matrice (2), et la fiche vide elle-même mène à la première image du film.
lead, pick, s = make(matrix=2)
assert s('limit') == 0 and pick(0) is lead.clip and not ahead.asked, 'jamais d’avance, même permise'
print('ok')
`;

const python = ['python3', 'python'].find((p) => spawnSync(p, ['-c', 'print(1)'], { encoding: 'utf8' }).stdout?.trim() === '1');
if (!python) console.log('- Avance du mode fluide local : Python absent, essai sauté');
else {
    const r = spawnSync(python, ['-X', 'utf8', '-I', '-c', code, script], { encoding: 'utf8', timeout: 30000 });
    assert.equal((r.stdout || '').trim(), 'ok', r.stderr || r.error);
    console.log('✓ Avance du mode fluide local : dans l’ordre, bornée par la mémoire, vidée par un saut, arrêtée sur batterie faible et à la fermeture, sans la fiche du film, et jamais sans la permission');
}
