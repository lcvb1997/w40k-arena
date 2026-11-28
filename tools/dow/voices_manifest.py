"""Indexa no manifest.json as vozes que NÃO vêm da extração do DoW: pastas colocadas à mão em public/audio/voz/<facção>/<unidade>/.
Cada subpasta vira uma categoria (spotting/enemy -> spotting_enemy; ability/frag_grenades -> ability_frag_grenades).
Uso: python tools/dow/voices_manifest.py   (também é chamado ao fim de export_voices.py)
"""
import os, json
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public', 'audio', 'voz')
LOCAL = {'space_marines': ['tactical'], 'chaos_marines': ['marine']}   # pastas de vozes baixadas (marine "normal" de cada facção)

def scan_local(manifest):
    for fac, units in LOCAL.items():
        for unit in units:
            base = os.path.join(OUT, fac, unit)
            if os.path.isdir(os.path.join(base, unit)): base = os.path.join(base, unit)   # pasta extraída com subpasta repetida (marine/marine)
            if not os.path.isdir(base): continue
            cats = {}
            for dp, _, fs in os.walk(base):
                rel = os.path.relpath(dp, base).replace(os.sep, '/')
                if rel == '.': continue
                for f in sorted(fs):
                    if f.lower().endswith(('.mp3', '.ogg', '.wav')):
                        cats.setdefault(rel.replace('/', '_'), []).append({'file': os.path.relpath(os.path.join(dp, f), OUT).replace(os.sep, '/')})
            manifest.setdefault(fac, {})[unit] = cats
    return manifest

if __name__ == '__main__':
    mp = os.path.join(OUT, 'manifest.json')
    m = json.load(open(mp)) if os.path.exists(mp) else {}
    scan_local(m)
    json.dump(m, open(mp, 'w'), indent=1)
    print({u: {c: len(v) for c, v in cs.items()} for u, cs in m['space_marines'].items() if u == 'tactical'})
