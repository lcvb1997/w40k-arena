import * as THREE from 'three';

// Céu de zona de guerra, sombrio: cobertura espessa de fumaça e cinzas, horizonte em brasa (cidade em chamas),
// colunas de fumaça negra subindo dos incêndios. Pintado por código numa textura equiretangular (1024×512) a partir
// de ruído 3D na direção do olhar: sem emenda e sem distorção nos polos. Tudo determinístico (mesma semente = mesmo céu).

export const WAR_FOG = 0x8c8782;   // cor da névoa = cor média do horizonte (os prédios distantes se fundem ao céu)

function hash(ix, iy, iz, seed) {
  let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const sm = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a, b, x) => sm(clamp01((x - a) / (b - a)));

function noise3(x, y, z, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = sm(x - ix), fy = sm(y - iy), fz = sm(z - iz);
  const h = (a, b, c) => hash(ix + a, iy + b, iz + c, seed);
  return lerp(
    lerp(lerp(h(0, 0, 0), h(1, 0, 0), fx), lerp(h(0, 1, 0), h(1, 1, 0), fx), fy),
    lerp(lerp(h(0, 0, 1), h(1, 0, 1), fx), lerp(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
}
function fbm(x, y, z, oct, seed) {
  let a = 0.5, f = 1, s = 0, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise3(x * f, y * f, z * f, seed + i * 17); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}

const ZENITH = [84, 84, 86], MID = [122, 120, 117], HORIZON = [168, 150, 134], DARK_CLOUD = [74, 73, 73], SMOKE = [56, 54, 54];
const FOG = [(WAR_FOG >> 16) & 255, (WAR_FOG >> 8) & 255, WAR_FOG & 255];
// azimutes (rad) dos incêndios com colunas de fumaça
const PLUMES = [1.2, 4.3];   // só duas colunas, ao longe

export function makeWarSkyTexture(W = 1024, H = 512) {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), img = g.createImageData(W, H), px = img.data;
  const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  for (let j = 0; j < H; j++) {
    const lat = (0.5 - (j + 0.5) / H) * Math.PI, y = Math.sin(lat), r = Math.cos(lat), h = Math.max(0, y);
    for (let i = 0; i < W; i++) {
      const lon = ((i + 0.5) / W) * Math.PI * 2, x = r * Math.cos(lon), z = r * Math.sin(lon);
      // degradê base: zênite escuro -> fumaça marrom -> horizonte em brasa
      let c = mix(mix(HORIZON, MID, smoothstep(0, 0.32, h)), ZENITH, smoothstep(0.18, 0.95, h));
      // cobertura de nuvens de fumaça (domínio distorcido; achatadas perto do horizonte)
      const w = fbm(x * 1.6 + 7, y * 1.6, z * 1.6 - 3, 3, 3);
      const n = fbm(x * 3.0 + w * 1.3, y * 5.4 + w, z * 3.0 + w * 1.3, 5, 11);
      const dens = smoothstep(0.42, 0.74, n);
      const glow = Math.exp(-h * 3.4);                           // luz do incêndio embaixo das nuvens
      const lit = fbm(x * 4 + 3, y * 7, z * 4, 3, 29);
      const k = glow * (0.35 + 1.1 * lit) * 0.6;
      const cloud = [DARK_CLOUD[0] + 80 * k, DARK_CLOUD[1] + 36 * k, DARK_CLOUD[2] + 14 * k];
      c = mix(c, cloud, dens * 0.6);
      // brasa no horizonte (manchas mais quentes onde há fogo)
      const hot = Math.pow(fbm(x * 1.4, 0, z * 1.4, 3, 41), 1.6) * 1.7 + 0.25;
      const gl = Math.exp(-h * 9) * hot * 0.16;
      c = [c[0] + 255 * gl, c[1] + 120 * gl, c[2] + 50 * gl];
      // colunas de fumaça negra que sobem dos incêndios
      for (const a of PLUMES) {
        let d = Math.abs(lon - a); if (d > Math.PI) d = Math.PI * 2 - d;
        const spread = 0.03 + h * 0.3 + 0.02 * Math.sin(h * 40 + a * 9);
        const t = fbm(x * 7 + a, y * 3.5, z * 7, 3, 53);
        const m = Math.exp(-((d / spread) ** 2)) * smoothstep(0.0, 0.05, h) * (1 - smoothstep(0.5, 0.95, h)) * (0.45 + 1.0 * t);
        c = mix(c, SMOKE, Math.min(0.7, m * 0.95));
        const fire = Math.exp(-((d / 0.045) ** 2)) * Math.exp(-h * 30) * 0.35;     // base em chamas
        c = [c[0] + 255 * fire, c[1] + 130 * fire, c[2] + 40 * fire];
      }
      // abaixo do horizonte: funde na cor da névoa (o chão cobre isso)
      c = mix(c, FOG, smoothstep(0.0, 0.18, -y));
      const o = (j * W + i) * 4, dither = (hash(i, j, 0, 99) - 0.5) * 5;
      px[o] = Math.max(0, Math.min(255, c[0] + dither)); px[o + 1] = Math.max(0, Math.min(255, c[1] + dither)); px[o + 2] = Math.max(0, Math.min(255, c[2] + dither)); px[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.generateMipmaps = false; tex.minFilter = tex.magFilter = THREE.LinearFilter;
  return tex;
}
