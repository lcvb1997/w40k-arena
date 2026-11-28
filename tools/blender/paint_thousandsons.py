"""Thousand Sons: textura derivada da dos Night Lords (chaos_marine_dow.blend) com azul mais vivo e brasão novo na ombreira esquerda.
Uso: python -I paint_thousandsons.py <pasta tex_*.png extraídas> <saida>   -> <saida>/tex_thousandsons.png"""
import sys, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
S, OUT = sys.argv[1], sys.argv[2]
rng = np.random.default_rng(11)
CX, CY = 179, 481
BOX = (150, 462, 210, 501)

im = Image.open(f'{S}/tex_Night_Lords.png').convert('RGB')
a = np.array(im).astype(np.float32) / 255
# azul: só pixels azulados (ouro e metal ficam)
r, g, b = a[..., 0], a[..., 1], a[..., 2]
blue = (b > r * 1.25) & (b > g * 1.1) & (b > 0.08)
a[blue, 2] = np.minimum(1, a[blue, 2] * 1.55)
a[blue, 1] = np.minimum(1, a[blue, 1] * 1.55 + 0.03)
a[blue, 0] = a[blue, 0] * 1.1
im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))

# apaga a caveira vermelha/branca dos Night Lords
arr = np.array(im).astype(np.float32)
x0, y0, x1, y1 = BOX
reg = arr[y0:y1, x0:x1]
lum = reg.mean(axis=2)
bad = (lum > 105) & ~((reg[..., 0] > reg[..., 2] * 1.3) & (reg[..., 1] > reg[..., 2] * 0.8))  # claro, mas não ouro
bad |= (reg[..., 0] > 110) & (reg[..., 1] < 70)  # asas vermelhas
m = np.array(Image.fromarray((bad * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))) > 0
good = reg[(~m) & (lum < 100)]
base = np.median(good, axis=0)
reg[m] = (base + rng.normal(0, 4, reg.shape))[m]
arr[y0:y1, x0:x1] = reg
im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def icon(d, n):
    c = n / 2
    gold, cyan, white = (222, 182, 62, 255), (90, 220, 245, 255), (240, 252, 255, 255)
    # estrela solar de 8 pontas
    pts = []
    for i in range(32):
        ang = i / 32 * 2 * math.pi
        rr = n * 0.48 if i % 4 == 0 else n * 0.30 if i % 4 in (1, 3) else n * 0.22
        if i % 8 == 0: rr = n * 0.49
        elif i % 4 == 0: rr = n * 0.36
        pts.append((c + math.cos(ang) * rr, c + math.sin(ang) * rr))
    d.polygon(pts, fill=gold)
    d.ellipse([c - n * 0.24, c - n * 0.24, c + n * 0.24, c + n * 0.24], fill=(14, 22, 52, 255))
    # olho (amêndoa) + íris + pupila
    eye = [(c + math.cos(t) * n * 0.22, c - abs(math.sin(t)) * n * 0.11 * (1 if t < math.pi else 0)) for t in np.linspace(0, math.pi, 12)]
    eye += [(c + math.cos(t) * n * 0.22, c + abs(math.sin(t)) * n * 0.11) for t in np.linspace(math.pi, 0, 12)]
    d.polygon(eye, fill=white)
    d.ellipse([c - n * 0.085, c - n * 0.085, c + n * 0.085, c + n * 0.085], fill=cyan)
    d.ellipse([c - n * 0.035, c - n * 0.035, c + n * 0.035, c + n * 0.035], fill=(10, 14, 30, 255))


k, size = 4, 54
ic = Image.new('RGBA', (size * k, size * k), (0, 0, 0, 0))
icon(ImageDraw.Draw(ic), size * k)
ic = ic.resize((size, size), Image.BILINEAR)
arr = np.array(ic).astype(np.float32)
wear = rng.random(arr.shape[:2])
arr[..., 3] *= np.where(wear < 0.025, 0.6, 1.0)
arr[..., :3] *= (0.85 + 0.15 * rng.random(arr.shape[:2]))[..., None]
im = im.convert('RGBA')
im.alpha_composite(Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)), (CX - size // 2, CY - size // 2))
im.convert('RGB').save(f'{OUT}/tex_thousandsons.png')
print('ok')
