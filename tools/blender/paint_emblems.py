import sys, math, colorsys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
S = sys.argv[1]   # pasta com tex_*.png extraídas
OUT = sys.argv[2]
rng = np.random.default_rng(7)
CX, CY = 309, 478  # centro do brasão na ombreira esquerda (atlas 512x512)
BOX = (280, 457, 340, 503)


def erase_emblem(im):
    a = np.array(im.convert('RGB')).astype(np.float32)
    x0, y0, x1, y1 = BOX
    reg = a[y0:y1, x0:x1]
    lum = reg.mean(axis=2)
    dark = lum < 95
    base = np.median(reg[dark], axis=0)
    mask = lum >= 95
    m = Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))
    mask = np.array(m) > 0
    noise = rng.normal(0, 4, reg.shape)
    reg[mask] = (base + noise)[mask]
    a[y0:y1, x0:x1] = reg
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def stamp(im, draw_fn, size=56):
    """desenha um ícone em 4x e reduz; aplica desgaste e cola centrado no brasão"""
    k = 4
    ic = Image.new('RGBA', (size * k, size * k), (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(ic), size * k)
    ic = ic.resize((size, size), Image.BILINEAR)
    arr = np.array(ic).astype(np.float32)
    wear = rng.random(arr.shape[:2])
    arr[..., 3] *= np.where(wear < 0.025, 0.6, 1.0)              # lascas
    arr[..., :3] *= (0.82 + 0.18 * rng.random(arr.shape[:2]))[..., None]  # sujeira
    ic = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    im = im.convert('RGBA')
    im.alpha_composite(ic, (CX - size // 2, CY - size // 2))
    return im.convert('RGB')


def cross_pattee(d, n):
    c = n / 2
    w0, w1 = n * 0.09, n * 0.2   # largura junto ao centro / na ponta
    L = n * 0.46
    col = (232, 232, 228, 255)
    for ang in (0, 90, 180, 270):
        r = math.radians(ang)
        ux, uy, vx, vy = math.cos(r), math.sin(r), -math.sin(r), math.cos(r)
        pts = [(w0, 0), (L, -w1), (L, w1), (w0, 0)]
        poly = [(c + ux * p + vx * q, c + uy * p + vy * q) for p, q in [(0, -w0), (L, -w1), (L, w1), (0, w0)]]
        d.polygon(poly, fill=col)
    d.rectangle([c - w0, c - w0, c + w0, c + w0], fill=col)


def cog_fist(d, n):
    c = n / 2
    col = (205, 208, 212, 255)
    ro, ri = n * 0.46, n * 0.36
    pts = []
    teeth = 10
    for i in range(teeth * 4):
        a = i / (teeth * 4) * 2 * math.pi
        r = ro if (i % 4) in (0, 1) else ri
        pts.append((c + math.cos(a) * r, c + math.sin(a) * r))
    d.polygon(pts, fill=col)
    d.ellipse([c - n * 0.30, c - n * 0.30, c + n * 0.30, c + n * 0.30], fill=(26, 26, 30, 255))
    # punho cerrado no centro
    f = (205, 208, 212, 255)
    d.rounded_rectangle([c - n * 0.17, c - n * 0.10, c + n * 0.17, c + n * 0.20], radius=n * 0.04, fill=f)
    for i in range(4):
        x = c - n * 0.15 + i * n * 0.10
        d.rounded_rectangle([x, c - n * 0.19, x + n * 0.085, c - n * 0.06], radius=n * 0.03, fill=f)
    d.rectangle([c - n * 0.12, c + n * 0.20, c + n * 0.12, c + n * 0.26], fill=f)
    d.rectangle([c - n * 0.09, c - n * 0.10, c - n * 0.085, c + n * 0.10], fill=(26, 26, 30, 255))


def flame(d, n):
    c = n / 2

    def shape(sx, sy, ox, oy, col):
        pts = [(0.50, 0.02), (0.62, 0.22), (0.80, 0.38), (0.88, 0.60), (0.80, 0.82), (0.62, 0.96),
               (0.50, 0.98), (0.38, 0.96), (0.20, 0.82), (0.12, 0.60), (0.22, 0.42), (0.34, 0.50), (0.38, 0.28)]
        d.polygon([(ox + (x - 0.5) * sx * n + n * 0.5, oy + (y - 0.5) * sy * n + n * 0.5) for x, y in pts], fill=col)
    shape(1.0, 1.0, 0, 0, (230, 120, 20, 255))
    shape(0.62, 0.66, 0, n * 0.10, (250, 190, 40, 255))
    shape(0.30, 0.36, 0, n * 0.20, (255, 238, 150, 255))
    # martelo atravessado
    d.rectangle([n * 0.08, n * 0.80, n * 0.92, n * 0.86], fill=(20, 24, 20, 255))
    d.rectangle([n * 0.20, n * 0.72, n * 0.46, n * 0.92], fill=(20, 24, 20, 255))


def tint_green(im):
    a = np.array(im.convert('RGB')).astype(np.float32) / 255
    mx, mn = a.max(2), a.min(2)
    g = (a[..., 1] >= a[..., 0] * 1.15) & (a[..., 1] >= a[..., 2] * 1.15) & (mx > 0.12)
    # Salamanders: verde mais vivo e claro
    a[g, 1] = np.minimum(1, a[g, 1] * 1.45)
    a[g, 0] = a[g, 0] * 0.9
    a[g, 2] = np.minimum(1, a[g, 2] * 1.1)
    return Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))


def cool_dark(im):
    a = np.array(im.convert('RGB')).astype(np.float32)
    g = (a.max(2) - a.min(2) < 22) & (a.mean(2) < 150)
    a[g] = a[g] * 1.12 + np.array([-2, 0, 6])
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


jobs = [
    ('salamanders', 'Dark_Angels', lambda im: stamp(erase_emblem(tint_green(im)), flame)),
    ('ironhands', 'Raven_Guard', lambda im: stamp(erase_emblem(cool_dark(im)), cog_fist)),
    ('blacktemplars', 'Raven_Guard', lambda im: stamp(erase_emblem(im), cross_pattee)),
]
for slug, base, fn in jobs:
    im = Image.open(f'{S}/tex_{base}.png').convert('RGB')
    fn(im).save(f'{OUT}/tex_{slug}.png')
    print('ok', slug)
