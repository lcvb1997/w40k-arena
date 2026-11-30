#!/usr/bin/env python3
"""Extrai os badges (emblemas da ombreira direita) do Dawn of War: art/badges/<raca>/*.tga (64x64 BGRA) -> public/customize/badges/<raca>/<nome>.png
Uso: python tools/custom/extract_badges.py [saida_dir]   (raças: space_marine_race, chaos_marine_race)"""
import io, json, os, struct, sys
from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'tools', 'dow'))
from sga import SGA

GAME = 'C:/Program Files (x86)/THQ/Dawn of War - Dark Crusade/'
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'public', 'customize', 'badges')
RACES = ('space_marine_race', 'chaos_marine_race')
SKIP = {'nobadge'}
MIRROR = {'salamanders.png'}   # badges próprios que precisam ser espelhados e girados 180° na ombreira

found = []
for arc in ('W40k/W40kData.sga', 'DXP2/DXP2Data.sga'):
    a = SGA(GAME + arc)
    for e in a.files:
        p = e[0].replace(chr(92), '/').lower()
        if not p.startswith('art/badges/') or not p.endswith('.tga'):
            continue
        race, name = p.split('/')[2], os.path.basename(p)[:-4]
        if race not in RACES or name in SKIP:
            continue
        d = a.read(e)
        idlen, _, typ = d[0], d[1], d[2]
        w, h, bpp, desc = struct.unpack_from('<HHBB', d, 12)
        assert typ == 2 and bpp == 32, (p, typ, bpp)
        px = d[18 + idlen:18 + idlen + w * h * 4]
        im = Image.frombuffer('RGBA', (w, h), px, 'raw', 'BGRA', 0, 1)
        if not desc & 0x20:  # origem embaixo
            im = im.transpose(Image.FLIP_TOP_BOTTOM)
        im = im.rotate(180)  # na ombreira os badges ficam de cabeça para baixo: giro de 180° (ajuste pedido)
        os.makedirs(os.path.join(OUT, race), exist_ok=True)
        im.save(os.path.join(OUT, race, name + '.png'), optimize=True)
        found.append(race + '/' + name)
        print(race, name, im.size)
# badges próprios (fora do DoW): tools/custom/assets/badges/<nome>.png (RGBA, qualquer tamanho) -> 64x64 quadrado em space_marine_race/
CUSTOM = os.path.join(ROOT, 'tools', 'custom', 'assets', 'badges')
if os.path.isdir(CUSTOM):
    for f in sorted(os.listdir(CUSTOM)):
        if not f.lower().endswith('.png'):
            continue
        im = Image.open(os.path.join(CUSTOM, f)).convert('RGBA')
        if f.lower() in MIRROR:
            im = ImageOps.mirror(im).rotate(180)
        im = im.crop(im.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox())
        k = 60 / max(im.size)
        im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
        sq = Image.new('RGBA', (64, 64), (0, 0, 0, 0)); sq.alpha_composite(im, ((64 - im.width) // 2, (64 - im.height) // 2))
        os.makedirs(os.path.join(OUT, 'space_marine_race'), exist_ok=True)
        sq.save(os.path.join(OUT, 'space_marine_race', f.lower()), optimize=True)
        found.append('space_marine_race/' + f.lower()[:-4])
        print('custom', f)
json.dump(sorted(set(found)), open(os.path.join(os.path.dirname(OUT), 'badges.json'), 'w'), indent=1)
