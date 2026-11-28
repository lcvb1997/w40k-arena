// Exporta o layout (peças colocadas) em JSON para tools/blender/render_layout.py:  node tools/export_layout.mjs <saida.json>
import fs from 'fs';
import { buildForCheck } from './_node_env.mjs';
const { world: w } = await buildForCheck();
const out = w.debugEnv.map((e) => ({ name: e.name, x: +e.x.toFixed(3), z: +e.z.toFixed(3), yaw: e.yaw, y: e.y, scale: e.scale, anchor: e.anchor, collide: e.collide }));
fs.writeFileSync(process.argv[2], JSON.stringify(out));
console.log('peças exportadas:', out.length);
