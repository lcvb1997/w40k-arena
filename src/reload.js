// Animação de recarga (procedural): o DoW não tem clipe de recarga do bolter, então a mão esquerda é guiada por IK de
// dois ossos entre poses-chave, por cima do idle/corrida. Tudo em espaço do modelo SEM espelho (frente +Z, esquerda do
// personagem = -X, como o rig/clipes). Alvos da mão esquerda são relativos à mão direita (que segura o bolter).
import * as THREE from 'three';

const smooth = (x) => { x = Math.min(Math.max(x, 0), 1); return x * x * (3 - 2 * x); };

// Mão esquerda mexendo na arma (sem tirar pente). [progresso 0..1, dx, dy, dz] no referencial da ARMA, a partir da mão direita
// (punho): dx negativo = para o cano, dy = para cima da arma, dz = lateral. Medido na malha do bolter (tools/dow/probe_gunframe.mjs):
// o carregador (bloco cinza) fica ~0,29–0,47 m à frente do punho e ~0,1–0,2 m abaixo; o guarda-mão fica a ~0,5 m.
export const KEYS = [
  [0.00, -0.50, 0.00, -0.13],   // guarda-mão (onde a mão já está; o peso do IK ainda é ~0)
  [0.18, -0.38, -0.14, -0.10],  // segura o carregador
  [0.30, -0.36, -0.17, -0.09],  // mexe
  [0.42, -0.39, -0.13, -0.10],
  [0.54, -0.36, -0.17, -0.09],
  [0.66, -0.38, -0.14, -0.10],
  [0.80, -0.30, 0.12, -0.04],   // bate por cima do receptor
  [1.00, -0.50, 0.00, -0.13],
];

export const OVERRIDE = { v: null }; // só para a página de calibração: alvo fixo [dx,dy,dz]
export function reloadTarget(p, out) {
  if (OVERRIDE.v) return out.set(OVERRIDE.v[0], OVERRIDE.v[1], OVERRIDE.v[2]);
  let i = 0;
  while (i < KEYS.length - 2 && p > KEYS[i + 1][0]) i++;
  const a = KEYS[i], b = KEYS[i + 1], u = smooth((p - a[0]) / (b[0] - a[0]));
  return out.set(a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + (b[3] - a[3]) * u);
}

// pesos da recarga em p (0..1): ik = mão esquerda guiada; lean = tronco curvado para olhar a arma; tilt = arma inclinada
export function reloadWeights(p) {
  const inn = smooth(p / 0.1), out = smooth((1 - p) / 0.1);
  const ik = Math.min(inn, out);
  // lean/tilt entram mais cedo e saem mais tarde que a mão
  const w = Math.min(smooth(p / 0.18), smooth((1 - p) / 0.14));
  return { ik, lean: w * 0.12, tilt: w * 0.3 };
}

const _h = new THREE.Vector3(), _a = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3();
// Dois ossos: ombro S, alvo T, comprimentos L1/L2; v1/v2 = vetores atuais ombro→cotovelo e cotovelo→mão.
// Devolve em qa a rotação do braço todo (ombro→cotovelo) e em qb a rotação EXTRA do antebraço (aplicada depois de qa).
// hint = direção para onde o cotovelo aponta (plano do braço).
export function solveTwoBone(S, T, hint, L1, L2, v1, v2, qa, qb) {
  _a.copy(T).sub(S);
  let d = _a.length();
  d = Math.min(Math.max(d, Math.abs(L1 - L2) + 1e-3), L1 + L2 - 1e-3);
  _a.normalize();
  const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d), y = Math.sqrt(Math.max(L1 * L1 - x * x, 0));
  _p.copy(hint).addScaledVector(_a, -hint.dot(_a));
  if (_p.lengthSq() < 1e-6) _p.set(0, -1, 0).addScaledVector(_a, _a.y);
  _p.normalize();
  _e1.copy(_a).multiplyScalar(x).addScaledVector(_p, y).normalize();          // ombro→cotovelo desejado
  _e2.copy(_a).multiplyScalar(d).addScaledVector(_e1, -L1).normalize();       // cotovelo→mão desejado
  qa.setFromUnitVectors(_n.copy(v1).normalize(), _e1);
  qb.setFromUnitVectors(_v2.copy(v2).applyQuaternion(qa).normalize(), _e2);
  return d;
}
