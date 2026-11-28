#!/usr/bin/env python3
"""Extrai texturas de chão/decalques urbanos do DoW (DDS/TGA nos .sga) para PNG.
Uso: python tools/dow/extract_tex.py <saida_dir> [--sheet ficha.png]
Saída: <saida_dir>/<nome>.png (RGBA) — usadas para pintar o chão do mapa (src/world.js)."""
import io
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sga import SGA

GAME = 'C:/Program Files (x86)/THQ/Dawn of War - Dark Crusade/'
WANT = [  # (arquivo no .sga, nome de saída)
    ('art/scenarios/textures/detail/concrete.dds', 'det_concrete'),
    ('art/scenarios/textures/detail/concrete_01.dds', 'det_concrete_01'),
    ('art/scenarios/textures/detail/concrete_02.dds', 'det_concrete_02'),
    ('art/scenarios/textures/detail/concrete_03.dds', 'det_concrete_03'),
    ('art/scenarios/textures/detail/urban_chfloor.dds', 'det_chfloor'),
    ('art/scenarios/textures/detail/urban_roof-gravel_01.dds', 'det_gravel'),
    ('art/scenarios/textures/detail/urban_rubble_01.dds', 'det_rubble'),
    ('art/decals/urban/urban_pavers.dds', 'pavers'), ('art/decals/urban/urban_pavers01.dds', 'pavers01'),
    ('art/decals/urban/urban_pavers02.dds', 'pavers02'), ('art/decals/urban/urban_pavers03.dds', 'pavers03'),
    ('art/decals/urban/urban_pavement_01.dds', 'pavement01'), ('art/decals/urban/urban_pavement_02.dds', 'pavement02'),
    ('art/decals/urban/urban_cobble_median.dds', 'cobble_median'), ('art/decals/urban/urban_cobble_round.dds', 'cobble_round'),
    ('art/decals/urban/urban_road_edge_long_01.dds', 'road_edge_long'), ('art/decals/urban/urban_street_end.dds', 'street_end'),
    ('art/decals/urban/urban_street_arrow01.dds', 'street_arrow'), ('art/decals/urban/urban_symble01.dds', 'symbol01'),
    ('art/decals/urban/urban_rubble00a.dds', 'rubble00a'), ('art/decals/urban/urban_rubble01.dds', 'rubble01'),
    ('art/decals/urban/urban_rubble01_dusty.dds', 'rubble01_dusty'), ('art/decals/urban/urban_rubble03.dds', 'rubble03'),
    ('art/decals/urban/urban_rubble03_dark.dds', 'rubble03_dark'), ('art/decals/urban/urban_rubble03_dusty.dds', 'rubble03_dusty'),
    ('art/decals/urban/urban_soot.dds', 'soot'), ('art/decals/urban/urban_litter01.dds', 'litter01'),
    ('art/decals/urban/urban_litter03.dds', 'litter03'), ('art/decals/urban/urban_litter04.dds', 'litter04'),
    ('art/decals/urban/urban_gravel01.dds', 'gravel01'), ('art/decals/urban/urban_chfloor.dds', 'chfloor_decal'),
    ('art/decals/non_play_area/urban_road_01.dds', 'road01'), ('art/decals/non_play_area/urban_road_02.dds', 'road02'),
    ('art/decals/non_play_area/urban_wall_01.dds', 'wall01'),
    ('art/decals/urban/urban_pavers_slabs.dds', 'pavers_slabs'), ('art/decals/urban/concrete_rubble.dds', 'concrete_rubble'),
    ('art/decals/urban/urban_bricks_old_01.dds', 'bricks_old_01'), ('art/decals/urban/urban_bricks_old_02.dds', 'bricks_old_02'),
    ('art/decals/urban/urban_symble02.dds', 'symbol02'), ('art/decals/urban/urban_symble03.dds', 'symbol03'),
    ('art/decals/urban/urban_rubble04.dds', 'rubble04'), ('art/decals/urban/urban_rubble05.dds', 'rubble05'),
    ('art/decals/urban/urban_rubble06.dds', 'rubble06'), ('art/decals/urban/urban_rubble07.dds', 'rubble07'),
]


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    arcs = [SGA(GAME + p) for p in ('DXP2/DXP2Data.sga', 'W40k/W40kData.sga')]
    index = {}
    for a in arcs:
        for e in a.files:
            index.setdefault(e[0].replace('\\', '/').lower(), (a, e))
    done = []
    for src, name in WANT:
        hit = index.get(src.lower())
        if not hit:
            print('NÃO ACHEI', src); continue
        im = Image.open(io.BytesIO(hit[0].read(hit[1]))).convert('RGBA')
        im.save(os.path.join(out, name + '.png'))
        done.append((name, im))
        print(name, im.size)
    if '--sheet' in sys.argv:
        path = sys.argv[sys.argv.index('--sheet') + 1]
        cols, cell = 8, 160
        rows = (len(done) + cols - 1) // cols
        sheet = Image.new('RGB', (cols * cell, rows * (cell + 14)), (90, 110, 140))
        from PIL import ImageDraw
        d = ImageDraw.Draw(sheet)
        for i, (n, im) in enumerate(done):
            t = im.resize((cell - 6, cell - 6))
            bg = Image.new('RGB', t.size, (128, 128, 128)); bg.paste(t, mask=t.getchannel('A'))
            sheet.paste(bg, ((i % cols) * cell + 3, (i // cols) * (cell + 14) + 3))
            d.text(((i % cols) * cell + 3, (i // cols) * (cell + 14) + cell - 2), n, fill=(255, 255, 255))
        sheet.save(path)


if __name__ == '__main__':
    main()
