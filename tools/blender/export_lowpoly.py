"""Exporta os modelos low-poly (space_marine / chaos) para public/models/*.glb
Uso: blender.exe -b <arquivo.blend> --python tools/blender/export_lowpoly.py -- <saida_dir> <space|chaos|loyal>
"""
import bpy, sys, re, os

args = sys.argv[sys.argv.index('--') + 1:]
out_dir, kind = args[:2]
chaos_blend = args[2] if len(args) > 2 else None  # space: empresta as actions do chaos (mesmo esqueleto Bip01)
KEEP_ACTIONS = {'idle_1', 'aim_idle', 'fire'}
SPACE_KEEP = {'Space_Marine_Torso', 'Space_Marine_Helmet', 'Space_Marine_Backpack',
              'Space_Marine_Shoulder_Pad_L', 'Space_Marine_Shoulder_Pad_R', 'Marine_Bolter'}


def _unhide(lc):
    lc.exclude = False
    lc.hide_viewport = False
    lc.collection.hide_viewport = False
    for c in lc.children:
        _unhide(c)


def export(name, objs):
    _unhide(bpy.context.view_layer.layer_collection)
    for o in objs:  # o exporter ignora objetos ocultos
        o.hide_viewport = False
        o.hide_render = False
        if o.name not in bpy.context.view_layer.objects:
            bpy.context.scene.collection.objects.link(o)
        o.hide_set(False)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(out_dir, name + '.glb'), export_format='GLB',
        use_selection=True, export_apply=False, export_skins=True,
        export_animations=bool(bpy.data.actions), export_animation_mode='ACTIONS',
        export_image_format='AUTO', export_yup=True, export_cameras=False, export_lights=False)
    print('EXPORTED', name, [o.name for o in objs])


if kind == 'space':
    rig = bpy.data.objects['SpaceMarine_Rig']
    if chaos_blend:
        with bpy.data.libraries.load(chaos_blend) as (src, dst):
            dst.actions = [a for a in src.actions if a in KEEP_ACTIONS]
        ad = rig.animation_data_create()
        for a in bpy.data.actions:
            a.use_fake_user = True
        ad.action = None
        for nm in ('aim_idle', 'idle_1', 'fire'):  # vira faixa NLA para o exporter incluir todas
            ad.nla_tracks.new().strips.new(nm, 0, bpy.data.actions[nm])
    # O .blend do space marine veio com os grupos de vértices vazios (nenhum peso): o corpo não deforma e peças viram "neutral_bone".
    # Torso: copia os pesos do torso do Caos (mesmo esqueleto Bip01). Peças rígidas: peso 1 no osso do grupo.
    for o in rig.children:
        if o.name == 'Space_Marine_Torso' or o.name not in SPACE_KEEP or not o.vertex_groups:
            continue
        g = o.vertex_groups[0]
        g.add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')
    # Torso: peso pelo osso mais próximo (segmento cabeça-cauda), misturando os 2 mais perto nas juntas.
    from mathutils import Vector
    t = bpy.data.objects['Space_Marine_Torso']
    for g in list(t.vertex_groups):
        t.vertex_groups.remove(g)
    BODY = ['pelvis', 'spine', 'spine1', 'spine2', 'neck', 'head', 'l clavicle', 'r clavicle', 'l upperarm', 'l forearm', 'l hand',
            'r upperarm', 'r forearm', 'r hand', 'l thigh', 'l calf', 'l foot', 'l toe0', 'r thigh', 'r calf', 'r foot', 'r toe0']
    segs = []
    for nm in BODY:
        bn = rig.data.bones.get('bip01 ' + nm)
        if bn:
            segs.append((bn.name, rig.matrix_world @ bn.head_local, rig.matrix_world @ bn.tail_local))
            t.vertex_groups.new(name=bn.name)

    def dist(p, a, b):
        ab = b - a
        k = 0 if ab.length_squared == 0 else max(0, min(1, (p - a).dot(ab) / ab.length_squared))
        return (p - (a + ab * k)).length

    for v in t.data.vertices:
        p = t.matrix_world @ v.co
        d = sorted((dist(p, a, b), n) for n, a, b in segs)
        (d0, n0), (d1, n1) = d[0], d[1]
        w1 = 0.0 if d1 > d0 * 1.25 + 0.01 else 0.5 * (1 - (d1 - d0) / (d0 * 0.25 + 0.01 + 1e-9)) ** 2
        t.vertex_groups[n0].add([v.index], 1.0 - w1, 'REPLACE')
        if w1 > 0.02:
            t.vertex_groups[n1].add([v.index], w1, 'REPLACE')
    export('space_marine', [rig] + [c for c in rig.children if c.name in SPACE_KEEP])
else:  # chaos (chaos_marine_dow.blend) ou loyal (space_marine_dow.blend: um Rig_<capítulo> por capítulo, com brasões próprios)
    prefix = 'sm_' if kind == 'loyal' else 'chaos_'
    for a in list(bpy.data.actions):
        if a.name not in KEEP_ACTIONS:
            bpy.data.actions.remove(a)
    for rig in [o for o in bpy.data.objects if o.name.startswith('Rig_') and o.name != 'Rig_extras']:
        rig.location = (0, 0, 0)
        slug = re.sub(r'[^a-z]+', '', rig.name[4:].lower())
        export(prefix + slug, [rig] + list(rig.children))
    # capítulos sem modelo oficial: textura de um capítulo-base repintada (tools/blender/paint_emblems.py) -> <painted_dir>/tex_<slug>.png
    if kind in ('loyal', 'chaos') and chaos_blend:
        EXTRA = ({'salamanders': 'Rig_Dark Angels', 'ironhands': 'Rig_Raven Guard', 'blacktemplars': 'Rig_Raven Guard'} if kind == 'loyal'
                 else {'thousandsons': 'Rig_Night Lords'})  # chaos: tools/blender/paint_thousandsons.py
        for slug, base in EXTRA.items():
            rig = bpy.data.objects[base]
            img = bpy.data.images.load(os.path.join(chaos_blend, f'tex_{slug}.png'))
            img.pack()
            mats = {m.material for c in rig.children for m in c.material_slots if m.material}
            old = {}
            for m in mats:
                for n in m.node_tree.nodes:
                    if n.type == 'TEX_IMAGE':
                        old[n] = n.image
                        n.image = img
            export(prefix + slug, [rig] + list(rig.children))
            for n, i in old.items():
                n.image = i
