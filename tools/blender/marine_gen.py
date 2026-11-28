"""
Gera os Space Marines (Ultramarines, Black Legion) em low-poly no Blender.

Uso (headless):
  blender.exe -b --python tools/blender/marine_gen.py -- <pasta_saida> [--preview <pasta_png>]

- Peças escritas em coordenadas do JOGO (x = lado, y = cima, z = frente) e convertidas
  para Blender (x, -z, y); o glTF sai com o marine olhando +Z.
- Peças rígidas articuladas (estilo PS1/PS2), cada junta é um nó:
  marine > torso > (head, arm_L_up > arm_L_low, arm_R_up > arm_R_low, gun)
         > leg_L_thigh > leg_L_shin, leg_R_thigh > leg_R_shin
         > tabard
  L = lado +x (esquerda do marine), R = lado -x.
- Texturas pintadas por script (64 px, filtro Nearest) + emblemas pintados em decalques;
  cor por vértice (sujeira nas partes baixas + variação por face).
- Corpo base compartilhado + kit por capítulo (CHAPTERS[...]['kit']).
Proporções seguem /referencias: pernas e botas grossas, joelheira octogonal,
ombreiras enormes, cabeça pequena e baixa, tabardo, bolter grande.
"""
import bpy, bmesh, math, os, random, sys, tempfile
import numpy as np
TMP = tempfile.mkdtemp(prefix='marinetex_')
from mathutils import Vector, Euler

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else os.path.join(os.getcwd(), 'public', 'models')
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else None
os.makedirs(OUT, exist_ok=True)

CHAPTERS = {
    'ultramarines': dict(armor=0x2349b8, trim=0xc9a227, joint=0x101c48, metal=0x34343a,
                         lens=0xff2a10, cloth=0xd6cdb2, cord=0x8a1410, chest='aquila',
                         emblem='omega', kit='ultramarines'),
    'blacklegion': dict(armor=0x2b2b32, trim=0xb88a1f, joint=0x0d0d10, metal=0x34343a,
                        lens=0xff2a10, cloth=0x3d1713, cord=0x8a1410, chest='chaosstar',
                        emblem='eye', kit='blacklegion'),
}
TEXTURED = ('armor', 'trim', 'joint', 'metal', 'cloth')
TILE_M = 0.6          # um tile de 64 px cobre 0,6 m
BUDGET = (3000, 5000)  # faces por marine (alvo)


# ------------------------------------------------------------------ cores / materiais
def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(h):
    return (lin(((h >> 16) & 255) / 255), lin(((h >> 8) & 255) / 255), lin((h & 255) / 255), 1.0)


def hex_rgb(h):
    return np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255], float) / 255.0


def make_image(name, arr):
    """arr: (h,w,3) float sRGB, linhas de cima para baixo."""
    h, w, _ = arr.shape
    img = bpy.data.images.new(name, w, h, alpha=False)
    rgba = np.ones((h, w, 4), np.float32)
    rgba[..., :3] = np.clip(arr[::-1], 0, 1)
    img.pixels = rgba.flatten().tolist()
    # pack() de imagem gerada descarta os pixels: salva em PNG, recarrega do arquivo e empacota
    path = os.path.join(TMP, name + '.png')
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = 'sRGB'
    img.pack()
    return img


def make_mat(name, h, emissive=False, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    col = hex_lin(h)
    b.inputs['Base Color'].default_value = col
    b.inputs['Roughness'].default_value = 0.8
    b.inputs['Metallic'].default_value = 0.0
    if emissive:
        b.inputs['Emission Color'].default_value = col
        b.inputs['Emission Strength'].default_value = 1.0
    if image is not None:
        tn = m.node_tree.nodes.new('ShaderNodeTexImage')
        tn.image = image
        tn.interpolation = 'Closest'
        m.node_tree.links.new(tn.outputs['Color'], b.inputs['Base Color'])
    m.diffuse_color = col
    return m


# ------------------------------------------------------------------ pintura de texturas
def paint_detail(base_hex, kind, size=64, seed=1):
    r = np.random.default_rng(seed)
    base = hex_rgb(base_hex)
    img = np.ones((size, size, 3)) * base
    img *= (0.93 + r.normal(0, 0.03, (size, size, 1)))
    m = r.random((size, size))
    img[m < 0.035] *= 0.72
    img[m > 0.985] *= 1.28
    yy, xx = np.mgrid[0:size, 0:size]
    if kind in ('armor', 'trim', 'metal'):
        for _ in range(6):                                    # riscos
            x0, y0 = r.integers(0, size, 2)
            a = r.uniform(0, math.pi)
            for t in range(int(r.integers(5, 16))):
                x = int(x0 + math.cos(a) * t) % size
                y = int(y0 + math.sin(a) * t) % size
                img[y, x] = np.clip(img[y, x] * 1.4 + 0.03, 0, 1)
    if kind == 'metal':
        img *= (1 + r.normal(0, 0.04, (size, 1, 1)))
    if kind == 'joint':
        img[(yy % 8) == 0] *= 0.7
        img[(yy % 8) == 1] *= 1.15
    if kind == 'cloth':
        img *= (1 + 0.03 * (((xx + yy) % 2)[..., None]))
        img *= (1 + r.normal(0, 0.03, (size, 1, 1)))
        for _ in range(3):                                    # manchas
            cx, cy, rad = r.integers(0, size), r.integers(0, size), r.integers(5, 10)
            d = np.hypot(xx - cx, yy - cy)
            img[d < rad] *= np.array([0.85, 0.8, 0.72])
    return np.clip(img, 0, 1)


def seg_mask(shape, p0, p1, w):
    h, wd = shape
    yy, xx = np.mgrid[0:h, 0:wd]
    p0, p1 = np.array(p0, float), np.array(p1, float)
    d = p1 - p0
    L2 = max(d @ d, 1e-6)
    t = np.clip(((xx - p0[0]) * d[0] + (yy - p0[1]) * d[1]) / L2, 0, 1)
    px, py = p0[0] + t * d[0], p0[1] + t * d[1]
    return np.hypot(xx - px, yy - py) <= w / 2


def disc_mask(shape, c, r):
    h, wd = shape
    yy, xx = np.mgrid[0:h, 0:wd]
    return np.hypot(xx - c[0], yy - c[1]) <= r


def paint_chest(kind, cfg, seed):
    size = 64
    img = paint_detail(cfg['armor'], 'armor', size, seed)
    gold, dark = hex_rgb(cfg['trim']), hex_rgb(cfg['trim']) * 0.55
    sh = (size, size)
    if kind == 'aquila':
        strokes = [((32, 18), (32, 47), 5.0), ((32, 47), (28, 60), 2.6), ((32, 47), (32, 62), 2.6),
                   ((32, 47), (36, 60), 2.6)]
        for sg in (-1, 1):
            strokes.append(((32 + sg * 3, 24), (32 + sg * 29, 29), 3.4))
            for i in range(7):
                strokes.append(((32 + sg * (5 + i * 3.6), 26 + i * 0.9),
                                (32 + sg * (7 + i * 3.8), 50 - i * 2.6), 3.0))
        for p0, p1, w in strokes:
            img[seg_mask(sh, p0, p1, w + 2.4)] = dark
        for p0, p1, w in strokes:
            img[seg_mask(sh, p0, p1, w)] = gold
        img[disc_mask(sh, (32, 13), 4.6)] = dark
        img[disc_mask(sh, (32, 13), 3.2)] = gold
    else:  # estrela do Caos
        img[disc_mask(sh, (32, 32), 22)] = dark
        img[disc_mask(sh, (32, 32), 19.5)] = paint_detail(cfg['armor'], 'armor', size, seed)[disc_mask(sh, (32, 32), 19.5)]
        for k in range(8):
            a = k * math.pi / 4
            p1 = (32 + math.cos(a) * 29, 32 + math.sin(a) * 29)
            img[seg_mask(sh, (32, 32), p1, 6.5)] = dark
        for k in range(8):
            a = k * math.pi / 4
            p1 = (32 + math.cos(a) * 29, 32 + math.sin(a) * 29)
            img[seg_mask(sh, (32, 32), p1, 3.6)] = gold
        img[disc_mask(sh, (32, 32), 6)] = hex_rgb(cfg['lens'])
    return img


def paint_emblem(kind, cfg, seed):
    size = 32
    img = paint_detail(cfg['armor'], 'armor', size, seed)
    gold = hex_rgb(cfg['trim'])
    sh = (size, size)
    yy, xx = np.mgrid[0:size, 0:size]
    if kind == 'omega':
        d = np.hypot(xx - 16, yy - 14.5)
        ang = np.degrees(np.arctan2(yy - 14.5, xx - 16)) % 360
        ring = (np.abs(d - 9.5) < 1.7) & ~((ang > 52) & (ang < 128))
        img[ring] = gold
        img[seg_mask(sh, (3.5, 24.5), (11.5, 24.5), 2.6)] = gold
        img[seg_mask(sh, (20.5, 24.5), (28.5, 24.5), 2.6)] = gold
    else:  # Olho de Horus
        d = np.hypot((xx - 16) / 13.5, (yy - 16) / 7.5)
        img[np.abs(d - 1.0) < 0.17] = gold
        img[disc_mask(sh, (16, 16), 4.8)] = hex_rgb(cfg['lens'])
        img[seg_mask(sh, (16, 11), (16, 21), 1.6)] = 0.04
        img[seg_mask(sh, (16, 23), (16, 29.5), 2.8)] = gold
    return img


# ------------------------------------------------------------------ geometria
def to_bl(v):  # jogo (x,y,z) -> blender (x,-z,y)
    return Vector((v.x, -v.z, v.y))


class Part:
    def __init__(self, name, origin, parent=None):
        self.name, self.origin, self.parent = name, Vector(origin), parent
        self.bm = bmesh.new()
        self.mats = []
        self.mesh_tmp = bpy.data.meshes.new(name + '_tmp')

    def _mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _commit(self, tmp, c, rot, mat):
        R = Euler(rot, 'XYZ').to_matrix()
        mi = self._mi(mat)
        for v in tmp.verts:
            v.co = to_bl(R @ Vector(v.co) + (Vector(c) - self.origin))
        for f in tmp.faces:
            f.material_index = mi
        tmp.to_mesh(self.mesh_tmp)
        tmp.free()
        self.bm.from_mesh(self.mesh_tmp)

    def box(self, c, size, mat, bevel=0.0, rot=(0, 0, 0), top=(1, 1), bot=(1, 1), seg=None):
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        for v in tmp.verts:
            s = top if v.co.y > 0 else bot
            v.co = Vector((v.co.x * size[0] * s[0], v.co.y * size[1], v.co.z * size[2] * s[1]))
        if bevel > 0:
            bmesh.ops.bevel(tmp, geom=list(tmp.verts) + list(tmp.edges), offset=bevel,
                            segments=seg or (2 if bevel >= 0.05 else 1), affect='EDGES', clamp_overlap=True)
        self._commit(tmp, c, rot, mat)

    def sphere(self, c, radii, mat, u=12, v=7, ymin=None, rot=(0, 0, 0)):
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=u, v_segments=v, radius=1.0)
        for vt in tmp.verts:  # polos em Y
            vt.co = Vector((vt.co.x * radii[0], vt.co.z * radii[1], -vt.co.y * radii[2]))
        if ymin is not None:  # ymin relativo ao centro
            for vt in tmp.verts:
                vt.co.y = max(vt.co.y, ymin)
        self._commit(tmp, c, rot, mat)

    def cyl(self, c, r_top, r_bot, h, mat, seg=8, rot=(0, 0, 0), ex=1.0, ez=1.0):
        tmp = bmesh.new()
        bmesh.ops.create_cone(tmp, cap_ends=True, cap_tris=False, segments=seg,
                              radius1=r_top, radius2=r_bot, depth=h)
        for vt in tmp.verts:  # eixo Z -> eixo Y
            vt.co = Vector((vt.co.x * ex, vt.co.z, -vt.co.y * ez))
        self._commit(tmp, c, rot, mat)

    def finish(self, root, rng):
        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        lens_idx = -1
        for i, m in enumerate(self.mats):
            mesh.materials.append(m)
            if m.name == 'lens':
                lens_idx = i
        org = to_bl(self.origin)

        # --- UVs: projeção triplanar em metros; decalques usam a caixa envolvente ---
        uvl = mesh.uv_layers.new(name='UV')
        decal_box = {}
        raw = {}
        for p in mesh.polygons:
            mat = self.mats[p.material_index]
            n = p.normal
            ax = max(range(3), key=lambda i: abs(n[i]))
            for li in p.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co + org
                if mat.name.startswith('decal'):
                    uv = (co.y, co.z) if ax == 0 else (co.x, co.z)
                    b = decal_box.setdefault(mat.name, [1e9, 1e9, -1e9, -1e9])
                    b[0], b[1] = min(b[0], uv[0]), min(b[1], uv[1])
                    b[2], b[3] = max(b[2], uv[0]), max(b[3], uv[1])
                    raw[li] = uv
                else:
                    a, b2 = ((co.y, co.z), (co.x, co.z), (co.x, co.y))[ax]
                    uvl.data[li].uv = (a / TILE_M, b2 / TILE_M)
        for p in mesh.polygons:
            mat = self.mats[p.material_index]
            if mat.name.startswith('decal'):
                b = decal_box[mat.name]
                for li in p.loop_indices:
                    u, v = raw[li]
                    uvl.data[li].uv = ((u - b[0]) / max(b[2] - b[0], 1e-6), (v - b[1]) / max(b[3] - b[1], 1e-6))

        # --- cor por vértice: sujeira nas partes baixas + variação por face ---
        attr = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        for p in mesh.polygons:
            p.use_smooth = False
            if p.material_index == lens_idx:
                val = 1.0
            else:
                wy = self.origin.y + p.center.z
                grime = 0.62 + 0.38 * min(max(wy / 0.9, 0.0), 1.0)
                val = min(1.0, grime + rng.uniform(-0.08, 0.05))
            for li in p.loop_indices:
                attr.data[li].color = (val, val * 0.97, val * 0.93, 1.0)

        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.parent = self.parent.obj if self.parent else root
        base = self.parent.origin if self.parent else Vector((0, 0, 0))
        obj.location = to_bl(self.origin - base)
        self.obj = obj
        return obj


def build(key, cfg):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(40)
    M = {}
    for i, k in enumerate(TEXTURED):
        M[k] = make_mat(k, cfg[k], image=make_image(f'{k}_tex', paint_detail(cfg[k], k, 64, 10 + i)))
    M['lens'] = make_mat('lens', cfg['lens'], emissive=True)
    M['cord'] = make_mat('cord', cfg['cord'])
    M['decal_chest'] = make_mat('decal_chest', cfg['armor'],
                                image=make_image('chest_tex', paint_chest(cfg['chest'], cfg, 31)))
    M['decal_emblem'] = make_mat('decal_emblem', cfg['armor'],
                                 image=make_image('emblem_tex', paint_emblem(cfg['emblem'], cfg, 32)))
    root = bpy.data.objects.new('marine', None)
    bpy.context.collection.objects.link(root)
    A, T, J, X, L, C, K = (M[k] for k in ('armor', 'trim', 'joint', 'metal', 'lens', 'cloth', 'cord'))
    DC, DE = M['decal_chest'], M['decal_emblem']
    kit = cfg['kit']
    HIP = 1.02

    # ---------------- TRONCO ----------------
    t = Part('torso', (0, HIP, 0))
    t.box((0, 1.12, 0), (0.56, 0.2, 0.4), J, 0.02)
    for i, w in enumerate((0.62, 0.7, 0.78)):                               # abdômen segmentado
        t.box((0, 1.2 + i * 0.07, 0.01), (w, 0.07, 0.42 + i * 0.03), J if i % 2 == 0 else A, 0.015)
    t.box((0, 1.05, 0), (0.94, 0.14, 0.56), A, 0.04)                       # cinto
    t.box((0, 1.05, 0.3), (0.26, 0.18, 0.06), T, 0.02)
    t.box((0, 1.05, 0.335), (0.09, 0.1, 0.02), J)
    for s in (-1, 1):
        t.box((s * 0.4, 0.93, 0.1), (0.24, 0.3, 0.34), A, 0.05)           # placas do quadril
    t.box((0, 1.64, 0), (1.2, 0.74, 0.74), A, 0.11, bot=(0.74, 0.8))       # peitoral de barril
    t.box((0, 2.04, -0.02), (0.96, 0.12, 0.6), A, 0.06)                    # colar alto
    t.box((0, 2.1, 0), (0.3, 0.1, 0.3), J, 0.02)
    for s in (-1, 1):
        t.box((s * 0.31, 1.7, 0.38), (0.5, 0.44, 0.12), A, 0.06, rot=(-0.14, 0, 0))
    t.box((0, 1.66, 0.455), (0.74, 0.5, 0.02), DC)                          # decalque (águia/estrela)
    # mochila grande com exaustores
    t.box((0, 1.66, -0.58), (0.92, 0.86, 0.42), A, 0.08)
    t.box((0, 1.64, -0.8), (0.62, 0.6, 0.06), J, 0.02)
    t.box((0, 2.12, -0.58), (0.72, 0.14, 0.36), J, 0.04)
    for s in (-1, 1):
        t.cyl((s * 0.3, 2.28, -0.64), 0.075, 0.09, 0.42, X, seg=8)
        t.cyl((s * 0.3, 2.5, -0.64), 0.11, 0.08, 0.06, J, seg=8)
        t.box((s * 0.48, 1.9, -0.58), (0.06, 0.12, 0.34), T, 0.01)
    # ombreiras
    for s in (-1, 1):
        cx, cy = s * 0.82, 1.9
        t.sphere((cx, cy, 0), (0.37, 0.3, 0.48), A, u=12, v=7, ymin=-0.2)
        t.cyl((cx, cy - 0.19, 0), 0.3, 0.3, 0.1, T, seg=12, ex=1.0, ez=1.3)
        t.box((s * 0.62, 1.84, 0), (0.14, 0.24, 0.34), J, 0.02)
    t.cyl((1.17, 1.9, 0), 0.17, 0.17, 0.07, DE, seg=8, rot=(0, 0, math.pi / 2))  # emblema (+x)

    if kit == 'ultramarines':
        for z, ln in ((0.18, 0.4), (-0.12, 0.3)):                          # tiras de pergaminho
            t.box((0.9, 1.52, z), (0.04, ln, 0.13), C, 0.0)
            t.box((0.93, 1.52 + ln / 2 - 0.04, z), (0.04, 0.07, 0.08), K)
        t.box((0, 2.0, 0.28), (0.5, 0.05, 0.1), T, 0.01)                   # colar dourado
    else:  # black legion: espinhos, placas soldadas e cabos
        for s in (-1, 1):
            for z in (-0.2, 0.2):
                t.cyl((s * 0.84, 2.26, z), 0.0, 0.08, 0.34, T, seg=5)
        for s in (-1, 1):
            t.cyl((s * 0.3, 1.95, -0.84), 0.0, 0.07, 0.3, X, seg=5, rot=(-math.pi / 2, 0, 0))
        for i in range(7):                                                  # corrente do ombro ao cinto
            f = i / 6
            t.box((-0.55 + f * 0.25, 1.72 - f * 0.62 + math.sin(f * 3.1) * -0.06, 0.4),
                  (0.05, 0.05, 0.05), X, 0.008, rot=(0, 0, i * 0.8))
        t.box((0, 1.05, 0.355), (0.16, 0.1, 0.03), T, 0.01)
    t.finish(root, rng)

    # ---------------- CABEÇA ----------------
    h = Part('head', (0, 2.08, 0), t)
    h.box((0, 2.22, 0.0), (0.5, 0.5, 0.54), A, 0.1, top=(0.85, 0.9))
    h.box((0, 2.12, 0.33), (0.28, 0.24, 0.18), A, 0.06, bot=(0.8, 0.8))
    for i in range(3):
        h.box((0, 2.05 + i * 0.04, 0.425), (0.16, 0.022, 0.02), J)
    h.box((0, 2.42, 0.0), (0.1, 0.12, 0.48), A, 0.02)
    h.box((0, 2.34, 0.28), (0.5, 0.06, 0.06), J)
    for s in (-1, 1):
        h.box((s * 0.125, 2.26, 0.29), (0.14, 0.065, 0.04), L, rot=(0, 0, s * 0.38))
        h.box((s * 0.265, 2.14, 0.1), (0.04, 0.22, 0.17), J, 0.01)
        h.box((s * 0.22, 2.08, 0.06), (0.1, 0.12, 0.22), A, 0.03)
    if kit == 'ultramarines':
        h.box((0, 2.46, 0.02), (0.12, 0.05, 0.4), T, 0.01)                  # friso dourado na crista
    else:
        for s in (-1, 1):                                                   # chifres
            h.cyl((s * 0.3, 2.4, 0.0), 0.0, 0.07, 0.34, T, seg=5, rot=(0, 0, -s * 0.8))
    h.finish(root, rng)

    # ---------------- BRAÇOS ----------------
    for s, side in ((1, 'L'), (-1, 'R')):
        sx = s * 0.8
        up = Part(f'arm_{side}_up', (sx, 1.84, 0), t)
        up.box((sx, 1.58, 0), (0.33, 0.56, 0.36), J, 0.05)
        up.cyl((sx, 1.84, 0), 0.16, 0.16, 0.2, J, seg=8, rot=(0, 0, math.pi / 2))
        up.finish(root, rng)
        lo = Part(f'arm_{side}_low', (sx, 1.3, 0), up)
        lo.box((sx, 1.3, -0.06), (0.36, 0.28, 0.36), A, 0.07)
        lo.box((sx, 1.04, 0.0), (0.4, 0.46, 0.42), A, 0.07, bot=(0.82, 0.85))
        lo.box((sx, 0.84, 0.0), (0.38, 0.05, 0.4), T, 0.01)
        lo.box((sx, 0.72, 0.04), (0.26, 0.24, 0.32), J, 0.05)               # punho
        for i in range(3):                                                  # dedos
            lo.box((sx + (i - 1) * 0.075, 0.68, 0.22), (0.065, 0.16, 0.06), J, 0.012)
        lo.box((sx - s * 0.1, 0.72, 0.22), (0.07, 0.12, 0.12), J, 0.015)
        lo.finish(root, rng)

    # ---------------- PERNAS ----------------
    for s, side in ((1, 'L'), (-1, 'R')):
        hx = s * 0.3
        th = Part(f'leg_{side}_thigh', (hx, HIP, 0))
        th.box((hx, 0.78, 0.0), (0.48, 0.56, 0.52), A, 0.1, bot=(0.92, 0.92))
        th.box((hx, 1.0, 0.0), (0.38, 0.1, 0.42), J, 0.03)
        th.finish(root, rng)
        sh = Part(f'leg_{side}_shin', (hx, 0.56, 0), th)
        sh.cyl((hx, 0.56, 0.26), 0.17, 0.17, 0.05, T, seg=8, rot=(math.pi / 2, 0, 0))   # joelheira octogonal
        sh.cyl((hx, 0.56, 0.3), 0.12, 0.12, 0.06, A, seg=8, rot=(math.pi / 2, 0, 0))
        sh.box((hx, 0.54, -0.02), (0.34, 0.16, 0.34), J, 0.03)
        sh.box((hx, 0.3, 0.0), (0.48, 0.5, 0.5), A, 0.1, bot=(0.95, 0.98))
        sh.box((hx, 0.1, 0.0), (0.32, 0.1, 0.34), J, 0.03)
        sh.box((hx, 0.075, 0.1), (0.48, 0.16, 0.72), A, 0.07, top=(0.85, 0.7))
        sh.box((hx, 0.1, 0.46), (0.4, 0.14, 0.2), A, 0.05, rot=(-0.28, 0, 0))
        sh.finish(root, rng)

    # ---------------- TABARDO ----------------
    tb = Part('tabard', (0, HIP, 0.3))
    tb.box((0, 0.72, 0.31), (0.34, 0.58, 0.03), C, 0.0, bot=(0.9, 1))
    tb.box((0, 0.99, 0.325), (0.26, 0.05, 0.04), K, 0.01)
    tb.box((0, 0.44, 0.31), (0.3, 0.05, 0.035), K, 0.01)
    tb.box((0, 0.62, 0.33), (0.1, 0.1, 0.02), T, 0.01)
    tb.finish(root, rng)

    # ---------------- BOLTER ----------------
    g = Part('gun', (-0.05, 1.34, 0.5), t)
    o = g.origin
    P = lambda dx, dy, dz: (o.x + dx, o.y + dy, o.z + dz)
    g.box(P(0, 0, 0.14), (0.2, 0.26, 0.84), X, 0.04)
    g.box(P(0, 0.03, 0.62), (0.09, 0.09, 0.36), J)
    g.box(P(0, 0.03, 0.82), (0.14, 0.14, 0.08), X, 0.02)
    g.box(P(0, -0.24, 0.24), (0.12, 0.34, 0.16), X, 0.03, rot=(0.18, 0, 0))
    g.box(P(0, -0.17, -0.14), (0.085, 0.24, 0.1), J, 0.015, rot=(-0.3, 0, 0))
    g.box(P(0, 0.0, -0.46), (0.12, 0.2, 0.24), X, 0.03)
    g.box(P(0, 0.17, 0.06), (0.07, 0.08, 0.26), X, 0.015)
    g.box(P(0, 0.08, 0.34), (0.202, 0.05, 0.26), T, 0.01)
    g.box(P(0.101, 0.0, 0.12), (0.01, 0.12, 0.18), T)
    g.finish(root, rng)
    return root


def export(key):
    path = os.path.join(OUT, key + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True,
                              export_materials='EXPORT', export_yup=True,
                              export_vertex_color='ACTIVE', export_image_format='AUTO')
    n = sum(len(p.vertices) - 2 for o in bpy.data.objects if o.type == 'MESH' for p in o.data.polygons)
    flag = '' if BUDGET[0] <= n <= BUDGET[1] else '  (fora do orçamento 3000-5000)'
    print(f'[marine_gen] {key}: {n} triângulos -> {path}{flag}')


# Pose de segurar o bolter (mesma do jogo, em marine.js) — rotações three (x,y,z), ordem ZYX
POSE = {
    'arm_R_up': (0.0, 0, 0.8), 'arm_R_low': (-0.95, 0, 0.6),
    'arm_L_up': (-0.6, 0, -0.8), 'arm_L_low': (-0.7, 0, -0.6),
}


def render_preview(key):
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.render.resolution_x, scene.render.resolution_y = 560, 700
    sh = scene.display.shading
    sh.light, sh.color_type = 'STUDIO', 'TEXTURE'
    scene.world = bpy.data.worlds.new('w')
    scene.world.color = (0.12, 0.05, 0.05)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    bpy.context.collection.objects.link(cam)
    scene.camera = cam
    cam.data.lens = 60
    for k, (rx, ry, rz) in POSE.items():
        ob = bpy.data.objects[k]
        ob.rotation_mode = 'XYZ'
        ob.rotation_euler = (rx, -rz, ry)
    shots = {  # nome: (posição jogo, alvo jogo)
        'front': ((-3.0, 1.4, 5.2), (0, 1.2, 0)),
        'side': ((6.0, 1.4, 0.0), (0, 1.2, 0)),
        'back': ((2.0, 1.5, -5.6), (0, 1.2, 0)),
        'head': ((1.1, 2.55, 1.9), (0, 2.15, 0)),
        'chest': ((-1.0, 1.9, 2.8), (0, 1.55, 0)),
        'legs': ((1.2, 0.8, 3.0), (0, 0.5, 0)),
    }
    for tag, (p, tgt) in shots.items():
        cam.location = to_bl(Vector(p))
        direction = to_bl(Vector(tgt)) - cam.location
        cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(PREVIEW, f'{key}_{tag}.png')
        bpy.ops.render.render(write_still=True)


for key, cfg in CHAPTERS.items():
    build(key, cfg)
    export(key)
    if PREVIEW:
        os.makedirs(PREVIEW, exist_ok=True)
        render_preview(key)
