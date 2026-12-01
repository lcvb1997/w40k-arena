import * as THREE from 'three';
import { psxMaterial } from './psx.js';

// Customização dos Space Marines leais. Os 11 capítulos compartilham a mesma geometria e os mesmos UVs; só o atlas 512x512 muda.
// Assets em public/customize/ (gerados por tools/custom/extract_parts.py): atlas por capítulo, máscara de UV por peça, brasões.
//
// Loadout = {
//   parts:  { helmet, torso, arms, legL, legR, backpack, padL, padR, bolter }  capítulo de onde cada peça (textura) vem
//   armor:  '#rrggbb' | null   recolore a armadura (capacete, peitoral, mochila, ombreiras); null = cor original da peça
//   trim:   '#rrggbb' | null   recolore o dourado (detalhes/frisos)
//   bolter: '#rrggbb' | null   tinge o bolter
//   emblem: id de badge do DoW | null  (ex. 'space_marine_race/ultramarines') brasão da ombreira ESQUERDA (casa); null = o do capítulo da peça
//   emblemColor: '#rrggbb' | null  cor do brasão
//   mark:   'arrow' | 'x' | null  marcação da ombreira DIREITA (null = a seta original da peça); markColor: cor dela
//   shape:  { helmet, torso, arms, legL, legR, backpack, padL, padR }  FORMATO de cada peça: 'standard' ou id de variante do DoW (ver SHAPES / variants.json).
//           Variantes com a textura space_marine_unit usam o atlas do capítulo (parts[slot]); as de outras unidades têm textura própria (só recolor).
//   show:   { helmet, backpack, padL, padR }  false esconde a peça (sem capacete aparece a cabeça do torso)
// }
export const PART_KEYS = ['helmet', 'torso', 'arms', 'legL', 'legR', 'backpack', 'padL', 'padR', 'bolter'];
export const PART_LABEL = { helmet: 'Helmet', torso: 'Torso', arms: 'Arms', legL: 'Left leg', legR: 'Right leg', backpack: 'Backpack (power reactor)', padL: 'Left pad (chapter emblem)', padR: 'Right pad', bolter: 'Bolter' };
export const SLOTS = ['helmet', 'torso', 'arms', 'legL', 'legR', 'backpack', 'padL', 'padR'];
const BODY_SLOTS = ['torso', 'arms', 'legL', 'legR']; // pedaços do corpo (malha do peitoral do DoW dividida por osso); 'standard' = pedaço do corpo padrão
export const HIDEABLE = ['helmet', 'backpack', 'padL', 'padR'];
const ARMOR_PARTS = ['helmet', 'torso', 'arms', 'legL', 'legR', 'backpack', 'padL', 'padR'];
const NEUTRAL_FALLBACK = 'bloodangels'; // fonte cromática usada quando a peça escolhida tem armadura preta/branca/cinza (não dá para recolorir por matiz)

export const CHAPTER_NAMES = {
  blacktemplars: 'Black Templars', bloodangels: 'Blood Angels', bloodravens: 'Blood Ravens', darkangels: 'Dark Angels',
  imperialfists: 'Imperial Fists', ironhands: 'Iron Hands', ravenguard: 'Raven Guard', salamanders: 'Salamanders',
  spacewolves: 'Space Wolves', ultramarines: 'Ultramarines', whitescars: 'White Scars',
};
// cores prontas (armadura / dourado / bolter)
export const SWATCHES = {
  armor: ['#2149b3', '#8a1414', '#a01616', '#1f4a2a', '#1f7a3a', '#d0a81a', '#e8e8e8', '#7d8a96', '#1a1a1f', '#3a3d42', '#6b2a8c', '#c25a12', '#0e7a8a', '#d6d0b8', '#7a1a3a', '#4a5a2a'],
  trim: ['#c9a227', '#d8d0b0', '#b8b8b8', '#e8e8e8', '#b85c1a', '#8a1414', '#1c1c21', '#2149b3'],
  bolter: ['#6b6f75', '#c9a227', '#8a1414', '#2149b3', '#1f4a2a', '#1c1c21', '#d8d0b0'],
  emblem: ['#e8e8e8', '#1c1c21', '#c9a227', '#8a1414', '#2149b3', '#1f7a3a'],
};

export const defaultLoadout = (chapter = 'ultramarines') => ({
  parts: Object.fromEntries(PART_KEYS.map((k) => [k, chapter])),
  armor: null, trim: null, bolter: null, emblem: null, emblemColor: null, mark: null, markColor: null,
  shape: Object.fromEntries(SLOTS.map((k) => [k, 'standard'])),
  show: { helmet: true, backpack: true, padL: true, padR: true },
});

export function randomLoadout() {
  const ch = Object.keys(CHAPTER_NAMES), pick = (a) => a[Math.floor(Math.random() * a.length)];
  const lo = defaultLoadout(pick(ch));
  for (const k of PART_KEYS) lo.parts[k] = pick(ch);
  if (A) for (const k of SLOTS) lo.shape[k] = pick(['standard', ...A.bySlot[k].filter((v) => !v.id.endsWith('_standard')).map((v) => v.id)]);
  lo.armor = pick(SWATCHES.armor); lo.trim = pick(SWATCHES.trim); lo.bolter = Math.random() < 0.5 ? pick(SWATCHES.bolter) : null;
  lo.emblem = pick(A ? A.badgeIds : [null]); lo.mark = pick(['arrow', 'x', null]); lo.markColor = pick(SWATCHES.emblem); lo.emblemColor = Math.random() < 0.5 ? pick(SWATCHES.emblem) : null;
  return lo;
}

// ---- assets ----
let A = null; // { manifest, atlas: {slug: canvas}, mask: {part: canvas}, badge: {id: canvas}, badgeIds: [], mark: {name: canvas}, markIds: [], stats: {slug: {...}} }
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('falhou: ' + src)); i.src = src; });
const toCanvas = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); return c; };

export async function loadCustomAssets(base = import.meta.env.BASE_URL) {
  if (A) return A;
  const dir = `${base}customize/`;
  const manifest = await (await fetch(dir + 'manifest.json')).json();
  const badgeIds = await (await fetch(dir + 'badges.json')).json();
  const markIds = await (await fetch(dir + 'marks.json')).json();
  const vj = await (await fetch(dir + 'variants.json')).json();
  const a = { manifest, atlas: {}, mask: {}, badge: {}, badgeIds, mark: {}, markIds, stats: {}, variants: {}, bySlot: Object.fromEntries(SLOTS.map((k) => [k, []])), unit: {}, ustats: {}, vmask: {} };
  for (const v of vj.variants) { a.variants[v.id] = v; a.bySlot[v.slot].push(v); }
  await Promise.all([
    ...manifest.chapters.map(async (s) => { a.atlas[s] = toCanvas(await loadImg(`${dir}atlas/${s}.png`)); }),
    ...markIds.map(async (id) => { a.mark[id] = toCanvas(await loadImg(`${dir}marks/${id}.png`)); }),
    ...badgeIds.map(async (id) => { a.badge[id] = toCanvas(await loadImg(`${dir}badges/${id}.png`)); }),
    ...Object.keys(vj.textures).filter((t) => t !== 'space_marine_unit').map(async (t) => { a.unit[t] = toCanvas(await loadImg(`${dir}units/${t}.png`)); }),
    ...Object.keys(manifest.parts).map(async (p) => { a.mask[p] = toCanvas(await loadImg(`${dir}masks/${p}.png`)); }),
  ]);
  A = a;
  for (const s of manifest.chapters) a.stats[s] = armorStats(a.atlas[s], A.manifest.parts.torso.rect, A.mask.torso);
  for (const t of Object.keys(a.unit)) a.ustats[t] = armorStats(a.unit[t], [0, 0, a.unit[t].width, a.unit[t].height], null);
  for (const v of vj.variants) if (v.tex === 'space_marine_unit') a.vmask[v.id] = uvMask(v);
  return a;
}
export const customAssets = () => A;

// máscara (alfa) das ilhas de UV de uma variante que usa o atlas do capítulo; rect = caixa em px
function uvMask(v) {
  const N = A.manifest.atlas, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'); g.fillStyle = g.strokeStyle = '#fff'; g.lineWidth = 3; g.lineJoin = 'round';
  let x0 = N, y0 = N, x1 = 0, y1 = 0;
  for (let t = 0; t < v.idx.length; t += 3) {
    g.beginPath();
    for (let q = 0; q < 3; q++) {
      const i = v.idx[t + q] * 2, x = v.uv[i] * N, y = v.uv[i + 1] * N;
      if (q) g.lineTo(x, y); else g.moveTo(x, y);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    g.closePath(); g.fill(); g.stroke();
  }
  c.rect = [Math.max(0, Math.floor(x0) - 2), Math.max(0, Math.floor(y0) - 2), Math.min(N, Math.ceil(x1) + 2), Math.min(N, Math.ceil(y1) + 2)];
  return c;
}

// ---- cor ----
const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
function rgb2hsv(r, g, b) { // r,g,b 0..255 -> h 0..360, s,v 0..1
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, mx ? d / mx : 0, mx];
}
function hsv2rgb(h, s, v) {
  const hh = (((h % 360) + 360) % 360) / 60, f = hh - Math.floor(hh), p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][Math.floor(hh) % 6];
  return [r * 255, g * 255, b * 255];
}
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const GOLD = [32, 64]; // faixa de matiz do dourado dos frisos

// Cor dominante da armadura de uma fonte (pixels saturados do peitoral): matiz, saturação e brilho médios. chromatic = armadura tem cor (não é preta/branca/cinza).
function armorStats(canvas, rect, maskCanvas) {
  const [x0, y0, x1, y1] = rect, w = x1 - x0, h = y1 - y0;
  const px = canvas.getContext('2d').getImageData(x0, y0, w, h).data;
  const mk = maskCanvas ? maskCanvas.getContext('2d').getImageData(x0, y0, w, h).data : null;
  const hist = new Float32Array(36); let area = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (mk ? mk[i + 3] < 128 : px[i] + px[i + 1] + px[i + 2] < 60) continue; area++;
    const [hh, s, v] = rgb2hsv(px[i], px[i + 1], px[i + 2]);
    if (s > 0.35 && v > 0.12 && !(hh > GOLD[0] && hh < GOLD[1])) hist[Math.floor(hh / 10) % 36] += s * v;
  }
  let pk = 0; for (let i = 1; i < 36; i++) if (hist[i] > hist[pk]) pk = i;
  const hue = pk * 10 + 5;
  let n = 0, sS = 0, sV = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (mk ? mk[i + 3] < 128 : px[i] + px[i + 1] + px[i + 2] < 60) continue;
    const [hh, s, v] = rgb2hsv(px[i], px[i + 1], px[i + 2]);
    if (s > 0.35 && v > 0.12 && hueDist(hh, hue) < 28) { n++; sS += s; sV += v; }
  }
  return { hue, s: n ? sS / n : 0.6, v: n ? sV / n : 0.5, chromatic: n / area > 0.12 };
}

// Recolore (no lugar) os pixels do canvas c em [x,y,w,h]: armadura (matiz da fonte -> alvo) e dourado (-> alvo).
function recolor(c, rect, st, armor, trim) {
  const [x0, y0, x1, y1] = rect, w = x1 - x0, h = y1 - y0, g = c.getContext('2d');
  const img = g.getImageData(x0, y0, w, h), d = img.data;
  const A_ = armor ? rgb2hsv(...hexRgb(armor)) : null, T_ = trim ? rgb2hsv(...hexRgb(trim)) : null;
  const doTrim = T_ && !(st.hue > GOLD[0] && st.hue < GOLD[1]); // fonte amarela: o dourado é a própria armadura
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const [hh, s, v] = rgb2hsv(d[i], d[i + 1], d[i + 2]);
    let nh, ns, nv, wgt = 0;
    if (A_ && s > 0.2 && v > 0.06 && hueDist(hh, st.hue) < 30) {
      wgt = 1 - Math.min(1, Math.max(0, (hueDist(hh, st.hue) - 16) / 14));
      nh = A_[0]; ns = Math.min(1, s * (A_[1] / st.s)); nv = Math.min(1, v * (A_[2] / st.v));
    } else if (doTrim && s > 0.4 && v > 0.22 && hh > GOLD[0] && hh < GOLD[1]) {
      wgt = 1; nh = T_[0]; ns = Math.min(1, s * (T_[1] / 0.75)); nv = Math.min(1, v * (T_[2] / 0.8));
    }
    if (!wgt) continue;
    const [r, gg, b] = hsv2rgb(nh, ns, nv);
    d[i] += (r - d[i]) * wgt; d[i + 1] += (gg - d[i + 1]) * wgt; d[i + 2] += (b - d[i + 2]) * wgt;
  }
  g.putImageData(img, x0, y0);
}

// Bolter: metal cinza -> mistura da cor alvo mantendo a luminância (desgaste e relevo ficam).
function tintBolter(c, rect, hex) {
  const [x0, y0, x1, y1] = rect, w = x1 - x0, h = y1 - y0, g = c.getContext('2d');
  const img = g.getImageData(x0, y0, w, h), d = img.data, [tr, tg, tb] = hexRgb(hex);
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const L = Math.min(1.25, ((d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255) * 1.5), k = 0.72;
    d[i] += (tr * L - d[i]) * k; d[i + 1] += (tg * L - d[i + 1]) * k; d[i + 2] += (tb * L - d[i + 2]) * k;
  }
  g.putImageData(img, x0, y0);
}

// Áreas de brasão no atlas. padL = brasão da casa/capítulo (fica como está); padR = brasão do jogador (substitui a seta).
// c = centro (px), e = semi-eixos apagados, box = tamanho onde o desenho é encaixado.
const EMB = {
  padL: { c: [310, 479], e: [34, 27], box: [52, 52] },
  padR: { c: [308, 415], e: [40, 25], box: [46, 46] },
};
// badge do DoW de cada capítulo (usado para refazer o brasão da casa na ombreira esquerda quando a armadura é recolorida)
const HOME_BADGE = { blacktemplars: 'blacktemplar', bloodangels: 'bloodangels', bloodravens: 'bloodravens', darkangels: 'darkangels', imperialfists: 'imperialfists', ironhands: 'ironhands', ravenguard: 'ravenguard', salamanders: 'salamanders', spacewolves: 'spacewolves', ultramarines: 'ultramarines', whitescars: 'whitescars' };

// Apaga o desenho preenchendo com a cor da própria ombreira: cada pixel pega a cor dos vizinhos (esq/dir/cima/baixo) logo fora da área,
// ignorando a borda escura/gasta da ombreira; mais ruído leve. Fica no mesmo tom do resto da ombreira (sem mancha).
function eraseEmblem(c, part, G) {
  const [cx, cy] = G.c, [rx, ry] = G.e, g = c.getContext('2d');
  const M = 16, x0 = cx - rx - M, y0 = cy - ry - M, w = 2 * rx + 2 * M + 1, h = 2 * ry + 2 * M + 1;
  const img = g.getImageData(x0, y0, w, h), d = img.data, mk = A.mask[part].getContext('2d').getImageData(x0, y0, w, h).data;
  const lum = (i) => d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
  const ring = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, r = Math.hypot((x0 + x - cx) / rx, (y0 + y - cy) / ry);
    if (r > 1.05 && r < 1.35 && mk[i + 3] > 200) ring.push(lum(i));
  }
  ring.sort((a, b) => a - b);
  const ref = ring[Math.floor(ring.length * 0.6)] || 100; // a borda gasta é mais escura: referência = tom claro predominante
  const src = new Uint8ClampedArray(d);
  const ok = (x, y) => { // pixel de pad válido (dentro da peça, fora do desenho, nem borda escura nem brilho do desenho)
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    const i = (y * w + x) * 4, L = src[i] * 0.3 + src[i + 1] * 0.59 + src[i + 2] * 0.11;
    return mk[i + 3] > 200 && Math.abs(L - ref) < ref * 0.35 + 12;
  };
  let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (Math.hypot((x0 + x - cx) / rx, (y0 + y - cy) / ry) > 0.98) continue;
    let R = 0, Gg = 0, B = 0, W = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let px = x, py = y, n = 0;
      while (n < 70 && Math.hypot((x0 + px - cx) / rx, (y0 + py - cy) / ry) <= 1.06) { px += dx; py += dy; n++; }
      for (let k = 0; k < 4 && !ok(px, py) && n < 90; k++) { px += dx; py += dy; n++; } // pula bordas finas
      if (!ok(px, py)) continue;
      const i = (py * w + px) * 4, wt = 1 / (1 + n);
      R += src[i] * wt; Gg += src[i + 1] * wt; B += src[i + 2] * wt; W += wt;
    }
    const i = (y * w + x) * 4, nz = (rnd() - 0.5) * 12;
    if (W) { d[i] = R / W + nz; d[i + 1] = Gg / W + nz; d[i + 2] = B / W + nz; d[i + 3] = 255; }
  }
  g.putImageData(img, x0, y0);
}

function stampEmblem(c, src, color, G, native = false) {
  const [cx, cy] = G.c;
  let spr = src;
  if (color) { // luminância do desenho relativa à média escurece/clareia a cor alvo
    spr = document.createElement('canvas'); spr.width = src.width; spr.height = src.height;
    const g = spr.getContext('2d'), img = src.getContext('2d').getImageData(0, 0, src.width, src.height), d = img.data, [tr, tg, tb] = hexRgb(color);
    let sum = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; n++; }
    const avg = (sum / Math.max(1, n)) || 1;
    for (let i = 0; i < d.length; i += 4) {
      const k = Math.min(1.12, Math.max(0.7, 1 + 0.35 * ((d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / avg - 1)));
      d[i] = Math.min(255, tr * k); d[i + 1] = Math.min(255, tg * k); d[i + 2] = Math.min(255, tb * k);
    }
    g.putImageData(img, 0, 0);
  }
  const k = native ? 1 : Math.min(G.box[0] / src.width, G.box[1] / src.height), w = src.width * k, h = src.height * k;
  const g = c.getContext('2d'); g.imageSmoothingEnabled = true;
  g.drawImage(spr, cx - w / 2, cy - h / 2, w, h);
}

const shapeOf = (lo, slot) => {
  const id = lo.shape?.[slot] || 'standard';
  if (id === 'standard') return BODY_SLOTS.includes(slot) ? A.variants[`${slot}_standard`] || null : null;
  return A.variants[id] || null;
};

// Monta o atlas 512x512 do loadout (peças padrão + variantes que usam o atlas do capítulo).
export function buildAtlas(lo) {
  if (!A) throw new Error('loadCustomAssets() ainda não terminou');
  const N = A.manifest.atlas, out = document.createElement('canvas');
  out.width = out.height = N;
  const og = out.getContext('2d');
  const wantArmor = !!lo.armor, wantTrim = !!lo.trim;
  for (const part of PART_KEYS) {
    const v = SLOTS.includes(part) ? shapeOf(lo, part) : null;
    if (v && v.tex !== 'space_marine_unit') continue; // textura própria: ver buildUnit
    const std = !v; // emblema/marcação só mexem nas ombreiras padrão (UV conhecido)
    let slug = lo.parts[part];
    const armorPart = ARMOR_PARTS.includes(part);
    if (armorPart && wantArmor && !A.stats[slug].chromatic) slug = NEUTRAL_FALLBACK;
    const tmp = document.createElement('canvas'); tmp.width = tmp.height = N;
    const g = tmp.getContext('2d');
    g.drawImage(A.atlas[slug], 0, 0);
    const mask = v ? A.vmask[v.id] : A.mask[part], rect = v ? mask.rect : A.manifest.parts[part].rect;
    // ombreira esquerda = brasão da casa (badge do DoW): escolhido pelo jogador ou, com a armadura recolorida, o do próprio capítulo
    const leftId = std && part === 'padL' ? (lo.emblem || (wantArmor && HOME_BADGE[lo.parts.padL] ? `space_marine_race/${HOME_BADGE[lo.parts.padL]}` : null)) : null;
    if (leftId) eraseEmblem(tmp, 'padL', EMB.padL);
    // ombreira direita = marcação (seta/X) escolhida pelo jogador
    const markId = std && part === 'padR' && lo.mark ? lo.mark : null;
    if (markId) eraseEmblem(tmp, 'padR', EMB.padR);
    if (armorPart && (wantArmor || wantTrim)) recolor(tmp, rect, A.stats[slug], lo.armor, lo.trim);
    if (part === 'bolter' && lo.bolter) tintBolter(tmp, rect, lo.bolter);
    if (leftId) stampEmblem(tmp, A.badge[leftId], lo.emblem ? lo.emblemColor : null, EMB.padL);
    if (markId) stampEmblem(tmp, A.mark[markId], lo.markColor || '#e8e8e8', EMB.padR, true);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(mask, 0, 0);
    og.drawImage(tmp, 0, 0);
  }
  return out;
}

// Textura própria de uma variante (apothecary, scout...): cópia recolorida pela cor da armadura/dourado.
function buildUnit(tex, lo) {
  const src = A.unit[tex], c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  const st = A.ustats[tex];
  if ((lo.armor && st.chromatic) || lo.trim) recolor(c, [0, 0, c.width, c.height], st, st.chromatic ? lo.armor : null, lo.trim);
  return c;
}

// ---- aplicação no modelo ----
const DEFAULT_BONE = { helmet: 'bip01_head', torso: 'bip01_spine2', arms: 'bip01_spine2', legL: 'bip01_pelvis', legR: 'bip01_pelvis', backpack: 'bip01_spine2', padL: 'space_marine_shoulder_pad_l', padR: 'space_marine_shoulder_pad_r' };
const states = new WeakMap(); // model -> { main: CanvasTexture, units: {tex: CanvasTexture}, meshes: {id: SkinnedMesh}, skin: SkinnedMesh }
const makeTex = (canvas) => {
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  return t;
};
const setTex = (st, key, canvas) => { // cria/atualiza uma textura canvas em st[key]
  let t = key.get();
  if (!t) { t = makeTex(canvas); key.set(t); } else t.image = canvas;
  t.needsUpdate = true;
  return t;
};

// Malha skinned de uma variante, presa ao esqueleto do marine (ossos por nome; ausentes caem no osso padrão do slot).
function variantMesh(model, st, v) {
  if (st.meshes[v.id]) return st.meshes[v.id];
  const skel = st.skin.skeleton, names = skel.bones.map((b) => b.name);
  const idx = (n) => { const k = names.indexOf(n.replace(/ /g, '_')); return k >= 0 ? k : Math.max(0, names.indexOf(DEFAULT_BONE[v.slot])); };
  const map = v.bones.map(idx);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(v.nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(v.uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(v.si.map((i) => map[i]), 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(v.sw, 4));
  geo.setIndex(v.idx);
  const m = new THREE.SkinnedMesh(geo, psxMaterial({ color: 0xffffff }));
  m.name = 'variant_' + v.id; m.frustumCulled = false;
  st.skin.parent.add(m);
  m.bind(skel, st.skin.bindMatrix);
  st.meshes[v.id] = m;
  return m;
}

export function applyLoadout(model, lo) {
  if (!A) { console.warn('custom: assets ainda não carregados'); return; }
  let st = states.get(model);
  if (!st) {
    let skin = null; model.traverse((o) => { if (!skin && o.isSkinnedMesh) skin = o; });
    st = { main: null, units: {}, meshes: {}, skin }; states.set(model, st);
  }
  const mainCanvas = buildAtlas(lo);
  st.main = setTex(st, { get: () => st.main, set: (t) => { st.main = t; } }, mainCanvas);
  const need = {}; // textura própria -> canvas
  for (const k of SLOTS) { const v = shapeOf(lo, k); if (v && v.tex !== 'space_marine_unit' && !need[v.tex]) need[v.tex] = buildUnit(v.tex, lo); }
  for (const [tex, canvas] of Object.entries(need)) setTex(st, { get: () => st.units[tex], set: (t) => { st.units[tex] = t; } }, canvas);
  const meshOf = Object.fromEntries(['helmet', 'backpack', 'padL', 'padR'].map((k) => [k, A.manifest.parts[k].mesh]));
  const activeIds = new Set();
  for (const k of SLOTS) {
    const v = shapeOf(lo, k), shown = lo.show?.[k] !== false;
    if (v) { activeIds.add(v.id); const m = variantMesh(model, st, v); m.material.map = v.tex === 'space_marine_unit' ? st.main : st.units[v.tex]; m.material.needsUpdate = true; m.visible = shown; }
  }
  for (const m of Object.values(st.meshes)) if (!activeIds.has(m.name.slice(8))) m.visible = false;
  model.traverse((o) => {
    if (!o.isMesh || o.name.startsWith('variant_') || o.name.startsWith('UM_')) return;   // UM_Tabard/UM_Crest têm textura própria (tools/dow/add_um_tabard.py)
    if (o.material?.map !== undefined) { o.material.map = st.main; o.material.needsUpdate = true; }
    if (o.name.startsWith('Space_Marine_Torso')) { o.visible = false; return; } // o corpo é montado com os pedaços (torso/braços/pernas)
    for (const k in meshOf) if (o.name.startsWith(meshOf[k])) o.visible = !shapeOf(lo, k) && lo.show?.[k] !== false;
  });
}

// ---- persistência local ----
const KEY = 'marine.loadout.v1';
export const saveLoadout = (lo) => { try { localStorage.setItem(KEY, JSON.stringify(lo)); } catch { /* storage cheio/bloqueado */ } };
export function loadSavedLoadout() {
  try {
    const lo = JSON.parse(localStorage.getItem(KEY));
    if (!lo?.parts) return null;
    const d = defaultLoadout();
    return { ...d, ...lo, parts: { ...d.parts, ...lo.parts }, shape: { ...d.shape, ...lo.shape }, show: { ...d.show, ...lo.show } };
  } catch { return null; }
}
