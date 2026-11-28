"""Extrai do SGA do DoW (Dark Crusade) os sons do bolter e converte em WAV curtos para o jogo.
Saída: public/audio/bolter_1..3.wav (tiro único (0,32 s) + bolter_tail_1..3.wav (estampido final); o original é uma rajada de vários tiros) e reload.wav.
Pré-requisitos: sga.py + fda.py desta pasta. Uso: python tools/dow/export_audio.py
"""
import os, sys, wave
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from sga import SGA
import fda

GAME = r"C:\Program Files (x86)\THQ\Dawn of War - Dark Crusade\W40k\W40kData-Sound-Full.sga"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public', 'audio')
os.makedirs(OUT, exist_ok=True)
TMP = os.path.join(os.environ.get('TEMP', '.'), 'dow_fda'); os.makedirs(TMP, exist_ok=True)

WANT = {
    'space_marines/troops_weapons/bolter/bolter_1.fda': ('bolter_1', 0.0, 99),
    'space_marines/troops_weapons/bolter/bolter_2.fda': ('bolter_2', 0.0, 99),
    'space_marines/troops_weapons/bolter/bolter_3.fda': ('bolter_3', 0.0, 99),
    'space_marines/troops_weapons/sniper_rifle_reload.fda': ('reload', 1.9, 4.5),   # trecho mecânico (retirar/inserir carregador)
    **{f'space_marines/marines_shared/marine_footfalls/footfalls_rock/footfalls_{i}.fda': (f'step_{i}', 0.0, 0.6) for i in range(1, 9)},   # passos do marine em piso duro
}
SHOT_END = {'bolter_1': 0.37, 'bolter_2': 0.34, 'bolter_3': 0.32}
def save(name, pcm, rate, peak=0.85, ref=None):
    x = pcm.astype(float)
    x = x / max(1.0, ref if ref else np.abs(x).max()) * peak * 32767
    n = min(int(0.08 * rate), len(x) // 4); x[-n:] *= np.linspace(1, 0, n)      # fade-out
    n = int(0.004 * rate); x[:n] *= np.linspace(0, 1, n)       # fade-in curto (evita estalo)
    with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(np.round(x).astype('<i2').tobytes())
    print(name, round(len(x) / rate, 2), 's', os.path.getsize(os.path.join(OUT, name + '.wav')) // 1024, 'KB')

a = SGA(GAME)
for e in a.files:
    key = e[0].replace('\\', '/')
    for suffix, (name, t0, t1) in WANT.items():
        if key.endswith(suffix):
            p = os.path.join(TMP, name + '.fda'); open(p, 'wb').write(a.read(e))
            pcm, rate = fda.to_wav(p, os.path.join(TMP, name + '.wav'), 1)
            full = pcm[:, 0]; ref = np.abs(full).max()
            if name.startswith('bolter'):
                # o original é uma rajada: o 1º tiro dura até ~0,33 s; o estampido é o decaimento final (último 1,1 s)
                save(name, full[:int(SHOT_END[name] * rate)], rate, ref=ref)
                save('bolter_tail_' + name[-1], full[-int(1.1 * rate):], rate, ref=ref)
            else:
                save(name, full[int(t0 * rate):int(t1 * rate)], rate)

# Pós-processo (ffmpeg, feito à mão): os bolter_tail_*.wav passam por
#   bass=g=9:f=140, acompressor=threshold=-34dB:ratio=6:attack=5:release=250:makeup=8, alimiter, fades, volume=4dB
# para o estampido ficar audível (o decaimento original é ~-20 dB abaixo do tiro).
