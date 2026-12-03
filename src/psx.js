import * as THREE from 'three';

// Resolução interna compartilhada com os shaders: uRes = tamanho do render; uSnap = grade (mais grossa) em que os vértices dos personagens são presos.
export const psxUniforms = { uRes: { value: new THREE.Vector2(512, 288) }, uSnap: { value: new THREE.Vector2(256, 144) } };
export const SNAP_ALL = false;
export const SNAP_SCALE = 0.4;   // grade de vértices = 40% da resolução do render (menor = mais tremida, mais PS1)

// Material estilo PS1: sombreamento chapado e, com snap:true, vértices presos à grade de pixels (o "tremido" clássico dos modelos do PS1).
// SNAP_ALL liga o snap em todo material psxMaterial (mundo incluso); com false só quem pede snap:true (personagens e armas) treme.
export function psxMaterial({ snap = SNAP_ALL, ...opts } = {}) {
  const m = new THREE.MeshLambertMaterial({ flatShading: true, ...opts });
  m.onBeforeCompile = (shader) => {
    if (!snap) return;
    shader.uniforms.uSnap = psxUniforms.uSnap;
    shader.vertexShader = `uniform vec2 uSnap;
` + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
       vec2 ndc = gl_Position.xy / gl_Position.w;
       vec2 px = floor((ndc * 0.5 + 0.5) * uSnap + 0.5);
       gl_Position.xy = ((px / uSnap) * 2.0 - 1.0) * gl_Position.w;`
    );
  };
  m.customProgramCacheKey = () => (snap ? 'psx-snap' : 'psx-nosnap');
  return m;
}

// Textura de ruído em canvas com filtro Nearest (pixel duro).
export function noiseTexture({ base = [90, 90, 90], variance = 18, size = 64, grid = 0, repeat = 1, seed = 1 }) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < size * size; i++) {
    const v = (rnd() - 0.5) * 2 * variance;
    img.data[i * 4] = base[0] + v;
    img.data[i * 4 + 1] = base[1] + v;
    img.data[i * 4 + 2] = base[2] + v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (grid) {
    g.fillStyle = 'rgba(0,0,0,0.55)';
    for (let i = 0; i < size; i += grid) { g.fillRect(i, 0, 1, size); g.fillRect(0, i, size, 1); }
  }
  return finishTexture(c, repeat);
}

export function finishTexture(canvas, repeat = 1) {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  return t;
}
