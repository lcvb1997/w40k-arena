#!/usr/bin/env python3
"""Converte modelos ESTÁTICOS do Dawn of War (.whm) em .glb, lendo direto dos .sga da instalação do jogo.

Uso:
  python tools/dow/whm2glb.py --list urban/factory          # lista modelos cujo caminho contém o texto
  python tools/dow/whm2glb.py <saida_dir> urban/factory/factory_wall_01 urban/cover/cover_sandbags_01 ...

Saída: <saida_dir>/<nome>.glb (textura difusa embutida em PNG) e <saida_dir>/dow_env.json com bbox/triângulos de cada peça.

Formato (documentado por amorgun/blender_dow, GPL-3; este leitor é independente):
  FOLD RSGM > DATA SSHR (caminho do material .rsh) + FOLD MSGR > FOLD MSLC > DATA DATA (malha) ; DATA DATA da MSGR = lista (xref)
  malha: <l b l l> <l nSkin> [str,u32]* <l nVert> <l fmt> pos(3f)* [skin] normais(3f)* uv(2f)* 4B <l nMat> {str, <l nIdx>, (3H)*, <2Hl>}*
  coordenadas do arquivo (x, cima, frente) -> glTF (-x, cima, frente), triângulo (a,b,c) -> (a,c,b), uv (u, v) sem inverter.
  material: .rsh = FOLD SHRF > FOLD TXTR (HEAD, FOLD IMAG > ATTR <4l fmt,w,h,mips + DATA) + FOLD SHDR (DATA CHAN: idx, método, 4B, nome da textura).
  imagem: fmt 0/2 = BGRA 32 bits cru; 8/10/11 = DXT1/3/5.
"""
import io
import json
import os
import struct
import sys

import math

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sga import SGA

GAME = 'C:/Program Files (x86)/THQ/Dawn of War - Dark Crusade/'
# a expansão (DXP2) vem primeiro: sobrescreve arquivos de mesmo caminho
ARCHIVES = ['DXP2/DXP2Data-Whm-High.sga', 'DXP2/DXP2Data-SharedTextures-Full.sga',
            'W40k/W40kData-Whm-High.sga', 'W40k/W40kData-SharedTextures-Full.sga']


class Layout:
    def __init__(self):
        self.files = {}
        for rel in ARCHIVES:
            p = GAME + rel
            if not os.path.exists(p):
                continue
            a = SGA(p)
            for e in a.files:
                self.files.setdefault(e[0].replace('\\', '/').lower(), (a, e))

    def read(self, key):
        hit = self.files.get(key.replace('\\', '/').lower())
        return hit[0].read(hit[1]) if hit else None

    def find_models(self, text):
        t = text.replace('\\', '/').lower()
        return sorted(k for k in self.files if k.endswith('.whm') and 'environment' in k and t in k)


# ---------------------------------------------------------------- chunky
def chunks(d, o, end):
    while o + 20 <= end:
        t, ver, size, nl = struct.unpack_from('<8sIII', d, o)
        name = d[o + 20:o + 20 + nl].rstrip(b'\0').decode('latin1')
        body = o + 20 + nl
        yield t.decode('latin1'), name, body, size
        o = body + size


def rd_str(d, o):
    n = struct.unpack_from('<I', d, o)[0]
    return d[o + 4:o + 4 + n].decode('latin1'), o + 4 + n


# ---------------------------------------------------------------- imagens / materiais
def decode_image(fmt, w, h, mips, data):
    if fmt in (0, 2):
        return Image.frombuffer('RGBA', (w, h), data[:w * h * 4], 'raw', 'BGRA', 0, 1)
    cc = {8: b'DXT1', 10: b'DXT3', 11: b'DXT5'}.get(fmt)
    if cc is None:
        return None
    flags = 0x00081007 | (0x20000 if mips > 0 else 0)
    header = struct.pack('<4s 7l 44x 2l 4s 20x 2l 12x', b'DDS ', 124, flags, h, w, len(data), 0, mips,
                         32, 4, cc, 0x401008, 0)
    return Image.open(io.BytesIO(header + data)).convert('RGBA')


class Materials:
    def __init__(self, layout, maxtex=256):
        self.layout = layout
        self.cache = {}
        self.maxtex = maxtex

    def get(self, path):
        key = path.lower()
        if key in self.cache:
            return self.cache[key]
        d = self.layout.read(key + '.rsh')
        mat = None
        if d:
            tex, chans = {}, {}
            for t, name, body, size in chunks(d, 0x18, len(d)):
                if t != 'FOLDSHRF':
                    continue
                for t2, n2, b2, s2 in chunks(d, body, body + size):
                    if t2 == 'FOLDTXTR':
                        for t3, n3, b3, s3 in chunks(d, b2, b2 + s2):
                            if t3 == 'FOLDIMAG':
                                fmt = w = h = mips = None
                                for t4, n4, b4, s4 in chunks(d, b3, b3 + s3):
                                    if t4 == 'DATAATTR':
                                        fmt, w, h, mips = struct.unpack_from('<4l', d, b4)
                                    elif t4 == 'DATADATA' and fmt is not None:
                                        tex[n2.lower()] = decode_image(fmt, w, h, mips, d[b4:b4 + s4])
                    elif t2 == 'FOLDSHDR':
                        for t3, n3, b3, s3 in chunks(d, b2, b2 + s2):
                            if t3 == 'DATACHAN':
                                idx, method = struct.unpack_from('<2l', d, b3)
                                nm, _ = rd_str(d, b3 + 12)
                                chans[idx] = nm.lower()
            diff = tex.get(chans.get(0, ''))
            if diff is None and tex:
                diff = next(iter(tex.values()))
            if diff is not None:
                has_op = bool(chans.get(4)) and chans.get(4) in tex
                alpha = diff.getchannel('A')
                cut = has_op and alpha.getextrema()[0] < 250
                img = diff.convert('RGBA') if cut else diff.convert('RGB')
                if max(img.size) > self.maxtex:   # estilo PSX + arquivos leves
                    k = self.maxtex / max(img.size)
                    img = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.LANCZOS)
                mat = {'image': img, 'cutout': cut}
        self.cache[key] = mat
        return mat


# ---------------------------------------------------------------- malha
def parse_mesh(d, o):
    """Devolve (verts, normals, uvs, [(material_path, [(a,b,c)...])]) ou None se for malha com pele."""
    _, flag, npoly, _ = struct.unpack_from('<l b l l', d, o); o += 13
    nskin = struct.unpack_from('<l', d, o)[0]; o += 4
    for _ in range(nskin):
        _, o = rd_str(d, o); o += 4
    nv, fmt = struct.unpack_from('<2l', d, o); o += 8
    pos = [struct.unpack_from('<3f', d, o + 12 * i) for i in range(nv)]; o += 12 * nv
    if nskin:
        o += nv * (12 + 4)
    nor = [struct.unpack_from('<3f', d, o + 12 * i) for i in range(nv)]; o += 12 * nv
    uv = [struct.unpack_from('<2f', d, o + 8 * i) for i in range(nv)]; o += 8 * nv
    o += 4
    nm = struct.unpack_from('<l', d, o)[0]; o += 4
    groups = []
    for _ in range(nm):
        path, o = rd_str(d, o)
        n = struct.unpack_from('<l', d, o)[0] // 3; o += 4
        tris = [struct.unpack_from('<3H', d, o + 6 * i) for i in range(n)]; o += 6 * n
        o += 8
        groups.append((path, tris))
    conv = lambda v: (-v[0], v[1], v[2])
    return [conv(p) for p in pos], [conv(n) for n in nor], list(uv), groups, nskin


def load_model(layout, key, depth=0):
    d = layout.read(key)
    if d is None:
        return []
    meshes, ssh, xrefs = [], [], []
    for t, name, body, size in chunks(d, 0x18, len(d)):
        if t != 'FOLDRSGM':
            continue
        for t2, n2, b2, s2 in chunks(d, body, body + size):
            if t2 == 'DATASSHR':
                ssh.append(rd_str(d, b2)[0])
            elif t2 == 'FOLDMSGR':
                for t3, n3, b3, s3 in chunks(d, b2, b2 + s2):
                    if t3 == 'FOLDMSLC':
                        for t4, n4, b4, s4 in chunks(d, b3, b3 + s3):
                            if t4 == 'DATADATA':
                                meshes.append((n3, parse_mesh(d, b4)))
                                break
                    elif t3 == 'DATADATA':
                        nmesh = struct.unpack_from('<l', d, b3)[0]; o = b3 + 4
                        for _ in range(nmesh):
                            mname, o = rd_str(d, o)
                            mpath, o = rd_str(d, o)
                            o += 4
                            if mpath:
                                xrefs.append((mname.lower(), mpath))
    have = {n.lower() for n, _ in meshes}
    if depth < 2:
        for mname, mpath in xrefs:
            if mname in have:
                continue
            xk = mpath.replace('\\', '/').lower()
            xk = xk if xk.endswith('.whm') else xk + '.whm'
            for n, m in load_model(layout, xk, depth + 1):
                if n.lower() == mname:
                    meshes.append((n, m)); have.add(mname)
    return meshes


# ---------------------------------------------------------------- colisor por voxels
def voxel_boxes(meshes, vox=0.4):
    """Superfície -> voxels (amostrando os triângulos) -> caixas maiores. Peças finas (paredes) são preenchidas na espessura.
    Devolve (caixas [x0,y0,z0,x1,y1,z1] em coords do glb, eixo fino ou -1)."""
    pts = []
    allp = []
    for _, (pos, nor, uv, groups, nskin) in meshes:
        if nskin or not pos:
            continue
        P = np.array(pos, dtype=np.float64)
        allp.append(P)
        for _, tris in groups:
            for (a, b, c) in tris:
                A, B, C = P[a], P[b], P[c]
                n = int(min(80, max(1, math.ceil(max(np.linalg.norm(B - A), np.linalg.norm(C - B), np.linalg.norm(A - C)) / (vox * 0.5)))))
                i, j = np.meshgrid(np.arange(n + 1), np.arange(n + 1))
                m = (i + j) <= n
                u = (i[m] / n)[:, None]; v = (j[m] / n)[:, None]
                pts.append(A + (B - A) * u + (C - A) * v)
    if not pts:
        return [], -1
    allp = np.concatenate(allp)
    lo, hi = allp.min(0), allp.max(0)
    sz = np.sort(hi - lo)
    if vox > 0.11 and sz[0] <= 3.0 and sz[1] >= 2 * sz[0]:   # peça fina (parede): voxels finos, para janelas e portas ficarem abertas de verdade
        return voxel_boxes(meshes, 0.1)
    pts = np.concatenate(pts)
    idx = np.floor((pts - lo) / vox + 1e-6).astype(int)
    dims_cells = np.floor((hi - lo) / vox + 1e-6).astype(int) + 1
    G = np.zeros(dims_cells, dtype=bool)
    G[idx[:, 0], idx[:, 1], idx[:, 2]] = True
    size = hi - lo
    order = np.argsort(size)
    thin = int(order[0]) if size[order[0]] <= 3.0 and size[order[1]] >= 2 * size[order[0]] else -1
    if thin >= 0:   # preenche a espessura entre a primeira e a última célula ocupada de cada coluna
        G = np.moveaxis(G, thin, 0)
        for a in range(G.shape[1]):
            for b in range(G.shape[2]):
                col = np.nonzero(G[:, a, b])[0]
                if len(col):
                    G[col[0]:col[-1] + 1, a, b] = True
        G = np.moveaxis(G, 0, thin)
    used = np.zeros_like(G)
    boxes = []
    nx, ny, nz = G.shape
    for y in range(ny):
        for z in range(nz):
            for x in range(nx):
                if not G[x, y, z] or used[x, y, z]:
                    continue
                x1 = x
                while x1 + 1 < nx and G[x1 + 1, y, z] and not used[x1 + 1, y, z]:
                    x1 += 1
                z1 = z
                while z1 + 1 < nz and G[x:x1 + 1, y, z1 + 1].all() and not used[x:x1 + 1, y, z1 + 1].any():
                    z1 += 1
                y1 = y
                while y1 + 1 < ny and G[x:x1 + 1, y1 + 1, z:z1 + 1].all() and not used[x:x1 + 1, y1 + 1, z:z1 + 1].any():
                    y1 += 1
                used[x:x1 + 1, y:y1 + 1, z:z1 + 1] = True
                boxes.append([round(lo[0] + x * vox, 2), round(lo[1] + y * vox, 2), round(lo[2] + z * vox, 2),
                              round(min(hi[0], lo[0] + (x1 + 1) * vox), 2), round(min(hi[1], lo[1] + (y1 + 1) * vox), 2), round(min(hi[2], lo[2] + (z1 + 1) * vox), 2)])
    return boxes, thin


# ---------------------------------------------------------------- lado frontal de paredes finas
def front_side(meshes, thin):
    """Para peças finas (paredes): +1/-1 = lado do eixo fino para onde a fachada "olha" (detalhes salientes ficam nesse lado),
    estimado pelo centróide (ponderado por área) em relação ao centro da caixa: o miolo plano fica atrás, os relevos na frente."""
    # eixo da espessura = o menor entre x e z (vale também para peças "grossas", como as paredes da catedral)
    allp = [np.array(m[0], dtype=np.float64) for _, m in meshes if not m[4] and m[0]]
    if not allp:
        return 0, 0.0, 0
    allp = np.concatenate(allp)
    thin = 0 if (allp[:, 0].max() - allp[:, 0].min()) <= (allp[:, 2].max() - allp[:, 2].min()) else 2
    num = 0.0; den = 0.0; lo = 1e9; hi = -1e9
    for _, (pos, nor, uv, groups, nskin) in meshes:
        if nskin or not pos:
            continue
        P = np.array(pos, dtype=np.float64)
        lo = min(lo, P[:, thin].min()); hi = max(hi, P[:, thin].max())
        for _, tris in groups:
            T = np.array(tris)
            if not len(T):
                continue
            A, B, C = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]
            area = np.linalg.norm(np.cross(B - A, C - A), axis=1) * 0.5
            cen = (A[:, thin] + B[:, thin] + C[:, thin]) / 3
            num += float((area * cen).sum()); den += float(area.sum())
    if den == 0:
        return 0, 0.0, thin
    off = (lo + hi) / 2 - num / den
    return (0 if abs(off) < 0.04 else (1 if off > 0 else -1)), round(off, 3), thin


# ---------------------------------------------------------------- glb
def build_glb(name, meshes, mats):
    G = {'asset': {'version': '2.0', 'generator': 'whm2glb'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
         'nodes': [{'mesh': 0, 'name': name}], 'meshes': [{'name': name, 'primitives': []}], 'buffers': [{}],
         'bufferViews': [], 'accessors': [], 'materials': [], 'textures': [], 'images': [],
         'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}]}
    blob = bytearray()

    def view(data, target=None):
        while len(blob) % 4:
            blob.append(0)
        G['bufferViews'].append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data), **({'target': target} if target else {})})
        blob.extend(data)
        return len(G['bufferViews']) - 1

    def accessor(vi, ctype, count, typ, mn=None, mx=None):
        a = {'bufferView': vi, 'componentType': ctype, 'count': count, 'type': typ}
        if mn is not None:
            a['min'], a['max'] = mn, mx
        G['accessors'].append(a)
        return len(G['accessors']) - 1

    matidx = {}
    bmin = [1e9] * 3; bmax = [-1e9] * 3; tris_total = 0
    for mname, (pos, nor, uv, groups, nskin) in meshes:
        if nskin or not pos:
            continue
        mn = [min(p[i] for p in pos) for i in range(3)]; mx = [max(p[i] for p in pos) for i in range(3)]
        for i in range(3):
            bmin[i] = min(bmin[i], mn[i]); bmax[i] = max(bmax[i], mx[i])
        a_pos = accessor(view(struct.pack(f'<{len(pos) * 3}f', *[c for p in pos for c in p]), 34962), 5126, len(pos), 'VEC3', mn, mx)
        a_nor = accessor(view(struct.pack(f'<{len(nor) * 3}f', *[c for p in nor for c in p]), 34962), 5126, len(nor), 'VEC3')
        a_uv = accessor(view(struct.pack(f'<{len(uv) * 2}f', *[c for p in uv for c in p]), 34962), 5126, len(uv), 'VEC2')
        for mpath, tris in groups:
            if not tris:
                continue
            idx = [i for (a, b, c) in tris for i in (a, c, b)]
            a_idx = accessor(view(struct.pack(f'<{len(idx)}I', *idx), 34963), 5125, len(idx), 'SCALAR')
            tris_total += len(tris)
            prim = {'attributes': {'POSITION': a_pos, 'NORMAL': a_nor, 'TEXCOORD_0': a_uv}, 'indices': a_idx}
            m = mats.get(mpath)
            key = mpath.lower()
            if key not in matidx:
                gm = {'name': os.path.basename(mpath), 'pbrMetallicRoughness': {'metallicFactor': 0.0, 'roughnessFactor': 1.0}}
                if m:
                    buf = io.BytesIO(); m['image'].save(buf, format='PNG')
                    G['images'].append({'bufferView': view(buf.getvalue()), 'mimeType': 'image/png'})
                    G['textures'].append({'source': len(G['images']) - 1, 'sampler': 0})
                    gm['pbrMetallicRoughness']['baseColorTexture'] = {'index': len(G['textures']) - 1}
                    if m['cutout']:
                        gm['alphaMode'] = 'MASK'; gm['alphaCutoff'] = 0.5
                else:
                    gm['pbrMetallicRoughness']['baseColorFactor'] = [0.5, 0.5, 0.5, 1]
                G['materials'].append(gm)
                matidx[key] = len(G['materials']) - 1
            prim['material'] = matidx[key]
            G['meshes'][0]['primitives'].append(prim)
    if not G['meshes'][0]['primitives']:
        return None, None
    while len(blob) % 4:
        blob.append(0)
    G['buffers'][0] = {'byteLength': len(blob)}
    js = json.dumps(G, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    out = struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(blob))
    out += struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(blob), b'BIN\0') + bytes(blob)
    return out, {'min': [round(v, 3) for v in bmin], 'max': [round(v, 3) for v in bmax], 'tris': tris_total}


def main():
    layout = Layout()
    if len(sys.argv) >= 3 and sys.argv[1] == '--list':
        for k in layout.find_models(sys.argv[2]):
            print(k)
        return
    args = sys.argv[1:]
    opts = {'--maxtex': 256, '--vox': 0.4}
    for k in list(opts):
        if k in args:
            i = args.index(k); opts[k] = type(opts[k])(args[i + 1]); del args[i:i + 2]
    out_dir, names = args[0], args[1:]
    os.makedirs(out_dir, exist_ok=True)
    mats = Materials(layout, opts['--maxtex'])
    info_path = os.path.join(out_dir, 'dow_env.json')
    info = json.load(open(info_path)) if os.path.exists(info_path) else {}
    for n in names:
        keys = layout.find_models(n if n.endswith('.whm') else n + '.whm')
        keys = [k for k in keys if k.endswith('/' + n.split('/')[-1].lower() + '.whm')] or keys
        if not keys:
            print('NÃO ACHEI', n); continue
        key = keys[0]
        meshes = load_model(layout, key)
        glb, bb = build_glb(os.path.basename(key)[:-4], meshes, mats)
        if glb is None:
            print('vazio (só malha com pele?)', key); continue
        base = os.path.basename(key)[:-4]
        open(os.path.join(out_dir, base + '.glb'), 'wb').write(glb)
        boxes, thin = voxel_boxes(meshes, opts['--vox'])
        # ponto de apoio: centro XZ das caixas mais baixas (pé de poste/luminária)
        lowest = [b for b in boxes if b[1] <= bb['min'][1] + 0.45] or boxes
        base_xz = [round(sum((b[0] + b[3]) / 2 for b in lowest) / len(lowest), 2), round(sum((b[2] + b[5]) / 2 for b in lowest) / len(lowest), 2)] if lowest else [0, 0]
        fs, fo, haxis = front_side(meshes, thin)
        info[base] = {**bb, 'src': key, 'thin': thin, 'haxis': haxis, 'front': fs, 'fo': fo, 'base': base_xz, 'boxes': boxes}
        size = [round(bb['max'][i] - bb['min'][i], 2) for i in range(3)]
        print(f'{base}: {len(glb) // 1024} KB, {bb["tris"]} tris, tamanho {size}, {len(boxes)} caixas de colisão')
    json.dump(info, open(info_path, 'w'), indent=1)


if __name__ == '__main__':
    main()
