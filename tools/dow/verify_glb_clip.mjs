globalThis.self = globalThis; globalThis.URL.createObjectURL ??= () => ''; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const buf = fs.readFileSync('public/models/' + (process.argv[2] || 'chaos_deathguard') + '.glb');
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
const m = gltf.scene, mixer = new THREE.AnimationMixer(m);
for (const name of ['aim_idle', 'idle_1', 'fire']) {
  const clip = gltf.animations.find((c) => c.name === name).clone();
  clip.tracks = clip.tracks.filter((t) => t.name !== 'bip01.quaternion');
  mixer.stopAllAction(); m.traverse((o) => { if (o.isBone) o.quaternion.set(0, 0, 0, 1); });
  const a = mixer.clipAction(clip); a.play();
  for (const t of [0, clip.duration * 0.5]) {
    mixer.setTime(t); m.updateMatrixWorld(true);
    const P = (n) => m.getObjectByName(n).getWorldPosition(new THREE.Vector3());
    const f = (n) => { const p = P(n); return `${n.slice(6)}=(${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)})`; };
    console.log(name, t.toFixed(2), 'dur', clip.duration.toFixed(2), f('bip01_l_hand'), f('bip01_r_hand'), f('bip01_head'));
  }
}
