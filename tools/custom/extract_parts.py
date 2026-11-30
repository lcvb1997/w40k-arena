#!/usr/bin/env python3
"""Extrai os assets de customização dos Space Marines leais (public/models/sm_*.glb) para public/customize/.

Todos os capítulos leais compartilham a MESMA geometria e os mesmos UVs; só o atlas 512x512 muda. Então cada peça
(capacete, peitoral, mochila, ombreiras, bolter) é uma região fixa do atlas, e "trocar a peça" = copiar essa região de
outro capítulo. Este script gera:
  public/customize/atlas/<capitulo>.png   atlas de cada capítulo (extraído do .glb)
  public/customize/masks/<peca>.png       RGBA branco, alfa = pixels da peça (ilhas de UV dilatadas); usado com destination-in
  public/customize/manifest.json          peças, nós do glb, retângulos (px), capítulos e cores
Uso: python tools/custom/extract_parts.py [saida_dir]
"""
import glob, io, json, os, struct, sys
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'public', 'customize')
W = 512
# peça -> prefixo do nome do mesh no .glb
PARTS = {
    'helmet': 'Space_Marine_Helmet', 'torso': 'Space_Marine_Torso', 'backpack': 'Space_Marine_Backpack',
    'padL': 'Space_Marine_Shoulder_Pad_L', 'padR': 'Space_Marine_Shoulder_Pad_R', 'bolter': 'Marine_Bolter',
}


def load(f):
    b = open(f, 'rb').read()
    jl = struct.unpack('<I', b[12:16])[0]
    return json.loads(b[20:20 + jl]), b[20 + jl + 8:]


def acc(j, bin_, i, fmt):
    a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    n = {'SCALAR': 1, 'VEC2': 2}[a['type']]
    return struct.unpack('<%d%s' % (a['count'] * n, fmt), bin_[o:o + a['count'] * n * struct.calcsize(fmt)])


def main():
    os.makedirs(os.path.join(OUT, 'atlas'), exist_ok=True)
    os.makedirs(os.path.join(OUT, 'masks'), exist_ok=True)
    chapters = []
    masks = {p: Image.new('L', (W, W), 0) for p in PARTS}
    done = False
    for f in sorted(glob.glob(os.path.join(ROOT, 'public', 'models', 'sm_*.glb'))):
        slug = os.path.basename(f)[3:-4]
        j, bin_ = load(f)
        bv = j['bufferViews'][j['images'][0]['bufferView']]
        o = bv.get('byteOffset', 0)
        img = Image.open(io.BytesIO(bin_[o:o + bv['byteLength']])).convert('RGB')
        assert img.size == (W, W), (slug, img.size)
        img.save(os.path.join(OUT, 'atlas', slug + '.png'), optimize=True)
        chapters.append(slug)
        if done:
            continue
        done = True
        nodes = {}
        for n in j['nodes']:
            if 'mesh' in n:
                nodes[j['meshes'][n['mesh']]['name'].split('.')[0]] = n['name']
        for part, mesh in PARTS.items():
            m = next(m for m in j['meshes'] if m['name'].split('.')[0] == mesh)
            p = m['primitives'][0]
            uv = acc(j, bin_, p['attributes']['TEXCOORD_0'], 'f')
            ic = j['accessors'][p['indices']]['componentType']
            idx = acc(j, bin_, p['indices'], 'I' if ic == 5125 else 'H')
            d = ImageDraw.Draw(masks[part])
            for t in range(0, len(idx), 3):
                d.polygon([(uv[idx[t + q] * 2] * W, uv[idx[t + q] * 2 + 1] * W) for q in range(3)], fill=255, outline=255)
    rects = {}
    for part, m in masks.items():
        m = m.filter(ImageFilter.MaxFilter(5))  # sangramento de 2 px: o filtro Nearest não pode pegar cor de outra peça
        rgba = Image.new('RGBA', (W, W), (255, 255, 255, 0)); rgba.putalpha(m)
        rgba.save(os.path.join(OUT, 'masks', part + '.png'), optimize=True)
        rects[part] = list(m.getbbox())
    json.dump({'atlas': W, 'chapters': chapters, 'parts': {p: {'mesh': PARTS[p], 'node': nodes[PARTS[p]], 'rect': rects[p]} for p in PARTS}},
              open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)
    print('chapters', chapters)
    for p, r in rects.items():
        print(p, r)


main()
