// Mede posições-chave no pose idle_1 (espaço do modelo sem espelho) para desenhar a animação de recarga.
globalThis.self = globalThis; globalThis.URL.createObjectURL ??= () => ''; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const buf = fs.readFileSync('public/models/sm_ultramarines.glb');
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
const raw = JSON.parse(fs.readFileSync('public/anims/dow_marine.json', 'utf8'));
const model = gltf.scene; model.updateMatrixWorld(true);
const inv = model.getWorldQuaternion(new THREE.Quaternion()).invert();
const rig = [], info = new Map(); const meshes = [];
model.traverse((o) => {
  if (o.isSkinnedMesh) meshes.push(o);
  if (!o.isBone || !raw.run_1.bones[o.name]) return;
  const e = { name: o.name, bone: o, restW: o.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv), W: new THREE.Quaternion(), parent: null, parentRestW: null, restPos: o.position.clone() };
  let p = o.parent; while (p && !info.has(p) && !p.isBone) p = p.parent;
  if (p && info.has(p)) e.parent = info.get(p); else if (p) e.parentRestW = p.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv);
  info.set(o, e); rig.push(e);
});
const c = raw[process.argv[2] || 'idle_1'];
for (const e of rig) { const a = c.bones[e.name][+process.argv[3] || 0]; e.W.set(a[0], a[1], a[2], a[3]).multiply(e.restW); const pw = e.parent ? e.parent.W : e.parentRestW; e.bone.quaternion.copy(pw ? pw.clone().invert().multiply(e.W) : e.W); }
model.updateMatrixWorld(true);
const f = (v) => `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;
for (const n of ['bip01', 'bip01_pelvis', 'bip01_spine2', 'bip01_neck', 'bip01_l_clavicle', 'bip01_l_upperarm', 'bip01_l_forearm', 'bip01_l_hand', 'bip01_r_upperarm', 'bip01_r_forearm', 'bip01_r_hand']) console.log(n.padEnd(18), f(model.getObjectByName(n).getWorldPosition(new THREE.Vector3())));
for (const m of meshes) { const b = new THREE.Box3(); const v = new THREE.Vector3(); for (let i = 0; i < m.geometry.attributes.position.count; i++) { m.getVertexPosition(i, v); b.expandByPoint(v.applyMatrix4(m.matrixWorld)); } console.log('mesh', m.name.padEnd(28), f(b.min), f(b.max)); }

// --- mapa ASCII do bolter no referencial da arma (X' do cano p/ coronha a partir da mão direita, Y' = cima da arma) ---
const gun = meshes.find((m) => /bolter/i.test(m.name)); gun.skeleton.update();
const pts = []; { const v = new THREE.Vector3(); for (let i = 0; i < gun.geometry.attributes.position.count; i++) { gun.getVertexPosition(i, v); pts.push(v.clone().applyMatrix4(gun.matrixWorld)); } }
const cen = pts.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(pts.length);
let A = pts[0]; for (const p of pts) if (p.distanceTo(cen) > A.distanceTo(cen)) A = p;
let B = pts[0]; for (const p of pts) if (p.distanceTo(A) > B.distanceTo(A)) B = p;
const R = model.getObjectByName('bip01_r_hand').getWorldPosition(new THREE.Vector3()), L = model.getObjectByName('bip01_l_hand').getWorldPosition(new THREE.Vector3());
const muz = A.distanceTo(R) > B.distanceTo(R) ? A : B;
const gx = R.clone().sub(muz).normalize(), gy = new THREE.Vector3(0, 1, 0).addScaledVector(gx, -gx.y).normalize(), gz = new THREE.Vector3().crossVectors(gx, gy);
console.log('gx', f(gx), 'gy', f(gy), 'gz', f(gz), 'comprimento', A.distanceTo(B).toFixed(2));
const loc = (p) => { const d = p.clone().sub(R); return [d.dot(gx), d.dot(gy), d.dot(gz)]; };
console.log('mão L no ref. da arma (along, up, side):', loc(L).map((x) => x.toFixed(2)).join(', '));
const cell = 0.025, g = new Map(); let minx = 9, maxx = -9, miny = 9, maxy = -9;
for (const p of pts) { const [x, y] = loc(p); const k = Math.round(x / cell) + ',' + Math.round(y / cell); g.set(k, (g.get(k) || 0) + 1); minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
console.log('along', minx.toFixed(2), maxx.toFixed(2), 'up', miny.toFixed(2), maxy.toFixed(2), '(mão direita = 0,0; "R" na grade)');
for (let y = Math.round(maxy / cell); y >= Math.round(miny / cell); y--) { let row = ''; for (let x = Math.round(minx / cell); x <= Math.round(maxx / cell); x++) row += x === 0 && y === 0 ? 'R' : (g.get(x + ',' + y) ? (g.get(x + ',' + y) > 6 ? '#' : '+') : '.'); console.log(row); }

// --- simula o IK da recarga neste pose e mede onde a mão esquerda para ---
import { KEYS, reloadTarget, solveTwoBone } from '../../src/reload.js';
const byN = (n) => rig.find((e) => e.name === n);
const U = byN('bip01_l_upperarm'), F = byN('bip01_l_forearm'), Hh = byN('bip01_l_hand'), RH = byN('bip01_r_hand');
const under = (e, anc) => { for (let q = e; q; q = q.parent) if (q === anc) return true; return false; };
const P = (n) => model.getObjectByName(n).getWorldPosition(new THREE.Vector3());
// repouso (posições) para r1/r2: usa o GLB sem pose
const delta = new Map(rig.map((e) => [e, e.W.clone().multiply(e.restW.clone().invert())]));
const Sp = P('bip01_l_upperarm'), Ep = P('bip01_l_forearm'), Hp = P('bip01_l_hand');
const v1 = Ep.clone().sub(Sp), v2 = Hp.clone().sub(Ep);   // vetores já na pose atual (delta já aplicado)
const L1 = v1.length(), L2 = v2.length();
console.log('L1', L1.toFixed(3), 'L2', L2.toFixed(3));
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), T = new THREE.Vector3(), t = new THREE.Vector3();
for (const k of KEYS) {
  reloadTarget(k[0], t);
  T.set(0, 0, 0).addScaledVector(gx, t.x).addScaledVector(gy, t.y).addScaledVector(gz, t.z).add(R);
  const d = solveTwoBone(Sp, T, new THREE.Vector3(-0.45, -0.85, -0.2), L1, L2, v1, v2, qa, qb);
  const e1 = v1.clone().applyQuaternion(qa), f2 = v2.clone().applyQuaternion(qa).applyQuaternion(qb);
  const hand = Sp.clone().add(e1).add(f2);
  console.log(`p=${k[0].toFixed(2)} alvo(arma) ${t.x.toFixed(2)},${t.y.toFixed(2)},${t.z.toFixed(2)} dist ${T.distanceTo(Sp).toFixed(2)} (alcance ${(L1 + L2).toFixed(2)}) erro ${hand.distanceTo(T).toFixed(3)} | mão final no ref. arma: ${loc(hand).map((x) => x.toFixed(2)).join(', ')}`);
}

// --- checa se v = delta * r_repouso reproduz os vetores reais do braço ---
const savedQ = rig.map((e) => e.bone.quaternion.clone()), savedP = rig.map((e) => e.bone.position.clone());
const gl = new THREE.Group(); // (nada)
// volta ao repouso: GLB original
const buf2 = fs.readFileSync('public/models/sm_ultramarines.glb');
const g2 = await new Promise((res, rej) => new GLTFLoader().parse(buf2.buffer.slice(buf2.byteOffset, buf2.byteOffset + buf2.byteLength), '', res, rej));
g2.scene.updateMatrixWorld(true);
const P2 = (n) => g2.scene.getObjectByName(n).getWorldPosition(new THREE.Vector3());
const r1 = P2('bip01_l_forearm').sub(P2('bip01_l_upperarm')), r2 = P2('bip01_l_hand').sub(P2('bip01_l_forearm'));
const c1 = r1.clone().applyQuaternion(delta.get(U)), c2 = r2.clone().applyQuaternion(delta.get(F));
console.log('v1 real', f(v1), 'v1 via delta*repouso', f(c1), '| v2 real', f(v2), 'via delta', f(c2));
