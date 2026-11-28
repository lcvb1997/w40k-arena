// Mede inclinação do tronco e a distância das mãos ao bolter em cada clipe (sem espelho; só comprimentos).
globalThis.self = globalThis; globalThis.URL.createObjectURL ??= () => ''; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const buf = fs.readFileSync('public/models/' + (process.argv[2] || 'space_marine') + '.glb');
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
const raw = JSON.parse(fs.readFileSync('public/anims/dow_marine.json', 'utf8'));
const model = gltf.scene; model.updateMatrixWorld(true);
const inv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
const rig = [], info = new Map(); let gun;
model.traverse((o) => {
  if (o.isSkinnedMesh && /bolter/i.test(o.name)) gun = o;
  if (!o.isBone || !raw.run_1.bones[o.name]) return;
  const e = { name: o.name, bone: o, restW: o.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv), W: new THREE.Quaternion(), parent: null, parentRestW: null, restPos: o.position.clone() };
  let p = o.parent; while (p && !info.has(p) && !p.isBone) p = p.parent;
  if (p && info.has(p)) e.parent = info.get(p); else if (p) e.parentRestW = p.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv);
  info.set(o, e); rig.push(e);
});
function pose(clip, frame) {
  const c = raw[clip];
  for (const e of rig) {
    const a = c.bones[e.name][frame];
    e.W.set(a[0], a[1], a[2], a[3]).multiply(e.restW);
    const pw = e.parent ? e.parent.W : e.parentRestW;
    e.bone.quaternion.copy(pw ? pw.clone().invert().multiply(e.W) : e.W);
    if (e.name === 'bip01') e.bone.position.copy(e.restPos).add(new THREE.Vector3(...c.root[frame]));
  }
  model.updateMatrixWorld(true);
}
const P = (n) => model.getObjectByName(n).getWorldPosition(new THREE.Vector3());
function gunAxis() { // eixo longo do bolter: extremos por PCA simples (projeção no maior eixo)
  const pts = []; const v = new THREE.Vector3();
  for (let i = 0; i < gun.geometry.attributes.position.count; i += 3) { gun.getVertexPosition(i, v); pts.push(v.clone().applyMatrix4(gun.matrixWorld)); }
  const c = pts.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(pts.length);
  let best = null, bl = 0;
  for (const p of pts) { const l = p.distanceTo(c); if (l > bl) { bl = l; best = p; } }
  let far = null, fl = 0; for (const p of pts) { const l = p.distanceTo(best); if (l > fl) { fl = l; far = p; } }
  return [best, far];
}
const dseg = (p, a, b) => { const ab = b.clone().sub(a), t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1); return p.distanceTo(a.clone().addScaledVector(ab, t)); };
const rows = [['idle_1', [0]], ['run_1', [0, 5, 9, 14]], ['run_2', [0, 7, 14]], ['run_3', [0, 5, 9, 14]], ['fire', [4]], ['melee_run', [0, 9]], ['cover_run_1', [0, 15]]];
for (const [clip, fr] of rows) for (const f of fr) {
  pose(clip, f);
  const pel = P('bip01_pelvis'), neck = P('bip01_neck'), up = neck.clone().sub(pel);
  const lean = THREE.MathUtils.radToDeg(Math.atan2(up.z, up.y)), roll = THREE.MathUtils.radToDeg(Math.atan2(up.x, up.y));
  const [a, b] = gunAxis();
  console.log(`${clip}[${f}]`.padEnd(14), `tronco: inclina frente ${lean.toFixed(0)}° / lado ${roll.toFixed(0)}° | mão R→bolter ${dseg(P('bip01_r_hand'), a, b).toFixed(2)} m, mão L→bolter ${dseg(P('bip01_l_hand'), a, b).toFixed(2)} m, comprimento ${a.distanceTo(b).toFixed(2)}`);
}
