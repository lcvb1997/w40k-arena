// Teste de fumaça: parseia os .glb do DoW com o GLTFLoader (texturas simuladas) e monta o mundo com visuais,
// para pegar erros de runtime do env.js/world.js sem abrir o navegador.  Uso: node tools/smoke_env.mjs
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const noop = () => {};
const ctx = new Proxy({}, { get: (_, k) => (k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) })
  : k === 'getImageData' ? (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : noop), set: () => true });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });

const { buildWorld, ENV_NAMES } = await import('../src/world.js');
const info = JSON.parse(fs.readFileSync(new URL('../public/models/env/dow_env.json', import.meta.url), 'utf8'));
const loader = new GLTFLoader();
const models = new Map();
let fail = 0;
for (const n of new Set(ENV_NAMES)) {
  if (!info[n]) { console.log('FALTA no json:', n); fail++; continue; }
  const buf = fs.readFileSync(new URL(`../public/models/env/${n}.glb`, import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  try { models.set(n, (await loader.parseAsync(ab, '')).scene); } catch (e) { console.log('ERRO ao parsear', n, e.message); fail++; }
}
const scene = new THREE.Scene();
const env = { info, models, tex: {}, visual: true };
const w = buildWorld(scene, env);
let inst = 0, tris = 0;
scene.traverse((o) => { if (o.isInstancedMesh) { inst++; tris += (o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3) * o.count; } });
console.log(`modelos carregados: ${models.size}/${new Set(ENV_NAMES).size}  InstancedMesh: ${inst}  triângulos instanciados: ${Math.round(tris)}  colisores: ${w.colliders.length}`);
const missing = [...new Set(w.debugEnv.map((e) => e.name))].filter((n) => !models.has(n));
// o palco do menu (select.js) também usa peças DoW: checa que todas as peças que ele coloca existem no pacote
const stageNames = ['dressing_oildrum_01', 'russ_destroyed_01', 'chimera_02', 'dressing_sandbags_03', 'dressing_sandbags_04', 'dressing_shippingcontainer_01', 'dressing_shippingcontainer_02', 'dressing_woodcrate_01', 'dressing_oildrum_stack', 'tank_trap_01', 'razorwire_01', 'dressing_lamppost_01', 'gothic_slums_rubble_01', 'gothic_slums_rubble_02', 'dressing_ruble_02', 'dressing_ruble_03', 'cover_roadchunk_01', 'dressing_twistedmetal_01', 'barracks_wall_03', 'barracks_wall_04', 'cathedral_wall_01', 'cathedral_wall_02', 'cathedral_brokenwall_01', 'cathedral_corner_03', 'gothic_slums_02', 'factory_wall_04', 'smoke_stack_00'];
for (const n of stageNames) if (!models.has(n)) { console.log('palco: peça fora de ENV_NAMES/pacote:', n); fail++; }
if (missing.length) { console.log('colocadas mas sem modelo:', missing); fail++; }
process.exit(fail ? 1 : 0);
