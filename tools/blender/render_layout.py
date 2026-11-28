"""Renderiza o layout do mapa (peças DoW colocadas) a partir de um JSON exportado por tools/export_layout.mjs.
Uso: blender -b --python tools/blender/render_layout.py -- <layout.json> <public/models/env> <saida_prefixo> [vistas...]
Vistas: top | aerial | spawn | plaza | cath | street | x,y,z>tx,ty,tz  (coords do JOGO: x leste, z sul, y cima; o script converte)"""
import bpy, sys, json, math, os
from mathutils import Matrix, Vector

args = sys.argv[sys.argv.index('--') + 1:]
layout = json.load(open(args[0]))
env_dir, prefix = args[1], args[2]
views = args[3:] or ['top', 'aerial', 'spawn']
info = json.load(open(os.path.join(env_dir, 'dow_env.json')))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
# glTF (x, y, z) -> Blender (x, -z, y)
C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
Ci = C.inverted()


def game_to_blender(x, y, z):
    return Vector((x, -z, y))


templates = {}
hidden = bpy.data.collections.new('templates')
sc.collection.children.link(hidden)
for name in sorted({p['name'] for p in layout}):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(env_dir, name + '.glb'))
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        hidden.objects.link(o)
    templates[name] = [o for o in new if o.type == 'MESH']
hidden.hide_render = True
hidden.hide_viewport = True

main = bpy.data.collections.new('mapa')
sc.collection.children.link(main)
for p in layout:
    d = info[p['name']]
    mn, mx = d['min'], d['max']
    sx, sy, sz = p['scale']
    ax, az = (d['base'][0], d['base'][1]) if p['anchor'] == 'base' else ((mn[0] + mx[0]) / 2, (mn[2] + mx[2]) / 2)
    th = p['yaw'] * math.pi / 2
    # M_g = T(x,y,z) * Ry(th) * S * T(-ax,-mny,-az)   (espaço glTF/three)
    Mg = (Matrix.Translation((p['x'], p['y'], p['z'])) @ Matrix.Rotation(th, 4, 'Y') @ Matrix.Diagonal((sx, sy, sz, 1))
          @ Matrix.Translation((-ax, -mn[1], -az)))
    Mb = C @ Mg @ Ci
    for t in templates[p['name']]:
        o = bpy.data.objects.new(t.name, t.data)
        main.objects.link(o)
        o.matrix_world = Mb @ t.matrix_world

# chão simples (a textura pintada fica só no jogo)
bpy.ops.mesh.primitive_plane_add(size=700, location=(0, 0, -0.02))
g = bpy.context.active_object
m = bpy.data.materials.new('g'); m.diffuse_color = (0.36, 0.33, 0.27, 1)
g.data.materials.append(m)

sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.light = 'STUDIO'
sc.display.shading.color_type = 'TEXTURE'
sc.display.shading.show_object_outline = False
sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
sc.world = bpy.data.worlds.new('w'); sc.world.color = (0.6, 0.75, 0.92)

VIEWS = {
    'spawn': ((0, 1.7, 29), (0, 3, 0)),
    'plaza': ((-26, 3, 22), (0, 2, 0)),
    'cath': ((0, 9, -22), (0, 6, -45)),
    'street': ((-45, 1.7, 21), (30, 3, 21)),
}


def look(loc, target, lens=28, ortho=None):
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    cam.data.lens = lens
    cam.data.clip_end = 2000
    if ortho:
        cam.data.type = 'ORTHO'; cam.data.ortho_scale = ortho
    cam.location = game_to_blender(*loc)
    d = game_to_blender(*target) - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    return cam


for v in views:
    if v == 'top':
        cam = look((0, 400, 0), (0, 0, 0), ortho=150)
        cam.rotation_euler = (0, 0, 0)
    elif v == 'aerial':
        look((-95, 85, 120), (0, 4, -5), lens=24)
    elif v in VIEWS:
        look(*VIEWS[v], lens=18 if v != 'street' else 20)
    else:
        a, b = v.split('>')
        look(tuple(float(t) for t in a.split(',')), tuple(float(t) for t in b.split(',')), lens=20)
    sc.render.filepath = f'{prefix}_{v.replace(",", "_").replace(">", "to")}.png'
    bpy.ops.render.render(write_still=True)
    print('RENDER', sc.render.filepath)
