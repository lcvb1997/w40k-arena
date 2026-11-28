"""Prévia (contact sheet) de vários .glb: uma peça por célula, em grade, vista 3/4, textura visível (Workbench).
Uso: blender -b --python tools/blender/preview_glbs.py -- <saida.png> <a.glb> <b.glb> ...
"""
import bpy, sys, math, os
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
out, files = args[0], args[1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
cols = min(int(os.environ.get('COLS', '4')), len(files))
rows = math.ceil(len(files) / cols)
CELL = 22.0
for i, f in enumerate(files):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    if not meshes:
        continue
    pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    size = max(mx - mn)
    k = 14.0 / max(size, 0.01)          # normaliza para caber na célula
    cx, cy = (i % cols) * CELL, -(i // cols) * CELL
    roots = [o for o in new if o.parent is None]
    root = bpy.data.objects.new('r%d' % i, None)
    bpy.context.scene.collection.objects.link(root)
    for o in roots:
        o.parent = root
    root.scale = (k, k, k)
    root.location = (cx - (mn.x + mx.x) / 2 * k, cy - (mn.y + mx.y) / 2 * k, -mn.z * k)
    t = bpy.data.objects.new('t%d' % i, bpy.data.curves.new('c%d' % i, 'FONT'))
    t.data.body = os.path.basename(f)[:-4]; t.data.size = 1.6
    t.location = (cx - 9, cy - 8.5, 0); t.rotation_euler = (math.radians(90), 0, 0)
    bpy.context.scene.collection.objects.link(t)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
bpy.context.scene.collection.objects.link(cam)
cam.data.type = 'ORTHO'
cam.data.clip_end = 1000
gx, gy = (cols - 1) * CELL / 2, -(rows - 1) * CELL / 2
pitch = math.radians(float(os.environ.get('PITCH', '48')))
dist = 150
cam.location = (gx, gy - math.sin(pitch) * dist, 6 + math.cos(pitch) * dist)
cam.rotation_euler = (pitch, 0, 0)
cam.data.ortho_scale = max(cols * CELL, (rows * CELL * math.sin(pitch) + 24) * 16 / 9) * 1.04
bpy.context.scene.camera = cam
sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.light = 'FLAT'
sc.display.shading.color_type = 'TEXTURE'
sc.display.shading.show_object_outline = False
sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
sc.render.filepath = out
sc.world = bpy.data.worlds.new('w'); sc.world.color = (0.55, 0.65, 0.8)
bpy.ops.render.render(write_still=True)
print('PREVIEW', out)
