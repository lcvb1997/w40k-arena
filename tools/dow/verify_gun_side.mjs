globalThis.self = globalThis; globalThis.URL.createObjectURL ??= () => ''; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const key = process.argv[2] || 'space_marine';
const buf = fs.readFileSync(`public/models/${key}.glb`);
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
const m = gltf.scene; m.updateMatrixWorld(true);
m.traverse((o) => {
  if (!o.isSkinnedMesh || !/bolter/i.test(o.name)) return;
  const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, cnt = {};
  for (let i = 0; i < si.count; i++) for (let k = 0; k < 4; k++) { const n = o.skeleton.bones[si.getComponent(i, k)].name; cnt[n] = (cnt[n] || 0) + sw.getComponent(i, k); }
  console.log(o.name, 'pesos:', Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, w]) => `${n}=${w.toFixed(0)}`).join(' '));
  const v = new THREE.Vector3(), c = new THREE.Vector3(); let n = 0;
  for (let i = 0; i < o.geometry.attributes.position.count; i++) { o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); c.add(v); n++; }
  c.divideScalar(n);
  console.log('centro do bolter no repouso (sem espelho): x=' + c.x.toFixed(2), 'y=' + c.y.toFixed(2), 'z=' + c.z.toFixed(2), '| após espelho x=' + (-c.x).toFixed(2), '(personagem olha +Z: x<0 = lado DIREITO dele)');
});
