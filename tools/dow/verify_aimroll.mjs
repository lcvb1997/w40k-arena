// Mede a inclinação lateral (roll) da linha dos ombros e da pelve ao aplicar elevação de mira na pose de disparo.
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
  if (!o.isBone || !raw.fire.bones[o.name]) return;
  const e = { name: o.name, bone: o, restW: o.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv), W: new THREE.Quaternion(), parent: null, parentRestW: null, restPos: o.position.clone() };
  let p = o.parent; while (p && !info.has(p) && !p.isBone) p = p.parent;
  if (p && info.has(p)) e.parent = info.get(p); else if (p) e.parentRestW = p.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv);
  info.set(o, e); rig.push(e);
});
const LOWER = /^(bip01|bip01_pelvis|bip01_[lr]_(thigh|calf|foot|toe0))$/;
const up = new THREE.Vector3(0, 1, 0);
let AX = new THREE.Vector3(1, 0, 0);
function pose(pitch) {
  const R = [0.3, 0.6, 1].map((f) => new THREE.Quaternion().setFromAxisAngle(AX, -pitch * f));
  for (const e of rig) {
    const q = raw.fire.bones[e.name][0];
    const a = new THREE.Quaternion(q[0], q[1], q[2], q[3]);
    if (!LOWER.test(e.name)) a.premultiply(e.name === 'bip01_spine' ? R[0] : e.name === 'bip01_spine1' ? R[1] : R[2]);
    e.W.copy(a).multiply(e.restW);
    const pw = e.parent ? e.parent.W : e.parentRestW;
    e.bone.quaternion.copy(pw ? pw.clone().invert().multiply(e.W) : e.W);
    if (e.name === 'bip01') e.bone.position.copy(e.restPos);
  }
  model.updateMatrixWorld(true);
}
const P = (n) => model.getObjectByName(n).getWorldPosition(new THREE.Vector3());
// eixo lateral dos ombros (horizontal), medido na pose sem elevação
function shoulderAxis() { pose(0); const v = P('bip01_r_upperarm').sub(P('bip01_l_upperarm')); v.y = 0; v.normalize(); if (v.x < 0) v.negate(); return v; }
console.log('--- eixo X do modelo (antigo)'); 
for (const pitch of [-0.8, 0, 0.8]) {
  pose(pitch);
  const sh = P('bip01_l_upperarm').sub(P('bip01_r_upperarm')), hp = P('bip01_l_thigh').sub(P('bip01_r_thigh'));
  const roll = (v) => THREE.MathUtils.radToDeg(Math.atan2(v.y, Math.hypot(v.x, v.z)));
  const neck = P('bip01_neck').sub(P('bip01_pelvis'));
  console.log(`elevação ${pitch}: roll ombros ${roll(sh).toFixed(1)}°, roll quadril ${roll(hp).toFixed(1)}°, torso desvio lateral ${THREE.MathUtils.radToDeg(Math.atan2(neck.x, neck.y)).toFixed(1)}°`);
}

AX = shoulderAxis(); console.log('--- eixo dos ombros', AX.toArray().map((x) => +x.toFixed(2)));
for (const pitch of [-0.8, 0, 0.8]) { pose(pitch); const sh = P('bip01_l_upperarm').sub(P('bip01_r_upperarm')); console.log(`elevação ${pitch}: roll ombros ${THREE.MathUtils.radToDeg(Math.atan2(sh.y, Math.hypot(sh.x, sh.z))).toFixed(1)}°`); }
