"""Extrai as vozes (inglês) de Space Marines e Marines do Caos do Dawn of War: Dark Crusade.
Saída: public/audio/voz/<facção>/<unidade>/<categoria>_<n>.mp3 (mono 96 kbps, via ffmpeg) + public/audio/voz/manifest.json
Uso: python tools/dow/export_voices.py
"""
import os, sys, json, re, wave, subprocess
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from sga import SGA
import fda

GAME = r"C:\Program Files (x86)\THQ\Dawn of War - Dark Crusade\W40k\Locale\English\W40kData-Sound-Speech.sga"
FFMPEG = r"C:\Users\lcvb2\OneDrive\Área de Trabalho\editor\EditorVideo\resources\bin\ffmpeg.exe"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public', 'audio', 'voz')
TMP = os.path.join(os.environ.get('TEMP', '.'), 'dow_fda_voz'); os.makedirs(TMP, exist_ok=True)
# facção -> unidades a extrair
UNITS = {
    'space_marines': ['shared', 'force_commander', 'sergeant', 'assault', 'scout', 'terminator'],
    'chaos_marines': ['shared', 'aspiring', 'possessed'],
}
# 'shared' = voz do marine comum (tático etc.), sem EQ. Correção de timbre das vozes de herói do Imperium (soavam "grossas"): corta o grave/“lama” e realça a presença. O Caos fica sem EQ.
EQ = {'space_marines': 'highpass=f=140,equalizer=f=220:t=q:w=1:g=-6,equalizer=f=400:t=q:w=1:g=-3,'
                       'equalizer=f=2800:t=q:w=0.9:g=5,equalizer=f=4800:t=q:w=1:g=3,'
                       'acompressor=threshold=-24dB:ratio=3:attack=5:release=120:makeup=3,alimiter=limit=0.92'}
SKIP = re.compile(r'silence')
a = SGA(GAME)
manifest = {}
for e in a.files:
    key = e[0].replace(chr(92), '/')
    m = re.match(r'sound/speech/races/(space_marines|chaos_marines)/([^/]+)/(.+)\.fda$', key)
    if not m or m.group(2) not in UNITS[m.group(1)] or SKIP.search(key): continue
    fac, unit, rest = m.groups()
    cat = re.sub(r'[^a-z0-9]+', '_', '/'.join(rest.split('/')[:-1]).lower()).strip('_') or 'misc'
    d = os.path.join(OUT, fac, unit); os.makedirs(d, exist_ok=True)
    lst = manifest.setdefault(fac, {}).setdefault(unit, {}).setdefault(cat, [])
    name = f'{cat}_{len(lst) + 1}.mp3'
    p = os.path.join(TMP, 'x.fda'); open(p, 'wb').write(a.read(e))
    try: pcm, rate = fda.to_wav(p, os.path.join(TMP, 'x.wav'), 1)
    except Exception as ex: print('falhou', key, ex); continue
    x = pcm[:, 0].astype(float); x = x / max(1.0, np.abs(x).max()) * 0.85 * 32767
    n = int(0.01 * rate); x[:n] *= np.linspace(0, 1, n); x[-n:] *= np.linspace(1, 0, n)
    wv = os.path.join(TMP, 'y.wav')
    with wave.open(wv, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(np.round(x).astype('<i2').tobytes())
    cmd = [FFMPEG, '-y', '-loglevel', 'error', '-i', wv] + (['-af', EQ[fac]] if fac in EQ and unit != 'shared' else []) + ['-ac', '1', '-b:a', '96k', os.path.join(d, name)]
    subprocess.run(cmd, check=True)
    lst.append({'file': f'{fac}/{unit}/{name}', 'dur': round(len(x) / rate, 2)})
from voices_manifest import scan_local
scan_local(manifest)   # vozes colocadas à mão (ex.: tactical)
os.makedirs(OUT, exist_ok=True)
json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)
print({f: {u: sum(len(v) for v in c.values()) for u, c in us.items()} for f, us in manifest.items()})
