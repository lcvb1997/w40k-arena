// Calibração da Chainsword e do corpo a corpo: uma coluna por modelo (m=), uma linha por instante do golpe (t= em segundos de clipe).
// /melee-debug.html?m=sm_ultramarines,chaos_blacklegion&c=marine:melee_1&t=0,0.4,0.8,1.2,1.6  (&view=front|side|q, &zoom=1, &w=bolter)
// &c aceita vários clipes separados por vírgula: então vira uma coluna por clipe (usa só o 1º modelo de m=)
import * as THREE from 'three';
import { createMarine, loadMarines } from './marine.js';
const q = new URLSearchParams(location.search);
const models = (q.get('m') || 'sm_ultramarines').split(','), clipsQ = (q.get('c') || 'marine:melee_1').split(',');
const ts = (q.get('t') || '0,0.4,0.8,1.2,1.6').split(',').map(Number), view = q.get('view') || 'front', zoom = +(q.get('zoom') || 1), weapon = q.get('w') || 'chainsword';
await loadMarines(models);
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight); document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x5a6070);
scene.add(new THREE.AmbientLight(0xffffff, 1.6)); const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(2, 4, 5); scene.add(sun);
const cols = clipsQ.length > 1 ? clipsQ.map((c) => ({ model: models[0], clip: c })) : models.map((m) => ({ model: m, clip: clipsQ[0] }));
const gapX = +(q.get('gap') || 2.2), gapZ = 2.4, labels = [];
cols.forEach((col, ci) => ts.forEach((t, ri) => {
  const m = createMarine(col.model, null, null, weapon);
  m.root.position.set((ci * ts.length + ri - (cols.length * ts.length - 1) / 2) * gapX, 0, 0); scene.add(m.root);
  const st = { speed: 0, moveRel: 0, grounded: true, groundY: 0, firing: false, ads: false };
  if (weapon === 'chainsword') m.melee(col.clip, 1);
  for (let k = 0; k < Math.round(t * 60) + 1; k++) m.update(1 / 60, st);
  labels.push({ x: m.root.position.x, z: m.root.position.z, text: `${col.model.replace('sm_', '')} ${col.clip} t=${t}` });
}));
const W = cols.length * ts.length * gapX, D = 0, cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 200);
const cz = 0, span = W * 0.9 / zoom + 3;
if (view === 'front') cam.position.set(0, 1.8 + D * 0.15, cz + span); else if (view === 'side') cam.position.set(-span, 1.8, cz); else cam.position.set(-span * 0.6, 2.2 + D * 0.2, cz + span * 0.8);
cam.lookAt(0, 1.2, cz);
scene.updateMatrixWorld(true); renderer.render(scene, cam); window.__done = true;
for (const l of labels) {
  const v = new THREE.Vector3(l.x, 2.15, l.z).project(cam), d = document.createElement('div'); d.textContent = l.text;
  d.style.cssText = `position:fixed;left:${(v.x * 0.5 + 0.5) * innerWidth}px;top:${(-v.y * 0.5 + 0.5) * innerHeight}px;transform:translate(-50%,0);color:#fff;font:bold 12px monospace;background:#000a;padding:1px 5px;white-space:nowrap`;
  document.body.appendChild(d);
}
