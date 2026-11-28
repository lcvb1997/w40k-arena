// Referencial da arma preso à mão direita: calcula o "cima da arma" no espaço local do osso (a partir da pose de mira, arma na vertical)
globalThis.self = globalThis; globalThis.URL.createObjectURL ??= () => ''; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const raw = JSON.parse(fs.readFileSync('public/anims/dow_marine.json', 'utf8'));
const buf = fs.readFileSync('public/models/' + (process.argv[2] || 'sm_ultramarines') + '.glb');
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
const model = gltf.scene; model.updateMatrixWorld(true);
const inv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
const rig = [], info = new Map();
model.traverse((o) => {
  if (!o.isBone || !raw.run_1.bones[o.name]) return;
  const e = { name: o.name, bone: o, restW: o.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv), W: new THREE.Quaternion(), parent: null, parentRestW: null };
  let p = o.parent; while (p && !info.has(p) && !p.isBone) p = p.parent;
  if (p && info.has(p)) e.parent = info.get(p); else if (p) e.parentRestW = p.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv);
  info.set(o, e); rig.push(e);
});
const gun = (() => { let g; model.traverse((o) => { if (o.isSkinnedMesh && /bolter/i.test(o.name)) g = o; }); return g; })();
function pose(clip, fr) {
  for (const e of rig) { const a = raw[clip].bones[e.name][fr]; e.W.set(a[0], a[1], a[2], a[3]).multiply(e.restW); const pw = e.parent ? e.parent.W : e.parentRestW; e.bone.quaternion.copy(pw ? pw.clone().invert().multiply(e.W) : e.W); }
  model.updateMatrixWorld(true); gun.skeleton.update();
}
const P = (n) => model.getObjectByName(n).getWorldPosition(new THREE.Vector3());
function muzzle() {
  const pts = [], v = new THREE.Vector3();
  for (let i = 0; i < gun.geometry.attributes.position.count; i++) { gun.getVertexPosition(i, v); pts.push(v.clone().applyMatrix4(gun.matrixWorld)); }
  const c = pts.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(pts.length);
  let A = pts[0]; for (const p of pts) if (p.distanceTo(c) > A.distanceTo(c)) A = p;
  let B = pts[0]; for (const p of pts) if (p.distanceTo(A) > B.distanceTo(A)) B = p;
  const R = P('bip01_r_hand'); return A.distanceTo(R) > B.distanceTo(R) ? A : B;
}
const hand = rig.find((e) => e.name === 'bip01_r_hand');
const f = (v) => `(${v.x.toFixed(3)}, ${v.y.toFixed(3)}, ${v.z.toFixed(3)})`;
// 1) pose de mira: arma na vertical -> "cima" mundial ortogonalizado ao cano = cima da arma; guarda no espaço local do osso
pose('fire', 0);
let R = P('bip01_r_hand'), gx = R.clone().sub(muzzle()).normalize(), gy = new THREE.Vector3(0, 1, 0).addScaledVector(gx, -gx.y).normalize();
const up = gy.clone().applyQuaternion(hand.W.clone().invert());
console.log('UP_LOCAL', f(up));
// 2) confere em várias poses: onde fica a mão esquerda (fore-end) no referencial novo?
for (const [clip, fr] of [['idle_1', 0], ['fire', 0], ['fire', 4], ['run_3', 0], ['run_3', 7]]) {
  pose(clip, fr);
  R = P('bip01_r_hand'); gx = R.clone().sub(muzzle()).normalize();
  let u = up.clone().applyQuaternion(hand.W); u.addScaledVector(gx, -u.dot(gx)).normalize();
  const gz = new THREE.Vector3().crossVectors(gx, u), d = P('bip01_l_hand').sub(R);
  console.log(`${clip}[${fr}]`.padEnd(10), 'mão L (along,up,side) =', [-d.dot(gx), d.dot(u), d.dot(gz)].map((x) => x.toFixed(2)).join(', '));
}

// mapa da malha do bolter no referencial novo (pose de mira): along = do punho para o cano, up, side; mostra vértices
pose('fire', 0);
R = P('bip01_r_hand'); const M = muzzle(); gx = R.clone().sub(M).normalize();
let u = up.clone().applyQuaternion(hand.W); u.addScaledVector(gx, -u.dot(gx)).normalize(); const gz = new THREE.Vector3().crossVectors(gx, u);
const v = new THREE.Vector3(), pts = [];
for (let i = 0; i < gun.geometry.attributes.position.count; i++) { gun.getVertexPosition(i, v); const d = v.clone().applyMatrix4(gun.matrixWorld).sub(R); pts.push([-d.dot(gx), d.dot(u), d.dot(gz)]); }
const mn = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k]))), mx = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])));
console.log('extensão along', mn[0].toFixed(2), mx[0].toFixed(2), 'up', mn[1].toFixed(2), mx[1].toFixed(2), 'side', mn[2].toFixed(2), mx[2].toFixed(2));
const cell = 0.03; const g = new Map();
for (const p of pts) { const k = Math.round(p[0] / cell) + ',' + Math.round(p[1] / cell); g.set(k, (g.get(k) || 0) + 1); }
const lh = P('bip01_l_hand').sub(R); const L = [-lh.dot(gx), lh.dot(u)];
for (let y = Math.round(mx[1] / cell); y >= Math.round(mn[1] / cell); y--) { let row = (y * cell).toFixed(2).padStart(6) + ' '; for (let x = Math.round(mn[0] / cell); x <= Math.round(mx[0] / cell); x++) row += (x === 0 && y === 0) ? 'R' : (x === Math.round(L[0] / cell) && y === Math.round(L[1] / cell)) ? 'L' : (g.get(x + ',' + y) ? (g.get(x + ',' + y) > 3 ? '#' : '+') : '.'); console.log(row); }
console.log('colunas: along de', (mn[0]).toFixed(2), 'até', mx[0].toFixed(2), 'passo', cell);
