#!/usr/bin/env python3
"""Ombreiras dos Salamanders: corpo PRETO, trim (suportes laterais) verde, e o brasão do dragão (tools/custom/assets/badges/salamanders.png) na esquerda.
Parte do original guardado em tools/custom/assets/orig/sm_salamanders.glb e regrava public/models/sm_salamanders.glb (só troca a textura embutida).
Uso: python tools/custom/paint_salamanders.py   (depois: python tools/custom/extract_parts.py para atualizar o atlas de customização)"""
import colorsys, io, json, os, struct
import numpy as np
from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'tools', 'custom', 'assets', 'orig', 'sm_salamanders.glb')
DST = os.path.join(ROOT, 'public', 'models', 'sm_salamanders.glb')
EMBLEM = os.path.join(ROOT, 'tools', 'custom', 'assets', 'badges', 'salamanders.png')
PADS = [(254, 446, 360, 512), (255, 382, 360, 450)]   # corpo das ombreiras L e R no atlas (x >= 360: suportes verdes = trim, ficam)
CX, CY, BOX = 310, 479, 50                              # centro e tamanho do brasão na ombreira esquerda


def paint(im):
    a = np.array(im.convert('RGB')).astype(np.float32) / 255
    for x0, y0, x1, y1 in PADS:
        reg = a[y0:y1, x0:x1]
        mx, mn = reg.max(-1), reg.min(-1)
        sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
        g = (reg[..., 1] >= reg[..., 0] * 1.15) & (reg[..., 1] > reg[..., 2]) & (sat > 0.25) & (mx > 0.08)   # verde da ombreira
        black = np.stack([mx * 0.16, mx * 0.16, mx * 0.17], -1)                                              # preto com o desgaste
        reg[g] = black[g]
        a[y0:y1, x0:x1] = reg
    # apaga o fogo antigo (elipse do brasão) com o preto da ombreira
    yy, xx = np.mgrid[CY - 30:CY + 31, CX - 38:CX + 39]
    inside = np.hypot((xx - CX) / 36, (yy - CY) / 28) < 1
    rng0 = np.random.default_rng(5)
    blk = 0.045 + 0.02 * rng0.random(inside.shape)
    reg = a[CY - 30:CY + 31, CX - 38:CX + 39]
    reg[inside] = np.stack([blk, blk, blk * 1.05], -1)[inside]
    out = Image.fromarray((a * 255).astype(np.uint8))
    # dragão branco, com desgaste leve, na ombreira esquerda
    em = ImageOps.mirror(Image.open(EMBLEM).convert('RGBA')).rotate(180)   # espelhado e girado 180° (ajuste pedido)
    em = em.crop(em.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox())
    k = BOX / max(em.size)
    em = em.resize((max(1, round(em.width * k)), max(1, round(em.height * k))), Image.LANCZOS)
    e = np.array(em).astype(np.float32)
    rng = np.random.default_rng(3)
    e[..., :3] *= (0.86 + 0.14 * rng.random(e.shape[:2]))[..., None]
    e[..., 3] *= np.where(rng.random(e.shape[:2]) < 0.03, 0.6, 1.0)
    em = Image.fromarray(np.clip(e, 0, 255).astype(np.uint8), 'RGBA')
    out = out.convert('RGBA'); out.alpha_composite(em, (CX - em.width // 2, CY - em.height // 2))
    return out.convert('RGB')


def main():
    b = open(SRC, 'rb').read()
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    bin_ = bytearray(b[20 + jl + 8:])
    iv = j['images'][0]['bufferView']
    v = j['bufferViews'][iv]
    off = v.get('byteOffset', 0)
    img = paint(Image.open(io.BytesIO(bytes(bin_[off:off + v['byteLength']]))))
    buf = io.BytesIO(); img.save(buf, 'PNG', optimize=True)
    # reconstrói o BIN com a nova imagem (os demais bufferViews, em ordem de offset, alinhados em 4 bytes)
    order = sorted(range(len(j['bufferViews'])), key=lambda i: j['bufferViews'][i].get('byteOffset', 0))
    new, pos = bytearray(), 0
    for i in order:
        bv = j['bufferViews'][i]
        data = buf.getvalue() if i == iv else bytes(bin_[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']])
        new += b'\0' * ((4 - len(new) % 4) % 4)
        bv['byteOffset'] = len(new); bv['byteLength'] = len(data); new += data
    new += b'\0' * ((4 - len(new) % 4) % 4)
    j['buffers'][0]['byteLength'] = len(new)
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    out = struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(new)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(new), b'BIN\0') + bytes(new)
    open(DST, 'wb').write(out)
    print('ok', len(out) // 1024, 'KB')


main()
