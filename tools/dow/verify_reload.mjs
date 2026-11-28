// Confere a matemática do IK da recarga: dá para a mão chegar nos alvos? (sem navegador)
import * as THREE from 'three';
import { KEYS, reloadTarget, reloadWeights, solveTwoBone } from '../../src/reload.js';
const S = new THREE.Vector3(-0.30, 1.49, -0.17), R0 = new THREE.Vector3(0.12, 1.42, 0.31);
const r1 = new THREE.Vector3(-0.27, -0.19, 0.21), r2 = new THREE.Vector3(0.17, 0.2, 0.18);
const L1 = r1.length(), L2 = r2.length(), H = new THREE.Vector3(-0.45, -0.85, -0.2);
console.log('L1', L1.toFixed(3), 'L2', L2.toFixed(3), 'alcance', (L1 + L2).toFixed(3));
const T = new THREE.Vector3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
for (const k of KEYS) {
  reloadTarget(k[0], T).add(R0);
  const want = T.distanceTo(S);
  const d = solveTwoBone(S, T, H, L1, L2, r1, r2, qa, qb);
  const e = r1.clone().applyQuaternion(qa), f = r2.clone().applyQuaternion(qa).applyQuaternion(qb);
  const hand = S.clone().add(e).add(f);
  console.log(`p=${k[0].toFixed(2)} dist ${want.toFixed(2)} alcançável ${d.toFixed(2)} erro ${hand.distanceTo(T).toFixed(3)} m  cotovelo y ${S.clone().add(e).y.toFixed(2)}`);
}
for (const p of [0, 0.05, 0.5, 0.95, 1]) console.log('pesos', p, JSON.stringify(reloadWeights(p)));
