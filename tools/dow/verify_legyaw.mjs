// Confere o sentido do giro das pernas (legYaw) após o espelhamento X do modelo: φ>0 deve apontar os pés para +x do mundo (esquerda do marine que olha +z).
globalThis.self = globalThis; globalThis.URL.createObjectURL ??= () => ''; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const buf = fs.readFileSync('public/models/space_marine.glb');
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
const raw = JSON.parse(fs.readFileSync('public/anims/dow_marine.json', 'utf8'));
const model = gltf.scene; model.updateMatrixWorld(true);
const inv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
const rig = [], info = new Map();
model.traverse((o) => {
  if (!o.isBone || !raw.idle_1.bones[o.name]) return;
  const e = { name: o.name, bone: o, restW: o.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv), W: new THREE.Quaternion(), parent: null, parentRestW: null };
  let p = o.parent; while (p && !info.has(p) && !p.isBone) p = p.parent;
  if (p && info.has(p)) e.parent = info.get(p); else if (p) e.parentRestW = p.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv);
  info.set(o, e); rig.push(e);
});
model.scale.x = -1; // espelho, como no jogo
const TW = { bip01_pelvis: 1, bip01_spine: 0.6, bip01_spine1: 0.3 }, LEG = /^bip01_[lr]_(thigh|calf|foot|toe0)$/, up = new THREE.Vector3(0, 1, 0);
function pose(legYaw) {
  for (const e of rig) {
    const q = raw.idle_1.bones[e.name][0];
    const a = new THREE.Quaternion(q[0], q[1], q[2], q[3]);
    const tw = LEG.test(e.name) ? 1 : TW[e.name] || 0;
    if (tw && legYaw) a.premultiply(new THREE.Quaternion().setFromAxisAngle(up, -legYaw * tw));
    e.W.copy(a).multiply(e.restW);
    const pw = e.parent ? e.parent.W : e.parentRestW;
    e.bone.quaternion.copy(pw ? pw.clone().invert().multiply(e.W) : e.W);
  }
  model.updateMatrixWorld(true);
}
const dirOf = () => { const t = model.getObjectByName('bip01_l_toe0').getWorldPosition(new THREE.Vector3()), f = model.getObjectByName('bip01_l_foot').getWorldPosition(new THREE.Vector3()); const d = t.sub(f); d.y = 0; return d.normalize(); };
for (const phi of [0, 1.2, -1.2]) { pose(phi); const d = dirOf(); console.log(`legYaw=${phi}: pé aponta para (x=${d.x.toFixed(2)}, z=${d.z.toFixed(2)})`); }
