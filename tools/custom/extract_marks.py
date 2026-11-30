#!/usr/bin/env python3
"""Extrai as marcações da ombreira DIREITA dos Space Marines do DoW (seta tática e X) do atlas do Ultramarines (branco sobre azul)
para sprites RGBA: public/customize/marks/<nome>.png (RGB = cinza com desgaste, alfa = forma). Tingidos em tempo de execução.
Uso: python tools/custom/extract_marks.py   (rode antes tools/custom/extract_parts.py)"""
import json, os
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
D = os.path.join(ROOT, 'public', 'customize')
# nome -> região do atlas onde o desenho branco está (x0, y0, x1, y1)
MARKS = {'arrow': (284, 388, 330, 442), 'x': (414, 388, 462, 436)}



def biggest(mask):
    """maior componente conexo (4 vizinhos) de uma máscara booleana"""
    h, w = mask.shape
    seen = np.zeros_like(mask, bool)
    best = []
    for sy in range(h):
        for sx in range(w):
            if mask[sy, sx] and not seen[sy, sx]:
                comp, st = [], [(sy, sx)]
                seen[sy, sx] = True
                while st:
                    y, x = st.pop(); comp.append((y, x))
                    for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                        if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not seen[yy, xx]:
                            seen[yy, xx] = True; st.append((yy, xx))
                if len(comp) > len(best): best = comp
    out = np.zeros_like(mask, bool)
    for y, x in best: out[y, x] = True
    return out


at = np.array(Image.open(os.path.join(D, 'atlas', 'ultramarines.png')).convert('RGB')).astype(np.float32)
os.makedirs(os.path.join(D, 'marks'), exist_ok=True)
info = {}
for name, (x0, y0, x1, y1) in MARKS.items():
    reg = at[y0:y1, x0:x1]
    lum = reg @ np.array([0.3, 0.59, 0.11])
    fg = biggest(lum > 120)             # desenho claro sobre o azul da ombreira (só o maior bloco: tira os respingos)
    ys, xs = np.where(fg)
    bx0, bx1, by0, by1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    crop, l = reg[by0:by1, bx0:bx1], lum[by0:by1, bx0:bx1]
    alpha = np.clip((l - 95) / 40, 0, 1) * (fg[by0:by1, bx0:bx1] | (np.pad(fg, 1)[by0:by1, bx0:bx1] | False))
    gray = np.clip(l / max(1, np.percentile(l[alpha > .5], 80)), 0, 1) * 255  # desgaste vira variação de brilho
    rgba = np.dstack([gray, gray, gray, alpha * 255]).astype(np.uint8)
    Image.fromarray(rgba, 'RGBA').save(os.path.join(D, 'marks', name + '.png'), optimize=True)
    info[name] = [int(rgba.shape[1]), int(rgba.shape[0])]
    print(name, 'at', (x0 + bx0, y0 + by0), info[name])
json.dump(sorted(MARKS), open(os.path.join(D, 'marks.json'), 'w'))
