// Verifica numericamente a pose do marine com os clipes do DoW (sem navegador).
globalThis.self = globalThis; globalThis.URL.createObjectURL ??= () => ''; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
// Uso: node tools/dow/verify_pose.mjs
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const buf = fs.readFileSync('public/models/' + (process.argv[2] || 'space_marine') + '.glb');
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
const raw = JSON.parse(fs.readFileSync('public/anims/dow_marine.json', 'utf8'));
const model = gltf.scene;
model.updateMatrixWorld(true);
const inv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
const bones = {}; const rig = []; const info = new Map();
model.traverse((o) => {
  if (!o.isBone || !raw.run_1.bones[o.name]) return;
  const e = { name: o.name, bone: o, restW: o.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv), W: new THREE.Quaternion(), parent: null, parentRestW: null, restPos: o.position.clone() };
  let p = o.parent; while (p && !info.has(p) && !p.isBone) p = p.parent;
  if (p && info.has(p)) e.parent = info.get(p); else if (p) e.parentRestW = p.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv);
  info.set(o, e); rig.push(e); bones[o.name] = o;
});
function pose(clipName, frame, restOnly) {
  const c = raw[clipName];
  for (const e of rig) {
    const a = c.bones[e.name][frame];
    const d = restOnly ? new THREE.Quaternion() : new THREE.Quaternion(a[0], a[1], a[2], a[3]);
    e.W.copy(d).multiply(e.restW);
    const pw = e.parent ? e.parent.W : e.parentRestW;
    e.bone.quaternion.copy(pw ? pw.clone().invert().multiply(e.W) : e.W);
    if (e.name === 'bip01') { const r = c.root[frame]; e.bone.position.copy(e.restPos).add(new THREE.Vector3(...r)); }
  }
  model.updateMatrixWorld(true);
}
const P = (n) => bones[n].getWorldPosition(new THREE.Vector3());
const rep = (label) => {
  const h = P('bip01_head'), pel = P('bip01_pelvis'), lf = P('bip01_l_foot'), rf = P('bip01_r_foot'), lt = P('bip01_l_toe0'), rt = P('bip01_r_toe0');
  return `${label}: head y=${h.y.toFixed(2)} z=${h.z.toFixed(2)} pelvis y=${pel.y.toFixed(2)} footL y=${lf.y.toFixed(2)} z=${lf.z.toFixed(2)} footR y=${rf.y.toFixed(2)} z=${rf.z.toFixed(2)} toeMin y=${Math.min(lt.y, rt.y).toFixed(2)}`;
};
pose('run_1', 0, true); console.log(rep('repouso  '));
for (const [clip, frames] of [['aim_idle', [0, 18]], ['run_1', [0, 3, 6, 9, 12, 15]], ['fire', [0, 3, 8, 16]]]) {
  for (const f of frames) { pose(clip, f); console.log(rep(`${clip}[${f}]`.padEnd(10))); }
}
const H = (label) => ['bip01_l_hand', 'bip01_r_hand', 'bip01_l_upperarm', 'bip01_r_upperarm', 'bip01_l_forearm'].map((n) => { const p = P(n); return `${n.slice(6)}=(${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)})`; }).join(' ');
for (const [clip, f] of [['aim_idle', 0], ['chaos:aim_idle', 0], ['chaos:aim_idle', 18], ['chaos:fire', 4], ['chaos:fire', 8]]) { pose(clip, f); console.log('ARMS', clip, f, H()); }
pose('run_1', 0, true); console.log('ARMS repouso', H(), 'rig', rig.length);
