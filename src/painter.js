import * as THREE from 'three';
import { CHAPTERS } from './chapters.js';
import { CHANNELS, sanitizeScheme, sameColour } from './paint_wire.js';

// Army Painter (inspirado no do Dawn of War; dados extraídos por tools/dow/extract_army_painter.py -> public/painter/).
// Cada capítulo/legião tem uma lista de esquemas salvos (localStorage) e um esquema ATIVO; sem esquema ativo vale o visual original do modelo.
// Pintura com as MÁSCARAS REAIS do DoW (.wtp, extraídas por tools/dow/extract_paint_masks.py -> public/painter/masks/): uma máscara de 8 bits por canal
// (0 Primary, 1 Secondary, 2 Trim, 3 Weapons, 4 Eyes) para cada textura de unidade, no mesmo UV do .glb, mais o retângulo onde o badge é estampado.
// Dentro da máscara a cor é trocada mantendo o sombreamento da textura (luminância relativa à mediana da região).

const KEY = 'w40k.painter.v1';
const BASE = import.meta.env?.BASE_URL ?? './';
export const PAINTER_URL = `${BASE}painter/`;

// capítulo -> nome do preset no DoW (Thousand Sons não existe no DoW: usa as cores de chapters.js)
const FORCE = {
  ultramarines: 'Ultramarines', bloodravens: 'Blood Ravens', bloodangels: 'Blood Angels', darkangels: 'Dark Angels', spacewolves: 'Space Wolves',
  imperialfists: 'Imperial Fists', ravenguard: 'Raven Guard', whitescars: 'White Scars', salamanders: 'Salamanders', ironhands: 'Iron Hands',
  blacktemplars: 'Black Templars', blacklegion: 'Black Legion', alphalegion: 'Alpha Legion', wordbearers: 'Word Bearers', ironwarriors: 'Iron Warriors',
  nightlords: 'Night Lords', emperorschildren: "Emperor's Children", worldeaters: 'World Eaters', deathguard: 'Death Guard',
};
// 28 Citadel Colours do painter original (game/armycolours.lua)
export const CITADEL = [
  ['Dark Angels Green', 28, 64, 32], ['Catachan Green', 65, 87, 57], ['Snot Green', 33, 139, 58], ['Scorpion Green', 101, 179, 69], ['Camo Green', 125, 146, 83], ['Rotting Flesh', 184, 195, 157],
  ['Midnight Blue', 0, 38, 80], ['Regal Blue', 25, 70, 103], ['Ultramarines Blue', 20, 78, 166], ['Hawk Turquoise', 32, 130, 144], ['Ice Blue', 129, 211, 235], ['Space Wolves Grey', 147, 184, 204],
  ['Dark Flesh', 100, 39, 29], ['Red Gore', 148, 44, 44], ['Blood Red', 209, 26, 26], ['Dwarf Flesh', 218, 146, 130], ['Warlock Purple', 164, 62, 139], ['Liche Purple', 110, 13, 108],
  ['Tin Bitz', 82, 73, 63], ['Graveyard Earth', 108, 93, 61], ['Bubonic Brown', 158, 134, 65], ['Bad Moon Yellow', 255, 240, 0], ['Golden Yellow', 255, 191, 0], ['Fiery Orange', 243, 120, 30],
  ['Boltgun Metal', 70, 70, 70], ['Codex Grey', 128, 130, 132], ['Fortress Grey', 190, 190, 190], ['Bleached Bone', 235, 215, 182],
].map(([name, r, g, b]) => ({ name, rgb: [r, g, b] }));

let DATA = null; // { presets, badges, banners }
const BADGE = new Map(); // id -> canvas
const MASK_SIZE = 512, MASKS = new Map();   // textura -> { 0..4: Uint8Array(512*512) }
let MASKMETA = {};                          // textura -> { badge: [x,y,w,h] normalizados | null, ... }
let loading = null;
export function loadPainter() { return (loading ||= loadPainterOnce()); }   // memoizado: chamadas simultâneas (main.js e loadWeaponAssets) esperam o mesmo carregamento
async function loadPainterOnce() {
  if (DATA) return DATA;
  DATA = await fetch(`${PAINTER_URL}army_painter.json`).then((r) => r.json());
  MASKMETA = await fetch(`${PAINTER_URL}masks/masks.json`).then((r) => r.json());
  await Promise.all(Object.entries(MASKMETA).flatMap(([name, m]) => m.layers.filter((l) => l < 5).map((l) => new Promise((res) => {
    const i = new Image();
    i.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = MASK_SIZE;
      const g = c.getContext('2d'); g.drawImage(i, 0, 0, MASK_SIZE, MASK_SIZE);
      const d = g.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data, a = new Uint8Array(MASK_SIZE * MASK_SIZE);
      for (let k = 0; k < a.length; k++) a[k] = d[k * 4];
      (MASKS.get(name) || MASKS.set(name, {}).get(name))[l] = a; res();
    };
    i.onerror = res; i.src = `${PAINTER_URL}masks/${name}/l${l}.png`;
  }))));
  await Promise.all(DATA.badges.map((id) => new Promise((res) => {   // badges como canvas, para estampar na ombreira
    const i = new Image();
    i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); BADGE.set(id, c); res(); };
    i.onerror = res; i.src = `${PAINTER_URL}badges/${id}.png`;
  })));
  return DATA;
}
export const painterData = () => DATA;

const hex = (v) => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
const lc = (s) => (s ? String(s).toLowerCase() : null);
// capítulo cujo modelo é `model` (os modelos são únicos por capítulo/legião)
export const chapterOfModel = (model) => Object.keys(CHAPTERS).find((k) => CHAPTERS[k].model === model) || null;

// Esquema original (preset do DoW) de um capítulo
export function defaultScheme(chapter) {
  const ch = CHAPTERS[chapter], p = DATA?.presets?.[FORCE[chapter]];
  if (p) return sanitizeScheme({ ...p, badge: lc(p.badge_name), banner: lc(p.banner_name) });
  const pr = hex(ch.primary), tr = hex(ch.trim);
  return sanitizeScheme({ Primary: pr, Secondary: pr, Trim: tr, Weapons: [60, 60, 60], Eyes: [200, 0, 30], badge: null, banner: null });
}

// ---- esquemas salvos ----
function read() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function write(db) { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* storage cheio/bloqueado */ } }
const slot = (db, ch) => (db[ch] ||= { active: null, schemes: [] });

export function listSchemes(chapter) {
  const s = read()[chapter];
  return (s?.schemes || []).map((x) => ({ id: String(x.id), name: String(x.name || 'Scheme'), scheme: sanitizeScheme(x) })).filter((x) => x.scheme);
}
export const activeId = (chapter) => read()[chapter]?.active ?? null;
export function setActive(chapter, id) { const db = read(); slot(db, chapter).active = id; write(db); }
// salva (id existente = sobrescreve; sem id = novo). Devolve o id e torna o esquema ativo.
export function saveScheme(chapter, scheme, name, id = null) {
  const clean = sanitizeScheme(scheme); if (!clean) return null;
  const db = read(), s = slot(db, chapter);
  id = id || Date.now().toString(36);
  const rec = { id, name: String(name || 'Scheme').slice(0, 24), ...clean }, i = s.schemes.findIndex((x) => x.id === id);
  if (i >= 0) s.schemes[i] = rec; else s.schemes.push(rec);
  s.active = id; write(db); return id;
}
export function deleteScheme(chapter, id) {
  const db = read(), s = slot(db, chapter);
  s.schemes = s.schemes.filter((x) => x.id !== id); if (s.active === id) s.active = null; write(db);
}
// esquema ativo de um capítulo (null = visual original)
export function activeScheme(chapter) {
  const id = activeId(chapter); if (!id) return null;
  return listSchemes(chapter).find((x) => x.id === id)?.scheme || null;
}
// o que vai para a rede: só o esquema ativo
export const paintWire = (chapter) => activeScheme(chapter);

// ---- pintura ----
const LAYER = { Primary: 0, Secondary: 1, Trim: 2, Weapons: 3, Eyes: 4 };
// conjunto de máscaras de uma textura: pelo nome do material (= textura do DoW); os modelos leais/legiões com atlas próprio usam o layout da unidade padrão
function maskSetFor(matName, modelKey) {
  const n = String(matName || '').toLowerCase();
  if (MASKS.has(n)) return n;
  return modelKey?.startsWith('sm_') ? 'space_marine_unit' : 'chaos_marine_unit';
}
const paintedCache = new Map();
// Cor REAL da armadura de um modelo (o tanque da multi-melta tem de combinar): mediana por canal dos texels que uma malha usa (centro de cada triângulo, pelo UV). Malha: a mochila; sem
// mochila própria (Black Templars, Blood Ravens, Imperial Fists e Space Wolves usam o corpo único do Force Commander, com dourado e peças escuras) o capacete, que é só armadura;
// senão a malha com a maior textura (o tronco, no Chaos). O RGB do esquema do DoW é mais vivo que a armadura desgastada, e as máscaras de cor só valem para o layout
// padrão (vários capítulos usam o atlas do Force Commander, com outro layout). `root` = cena do .glb com os materiais originais.
const armourCache = new Map();
export function sampleArmour(root) {
  let pack = null, helm = null, big = null;
  root.traverse((o) => {
    const map = o.isMesh && o.material?.map;
    if (!map?.image || !o.geometry?.attributes?.uv || String(o.material.name).startsWith('um_')) return;
    if (!pack && /backpack/i.test(o.name) && !/force_commander/i.test(o.name)) pack = o;   // (a mochila do Force Commander é dourada/marrom, não é a cor da armadura)
    if (!helm && /helmet/i.test(o.name)) helm = o;
    const px = map.image.width * map.image.height; if (!big || px > big.px) big = { o, px };
  });
  const mesh = pack || helm || big?.o; if (!mesh) return null;
  const map = mesh.material.map, ck = mesh.geometry.uuid + '|' + map.uuid;
  if (armourCache.has(ck)) return armourCache.get(ck);
  const img = map.image, W = img.width, H = img.height, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, W, H).data, uv = mesh.geometry.attributes.uv, ix = mesh.geometry.index, n = ix ? ix.count : uv.count;
  const R = [], G = [], B = [];
  for (let t = 0; t + 2 < n; t += 3) {
    let u = 0, v = 0;
    for (let k = 0; k < 3; k++) { const i = ix ? ix.getX(t + k) : t + k; u += uv.getX(i); v += uv.getY(i); }
    u = (u / 3) % 1; v = (v / 3) % 1; if (u < 0) u += 1; if (v < 0) v += 1;
    const x = Math.min(W - 1, (u * W) | 0), y = Math.min(H - 1, ((map.flipY ? 1 - v : v) * H) | 0), i = (y * W + x) * 4;
    R.push(px[i]); G.push(px[i + 1]); B.push(px[i + 2]);
  }
  const med = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  const out = R.length >= 30 ? [med(R), med(G), med(B)] : null;
  armourCache.set(ck, out); return out;
}
// Ganho das máscaras do tanque/arma da multi-melta (multi_melta, space_marine_unit_tactical): o valor da máscara Primary nas áreas pintadas vai só até ~90/255, e sem ganho a cor
// do capítulo entra com ~35% e o vermelho de origem da textura aparece por baixo. Com 2,8 essas áreas ficam com peso cheio. As demais texturas seguem sem ganho.
const MASK_GAIN = { multi_melta: 5, space_marine_unit_tactical: 5 };   // 5: pesos cheios a partir de ~51/255 (com 2,8 sobrava vermelho original, visível em capítulos escuros)
// A caveira do tanque está no canal Weapons da textura multi_melta (vermelho no esquema do DoW), mas ela é dourada: esse canal não é pintado, fica o dourado original (como a caveira da arma).
const CHANNEL_SKIP = { multi_melta: ['Weapons'], space_marine_unit_tactical: ['Weapons'] };   // (na textura de unidade, o canal Weapons é a cara da caveira, dourada)

// Devolve Map(textura original -> textura pintada) para as malhas de `root`. base = esquema original (para saber o que mudou).
export function buildPainted(root, scheme, base, modelKey = null) {
  const changed = {}; for (const k of CHANNELS) changed[k] = !sameColour(scheme[k], base[k]);
  const badgeChanged = !!scheme.badge && scheme.badge !== base.badge && BADGE.has(scheme.badge);
  if (!CHANNELS.some((k) => changed[k]) && !badgeChanged) return null;
  const sig = (badgeChanged ? scheme.badge : '') + '#' + CHANNELS.map((k) => scheme[k].join(',')).join('|') + '#' + CHANNELS.map((k) => base[k].join(',')).join('|');
  const out = new Map(), seen = new Set();
  root.traverse((o) => {
    const map = o.isMesh && o.material?.map;
    if (!map?.image || seen.has(map) || String(o.material.name).startsWith('um_')) return; seen.add(map);   // tabardo/crista dos Ultramarines: textura própria, sem máscara de team colour
    const set = maskSetFor(o.material.name, modelKey), ck = map.uuid + '|' + set + '|' + sig;
    if (paintedCache.has(ck)) { out.set(map, paintedCache.get(ck)); return; }
    const tex = paintTexture(map, MASKS.get(set), MASKMETA[set], scheme, changed, badgeChanged, MASK_GAIN[set] ?? 1, CHANNEL_SKIP[set] ?? null);
    paintedCache.set(ck, tex); out.set(map, tex);
  });
  return out;
}

function paintTexture(map, masks, meta, scheme, changed, badgeChanged, gain = 1, skip = null) {
  const img = map.image, W = img.width, H = img.height;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const id = g.getImageData(0, 0, W, H), px = id.data;
  const active = CHANNELS.filter((k) => changed[k] && masks?.[LAYER[k]] && !skip?.includes(k));
  if (active.length) {
    const lumOf = (i) => (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;
    const mi = (x, y) => ((y * MASK_SIZE / H) | 0) * MASK_SIZE + ((x * MASK_SIZE / W) | 0);
    // luminância de referência de cada canal = mediana dos texels com máscara > 50%
    const ref = {};
    for (const k of active) {
      const m = masks[LAYER[k]], hist = new Uint32Array(256); let n = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[mi(x, y)] * gain > 127) { hist[Math.min(255, (lumOf((y * W + x) * 4) * 255) | 0)]++; n++; }
      let acc = 0, med = 128; for (let b = 0; b < 256; b++) { acc += hist[b]; if (acc >= n / 2) { med = b; break; } }
      ref[k] = Math.max(0.05, med / 255);
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, m = mi(x, y);
      let wsum = 0, r = 0, gg = 0, b = 0, lum = -1;
      for (const k of active) {
        const w = Math.min(1, (masks[LAYER[k]][m] / 255) * gain); if (w <= 0) continue;
        if (lum < 0) lum = lumOf(i);
        const f = Math.min(1.7, Math.max(0.15, lum / ref[k])), t = scheme[k];
        r += w * t[0] * f; gg += w * t[1] * f; b += w * t[2] * f; wsum += w;
      }
      if (!wsum) continue;
      const a = Math.min(1, wsum), inv = a / wsum;   // pesos somando mais de 1 são normalizados
      px[i] = px[i] * (1 - a) + Math.min(255, r) * inv; px[i + 1] = px[i + 1] * (1 - a) + Math.min(255, gg) * inv; px[i + 2] = px[i + 2] * (1 - a) + Math.min(255, b) * inv;
    }
  }
  g.putImageData(id, 0, 0);
  // badge: o motor estampa o badge escolhido no retângulo definido no .wtp da textura (a ombreira esquerda usa essa região do UV)
  if (badgeChanged && meta?.badge) {
    const [bx, by, bw, bh] = meta.badge;
    g.imageSmoothingEnabled = true; g.drawImage(BADGE.get(scheme.badge), bx * W, by * H, bw * W, bh * H);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = map.flipY; tex.colorSpace = map.colorSpace; tex.wrapS = map.wrapS; tex.wrapT = map.wrapT;
  return tex;
}
