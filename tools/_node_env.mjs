// Utilitário dos checadores: stubs de DOM + mundo montado em Node (sem navegador).
import fs from 'fs';
import * as THREE from 'three';

const noop = () => {};
const ctx = new Proxy({}, { get: (_, k) => (k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) })
  : k === 'getImageData' ? (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : noop), set: () => true });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };

export async function buildForCheck() {
  const { buildWorld, ENV_NAMES } = await import('../src/world.js');
  const { loadEnv } = await import('../src/env.js');
  const info = JSON.parse(fs.readFileSync(new URL('../public/models/env/dow_env.json', import.meta.url), 'utf8'));
  const missing = ENV_NAMES.filter((n) => !info[n]);
  if (missing.length) { console.log('PEÇAS FALTANDO no dow_env.json:', missing); process.exit(1); }
  const env = await loadEnv(ENV_NAMES, { visual: false, info });
  return { world: buildWorld(new THREE.Scene(), env), env, info, ENV_NAMES };
}
