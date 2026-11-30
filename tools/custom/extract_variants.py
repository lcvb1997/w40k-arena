#!/usr/bin/env python3
"""Extrai do Dawn of War as peças de armadura de FORMATO diferente (capacetes, peitorais, mochilas, ombreiras) dos Space Marines,
já com pesos de pele no esqueleto Bip01 (o mesmo dos sm_*.glb). Saída (public/customize/):
  variants.json        peças: id, slot, rótulo, textura, ossos, pos/nor/uv/idx/si/sw (coordenadas cruas do DoW = as dos .glb)
  units/<textura>.png  texturas das outras unidades (apothecary, scout...) — as peças da textura 'space_marine_unit' usam o atlas do capítulo
Uso: python tools/custom/extract_variants.py
"""
import json, os, struct, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'tools', 'dow'))
import whm2glb as W

OUT = os.path.join(ROOT, 'public', 'customize')
TROOPS = 'art/ebps/races/space_marines/troops/%s.whm'
TEX = 'art/ebps/races/space_marines/texture_share/'

# Corpos inteiros (dividos por osso em cabeça/torso/braços/perna esq./perna dir.; ver BODIES): (id, rótulo, modelo, malha)
BODIES = [('standard', 'Standard', 'space_marine', 'space_marine_torso'), ('apothecary', 'Apothecary', 'apothecary', 'space_marine_torso'),
          ('chaplain', 'Chaplain', 'chaplain', 'chaplain_torso')]


FALLBACK_BONE = {'padL': 'space_marine_shoulder_pad_l', 'padR': 'space_marine_shoulder_pad_r'}
ARM_MIN_X = 0.3   # |x| mínimo para um vértice de osso de braço ser do pedaço 'braços'


def region(bone):
    """grupo da peça a que um osso pertence"""
    b = bone.lower()
    if 'head' in b or 'jaw' in b:
        return 'head'
    if any(k in b for k in ('upperarm', 'forearm', 'hand', 'finger')):
        return 'arms'
    if any(k in b for k in ('thigh', 'calf', 'foot', 'toe')):
        return 'legL' if ' l ' in b + ' ' or b.startswith('bip01 l ') else 'legR'
    if b.endswith('pelvis'):
        return 'pelvis'   # quadril: vai para a perna do seu lado (ver split_body), para o torso terminar no cinto em todos os corpos
    return 'torso'


# (id, slot, rótulo, modelo, [malhas])   slot: helmet | torso | backpack | padL | padR
# padL/padR do DoW: "l" = a ombreira que no jogo fica com o brasão da casa; mesma convenção dos nós do .glb
CATALOG = [
    ('helmet_sergeant', 'helmet', 'Sergeant', 'sergeant', ['sergeant_head']),
    ('pack_assault', 'backpack', 'Assault pack', 'assault_marine', ['assault_marine_backpack']),
    ('pack_missile', 'backpack', 'Missile pack', 'space_marine', ['marine_backpack_missiles']),
    ('pack_heavy', 'backpack', 'Heavy bolter pack', 'space_marine', ['marine_heavy_bolter_backpack']),
    ('padR_assault', 'padR', 'Assault', 'assault_marine', ['space_marine_shoulder_pad_assult']),
    ('padR_apothecary', 'padR', 'Apothecary', 'apothecary', ['apothecary_shoulder_pad_r']),
    ('padL_librarian', 'padL', 'Librarian', 'librarian', ['librarian_shoulder_pad_l']),
    ('padR_librarian', 'padR', 'Librarian', 'librarian', ['librarian_shoulder_pad_r']),
    ('padL_chaplain', 'padL', 'Chaplain', 'chaplain', ['force_commander_shoulder_pad_l']),
    ('padR_chaplain', 'padR', 'Chaplain', 'chaplain', ['force_commander_shoulder_pad_r']),
    ('padL_commander', 'padL', 'Commander', 'force_commander', ['force_commander_shoulder_pad_l']),
    ('padR_commander', 'padR', 'Commander', 'force_commander', ['force_commander_shoulder_pad_r']),
    ('padL_terminator', 'padL', 'Terminator', 'terminator', ['terminator_shoulder_pad_l']),
    ('padR_terminator', 'padR', 'Terminator', 'terminator', ['terminator_shoulder_pad_r']),
]


def raw_meshes(layout, key):
    """{nome_minúsculo: (dados, offset)} das malhas do modelo (inclui as herdadas por xref)."""
    d = layout.read(key)
    out, xrefs = {}, []
    for t, name, body, size in W.chunks(d, 0x18, len(d)):
        if t != 'FOLDRSGM':
            continue
        for t2, n2, b2, s2 in W.chunks(d, body, body + size):
            if t2 != 'FOLDMSGR':
                continue
            for t3, n3, b3, s3 in W.chunks(d, b2, b2 + s2):
                if t3 == 'FOLDMSLC':
                    for t4, n4, b4, s4 in W.chunks(d, b3, b3 + s3):
                        if t4 == 'DATADATA':
                            out[n3.lower()] = (d, b4)
                elif t3 == 'DATADATA':
                    n = struct.unpack_from('<l', d, b3)[0]; o = b3 + 4
                    for _ in range(n):
                        mn, o = W.rd_str(d, o); mp, o = W.rd_str(d, o); o += 4
                        if mp:
                            xrefs.append((mn.lower(), mp))
    for mn, mp in xrefs:
        if mn in out:
            continue
        k = mp.replace('\\', '/').lower()
        k = k if k.endswith('.whm') else k + '.whm'
        if layout.read(k):
            sub = raw_meshes(layout, k)
            if mn in sub:
                out[mn] = sub[mn]
    return out


def parse_skinned(d, o):
    """(pos, nor, uv, tris, material, bones[(nome,id)], pesos(nv,3), ids(nv,4))  — posições cruas (sem espelhar)."""
    o += 13
    ns = struct.unpack_from('<l', d, o)[0]; o += 4
    bones = []
    for _ in range(ns):
        s, o = W.rd_str(d, o); bones.append((s, struct.unpack_from('<i', d, o)[0])); o += 4
    nv, fmt = struct.unpack_from('<2l', d, o); o += 8
    pos = np.frombuffer(d, '<f4', nv * 3, o).reshape(nv, 3); o += 12 * nv
    if ns:
        raw = np.frombuffer(d, np.uint8, nv * 16, o).reshape(nv, 16); o += 16 * nv
        sw = np.frombuffer(raw[:, :12].tobytes(), '<f4').reshape(nv, 3)
        ids = raw[:, 12:].astype(int)
    else:
        sw, ids = None, None
    nor = np.frombuffer(d, '<f4', nv * 3, o).reshape(nv, 3); o += 12 * nv
    uv = np.frombuffer(d, '<f4', nv * 2, o).reshape(nv, 2); o += 8 * nv
    o += 4
    nm = struct.unpack_from('<l', d, o)[0]; o += 4
    tris, mat = [], None
    for _ in range(nm):
        path, o = W.rd_str(d, o)
        n = struct.unpack_from('<l', d, o)[0] // 3; o += 4
        tris += [struct.unpack_from('<3H', d, o + 6 * i) for i in range(n)]; o += 6 * n; o += 8
        mat = mat or path
    return pos, nor, uv, tris, mat, bones, sw, ids


def r(a, n=4):
    return [round(float(x), n) for x in np.asarray(a).ravel()]


def split_body(pos, nor, uv, tris, bones, sw, ids, merge_head=False):
    """divide a malha do corpo em {região: (pos, nor, uv, tris, ossos, si, sw)} pelo osso dominante de cada vértice"""
    id2 = {i: n for n, i in bones}
    dom = []
    for k in range(len(pos)):
        best, bn = -1, None
        for j in range(3):
            n = id2.get(ids[k][j])
            if n and sw[k][j] > best:
                best, bn = float(sw[k][j]), n
        g = region(bn) if bn else 'torso'
        if g == 'arms' and abs(pos[k][0]) < ARM_MIN_X:
            g = 'torso'   # peito preso aos ossos do braço: fica no torso
        if g == 'pelvis':
            g = 'legL' if pos[k][0] < 0 else 'legR'
        dom.append('torso' if (merge_head and g == 'head') else g)
    out = {}
    for t in tris:
        g = [dom[i] for i in t]
        r = max(set(g), key=g.count) if len(set(g)) < 3 else g[0]
        d = out.setdefault(r, {'map': {}, 'v': [], 'tris': []})
        tri = []
        for i in t:
            if i not in d['map']:
                d['map'][i] = len(d['v']); d['v'].append(i)
            tri.append(d['map'][i])
        d['tris'].append(tuple(tri))
    res = {}
    for r, d in out.items():
        vs = d['v']
        names = []
        si, ws = [], []
        for i in vs:
            for j in range(4):
                n = id2.get(ids[i][j]) if j < 3 else None
                w = float(sw[i][j]) if (j < 3 and n) else 0.0
                if n and n not in names:
                    names.append(n)
                si.append(names.index(n) if n else 0); ws.append(w)
        res[r] = ([pos[i] for i in vs], [nor[i] for i in vs], [uv[i] for i in vs], d['tris'], names or ['bip01 spine2'], si, ws)
    return res


def main():
    layout = W.Layout()
    mats = W.Materials(layout, maxtex=512)
    os.makedirs(os.path.join(OUT, 'units'), exist_ok=True)
    cache, variants, textures = {}, [], {}
    def emit(vid, slot, label, tex, pos, nor, uv, idx, bnames, si, sw, extra=None):
        P = np.array(pos)
        variants.append({
            'id': vid, 'slot': slot, 'label': label, 'tex': tex, 'bones': bnames,
            'pos': r(P, 4), 'nor': r(nor, 3), 'uv': r(uv, 5), 'idx': [int(x) for t in idx for x in t],
            'si': si, 'sw': r(sw, 3), **(extra or {}),
        })
        print('ok', vid, tex, len(pos), 'v', len(idx), 't')

    def texture(tex):
        if tex not in textures:
            m = mats.get(TEX + tex)
            if m is None:
                print('SEM TEXTURA', tex); return False
            if tex != 'space_marine_unit':
                m['image'].convert('RGB').save(os.path.join(OUT, 'units', tex + '.png'), optimize=True)
            textures[tex] = m['image'].size
        return True

    # corpos inteiros -> 5 peças cada
    for bid, blabel, model, mesh in BODIES:
        meshes = cache.setdefault(model, raw_meshes(layout, TROOPS % model))
        p, n, u, tris, mat, bones, w, ids = parse_skinned(*meshes[mesh])
        tex = os.path.basename(mat.replace(chr(92), '/')).lower()
        if not texture(tex):
            continue
        # cabeças de outros corpos: alinha centro (x, z) e base (y) com o capacete padrão, para encaixar no pescoço dos demais corpos
        ref = np.array(parse_skinned(*cache.setdefault('space_marine', raw_meshes(layout, TROOPS % 'space_marine'))['space_marine_helmet'])[0])
        for reg, (pp, nn, uu, tt, bn, si, sw_) in split_body(p, n, u, tris, bones, w, ids, merge_head=(bid == 'standard')).items():
            # 'head' = cabeça nua do corpo: vira opção do slot do capacete (a do corpo padrão aparece quando o capacete é escondido)
            if reg == 'head' and bid != 'standard':
                P = np.array(pp)
                off = np.array([(ref[:, 0].min() + ref[:, 0].max() - P[:, 0].min() - P[:, 0].max()) / 2, ref[:, 1].min() - P[:, 1].min(),
                                (ref[:, 2].min() + ref[:, 2].max() - P[:, 2].min() - P[:, 2].max()) / 2])
                print('  cabeça', bid, 'deslocada', off.round(3))
                pp = (P + off).tolist()
            emit(f'{reg}_{bid}', 'helmet' if reg == 'head' else reg, blabel + (' head' if reg == 'head' else ''), tex, pp, nn, uu, tt, bn, si, sw_,
                 None)

    for vid, slot, label, model, names in CATALOG:
        meshes = cache.setdefault(model, raw_meshes(layout, TROOPS % model))
        pos, nor, uv, idx, si, sw, bnames, tex = [], [], [], [], [], [], [], None
        for nm in names:
            if nm not in meshes:
                print('FALTA', vid, nm); break
            p, n, u, tris, mat, bones, w, ids = parse_skinned(*meshes[nm])
            if not bones:   # malha sem pele (ombreiras do Chaplain): presa inteira ao osso padrão da ombreira
                fb = FALLBACK_BONE.get(slot)
                if not fb:
                    print('SEM PELE (ignorado)', vid, nm); break
                bones = [(fb, 0)]
                w = np.zeros((len(p), 3), np.float32); w[:, 0] = 1
                ids = np.zeros((len(p), 4), int); ids[:, 1:] = 255
            tex = tex or os.path.basename(mat.replace('\\', '/')).lower()
            base = len(pos)
            id2name = {i: s for s, i in bones}
            for s, _ in bones:
                if s not in bnames:
                    bnames.append(s)
            for k in range(len(p)):
                pos.append(p[k]); nor.append(n[k]); uv.append(u[k])
                for j in range(4):
                    wj = float(w[k][j]) if j < 3 else 0.0
                    bid = ids[k][j]
                    nmj = id2name.get(bid)
                    si.append(bnames.index(nmj) if nmj and wj > 0 else 0); sw.append(wj if nmj else 0.0)
            idx += [(a + base, b + base, c + base) for a, b, c in tris]
        else:
            if texture(tex):
                emit(vid, slot, label, tex, pos, nor, uv, idx, bnames, si, sw)
    json.dump({'variants': variants, 'textures': {k: list(v) for k, v in textures.items()}}, open(os.path.join(OUT, 'variants.json'), 'w'), separators=(',', ':'))
    print(os.path.getsize(os.path.join(OUT, 'variants.json')) // 1024, 'KB')


main()
