"""Extrai animações do Space Marine de Dawn of War: Dark Crusade e converte para JSON do jogo.
Pré-requisito: tools/dow/ext.py-like (SGA -> space_marine.whm em ANALYSIS). Uso: python tools/dow/bake.py
Saída: public/anims/dow_marine.json — por clipe, por osso: quaternion DELTA no espaço do modelo
(delta = mundo_anim * mundo_repouso^-1, mesmo espaço Y-up do GLB), amostrado a 30 fps.
"""
import json, math, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from anim import parse
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CLIPS = ['run_1', 'run_2', 'run_3', 'fire', 'aim_idle', 'idle_1', 'melee_run', 'cover_run_1',
         'chaos:aim_idle', 'chaos:fire', 'chaos:idle_1',
         'damage', 'die_1', 'die_2', 'die_3', 'die_4']  # prefixo 'chaos:' = chaos_space_marine.whm
FPS = 30
# aim_idle: a raiz bip01 gira 360° em yaw (varredura de mira) -> usa a rotação de repouso da raiz
STRIP_ROOT_ROT = {'aim_idle'}

def qmul(a, b):
    x1,y1,z1,w1 = a; x2,y2,z2,w2 = b
    return np.array([w1*x2+x1*w2+y1*z2-z1*y2, w1*y2-x1*z2+y1*w2+z1*x2, w1*z2+x1*y2-y1*x2+z1*w2, w1*w2-x1*x2-y1*y2-z1*z2])
def qinv(a): return np.array([-a[0], -a[1], -a[2], a[3]])
def slerp(a, b, t):
    a = np.array(a, float); b = np.array(b, float); d = a @ b
    if d < 0: b = -b; d = -d
    if d > 0.9995: r = a + t*(b-a); return r/np.linalg.norm(r)
    th = math.acos(d); return (math.sin((1-t)*th)*a + math.sin(t*th)*b)/math.sin(th)
def sample(keys, t, n):  # keys: (t, comps...), tempo normalizado 0..1
    if not keys: return None
    if t <= keys[0][0] or len(keys) == 1: return np.array(keys[0][1:])
    for i in range(len(keys)-1):
        t0, t1 = keys[i][0], keys[i+1][0]
        if t <= t1:
            u = (t-t0)/(t1-t0) if t1 > t0 else 0
            a, b = keys[i][1:], keys[i+1][1:]
            return slerp(a, b, u) if n == 4 else np.array(a)*(1-u)+np.array(b)*u
    return np.array(keys[-1][1:])

skel = json.load(open(os.path.join(ROOT, 'referencias', 'dow_space_marine', 'marine.json')))['bones']
idx = {b['name']: i for i, b in enumerate(skel)}
def world(local_q):  # lista de quats locais -> quats mundo
    W = [None]*len(skel)
    def get(i):
        if W[i] is None:
            p = skel[i]['parent']; W[i] = local_q[i] if p < 0 else qmul(get(p), local_q[i])
        return W[i]
    return [get(i) for i in range(len(skel))]
rest_q = [np.array(b['quat'], float) for b in skel]
rest_w = world(rest_q)
out = {}
for name in CLIPS:
    base = name.split(':')[-1]
    try: nf, dur, bones, _, _ = parse(base, 'chaos_space_marine' if name.startswith('chaos:') else 'space_marine')
    except Exception as e: print('pulou', name, e); continue
    tr = {b[0]: b for b in bones}
    N = max(nf, 2)
    clip = {'fps': round((N-1)/dur, 3) if dur > 0 else FPS, 'frames': N, 'duration': dur, 'bones': {}, 'root': []}
    allq = []; rootp = []
    for f in range(N):
        t = f/(N-1); lq = list(rest_q)
        for nm, pk, rk, fl in bones:
            if nm in idx and rk: lq[idx[nm]] = sample(rk, t, 4)
        if name.split(':')[-1] in STRIP_ROOT_ROT: lq[0] = rest_q[0]
        allq.append(world(lq))
        b0 = tr.get('bip01'); rp = np.array(skel[0]['pos'])
        if b0 and b0[1]: rp = sample(b0[1], t, 3)
        rootp.append((rp - np.array(skel[0]['pos'])).tolist())
    for nm, i in idx.items():
        arr = []
        for f in range(N):
            d = qmul(allq[f][i], qinv(rest_w[i])); d = d/np.linalg.norm(d)
            arr.append([round(float(v), 5) for v in d])
        # continuidade de sinal
        for k in range(1, N):
            if np.dot(arr[k], arr[k-1]) < 0: arr[k] = [-v for v in arr[k]]
        clip['bones'][nm.replace(' ', '_')] = arr
    clip['root'] = [[round(v, 5) for v in r] for r in rootp]
    out[name] = clip
    print(name, N, 'frames', round(dur, 3), 's')
p = os.path.join(ROOT, 'public', 'anims', 'dow_marine.json')
json.dump(out, open(p, 'w'), separators=(',', ':')); print(p, os.path.getsize(p)//1024, 'KB')
