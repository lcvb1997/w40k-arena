// Acha a ponta do cano (extremo do bolter mais longe da mão direita) em coords do osso e confere na pose de disparo.
globalThis.self = globalThis; globalThis.URL.createObjectURL ??= () => ''; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const key = process.argv[2] || 'space_marine';
const buf = fs.readFileSync(`public/models/${key}.glb`);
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
// 1) no repouso: extremos do bolter e ponta = extremo mais longe da mão direita
const hand = model.getObjectByName('bip01_r_hand');
const pts = []; const v = new THREE.Vector3();
for (let i = 0; i < gun.geometry.attributes.position.count; i++) { gun.getVertexPosition(i, v); pts.push(v.clone().applyMatrix4(gun.matrixWorld)); }
const c = pts.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(pts.length);
let a = pts[0]; for (const p of pts) if (p.distanceTo(c) > a.distanceTo(c)) a = p;
let b = pts[0]; for (const p of pts) if (p.distanceTo(a) > b.distanceTo(a)) b = p;
const hp = hand.getWorldPosition(new THREE.Vector3());
const muzzle = a.distanceTo(hp) > b.distanceTo(hp) ? a : b, stock = muzzle === a ? b : a;
const off = hand.worldToLocal(muzzle.clone());
console.log(key, 'offset do cano no osso r_hand:', off.toArray().map((x) => +x.toFixed(3)), 'comprimento', a.distanceTo(b).toFixed(2));
// 2) na pose de disparo: cano deve apontar para +z (frente do marine)
function pose(clip, f) {
  const cl = raw[clip];
  for (const e of rig) {
    const q = cl.bones[e.name][f];
    e.W.set(q[0], q[1], q[2], q[3]).multiply(e.restW);
    const pw = e.parent ? e.parent.W : e.parentRestW;
    e.bone.quaternion.copy(pw ? pw.clone().invert().multiply(e.W) : e.W);
    if (e.name === 'bip01') e.bone.position.copy(e.restPos).add(new THREE.Vector3(...cl.root[f]));
  }
  model.updateMatrixWorld(true);
}
for (const [clip, f] of [['fire', 4], ['idle_1', 0], ['run_3', 5]]) {
  pose(clip, f);
  const m = hand.localToWorld(off.clone()), h = hand.getWorldPosition(new THREE.Vector3());
  console.log(`${clip}[${f}]`.padEnd(10), 'mão', h.toArray().map((x) => +x.toFixed(2)), 'cano', m.toArray().map((x) => +x.toFixed(2)), 'direção cano-mão', m.clone().sub(h).normalize().toArray().map((x) => +x.toFixed(2)));
}
