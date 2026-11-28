"""Decodificador de .fda (Relic "codec DCT") -> WAV. Portado do algoritmo documentado no vgmstream (relic_lib.c),
que por sua vez vem de engenharia reversa do dec.exe da Relic. Uso: python fda.py entrada.fda saida.wav [canais]
Contêiner: Relic Chunky; FOLD 'FDA ' > DATA 'INFO' (u32 versão, bits, bitrate, taxa, ...) + DATA 'DATA' (u32 tamanho + quadros).
Cada quadro = bitrate/8 bytes por canal (intercalados por quadro), 512 amostras por quadro.
"""
import math, struct, sys, wave
import numpy as np

SAMPLES = 512
BAND = [0, 1, 2, 3, 4, 5, 6, 7, 9, 11, 13, 15, 17, 20, 23, 27, 31, 37, 43, 51, 62, 74, 89, 110, 139, 180, 256]
MAXF = 256
BUFSZ = 0x104

def scales():
    s = [10.0]
    for i in range(1, 6): s.append(s[-1] * s[0])
    return [1.0 / ((1 << (i + 1)) - 1) * s[i] for i in range(6)]
SCALES = scales()
_i = np.arange(128)
_t = (_i + 0.125) * (2 * math.pi) / 512
DCT = np.concatenate([np.sin(_t), np.cos(_t)]).astype(np.float64)   # [0:128]=sin, [128:256]=cos
WINDOW = np.sin(np.arange(512) * (math.pi / 512))

def ubits(buf, bits, off):
    p, sh = off // 8, off % 8
    v = buf[p] | buf[p + 1] << 8 | buf[p + 2] << 16 | buf[p + 3] << 24
    return (v >> sh) & ((1 << bits) - 1)
def sbits(buf, bits, off):
    v = ubits(buf, bits, off)
    return -(v & ((1 << (bits - 1)) - 1)) if (v >> (bits - 1)) == 1 else v

def unpack(buf, exps):
    f1 = np.zeros(MAXF); f2 = np.zeros(MAXF)
    flags, cb, ev, ei = ubits(buf, 2, 0), ubits(buf, 3, 2), ubits(buf, 2, 5), ubits(buf, 4, 7)
    off, mx = 11, BUFSZ * 8
    if flags & 1: exps[:] = 0
    if cb > 0 and ev > 0:
        pos = 0
        for i in range(26):
            if off + cb > mx: return None
            move = ubits(buf, cb, off); off += cb
            if i > 0 and move == 0: break
            pos += move
            if off + ev > mx: return None
            e = ubits(buf, ev, off); off += ev
            if pos + 1 >= 27: return None
            exps[BAND[pos]:BAND[pos + 1]] = e
    if ei > 0:   # freq_half > 0
        def part(dst):
            nonlocal off
            pos = 0
            for i in range(MAXF):
                if off + ei > mx: return False
                move = ubits(buf, ei, off); off += ei
                if i > 0 and move == 0: break
                pos += move
                if pos >= MAXF: return False
                qb = int(exps[pos])
                if off + qb + 2 > mx: return False
                qv = sbits(buf, qb + 2, off); off += qb + 2
                if qv != 0 and pos < FREQ_HALF and qb < 6: dst[pos] = qv * SCALES[qb]
            return True
        if not part(f1): return None
        if flags & 2: f2 = f1.copy()
        elif not part(f2): return None
    return f1, f2

def idct(freq):
    c1 = freq[0:256:2] * 0.5                    # freq[2i]
    c2 = freq[255:0:-2] * 0.5                   # freq[255-2i]
    sn, cs = DCT[:128], DCT[128:256]
    re = c1 * cs + c2 * sn
    im = -c1 * sn + c2 * cs
    out = np.fft.fft(re + 1j * im)
    factor = 8.0 / math.sqrt(512)
    ore = (out.real * cs + out.imag * sn) * factor
    oim = (-out.real * sn + out.imag * cs) * factor
    tmp = np.zeros(512)
    tmp[0:256:2] = ore; tmp[256:512:2] = oim
    for i in range(1, 512, 2): tmp[i] = -tmp[511 - i]
    wave_ = np.zeros(512)
    wave_[:384] = tmp[128:512]
    wave_[384:] = -tmp[0:128]
    return wave_

def decode(frames, channels, bitrate, rate):
    global FREQ_HALF
    FREQ_HALF = (128 if rate < 22050 else 256 if rate == 22050 else 512) >> 1
    fsz = bitrate // 8
    exps = [np.zeros(MAXF, dtype=np.uint8) for _ in range(channels)]
    prv = [np.zeros(512) for _ in range(channels)]
    n = len(frames) // (fsz * channels)
    out = np.zeros((n * SAMPLES, channels))
    for f in range(n):
        for ch in range(channels):
            raw = frames[(f * channels + ch) * fsz:(f * channels + ch + 1) * fsz]
            buf = list(raw) + [0] * (BUFSZ - fsz)
            r = unpack(buf, exps[ch])
            if r is None: raise ValueError(f'quadro {f} canal {ch} inválido')
            f1, f2 = r
            cur = prv[ch].copy()
            tmp = idct(f1); p2 = idct(f2)
            cur[256:] = tmp[:256] * WINDOW[:256] + cur[256:] * WINDOW[256:]
            p2[:256] = p2[:256] * WINDOW[:256] + tmp[256:] * WINDOW[256:]
            prv[ch] = p2
            out[f * SAMPLES:(f + 1) * SAMPLES, ch] = cur
    return out

def read_fda(path):
    d = open(path, 'rb').read()
    def walk(o, end):
        while o + 20 <= end:
            t, i, v, sz, nl = struct.unpack_from('<4s4sIII', d, o); body = o + 20 + nl
            if t == b'FOLD' and i == b'FDA ': yield from walk(body, body + sz)
            elif t == b'DATA' and i in (b'INFO', b'DATA'): yield i, d[body:body + sz]
            o = body + sz
    chunks = dict(walk(0x18, len(d)))
    return chunks[b'INFO'], chunks[b'DATA']

def to_wav(path_in, path_out, channels=1):
    info, data = read_fda(path_in)
    ver, bits, bitrate, rate = struct.unpack_from('<4I', info, 0)
    size = struct.unpack_from('<I', data, 0)[0]
    pcm = decode(data[4:4 + size], channels, bitrate, rate)
    pcm = np.clip(np.round(pcm), -32768, 32767).astype('<i2')
    with wave.open(path_out, 'wb') as w:
        w.setnchannels(channels); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm.tobytes())
    return pcm, rate

if __name__ == '__main__':
    pcm, rate = to_wav(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 1)
    print(sys.argv[2], pcm.shape, rate, 'Hz', round(len(pcm) / rate, 2), 's')
