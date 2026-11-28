"""Extrai do SGA do DoW (Dark Crusade) os impactos de bala usados no estalo de abate.
Saída: public/audio/hit_flesh_1..N.wav (carne: abate no corpo) e hit_armor_1..N.wav (armadura pesada: abate na cabeça).
Uso: python tools/dow/export_hits.py
"""
import os, sys, wave
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from sga import SGA
import fda

GAME = r"C:\Program Files (x86)\THQ\Dawn of War - Dark Crusade\W40k\W40kData-Sound-Full.sga"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public', 'audio')
TMP = os.path.join(os.environ.get('TEMP', '.'), 'dow_fda'); os.makedirs(TMP, exist_ok=True)
MAXLEN = 0.6   # s

WANT = {}
for i in range(2, 8): WANT[f'shared/bullet_impacts_flesh/bullet_impact_flesh_{i}.fda'] = f'hit_flesh_{i - 1}'
for i in range(1, 7): WANT[f'shared/bullet_impacts_heavy_armor/bullet_impact_heavy_armor_{i}.fda'] = f'hit_armor_{i}'

def save(name, pcm, rate, peak=0.9):
    x = pcm.astype(float)[:int(MAXLEN * rate)]
    x = x / max(1.0, np.abs(x).max()) * peak * 32767
    n = min(int(0.05 * rate), len(x) // 4); x[-n:] *= np.linspace(1, 0, n)
    with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(np.round(x).astype('<i2').tobytes())
    print(name, round(len(x) / rate, 2), 's')

a = SGA(GAME)
for e in a.files:
    key = e[0].replace('\\', '/')
    for suffix, name in WANT.items():
        if key.endswith(suffix):
            p = os.path.join(TMP, name + '.fda'); open(p, 'wb').write(a.read(e))
            pcm, rate = fda.to_wav(p, os.path.join(TMP, name + '.wav'), 1)
            save(name, pcm[:, 0], rate)
