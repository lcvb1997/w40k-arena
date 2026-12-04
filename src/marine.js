import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { psxMaterial } from './psx.js';
import { reloadTarget, reloadWeights, solveTwoBone } from './reload.js';
import { buildPainted, defaultScheme, chapterOfModel, loadPainter, sampleArmour } from './painter.js';
import { CHANNELS } from './paint_wire.js';
import { WEAPONS } from './weapons.js';
// customizador desativado por enquanto: import { applyLoadout } from './custom.js';

const lerp = (a, b, t) => a + (b - a) * t;
const cache = {};
// Animações reais do Space Marine de Dawn of War: Dark Crusade (tools/dow/bake.py -> public/anims/dow_marine.json).
// Cada clipe = por osso, rotação DELTA no espaço do modelo (mundo_anim * mundo_repouso^-1), amostrada em quadros fixos.
let clips = null; // { nome: { frames, duration, root: Vector3[], bones: { osso: Quaternion[] } } }
// Corpo a corpo (tools/dow/bake_melee.py -> public/anims/dow_melee.json): chaves '<projeto>:<clipe>' (marine, sergeant, assault). Ossos parados ficam fora do clipe (= identidade).
let meleeClips = null;
let swordModels = null; // { chainsword: [leal, caos], powersword: [leal, caos] } (GLTFs). Caos chainsword: tools/dow/extract_chaos_sword.py -> chaos_chainsword.glb (mesmo referencial). swordGltf: Chainsword (tools/blender/export_chainsword.py -> public/models/chainsword.glb), no referencial do osso marine_chainsword
// Chainsword: o DoW segura na mão esquerda; aqui é espelhada para a mão direita (ver SWORD_REST abaixo)
// referencial do osso da espada no repouso (espaço do modelo; osso marine_chainsword do sm_*.glb): a malha dos dois chainsword.glb está nele
const SWORD_REST = new THREE.Matrix4().fromArray([0.996808, 0.068438, 0.041116, 0.0, 0.041116, -0.881481, 0.470425, 0.0, 0.068438, -0.467233, -0.881481, 0.0, -0.605155, 0.96365, 0.355083, 1.0]);
export const MELEE_CLIPS = ['marine:melee_1', 'marine:melee_2', 'marine:melee_3', 'marine:melee_block', 'marine:melee_damage_l', 'marine:melee_damage_r',
  'sergeant:melee_1', 'sergeant:melee_2', 'sergeant:melee_3', 'sergeant:melee_block', 'sergeant:melee_damage_l', 'sergeant:melee_damage_r', 'assault:melee_1'];

// Textura do space marine é vermelha (arquivo original, = Blood Angels): cada capítulo leal recolore só os tons vermelhos
// da armadura (dourado, pele e verde ficam). tint = { h: matiz em graus, s: x saturação, v: x brilho }.
const recolored = new Map();
function tintTexture(tex, tint) {
  const id = `${tint.h}|${tint.s}|${tint.v}`;
  if (!recolored.has(tex)) recolored.set(tex, new Map());
  const per = recolored.get(tex);
  if (per.has(id)) return per.get(id);
  const img = tex.image, c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, gg = px[i + 1] / 255, b = px[i + 2] / 255;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), dl = mx - mn;
    if (mx < 0.08 || dl / mx < 0.3) continue;
    let h = mx === r ? ((gg - b) / dl + 6) % 6 : mx === gg ? (b - r) / dl + 2 : (r - gg) / dl + 4;
    h *= 60;
    if (h > 18 && h < 340) continue; // mantém dourado, pele e verde
    const s = Math.min(1, (dl / mx) * tint.s), v = Math.min(1, mx * tint.v), hh = (tint.h % 360) / 60, f = hh - Math.floor(hh);
    const p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
    const [nr, ng, nb] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][Math.floor(hh) % 6];
    px[i] = nr * 255; px[i + 1] = ng * 255; px[i + 2] = nb * 255;
  }
  g.putImageData(d, 0, 0);
  const out = new THREE.CanvasTexture(c);
  out.flipY = tex.flipY; out.colorSpace = tex.colorSpace; out.wrapS = tex.wrapS; out.wrapT = tex.wrapT;
  per.set(id, out);
  return out;
}

// Pré-carrega os modelos (tools/blender/export_lowpoly.py -> public/models/*.glb)
export async function loadMarines(keys) {
  const loader = new GLTFLoader();
  const all = [...new Set(keys)];
  await Promise.all(all.map(async (k) => {
    cache[k] = await loader.loadAsync(`${import.meta.env.BASE_URL}models/${k}.glb`);
  }));
  const parse = (raw) => {
    const out = {};
    for (const [name, c] of Object.entries(raw)) {
      const bones = {};
      for (const [bn, arr] of Object.entries(c.bones)) bones[bn] = arr.map((q) => new THREE.Quaternion(q[0], q[1], q[2], q[3]));
      out[name] = { frames: c.frames, duration: c.duration, bones, root: c.root.map((r) => new THREE.Vector3(r[0], r[1], r[2])) };
    }
    return out;
  };
  const [raw, rawMelee] = await Promise.all([
    fetch(`${import.meta.env.BASE_URL}anims/dow_marine.json`).then((r) => r.json()),
    fetch(`${import.meta.env.BASE_URL}anims/dow_melee.json`).then((r) => r.json()),
  ]);
  clips = parse(raw);
  meleeClips = parse(rawMelee);
  // espadas (referencial do osso da espada): chainsword (Blender / extract_chaos_sword.py) e espada de energia (tools/dow/extract_blades.py)
  const sw = await Promise.all(['chainsword', 'chaos_chainsword', 'powersword', 'chaos_powersword'].map((n) => loader.loadAsync(`${import.meta.env.BASE_URL}models/${n}.glb`)));
  swordModels = { chainsword: [sw[0], sw[1]], powersword: [sw[2], sw[3]] };
}

// Armas do slot principal além do bolter (meltagun, multi-melta): malhas do DoW (tools/dow/extract_melta.py -> public/models/weapons/*.glb) + encaixe por modelo
// (public/models/weapon_fit.json: referencial da família -> espaço do modelo do .glb). Chame antes de createMarine(...).setPrimary('meltagun'|'multimelta').
let weaponAssets = null;
export const CALIB_KEY = 'w40k_weapon_calib';   // ajuste local feito em /weapon-debug.html (vale só neste navegador); o definitivo vai em public/models/weapon_calib.json
export async function loadWeaponAssets() {
  if (weaponAssets) return weaponAssets;
  const base = import.meta.env.BASE_URL, loader = new GLTFLoader();
  await loadPainter();   // máscaras de cor do time (multi_melta, space_marine_unit_tactical) para pintar a multi-melta com as cores do capítulo
  const [fit, info, file] = await Promise.all([
    fetch(`${base}models/weapon_fit.json`).then((r) => r.json()), fetch(`${base}models/weapons/weapons.json`).then((r) => r.json()),
    fetch(`${base}models/weapon_calib.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]);
  let local = {}; try { local = JSON.parse(localStorage.getItem(CALIB_KEY)) || {}; } catch { /* sem ajuste local */ }
  const gltf = {};
  await Promise.all(Object.keys(info).map(async (k) => { gltf[k] = (await loader.loadAsync(`${base}models/weapons/${k}.glb`)).scene; }));
  // calib[<família>_<arma>] = { off: [x,y,z] m, rot: [x,y,z] graus (no espaço da mão direita), grip: [dx,dy,dz] apoio da mão esquerda no referencial da arma (como a recarga) | null }
  weaponAssets = { fit, info, gltf, calib: { ...file, ...local } };
  return weaponAssets;
}
// Animações por arma (tools/dow/bake_ua.py a partir do space_marine_tactical.whm do UA; no UA, space_marine_tactical.whe): a multi-melta é arma PESADA ('hvy'): tiro do canhão de
// plasma (idle_firing_plasma_cannon) e, parado/correndo, a postura de arma pesada (heavy_idle/heavy_run: inferido da classe 'hvy', o mapeamento não é legível no .whe);
// a meltagun é arma de assalto ('aslt'): tiro do lança-chamas (idle_firing_flamer), parado/correndo como o bolter. Bolter: fire / idle_1 / run_3.
// pad: quanto do ajuste de ombreiras do bolter (PAD_*, calibrado para o braço cruzando o peito) vale com a arma: as poses do DoW de lança-chamas/arma pesada já carregam a ombreira
// certa na própria animação (0 = segue a animação; 1 = ajuste do bolter).
// pistola bolter (tools/dow/bake_pistol.py a partir dos clipes de pistola do kit Chaos do UA: idle_fire_01_pistol / idle_tracking_01_pistol / move_01_pistol), serve aos dois lados.
// Uma mão só: a esquerda fica livre (e, no kit, segura a chainsword); na recarga ela vai ao pente, na base da empunhadura (PISTOL_MAG, referencial da arma como em reload.js; ajustável).
const PISTOL_MAG = [0.04, -0.13, -0.07];
const PISTOL_ANIM = { fire: 'pistol_fire', idle: 'pis_idle_1', run: 'pis_run_1', pad: 0 };   // a pistola de plasma usa os mesmos clipes (o DoW não tem clipes próprios dela)
const PISTOLS = ['boltpistol', 'plasmapistol'];
const WEAPON_ANIM = { boltpistol: PISTOL_ANIM, plasmapistol: PISTOL_ANIM, meltagun: { fire: 'flamer_fire', pad: 0 }, multimelta: { fire: 'heavy_fire', idle: 'heavy_idle', run: 'heavy_run', pad: 0 } };
// boca do cano (markers do DoW; a multi-melta tem dois canos: usa o ponto médio) no referencial da família
const MUZZLE_MARKERS = { stormbolter: ['marker_storm_bolter_muzzle_1', 'marker_storm_bolter_muzzle_2'], boltpistol: ['marker_marine_boltpistol_barrel'], plasmapistol: ['marker_plasma_pistol_barrel'], meltagun: ['marker_melta_gun_muzzle'], multimelta: ['marker_melta_barrel_1', 'marker_melta_barrel_2'] };

// Materiais estilo PS1 mantendo a textura pintada (filtro Nearest) e a cor.
function psxify(root, tint, painted = null) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    const old = o.material;
    let map = old.map || null;
    const own = String(old.name).startsWith('um_');   // tabardo/crista dos Ultramarines: textura própria, sem recolorir
    if (map && tint && !own) map = tintTexture(map, tint);
    if (map && !own && painted?.has(map)) map = painted.get(map);
    if (map) { map.magFilter = map.minFilter = THREE.NearestFilter; map.generateMipmaps = false; map.needsUpdate = true; }
    o.material = psxMaterial({ color: old.color.clone(), map });
    o.frustumCulled = false; // SkinnedMesh: bounding box do repouso não vale na pose animada
  });
}

// Clarão do cano: estrela amarelo-branca aditiva, pintada em canvas (visual PS1)
let boltTex = null;   // textura LIGHTNING_BEAM do DoW (public/fx/lightning_beam.png), dos relâmpagos da espada de energia
function getBoltTex() { return boltTex || (boltTex = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}fx/lightning_beam.png`)); }
let flashTex = null;
// Efeitos da power sword em coordenadas de MUNDO (o grupo-raiz ignora a matriz do marine): rastro do golpe e rajada de relâmpagos no acerto.
// Acerto = unit_melee_powersword_lightning_hit_combo: 3 sprays de beams LIGHTNING_BEAM (~100/s, por ~0,26 s, direções esféricas, 0,2 s cada,
// branco -> (95,110,175) -> preto) + anel de brilho (PLASMA_BIG_FLASH_2, 0,57 s, (220,225,255)).
function makeWorldFx(parent) {
  const wr = new THREE.Group(); wr.matrixAutoUpdate = false; wr.matrixWorldAutoUpdate = false; wr.renderOrder = 7; parent.add(wr);
  const geo = new THREE.PlaneGeometry(1, 0.5), arcs = [], emit = [], rings = [], _q = new THREE.Quaternion(), _X = new THREE.Vector3(1, 0, 0), _d = new THREE.Vector3();
  for (let i = 0; i < 56; i++) {
    const mat = new THREE.MeshBasicMaterial({ map: getBoltTex(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, side: THREE.DoubleSide, fog: false });
    const g = new THREE.Group(), a = new THREE.Mesh(geo, mat), b = new THREE.Mesh(geo, mat); b.rotation.x = Math.PI / 2;
    a.frustumCulled = b.frustumCulled = false; g.add(a, b); g.visible = false; wr.add(g); arcs.push({ g, mat, age: 1, life: 1 });
  }
  for (let i = 0; i < 4; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: getFlashTex(), color: 0xdce1ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false }));
    sp.visible = false; sp.renderOrder = 8; wr.add(sp); rings.push({ sp, age: 1 });
  }
  // rastro: fita entre a base e a ponta da lâmina nos últimos ~0,3 s, aditiva, branco -> azul-acinzentado
  const N = 24, TRAIL_LIFE = 0.32, samples = [], pos = new Float32Array(N * 6), col = new Float32Array(N * 6), idx = [];
  for (let i = 0; i < N - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); tg.setAttribute('color', new THREE.BufferAttribute(col, 3)); tg.setIndex(idx); tg.setDrawRange(0, 0);
  const trail = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide, fog: false }));
  trail.frustumCulled = false; trail.renderOrder = 6; wr.add(trail);
  let wasOn = false;
  const arcColor = (a, k, peak) => {   // curva Colour do DoW
    const w = Math.max(0, 1 - k * 5), fade = Math.max(0, 1 - k) ** 1.4;
    a.mat.color.setRGB(0.37 + 0.63 * w, 0.43 + 0.57 * w, 0.69 + 0.31 * w); a.mat.opacity = fade * peak * (0.7 + 0.3 * Math.random());
  };
  return {
    burst(x, y, z) {
      emit.push({ p: new THREE.Vector3(x, y, z), t: 0, acc: 0 });
      const r = rings.find((q) => q.age >= 0.57); if (r) { r.age = 0; r.sp.position.set(x, y, z); r.sp.visible = true; }
    },
    step(dt, ends) {   // ends: [base, ponta] em mundo enquanto o golpe está ativo; null fora dele
      for (const e of emit) {
        e.t += dt; const rate = e.t < 0.084 ? 190 : Math.max(0, 190 * (1 - (e.t - 0.084) / 0.176)); e.acc += rate * dt;
        while (e.acc >= 1) {
          e.acc -= 1; const a = arcs.find((x) => x.age >= x.life); if (!a) break;
          a.g.position.copy(e.p); _d.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
          a.g.quaternion.copy(_q.setFromUnitVectors(_X, _d)); a.g.scale.setScalar(0.3 + Math.random() * 0.45); a.age = 0; a.life = 0.2 + Math.random() * 0.12; a.g.visible = true;
        }
      }
      for (let i = emit.length - 1; i >= 0; i--) if (emit[i].t > 0.3) emit.splice(i, 1);
      for (const a of arcs) { if (a.age >= a.life) { a.g.visible = false; continue; } a.age += dt; arcColor(a, Math.min(1, a.age / a.life), 0.95); }
      for (const r of rings) {
        if (r.age >= 0.57) { r.sp.visible = false; continue; }
        r.age += dt; const k = r.age / 0.57; r.sp.scale.setScalar(0.25 + 0.9 * Math.sqrt(k)); r.sp.material.opacity = 0.5 * Math.max(0, 1 - k) ** 1.5;
      }
      if (ends && !wasOn) samples.length = 0;   // golpe novo: não liga ao rastro do anterior
      wasOn = !!ends;
      if (ends) { samples.push({ a: ends[0].clone(), b: ends[1].clone(), age: 0 }); if (samples.length > N) samples.shift(); }
      for (const s of samples) s.age += dt;
      while (samples.length && samples[0].age > TRAIL_LIFE) samples.shift();
      if (samples.length < 2) { tg.setDrawRange(0, 0); return; }
      samples.forEach((s, i) => {
        const k = s.age / TRAIL_LIFE, f = Math.max(0, 1 - k) ** 1.5, w = Math.max(0, 1 - k * 2.5);
        const r = (0.37 + 0.63 * w) * f, g = (0.43 + 0.57 * w) * f, b = (0.69 + 0.31 * w) * f;
        pos.set([s.a.x, s.a.y, s.a.z, s.b.x, s.b.y, s.b.z], i * 6);
        col.set([r * 0.15, g * 0.15, b * 0.15, r, g, b], i * 6);   // a base quase some, a ponta brilha
      });
      tg.attributes.position.needsUpdate = tg.attributes.color.needsUpdate = true; tg.setDrawRange(0, (samples.length - 1) * 6);
    },
  };
}

function getFlashTex() {
  if (flashTex) return flashTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); g.translate(32, 32);
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, 30);
  rg.addColorStop(0, 'rgba(255,255,230,1)'); rg.addColorStop(0.25, 'rgba(255,200,90,0.9)'); rg.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = rg; g.beginPath(); g.arc(0, 0, 30, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(255,235,170,0.95)';
  for (let i = 0; i < 6; i++) { // raios
    g.save(); g.rotate((i * Math.PI) / 3 + 0.2); g.beginPath(); g.moveTo(0, -3); g.lineTo(31, 0); g.lineTo(0, 3); g.closePath(); g.fill(); g.restore();
  }
  flashTex = new THREE.CanvasTexture(c); flashTex.magFilter = flashTex.minFilter = THREE.NearestFilter; flashTex.generateMipmaps = false;
  return flashTex;
}

const _a = new THREE.Quaternion(), _b = new THREE.Quaternion(), _c = new THREE.Quaternion(), _pw = new THREE.Quaternion(), _v3b = new THREE.Vector3(), _o = new THREE.Quaternion();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _qt = new THREE.Quaternion();
const UP_LOCAL = new THREE.Vector3(0.085, -0.518, -0.851); // tools/dow/probe_gunframe.mjs
const _gx = new THREE.Vector3(), _gy = new THREE.Vector3(), _gz = new THREE.Vector3();
const _S = new THREE.Vector3(), _T = new THREE.Vector3(), _R0 = new THREE.Vector3(), _w1 = new THREE.Vector3(), _w2 = new THREE.Vector3();
const ELBOW_HINT = new THREE.Vector3(-0.45, -0.85, -0.2); // cotovelo esquerdo: para baixo e para fora (esquerda = -X no espaço do modelo)
const _mi = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();

// Ossos que NÃO vêm do clipe de disparo: raiz, quadril e pernas (ficam com idle/corrida)
const LOWER = /^(bip01|bip01_pelvis|bip01_[lr]_(thigh|calf|foot|toe0))$/;
// Torção das pernas (strafe/ré): fração do giro `legYaw` aplicada a cada osso, no espaço do modelo.
// Pelve e pernas giram inteiras; a coluna devolve o giro aos poucos; do peito para cima a mira não muda.
// 1 = no strafe as pernas giram para o lado do movimento e correm para a frente (A = esquerda, D = direita); 0 = ficam sempre retas
const LEG_TWIST = 1;
const TWIST = { bip01_pelvis: 1, bip01_spine: 0.6, bip01_spine1: 0.3 };
const TWIST_LEG = /^bip01_[lr]_(thigh|calf|foot|toe0)$/;
const PAD = /^space_marine_shoulder_pad/;
const _chest = new THREE.Quaternion(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const PAD_R_RAISE = 0.07, PAD_OUT = 0.09, PAD_UP = 0.07, PAD_BACK = 0.08, PAD_SCALE = 0.18; // m: quanto a ombreira sai do ombro na pose de tiro
const _yaw = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _ax = new THREE.Vector3(1, 0, 0);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// Mira por IK simples: o erro entre a direção do cano e a direção do crosshair vira uma rotação (no espaço do modelo)
// repartida pela coluna (30% / 60% / 100%); do peito para cima o corpo todo (braços, arma, cabeça) recebe a rotação inteira.
const AIM_YAW_MAX = 1.0;
const AIM_MAX = 1.5; // rad: limite da correção (~86°), para olhar bem para cima/baixo e a arma acompanhar
const _ID = new THREE.Quaternion(), _dq = new THREE.Quaternion(), _R = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
const _mz = new THREE.Vector3(), _hd = new THREE.Vector3(), _tg = new THREE.Vector3(), _cd = new THREE.Vector3(), _ds = new THREE.Vector3();
const smooth = (x) => x * x * (3 - 2 * x);

// Amostra o clipe em `phase` (0..1) e escreve o delta do osso em `out`.
function sampleBone(clip, bone, phase, out) {
  const arr = clip.bones[bone];
  if (!arr) return false;
  const n = clip.frames, f = Math.min(Math.max(phase, 0), 1) * (n - 1);
  const i = Math.min(Math.floor(f), n - 2), u = f - i;
  out.copy(arr[i]).slerp(arr[i + 1], u);
  return true;
}
// Espelho esquerda<->direita de um clipe (kit espada + pistola nos marines do Caos: pistola na mão ESQUERDA, chainsword na direita).
// Os deltas são rotações no espaço do modelo, cujo eixo lateral é X: refletir pelo plano X=0 troca (x,y,z,w) por (x,-y,-z,w) e os ossos L<->R trocam de lugar.
const mirName = (n) => n.replace(/(^|_)([lr])(_|$)/g, (m, a, l, b) => a + (l === 'l' ? 'r' : 'l') + b);
const _mirrored = new Map();
function mirrorClip(name) {
  if (_mirrored.has(name)) return _mirrored.get(name);
  const c = clips[name]; if (!c) return null;
  const bones = {};
  for (const [n, arr] of Object.entries(c.bones)) bones[mirName(n)] = arr.map((q) => new THREE.Quaternion(q.x, -q.y, -q.z, q.w));
  const m = { ...c, bones, root: c.root.map((v) => new THREE.Vector3(-v.x, v.y, v.z)) };
  _mirrored.set(name, m); return m;
}
function sampleRoot(clip, phase, out) {
  const n = clip.frames, f = Math.min(Math.max(phase, 0), 1) * (n - 1);
  const i = Math.min(Math.floor(f), n - 2);
  out.copy(clip.root[i]).lerp(clip.root[i + 1], f - i);
}

// Esferas de colisão que seguem o esqueleto: centro = osso a (ou ponto t entre os ossos a e b), + up em Y; r = raio; head = tiro na cabeça.
// A cabeça vem primeiro (vence empates). Cobre cabeça, tronco, pelve, braços e pernas.
const _side = (s) => [
  { a: `bip01_${s}_thigh`, b: `bip01_${s}_calf`, t: 0.5, r: 0.2 }, { a: `bip01_${s}_calf`, b: `bip01_${s}_foot`, t: 0.5, r: 0.17 },
  { a: `bip01_${s}_foot`, r: 0.17 },
  { a: `bip01_${s}_upperarm`, b: `bip01_${s}_forearm`, t: 0.5, r: 0.14 }, { a: `bip01_${s}_forearm`, b: `bip01_${s}_hand`, t: 0.5, r: 0.13 },
];
export const HIT_DEFS = [
  { a: 'bip01_head', r: 0.22, head: true, up: 0.1 },
  { a: 'bip01_spine2', r: 0.4 }, { a: 'bip01_spine1', r: 0.38 }, { a: 'bip01_pelvis', r: 0.34 },
  ..._side('l'), ..._side('r'),
].map((d) => ({ b: null, t: 0, up: 0, head: false, ...d }));

// Cria um marine animado. Pés em y = 0, olhando para +Z.
// loadout (opcional, só marines leais): customização de peças/cores/brasão, ver src/custom.js. Mude depois com marine.setLoadout(lo).
// paint (opcional): esquema do Army Painter ({Primary,Secondary,Trim,Weapons,Eyes}), ver src/painter.js; null = visual original.
export function createMarine(key, tint = null, loadout = null, weapon = 'bolter', paint = null) {
  const root = new THREE.Group();
  const model = cloneSkinned(cache[key].scene);
  const chapter = paint ? chapterOfModel(key) : null, base = chapter ? defaultScheme(chapter) : null;
  psxify(model, tint, base ? buildPainted(model, paint, base, key) : null);
  // if (loadout) applyLoadout(model, loadout);   // customizador desativado
  root.add(model);
  model.updateMatrixWorld(true);
  model.getWorldQuaternion(_mi).invert();

  // Ossos animados em ordem pai -> filho, com a rotação de repouso no espaço do modelo.
  const rig = [];
  const info = new Map(); // bone -> entrada de rig
  model.traverse((o) => {
    if (!o.isBone || !clips.run_1.bones[o.name]) return;
    const e = {
      name: o.name, bone: o, restW: o.getWorldQuaternion(new THREE.Quaternion()).premultiply(_mi), W: new THREE.Quaternion(),
      parent: null, parentRestW: null, restPos: o.position.clone(), lower: LOWER.test(o.name), A: new THREE.Quaternion(),
    };
    let p = o.parent;
    while (p && !info.has(p) && !p.isBone) p = p.parent;
    if (p && info.has(p)) e.parent = info.get(p);
    else if (p) e.parentRestW = p.getWorldQuaternion(new THREE.Quaternion()).premultiply(_mi);
    if (PAD.test(o.name)) e.side = Math.sign(model.worldToLocal(o.getWorldPosition(new THREE.Vector3())).x) || 1;
    info.set(o, e); rig.push(e);
  });
  const hips = rig.find((e) => e.name === 'bip01');
  const hitDefs = HIT_DEFS.map((d) => ({ ...d, A: model.getObjectByName(d.a) || null, B: d.b ? model.getObjectByName(d.b) || null : null }));
  const _ha = new THREE.Vector3();
  // --- Capa (Chaos Lord): PANO simulado. A malha 'lord_cloak' (tools/dow/hero2glb.py) vira partículas (Verlet) no espaço do MUNDO, ligadas
  // por molas (aresta = estrutura, vértices opostos de triângulos vizinhos = dobra). A gola fica presa ao peito (spine2); o resto cai com a
  // gravidade, atrasa quando o marine anda/gira e é empurrado para fora das pernas, braços e tronco (cápsulas que seguem os ossos).
  const spine2E = rig.find((e) => e.name === 'bip01_spine2');
  let cloth = null;
  model.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && (o.name === 'lord_cloak' || o.name === 'UM_TabardCloth')) cloth = o; });
  // Tabardo dos Ultramarines ('UM_TabardCloth', tools/dow/add_um_tabard.py): o MESMO pano, mas na FRENTE: preso à pélvis (linha de cima), com o alvo de repouso
  // dado pela pele pélvis/coxas (extras bones/w), sem colisores (o alvo já acompanha as pernas) e sem o plano das costas. Só balança, atrasa e se dobra.
  const CL = { on: false, ready: false, tab: cloth?.name === 'UM_TabardCloth' };
  if (cloth && spine2E) {
    cloth.geometry = cloth.geometry.clone();   // a geometria do .glb é compartilhada entre os clones
    cloth.frustumCulled = false;
    cloth.material.side = THREE.DoubleSide;
    const { weld, pin } = cloth.userData, pa = cloth.geometry.attributes.position, ix = cloth.geometry.index.array;
    const np = Math.max(...weld) + 1;
    const rest = new Array(np).fill(null);
    for (let v = 0; v < weld.length; v++) if (!rest[weld[v]]) rest[weld[v]] = new THREE.Vector3().fromBufferAttribute(pa, v);
    const tris = [], edge = new Map();
    for (let t = 0; t < ix.length; t += 3) {
      const T = [weld[ix[t]], weld[ix[t + 1]], weld[ix[t + 2]]]; tris.push(T);
      for (let k = 0; k < 3; k++) {
        const a = T[k], b = T[(k + 1) % 3], c = T[(k + 2) % 3], key = Math.min(a, b) * np + Math.max(a, b);
        if (!edge.has(key)) edge.set(key, { a, b, opp: [] });
        edge.get(key).opp.push(c);
      }
    }
    const cons = [], bends = [];
    for (const e of edge.values()) {
      cons.push({ a: e.a, b: e.b, l: rest[e.a].distanceTo(rest[e.b]) });
      if (e.opp.length === 2 && e.opp[0] !== e.opp[1]) bends.push({ a: e.opp[0], b: e.opp[1], l: rest[e.opp[0]].distanceTo(rest[e.opp[1]]) });
    }
    const B = (n) => model.getObjectByName(n);
    model.updateMatrixWorld(true);
    const pinned = new Uint8Array(np); for (const i of pin) pinned[i] = 1;
    CL.pinBone = CL.tab ? (B('bip01_pelvis') || spine2E.bone) : spine2E.bone;
    const pinLocal = pin.map((i) => CL.pinBone.worldToLocal(rest[i].clone().applyMatrix4(model.matrixWorld)));
    // tabardo: alvo = pendurado na vertical da sua presa (offset de repouso no mundo), girado só pela direção da linha de cima (guinada) -> sempre cai para baixo
    const restW = CL.tab ? rest.map((r) => r.clone().applyMatrix4(model.matrixWorld)) : null;
    const hang = CL.tab ? restW.map((r, i) => r.clone().sub(restW[pin[cloth.userData.anchor[i]]])) : null;
    const anchorK = CL.tab ? cloth.userData.anchor.map((a) => a) : null;
    if (CL.tab) CL.e0 = restW[pin[pin.length - 1]].clone().sub(restW[pin[0]]).setY(0).normalize();
    // forma de repouso: cada partícula tem um ALVO (a capa na pose de repouso presa ao corpo: parte de cima no peito, de baixo no quadril) que a puxa de volta
    const pelvisB = B('bip01_pelvis') || spine2E.bone;
    const locHi = rest.map((r) => spine2E.bone.worldToLocal(r.clone().applyMatrix4(model.matrixWorld)));
    const locLo = rest.map((r) => pelvisB.worldToLocal(r.clone().applyMatrix4(model.matrixWorld)));
    const upW = rest.map((r) => { const t = Math.max(0, Math.min(1, (r.y - 0.5) / 1.1)); return t * t * (3 - 2 * t); });
    // colisores: cápsulas entre dois ossos (raio em m). Pernas, braços e tronco; a capa fica atrás.
    const CAPS = [
      ['bip01_pelvis', 'bip01_spine2', 0.27], ['bip01_spine2', 'bip01_neck', 0.28], ['bip01_neck', 'bip01_head', 0.2],
      ['bip01_l_clavicle', 'bip01_l_upperarm', 0.17], ['bip01_r_clavicle', 'bip01_r_upperarm', 0.17],
      ['bip01_l_thigh', 'bip01_l_calf', 0.21], ['bip01_l_calf', 'bip01_l_foot', 0.18], ['bip01_l_foot', 'bip01_l_toe0', 0.15],
      ['bip01_r_thigh', 'bip01_r_calf', 0.21], ['bip01_r_calf', 'bip01_r_foot', 0.18], ['bip01_r_foot', 'bip01_r_toe0', 0.15],
      // calcanhar e panturrilha: a bota sai ~0,3 m atrás do osso do pé; cápsulas deslocadas para trás (4º valor, m)
      ['bip01_l_calf', 'bip01_l_foot', 0.19, 0.13], ['bip01_l_foot', 'bip01_l_toe0', 0.17, 0.14],
      ['bip01_r_calf', 'bip01_r_foot', 0.19, 0.13], ['bip01_r_foot', 'bip01_r_toe0', 0.17, 0.14],
      ['bip01_l_upperarm', 'bip01_l_forearm', 0.13], ['bip01_l_forearm', 'bip01_l_hand', 0.11],
      ['bip01_r_upperarm', 'bip01_r_forearm', 0.13], ['bip01_r_forearm', 'bip01_r_hand', 0.11],
    ].map(([a, b, r, ob = 0]) => ({ A: B(a), B: B(b), r: r + 0.03, ob, a: new THREE.Vector3(), b: new THREE.Vector3() })).filter((c) => c.A && c.B && !CL.tab);
    // plano das costas ACOMPANHA O PEITO (só a guinada): a frente do tronco = perpendicular à linha das clavículas. Antes o plano era fixo na orientação da raiz;
    // no corpo a corpo o tronco gira (golpes, postura de espada) e os ombros passavam para a frente do plano -> a capa era empurrada para trás só de um lado (torta).
    const clL = B('bip01_l_clavicle'), clR = B('bip01_r_clavicle');
    const fwd0 = new THREE.Vector3(0, 0, 1).transformDirection(model.matrixWorld), org0 = new THREE.Vector3().setFromMatrixPosition(model.matrixWorld);
    const lat0 = new THREE.Vector3().setFromMatrixPosition(clR ? clR.matrixWorld : model.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(clL ? clL.matrixWorld : model.matrixWorld)); lat0.y = 0;
    const chestSign = lat0.lengthSq() > 1e-6 ? (Math.sign(new THREE.Vector3(lat0.z, 0, -lat0.x).dot(fwd0)) || 1) : 0;
    const spRel = new THREE.Vector3().setFromMatrixPosition(spine2E.bone.matrixWorld).sub(org0).dot(fwd0);   // distância do spine2 ao plano de referência no repouso
    Object.assign(CL, {
      clL, clR, chestSign, spRel, sp: new THREE.Vector3(), cf: new THREE.Vector3(), cl: new THREE.Vector3(),
      on: true, np, rest, tris, cons, bends, weld, pin, pinned, pinLocal, hang, anchorK, caps: CAPS, locHi, locLo, upW, pelvisB, T: rest.map(() => new THREE.Vector3()),
      P: rest.map(() => new THREE.Vector3()), Q: rest.map(() => new THREE.Vector3()), L: rest.map(() => new THREE.Vector3()), N: rest.map(() => new THREE.Vector3()),
      pw: pin.map(() => new THREE.Vector3()), q: new THREE.Quaternion(), inv: new THREE.Matrix4(), org: new THREE.Vector3(),
    });
  }
  const _kd = new THREE.Vector3(), _ke = new THREE.Vector3(), _kf = new THREE.Vector3(), _kfw = new THREE.Vector3();
  const CLOTH_G = 11, CLOTH_DAMP = 0.985, CLOTH_ITER = 7, CLOTH_BEND = 0.3, CLOTH_VMAX = 0.1, CLOTH_BACK = -0.12, CLOTH_HEM = 0.1, CLOTH_SHAPE = 0.06, CLOTH_MAXDEV = 0.3;   // CLOTH_SHAPE: força de volta ao formato (por passo); MAXDEV: distância máxima ao alvo (m)   // gravidade (m/s²), amortecimento por passo de 1/60 s, iterações, rigidez da dobra
  // dead = marine caído: o corpo deita pela animação de morte, mas o plano das costas (fixo na orientação da raiz) e as cápsulas (o tronco deitado no chão
  // empurra a capa para os lados) brigavam com as partículas presas ao corpo -> capa torta e esticada. Morto: sem plano, sem cápsulas, alvo mais firme e curto.
  function cloakStep(dt, groundY, dead = false) {
    if (!CL.on || dt <= 0) return;
    dt = Math.min(dt, 1 / 20);
    root.updateMatrixWorld(true);
    const { P, Q, np, cons, bends, pinned, pin } = CL, capsNow = dead ? [] : CL.caps;
    for (let k = 0; k < pin.length; k++) CL.pw[k].copy(CL.pinLocal[k]).applyMatrix4(CL.pinBone.matrixWorld);
    const fwd = _kfw.set(0, 0, 1).transformDirection(model.matrixWorld);   // frente do modelo no mundo
    if (CL.tab) {   // alvo = pendurado na vertical de cada presa; só gira (guinada) com a linha de cima
      _kd.copy(CL.pw[pin.length - 1]).sub(CL.pw[0]).setY(0).normalize();
      CL.q.setFromUnitVectors(CL.e0, _kd);
      for (let i = 0; i < np; i++) CL.T[i].copy(CL.hang[i]).applyQuaternion(CL.q).add(CL.pw[CL.anchorK[i]]);
    } else if (dead && CL.tab) for (let i = 0; i < np; i++) CL.T[i].copy(CL.locLo[i]).applyMatrix4(CL.pelvisB.matrixWorld);   // tabardo caído: preso à pélvis, deita com o corpo
    else for (let i = 0; i < np; i++) CL.T[i].copy(CL.locLo[i]).applyMatrix4(CL.pelvisB.matrixWorld).lerp(_kd.copy(CL.locHi[i]).applyMatrix4(spine2E.bone.matrixWorld), CL.upW[i]).addScaledVector(fwd, -CLOTH_HEM * (1 - CL.upW[i]));   // a barra fica um pouco mais atrás, longe das botas
    if (!dead) for (const c of CL.caps) { c.A.getWorldPosition(c.a); c.B.getWorldPosition(c.b); if (c.ob) { c.a.addScaledVector(fwd, -c.ob); c.b.addScaledVector(fwd, -c.ob); } }
    CL.org.setFromMatrixPosition(model.matrixWorld);
    // frente do peito (guinada) e ponto do spine2; sem clavículas (ou ombros alinhados com a vertical) volta ao plano da raiz
    const chestF = CL.cf.copy(fwd); let backOff = CLOTH_BACK;
    if (CL.chestSign && CL.clL && CL.clR) {
      // em espaço LOCAL do modelo: o model.scale.x = -1 (espelho do DoW) é aplicado depois de ler o repouso e trocaria os lados das clavículas no mundo (peito virado para trás)
      model.worldToLocal(CL.clR.getWorldPosition(CL.cl)); model.worldToLocal(CL.clL.getWorldPosition(CL.sp)); CL.cl.sub(CL.sp); CL.cl.y = 0;
      if (CL.cl.lengthSq() > 1e-6) { chestF.set(CL.cl.z, 0, -CL.cl.x).multiplyScalar(CL.chestSign).normalize().transformDirection(model.matrixWorld); spine2E.bone.getWorldPosition(CL.org); backOff = CLOTH_BACK - CL.spRel; }
    }
    if (!CL.ready || CL.pw[0].distanceToSquared(P[pin[0]]) > 4) {   // primeira vez ou teleporte
      for (let i = 0; i < np; i++) P[i].copy(CL.T[i]);
      for (let i = 0; i < np; i++) Q[i].copy(P[i]);
      CL.ready = true;
    }
    const steps = Math.max(1, Math.round(dt * 60)), h = dt / steps;
    for (let st = 0; st < steps; st++) {
      for (let i = 0; i < np; i++) {
        if (pinned[i]) continue;
        _kd.copy(P[i]).sub(Q[i]).multiplyScalar(CLOTH_DAMP);
        if (_kd.lengthSq() > CLOTH_VMAX * CLOTH_VMAX) _kd.setLength(CLOTH_VMAX);   // sem teletransporte através dos colisores (pulo/queda)
        Q[i].copy(P[i]);
        P[i].add(_kd); P[i].y -= CLOTH_G * h * h;
        P[i].addScaledVector(_ke.copy(CL.T[i]).sub(P[i]), CL.tab ? 0.16 : dead ? 0.15 : CLOTH_SHAPE);                                  // volta suave ao formato da capa
        _ke.copy(P[i]).sub(CL.T[i]);
        const mdev = CL.tab ? 0.07 : dead ? 0.2 : CLOTH_MAXDEV;
        if (_ke.lengthSq() > mdev * mdev) P[i].copy(CL.T[i]).addScaledVector(_ke.setLength(mdev), 1);   // nunca longe do alvo
      }
      for (let k = 0; k < pin.length; k++) { P[pin[k]].copy(CL.pw[k]); Q[pin[k]].copy(CL.pw[k]); }
      for (let it = 0; it < CLOTH_ITER; it++) {
        for (const c of cons) solve(P, c, pinned, 1);
        for (const c of bends) solve(P, c, pinned, CL.tab ? 0.8 : CLOTH_BEND);
        for (let i = 0; i < np; i++) {   // colisão: sai de dentro das cápsulas e do chão
          if (pinned[i]) continue;
          const p = P[i];
          for (const c of capsNow) {
            _ke.copy(c.b).sub(c.a);
            const t = Math.max(0, Math.min(1, _kf.copy(p).sub(c.a).dot(_ke) / (_ke.lengthSq() || 1)));
            _kf.copy(c.a).addScaledVector(_ke, t);          // ponto mais próximo no eixo
            _kd.copy(p).sub(_kf);
            const d = _kd.length();
            if (d < c.r) p.copy(_kf).addScaledVector(d > 1e-5 ? _kd.multiplyScalar(1 / d) : _kd.set(0, 0, -1), c.r);
          }
          const d = _kf.copy(p).sub(CL.org).dot(chestF);
          if (!CL.tab && !dead && d > backOff) p.addScaledVector(chestF, backOff - d);        // a capa nunca passa para a frente do plano das costas (pulo: não enrola na cabeça)
          if (p.y < groundY + 0.02) p.y = groundY + 0.02;
        }
      }
    }
    // para o espaço do modelo, normais por partícula (sem emenda nas costuras de UV) e escreve na geometria
    CL.inv.copy(model.matrixWorld).invert();
    for (let i = 0; i < np; i++) { CL.L[i].copy(P[i]).applyMatrix4(CL.inv); CL.N[i].set(0, 0, 0); }
    for (const [a, b, c] of CL.tris) {
      _kd.copy(CL.L[b]).sub(CL.L[a]); _ke.copy(CL.L[c]).sub(CL.L[a]); _kd.cross(_ke);
      CL.N[a].add(_kd); CL.N[b].add(_kd); CL.N[c].add(_kd);
    }
    const pa = cloth.geometry.attributes.position, na = cloth.geometry.attributes.normal;
    for (let v = 0; v < CL.weld.length; v++) {
      const i = CL.weld[v], l = CL.L[i], n = CL.N[i].normalize();
      pa.setXYZ(v, l.x, l.y, l.z); na.setXYZ(v, n.x, n.y, n.z);
    }
    pa.needsUpdate = na.needsUpdate = true;
  }
  function solve(P, c, pinned, k) {   // mola de distância (partículas presas não se movem)
    const A = P[c.a], Bp = P[c.b], wa = pinned[c.a] ? 0 : 1, wb = pinned[c.b] ? 0 : 1, w = wa + wb;
    if (!w) return;
    _kd.copy(Bp).sub(A);
    const d = _kd.length() || 1e-6, f = ((d - c.l) / d) * k / w;
    A.addScaledVector(_kd, f * wa); Bp.addScaledVector(_kd, -f * wb);
  }

  // --- recarga: grupos de ossos e medidas do braço esquerdo (no repouso, espaço do modelo sem espelho) ---
  const under = (e, anc) => { for (let q = e; q; q = q.parent) if (q === anc) return true; return false; };
  const byName = (n) => rig.find((e) => e.name === n);
  const armU = byName('bip01_l_upperarm'), armF = byName('bip01_l_forearm'), armH = byName('bip01_l_hand'), handR = byName('bip01_r_hand');
  const armL = [], foreL = [], handRG = [];
  if (armU && armF && armH && handR) for (const e of rig) {
    if (PAD.test(e.name)) continue;
    if (under(e, armU)) armL.push(e);
    if (under(e, armF)) foreL.push(e);
    if (under(e, handR)) handRG.push(e);
  }
  const wp = (b) => model.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
  const rl = { r1: new THREE.Vector3(), r2: new THREE.Vector3(), L1: 1, L2: 1, ok: armL.length > 0 };
  if (rl.ok) {
    const ps = wp(armU.bone), pe = wp(armF.bone), ph = wp(armH.bone);
    rl.r1.copy(pe).sub(ps); rl.r2.copy(ph).sub(pe); rl.L1 = rl.r1.length(); rl.L2 = rl.r2.length();
  }
  // braço da pistola: na recarga do kit ele desce até a coxa do mesmo lado por IK (o outro fica livre, com a espada). Leais: direito; Caos (espelhado): esquerdo.
  const mkPisArm = (sd) => {
    const u = byName(`bip01_${sd}_upperarm`), f = byName(`bip01_${sd}_forearm`), h = byName(`bip01_${sd}_hand`), thigh = byName(`bip01_${sd}_thigh`), calf = byName(`bip01_${sd}_calf`);
    const sgn = sd === 'r' ? 1 : -1, A = { u, f, arm: [], fore: [], pad: byName(`space_marine_shoulder_pad_${sd}`), hint: new THREE.Vector3(0.25 * sgn, -0.6, -0.75), r1: new THREE.Vector3(), r2: new THREE.Vector3(), L1: 1, L2: 1, T0: new THREE.Vector3(), ok: false };
    if (!(u && f && h && thigh)) return A;
    for (const e of rig) { if (PAD.test(e.name)) continue; if (under(e, u)) A.arm.push(e); if (under(e, f)) A.fore.push(e); }
    A.ok = A.arm.length > 0;
    const ps = wp(u.bone), pe = wp(f.bone), ph = wp(h.bone);
    A.r1.copy(pe).sub(ps); A.r2.copy(ph).sub(pe); A.L1 = A.r1.length(); A.L2 = A.r2.length();
    const hip = wp(thigh.bone), knee = calf ? wp(calf.bone) : hip.clone().add(new THREE.Vector3(0, -0.45, 0));   // o osso da coxa nasce no QUADRIL: o alvo é o meio da coxa, pela lateral externa
    A.T0.copy(hip).lerp(knee, 0.5).sub(ps).add(new THREE.Vector3(0.2 * sgn, 0, 0.02));
    return A;
  };
  const pisArmR = mkPisArm('r'), pisArmL = mkPisArm('l');
  const feet = ['bip01_l_foot', 'bip01_r_foot'].map((n) => ({ bone: model.getObjectByName(n), lo: 9, hi: -9, down: false })).filter((f) => f.bone);
  const _fp = new THREE.Vector3();
  // Ponta do cano = extremo do bolter mais longe da mão direita; o clarão é filho do osso da mão.
  let flash = null;
  const handBoneR = model.getObjectByName('bip01_r_hand');
  let chargeGlow = 0, glowWas = false;   // carga da pistola de plasma (0..1): bola de energia no cano
  let handBone = handBoneR;   // mão que segura a arma de fogo em uso (a esquerda só com a pistola espelhada do Caos)
  let gunMesh = null;
  model.traverse((o) => { if (o.isSkinnedMesh && /bolter/i.test(o.name)) gunMesh = o; });
  if (handBone && gunMesh) {
    const pts = [], v = new THREE.Vector3(), cen = new THREE.Vector3();
    for (let i = 0; i < gunMesh.geometry.attributes.position.count; i++) { gunMesh.getVertexPosition(i, v); pts.push(v.clone().applyMatrix4(gunMesh.matrixWorld)); cen.add(pts[pts.length - 1]); }
    cen.divideScalar(pts.length);
    let a = pts[0]; for (const p of pts) if (p.distanceTo(cen) > a.distanceTo(cen)) a = p;
    let b = pts[0]; for (const p of pts) if (p.distanceTo(a) > b.distanceTo(a)) b = p;
    const hp = handBone.getWorldPosition(new THREE.Vector3());
    const muzzle = a.distanceTo(hp) > b.distanceTo(hp) ? a : b;
    flash = new THREE.Group();
    flash.position.copy(handBone.worldToLocal(muzzle.clone()));
    const mat = new THREE.SpriteMaterial({ map: getFlashTex(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    const big = new THREE.Sprite(mat), small = new THREE.Sprite(mat);
    big.scale.setScalar(0.9); small.scale.setScalar(0.45); small.position.set(0, 0, 0);
    flash.add(big, small); flash.visible = false; flash.userData = { big, small };
    handBone.add(flash);
  }

  // --- Espada (chainsword | power sword): malha rígida presa à mão; weapon 'chainsword' esconde o bolter e usa as poses de corpo a corpo ---
  // O DoW segura a espada na mão esquerda; aqui ela vai na DIREITA e os clipes de melee são espelhados (bake_melee.py / bake_psword.py, MIRROR).
  // A pose de repouso da espada (SWORD_REST, espaço do modelo) é a mesma em todos os rigs: os braços têm a mesma geometria, mas os EIXOS dos ossos da
  // mão diferem entre o rig leal e o do Caos, então não dá para montar "mão + offset": reflete-se a pose de repouso no plano YZ e escreve-se no referencial da mão direita.
  const rHand = model.getObjectByName('bip01_r_hand');
  // Kit espada + pistola: na postura de tiro a espada fica na mão ESQUERDA (onde o DoW a segura: SWORD_REST sem espelho); ao sacá-la (2 / V) ela passa para a direita e a pistola some.
  const lHand = model.getObjectByName('bip01_l_hand');
  let sword = null, swordL = null, handRestL = null, meleeId = 'chainsword';
  model.updateMatrixWorld(true);
  if (lHand) handRestL = model.matrixWorld.clone().invert().multiply(lHand.matrixWorld);   // repouso da mão esquerda (espaço do modelo, antes do espelho)
  // repouso medido UMA vez, antes da animação (a espada pode ser trocada depois, com o corpo já em pose)
  // heróis do DoW (tools/dow/hero2glb.py): o repouso da mão difere do Chaos Marine, e SWORD_REST foi medida nele -> usa a mão de referência gravada no .glb
  const handRef = cache[key].scene.userData.handRef;
  const relR = rHand ? (handRef ? new THREE.Matrix4().fromArray(handRef) : model.matrixWorld.clone().invert().multiply(rHand.matrixWorld)) : null;
  // Campo de energia da espada de energia: caixa aditiva azul em volta da lâmina (miolo claro + halo), que pulsa, e faíscas que saltam ao longo do fio.
  // A lâmina é a parte mais longe da mão (a origem do referencial da espada) nos 68% finais do maior eixo da malha.
  let energy = [], worldFx = null;
  const _ev = new THREE.Vector3();
  function addEnergy(root) {
    root.updateMatrixWorld(true);
    const pts = [], inv = root.matrixWorld.clone().invert();   // pontos no referencial da própria espada (a raiz está presa à mão, com espelho)
    root.traverse((o) => { if (o.isMesh) { const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv)); } });
    if (!pts.length) return null;
    const box = new THREE.Box3().setFromPoints(pts), size = box.getSize(new THREE.Vector3());
    const ax = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z', others = ['x', 'y', 'z'].filter((a) => a !== ax);
    const sign = Math.abs(box.max[ax]) > Math.abs(box.min[ax]) ? 1 : -1, L = size[ax], tip = sign > 0 ? box.max[ax] : box.min[ax], start = tip - sign * L * 0.68;
    const lo = Math.min(start, tip), hi = Math.max(start, tip), ext = { x: [1e9, -1e9], y: [1e9, -1e9], z: [1e9, -1e9] };
    for (const p of pts) if (p[ax] >= lo && p[ax] <= hi) for (const a of others) { ext[a][0] = Math.min(ext[a][0], p[a]); ext[a][1] = Math.max(ext[a][1], p[a]); }
    const len = hi - lo, ctr = new THREE.Vector3(); ctr[ax] = (lo + hi) / 2; for (const a of others) ctr[a] = (ext[a][0] + ext[a][1]) / 2;
    // Relâmpagos do DoW (unit_melee_powersword_lightning_combo): zaps curtos de ~0,3 m com a textura LIGHTNING_BEAM, aditivos, que nascem em pontos da lâmina,
    // duram ~0,5 s e passam de branco a azul-acinzentado (95,110,175) até apagar. Cada zap = dois planos em cruz, para aparecer de qualquer ângulo.
    const arcs = [], arcGeo = new THREE.PlaneGeometry(1, 0.5), _q = new THREE.Quaternion(), _d = new THREE.Vector3(), _X = new THREE.Vector3(1, 0, 0);
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: getBoltTex(), color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, side: THREE.DoubleSide, fog: false });
      const g = new THREE.Group(), a = new THREE.Mesh(arcGeo, mat), b = new THREE.Mesh(arcGeo, mat); b.rotation.x = Math.PI / 2;
      a.frustumCulled = b.frustumCulled = false; g.add(a, b); g.visible = false; g.renderOrder = 7; root.add(g);
      arcs.push({ g, mat, age: 1, life: 1 });
    }
    let nextArc = 0;
    const spawnArc = (a) => {
      _ev.copy(ctr); _ev[ax] = lo + Math.random() * len; for (const o of others) _ev[o] = ext[o][0] + Math.random() * (ext[o][1] - ext[o][0]);
      a.g.position.copy(_ev);
      _d.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5); _d[ax] += (Math.random() - 0.5) * 1.4; _d.normalize();   // direção do zap: aleatória, puxada para o eixo da lâmina
      a.g.quaternion.copy(_q.setFromUnitVectors(_X, _d)); a.g.scale.setScalar(0.18 + Math.random() * 0.2);
      a.age = 0; a.life = 0.25 + Math.random() * 0.3; a.g.visible = true;
    };
    const _A = new THREE.Vector3(), _B = new THREE.Vector3();
    return {
      ends() {   // base e ponta da lâmina em coordenadas de mundo (null se a espada está escondida)
        for (let o = root; o; o = o.parent) if (o.visible === false) return null;
        _A.copy(ctr); _A[ax] = start + sign * len * 0.12; _B.copy(ctr); _B[ax] = tip;
        return [root.localToWorld(_A), root.localToWorld(_B)];
      },
      tick(t, boost = 0) {
        if (t >= nextArc) { nextArc = t + (boost ? 0.025 : 0.07) + Math.random() * 0.05; const a = arcs.find((x) => x.age >= x.life); if (a) spawnArc(a); }
        for (const a of arcs) {   // cor e brilho pela idade, como a curva Colour do DoW: branco -> (95,110,175) -> preto
          if (a.age >= a.life) { a.g.visible = false; continue; }
          a.age += 1 / 60; const k = a.age / a.life;
          const w = Math.max(0, 1 - k * 5), fade = Math.max(0, 1 - k) ** 1.5;   // 0..20% da vida: sai do branco para o azul
          a.mat.color.setRGB(0.37 + 0.63 * w, 0.43 + 0.57 * w, 0.69 + 0.31 * w); a.mat.opacity = fade * (0.6 + 0.4 * Math.random());
        }
      },
    };
  }
  // ponto aleatório em coordenadas de MUNDO ao longo da lâmina/dentes da espada visível (fumaça da chainsword); null se escondida
  const bladeCache = new WeakMap(), _tp = new THREE.Vector3();
  function teethPoint(out) {
    for (const r of [sword, swordL]) {
      if (!r) continue;
      let vis = true; for (let o = r; o; o = o.parent) if (o.visible === false) { vis = false; break; }
      if (!vis) continue;
      let b = bladeCache.get(r);
      if (!b) {
        r.updateMatrixWorld(true); const inv = r.matrixWorld.clone().invert(), box = new THREE.Box3();
        r.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld.clone().premultiply(inv))); } });
        const size = box.getSize(new THREE.Vector3()), ax = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z';
        const sign = Math.abs(box.max[ax]) > Math.abs(box.min[ax]) ? 1 : -1, tip = sign > 0 ? box.max[ax] : box.min[ax];
        b = { box, ax, from: tip - sign * size[ax] * 0.68, tip }; bladeCache.set(r, b);
      }
      _tp.set(0, 0, 0); for (const a of ['x', 'y', 'z']) _tp[a] = a === b.ax ? b.from + Math.random() * (b.tip - b.from) : b.box.min[a] + Math.random() * (b.box.max[a] - b.box.min[a]);
      return out.copy(_tp).applyMatrix4(r.matrixWorld);
    }
    return null;
  }
  function buildSword(id) {
    for (const o of [sword, swordL]) o?.parent?.remove(o);
    sword = swordL = null; meleeId = id; energy = [];
    sword = swordModels[id][key.startsWith('chaos_') ? 1 : 0].scene.clone(true);   // marines do Caos usam a espada própria
    sword.traverse((o) => {
      if (!o.isMesh) return;
      const map = o.material.map; if (map) { map.magFilter = map.minFilter = THREE.NearestFilter; map.generateMipmaps = false; map.needsUpdate = true; }
      o.material = psxMaterial({ color: o.material.color.clone(), map });
      o.frustumCulled = false;
    });
    if (rHand) {
      sword.matrixAutoUpdate = false;
      sword.matrix.copy(relR).invert().multiply(new THREE.Matrix4().makeScale(-1, 1, 1)).multiply(SWORD_REST);
      rHand.add(sword);
    }
    if (lHand) {
      swordL = sword.clone(true); swordL.matrixAutoUpdate = false;
      swordL.matrix.copy(handRestL).invert().multiply(SWORD_REST);
      swordL.visible = false; lHand.add(swordL);
    }
    if (id === 'powersword' && !worldFx) worldFx = makeWorldFx(root);
    if (id === 'powersword') for (const r of [sword, swordL]) { const e = r && addEnergy(r); if (e) energy.push(e); }
  }
  buildSword('chainsword');
  // --- Arma principal (loadout): 'bolter' = malha do próprio modelo; 'meltagun' | 'multimelta' = malha do DoW presa rigidamente à mão direita
  // (o bolter do .glb é pele 100% no osso 'bip01 r hand' no referencial de repouso: aqui a matriz é  repouso_da_mão^-1 * T,  T = ajuste do modelo em weapon_fit.json)
  const handRestInv = rHand ? model.matrixWorld.clone().invert().multiply(rHand.matrixWorld).invert() : null;   // medido em repouso, antes do espelho
  const flashHome = flash ? flash.position.clone() : null;                                                       // boca do bolter (espaço da mão)
  let primPose = null, shootW = 0;   // ajuste por animação (idle/run/aim/fire) da arma principal: { c: calib com .poses, M0, pts (bocas, ref. da família), axisFam }
  let primAxis = null;   // eixo do cano da arma principal no espaço da mão (storm bolter): a mira alinha ELE ao crosshair, não a direção mão->boca (que cai ~12° abaixo do cano)
  let twin = null, twinFlash = null;   // arma de dois canos (storm bolter): bocas A/B no espaço da mão + um clarão em cada; o tiro que causa dano sai da A, a B é só visual
  let primary = 'bolter', primaryMesh = null, primaryKey = null, backMesh = null, tank = null, hose = null, gripVec = null, barrelAxis = null, held = 'bolter', kit = false, swap = false, sideId = null, sideMesh = null, sideFlash = null, sideAxis = null, primFlash = null;   // barrelAxis: eixo do cano no espaço da mão (só a pistola; o bolter/melta usam mão->boca)
  model.traverse((o) => { if (o.isSkinnedMesh && /backpack/i.test(o.name)) backMesh = o; });   // mochila comum (só os modelos leais têm malha própria)
  const spineBone = model.getObjectByName('bip01_spine2');
  const spineRest = spineBone ? model.matrixWorld.clone().invert().multiply(spineBone.matrixWorld) : null;   // repouso do osso (espaço do modelo, antes do espelho)
  const spineRestInv = spineRest ? spineRest.clone().invert() : null;
  const _cp = new THREE.Vector3(), _cq = new THREE.Quaternion(), _cs = new THREE.Vector3(1, 1, 1), _ce = new THREE.Euler(), GRIP_W = { ik: 1, lean: 0, tilt: 0 };
  // Ajuste por animação: calib = { off, rot, grip, poses?: { idle|run|aim|fire: { off, rot, grip } } }. Campo que faltar numa pose cai no ajuste base (top-level).
  const poseOf = (c, p) => { const e = c?.poses?.[p]; return { off: e?.off ?? c?.off ?? [0, 0, 0], rot: e?.rot ?? c?.rot ?? [0, 0, 0], grip: e && e.grip !== undefined ? e.grip : (c?.grip ?? null) }; };
  const lerpA = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const mixCalib = (a, b, t) => ({ off: lerpA(a.off, b.off, t), rot: lerpA(a.rot, b.rot, t), grip: a.grip && b.grip ? lerpA(a.grip, b.grip, t) : (t > 0.5 ? b.grip : a.grip) });
  const _pm = new THREE.Vector3();
  const calibMatrix = (c) => new THREE.Matrix4().compose(_cp.set(...(c?.off || [0, 0, 0])), _cq.setFromEuler(_ce.set(...(c?.rot || [0, 0, 0]).map((d) => (d * Math.PI) / 180))), _cs);
  // paintWeapon: texturas do tanque da multi-melta (só o tanque nas costas; a arma e o cabo ficam como estão) recoloridas com o esquema do capítulo pelas máscaras do DoW (ou o esquema ativo do Army Painter). Chamar ANTES de psxPart
  // (precisa do nome do material = nome da textura). Só serve para texturas que têm máscara própria (multi_melta, space_marine_unit_tactical).
  const ALL_DIFF = Object.fromEntries(CHANNELS.map((k) => [k, [-1, -1, -1]]));   // base impossível: todos os canais contam como alterados
  // O Primary do tanque é a cor REAL da mochila do modelo (medida nos texels dela), não o RGB do esquema do DoW, que é mais vivo que a armadura desgastada.
  const paintWeapon = (g) => {
    const ch = chapterOfModel(key); if (!ch) return null;
    const sc = { ...(paint || defaultScheme(ch)) }, arm = paint ? null : sampleArmour(cache[key].scene, ch);
    if (arm) sc.Primary = sc.Secondary = arm;
    return buildPainted(g, sc, ALL_DIFF, key);
  };
  const psxPart = (g, painted = null) => g.traverse((o) => {
    if (!o.isMesh) return;
    let map = o.material.map; if (map && painted?.has(map)) map = painted.get(map); if (map) { map.magFilter = map.minFilter = THREE.NearestFilter; map.generateMipmaps = false; map.needsUpdate = true; }
    o.material = psxMaterial({ color: o.material.color.clone(), map }); o.frustumCulled = false;
  });
  function clearBack() {
    if (tank) { tank.parent?.remove(tank); tank = null; }
    if (hose) { hose.A.parent?.remove(hose.A); hose.B.parent?.remove(hose.B); if (hose.mesh) { root.remove(hose.mesh); hose.mesh.geometry.dispose(); } hose = null; }
    if (backMesh) backMesh.visible = true;
  }
  // Multi-melta: o tanque substitui a mochila (preso ao osso spine2) e um cabo flexível liga o tanque à arma. O esqueleto em repouso dos modelos comuns é idêntico ao do DoW,
  // então a malha vale como está; no Chaos Lord (esqueleto um pouco diferente) translada pela diferença de posição do spine2. M = matriz da arma na mão, T = encaixe do modelo.
  function attachTank(family, M, T) {
    const bp = weaponAssets.gltf.backpack_multimelta, info = weaponAssets.info.backpack_multimelta;
    if (!bp || !info || !spineBone || !spineRestInv) return;
    const d = new THREE.Vector3().setFromMatrixPosition(spineRest).sub(new THREE.Vector3(...info.spine2));
    const MB = spineRestInv.clone().multiply(new THREE.Matrix4().makeTranslation(d.x, d.y, d.z));
    tank = bp.clone(true); psxPart(tank, paintWeapon(tank)); tank.matrixAutoUpdate = false; tank.matrix.copy(MB); spineBone.add(tank);
    if (backMesh) backMesh.visible = false;
    const h = info.hose?.[family]; if (!h) return;
    const A = new THREE.Object3D(), B = new THREE.Object3D();
    A.position.set(...h.a).applyMatrix4(MB); spineBone.add(A);
    B.position.set(...h.b).applyMatrix4(M); handBoneR.add(B);
    const pa = new THREE.Vector3(...h.a).add(d), pw = new THREE.Vector3(...h.b).applyMatrix4(T);   // em repouso (espaço do modelo): define o comprimento do cabo
    hose = { A, B, len: pa.distanceTo(pw) * 1.25 + 0.15, mesh: null };
    // cabo ORIGINAL do DoW (cable_multimelta.glb): vértices em coordenadas cruas do DoW; cada vértice é a mistura de 3 âncoras (pesos em weapons.json): a arma (segue a mão),
    // o tanque (segue o spine2) e o meio, que pende. O lado da arma passa por F no Chaos (a arma lá está no referencial do kit Chaos).
    const cg = weaponAssets.gltf.cable_multimelta, ci = weaponAssets.info.cable_multimelta;
    if (cg && ci) {
      const cab = cg.clone(true); psxPart(cab); let m = null; cab.traverse((o) => { if (o.isMesh && !m) m = o; });
      if (m) {
        m.parent.remove(m); m.matrixAutoUpdate = true; m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1); m.geometry = m.geometry.clone(); m.frustumCulled = false;
        m.material.side = THREE.DoubleSide;
        m.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage); m.geometry.attributes.normal.setUsage(THREE.DynamicDrawUsage);
        hose.mesh = m; hose.rest = Float32Array.from(m.geometry.attributes.position.array); hose.restN = Float32Array.from(m.geometry.attributes.normal.array); hose.cw = ci.cw;
        hose.F = ci.F?.[family] ? new THREE.Matrix4().set(...ci.F[family]) : new THREE.Matrix4();
        root.add(m);
      }
    }
  }
  // clipes em uso (mudam com a arma principal): tiro, parado e correndo. O tiro é encaixado no intervalo entre disparos da arma (0,9 x o intervalo).
  function useWeaponAnim(id) {
    const an = WEAPON_ANIM[id], w = WEAPONS[id], mir = PISTOLS.includes(id) && swap, cl = (n) => n && (mir ? mirrorClip(n) : clips[n]), f = an?.fire && cl(an.fire);   // Caos: pistola na mão esquerda -> clipes espelhados
    FIRE = f || clips.fire; FIRE_RATE = f ? Math.min(6, Math.max(0.8, (f.duration * w.rate) / 0.9)) : 3.2;
    IDLE_A = (an?.idle && cl(an.idle)) || IDLE_B; RUN_A = (an?.run && cl(an.run)) || RUN_B; padK = an?.pad ?? 1;
  }
  function setPrimary(id, calib = null) {   // calib (opcional): ajuste fino a usar no lugar do salvo (página de calibração)
    if (id === primary && !calib) return true;
    if (primaryMesh) { primaryMesh.parent?.remove(primaryMesh); primaryMesh = null; }
    clearBack(); gripVec = null; barrelAxis = null; primaryKey = null; twin = null; primAxis = null; primPose = null;
    primary = 'bolter';
    if (flash && flashHome) flash.position.copy(flashHome);
    const fit = weaponAssets?.fit[key];
    if (id !== 'bolter' && rHand && handRestInv && fit && weaponAssets.gltf[`${fit.family}_${id}`]) {
      const T = new THREE.Matrix4().set(...fit.m), k = `${fit.family}_${id}`, c = calib || weaponAssets.calib[`${key}_${id}`] || weaponAssets.calib[k] || null;   // 1º o ajuste do MODELO (ex.: sm_spacewolves_stormbolter), depois o da família
      const c0 = c?.poses ? poseOf(c, 'idle') : c;   // com ajuste por animação, nasce na pose parada e applyPrimaryPose mistura a cada quadro
      const M = calibMatrix(c0).multiply(handRestInv.clone().multiply(T));   // ajuste fino (na mão) por cima do encaixe do modelo
      const g = weaponAssets.gltf[k].clone(true); psxPart(g);
      g.matrixAutoUpdate = false; g.matrix.copy(M);
      rHand.add(g); primaryMesh = g; primary = id; primaryKey = k;
      gripVec = c0?.grip ? new THREE.Vector3(...c0.grip) : null;
      const marks = weaponAssets.info[k].markers, pts = MUZZLE_MARKERS[id].filter((m) => marks[m]).map((m) => new THREE.Vector3(...marks[m]));
      if (weaponAssets.info[k].axis) primAxis = new THREE.Vector3(...weaponAssets.info[k].axis).transformDirection(M);
      if (flash && pts.length === 2) {
        twin = pts.map((p) => p.clone().applyMatrix4(M));
        if (!twinFlash) { twinFlash = [0, 1].map(() => { const g = new THREE.Group(), big = new THREE.Sprite(flash.userData.big.material), small = new THREE.Sprite(flash.userData.big.material); big.scale.setScalar(0.7); small.scale.setScalar(0.35); g.add(big, small); g.visible = false; g.userData = { big }; handBone.add(g); return g; }); }
        twinFlash.forEach((g, i) => g.position.copy(twin[i]));
      }
      if (flash && pts.length) flash.position.copy(pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length).applyMatrix4(M));
      if (id === 'multimelta') attachTank(fit.family, M, T);
      else if (c?.poses) primPose = { c, M0: handRestInv.clone().multiply(T), pts, axisFam: weaponAssets.info[k].axis ? new THREE.Vector3(...weaponAssets.info[k].axis) : null };   // (multi-melta: tanque e cabo seguem o ajuste base)
    }
    primFlash = flash ? flash.position.clone() : null;
    applyHeld();
    return primary === id;
  }
  // Pistola (aba Sidearm: 'boltpistol' | 'plasmapistol'; falsy/'none' = sem pistola): malha própria na mão direita, mesma matemática de encaixe da principal. Chame DEPOIS de loadWeaponAssets().
  function setSidearm(id) {
    if (sideMesh) { sideMesh.parent?.remove(sideMesh); sideMesh = null; }
    sideFlash = sideAxis = null; kit = false; swap = false; sideId = PISTOLS.includes(id) ? id : null;
    const fit = weaponAssets?.fit[key], k = fit && sideId && `${fit.family}_${sideId}`;
    if (sideId && rHand && handRestInv && fit && weaponAssets.gltf[k]) {
      const T = new THREE.Matrix4().set(...fit.m), c = weaponAssets.calib[k] || null;
      let M = calibMatrix(c).multiply(handRestInv.clone().multiply(T));
      swap = key.startsWith('chaos_') && !!lHand && !!handRestL;
      // Caos: pistola na mão ESQUERDA = reflexo (plano X=0) da pose da mão direita: M_L = repouso_E^-1 * S * repouso_D * M_D (com clipes espelhados o osso esquerdo faz o reflexo do direito, e a arma o acompanha)
      if (swap) M = handRestL.clone().invert().multiply(new THREE.Matrix4().makeScale(-1, 1, 1)).multiply(handRestInv.clone().invert()).multiply(M);
      const g = weaponAssets.gltf[k].clone(true); psxPart(g); g.matrixAutoUpdate = false; g.matrix.copy(M); (swap ? lHand : rHand).add(g); sideMesh = g; kit = true;
      const inf = weaponAssets.info[k], mk = inf.markers[MUZZLE_MARKERS[sideId][0]];
      if (mk) sideFlash = new THREE.Vector3(...mk).applyMatrix4(M);
      if (inf.axis) sideAxis = new THREE.Vector3(...inf.axis).transformDirection(M);
    }
    if (!kit && held === 'pistol') { held = 'bolter'; gun = 'bolter'; }
    meleeStance();
    applyHeld();
    return kit;
  }
  // postura parada/correndo do corpo a corpo: chainsword = melee_idle_1 do marine; espada de energia = power_sword_idle_1 do Force Commander (a corrida é a mesma).
  // Com pistola (kit) vale a versão ORIGINAL do DoW (espada na esquerda, 'dow:'); Caos (swap) já tem o melee espelhado (espada na direita)
  function meleeStance() {
    const ps = meleeId === 'powersword', dow = kit && !swap;
    IDLE_M = (dow ? meleeClips[ps ? 'dow:ps:power_sword_idle_1' : 'dow:marine:melee_idle_1'] : meleeClips[ps ? 'ps:power_sword_idle_1' : 'marine:melee_idle_1']) || IDLE_M;
    RUN_M = (dow ? meleeClips['dow:marine:melee_run'] : meleeClips['marine:melee_run']) || RUN_M;
  }
  function setMelee(id) {   // 'chainsword' | 'powersword'
    if (!swordModels?.[id] || id === meleeId) return;
    buildSword(id); meleeStance(); syncWeaponMeshes();
  }
  // arma de fogo em mãos ('bolter' = a principal | 'pistol'): boca do cano, eixo do cano, clipes de animação e malhas
  // Troca bolter <-> pistola: a malha troca no meio da transição (SWAP_MESH) e a pose antiga (parado/correndo) se dissolve na nova em SWAP_BLEND s. instant = sem transição.
  function applyHeld(instant = true) {
    const pis = held === 'pistol' && kit;
    if (!instant && (pis ? 'pistol' : 'bolter') !== shown) { prevIdle = IDLE_A; prevRun = RUN_A; prevFire = FIRE; prevFirePh = shown === 'pistol' ? 0 : (s.shooting ? Math.min(s.fire, 1) : 0); swapT = SWAP_MESH; swapW = 1; }
    else if (instant) { shown = pis ? 'pistol' : 'bolter'; swapT = swapW = 0; }
    const hb = pis && swap && lHand ? lHand : handBoneR;   // mão da arma de fogo; o clarão vai junto
    if (flash && hb !== handBone) { handBone = hb; hb.add(flash); }
    if (flash) flash.position.copy(pis && sideFlash ? sideFlash : (primFlash || flashHome));
    if (flash) flash.userData.big.material.color.setHex(pis && sideId === 'plasmapistol' ? 0x7fd8ff : 0xffffff);   // clarão azul na pistola de plasma
    barrelAxis = pis ? sideAxis : primAxis;
    useWeaponAnim(pis ? sideId : primary);
    syncWeaponMeshes();
  }
  // cabo: a cada quadro refaz os vértices (espaço local do root, que não é espelhado). p = wh*Ah(v) + wb*Ab(v) + wm*(média + folga que pende); Ah/Ab = matrizes da arma/tanque.
  const _h0 = new THREE.Vector3(), _h1 = new THREE.Vector3(), _ih = new THREE.Matrix4(), _Ah = new THREE.Matrix4(), _Ab = new THREE.Matrix4();
  function hoseStep() {
    if (!hose || !hose.mesh || !primaryMesh || !tank) return;
    root.updateWorldMatrix(true, false); primaryMesh.updateWorldMatrix(true, false); tank.updateWorldMatrix(true, false);
    _ih.copy(root.matrixWorld).invert();
    _Ah.multiplyMatrices(_ih, primaryMesh.matrixWorld).multiply(hose.F); _Ab.multiplyMatrices(_ih, tank.matrixWorld);
    hose.A.getWorldPosition(_h0); hose.B.getWorldPosition(_h1);
    const sag = Math.min(0.45, Math.max(0, hose.len - _h0.distanceTo(_h1)) * 0.8 + 0.06);   // folga: quanto o meio do cabo pende
    const h = _Ah.elements, t = _Ab.elements, R = hose.rest, RN = hose.restN, W = hose.cw;
    const pos = hose.mesh.geometry.attributes.position, nor = hose.mesh.geometry.attributes.normal, P = pos.array, N = nor.array;
    for (let i = 0, n = R.length / 3; i < n; i++) {
      const x = R[i * 3], y = R[i * 3 + 1], z = R[i * 3 + 2], nx = RN[i * 3], ny = RN[i * 3 + 1], nz = RN[i * 3 + 2], wh = W[i * 3], wb = W[i * 3 + 1], wm = W[i * 3 + 2];
      const ax = h[0] * x + h[4] * y + h[8] * z + h[12], ay = h[1] * x + h[5] * y + h[9] * z + h[13], az = h[2] * x + h[6] * y + h[10] * z + h[14];
      const bx = t[0] * x + t[4] * y + t[8] * z + t[12], by = t[1] * x + t[5] * y + t[9] * z + t[13], bz = t[2] * x + t[6] * y + t[10] * z + t[14];
      P[i * 3] = wh * ax + wb * bx + wm * 0.5 * (ax + bx);
      P[i * 3 + 1] = wh * ay + wb * by + wm * (0.5 * (ay + by) - sag);
      P[i * 3 + 2] = wh * az + wb * bz + wm * 0.5 * (az + bz);
      const anx = h[0] * nx + h[4] * ny + h[8] * nz, any = h[1] * nx + h[5] * ny + h[9] * nz, anz = h[2] * nx + h[6] * ny + h[10] * nz;
      const bnx = t[0] * nx + t[4] * ny + t[8] * nz, bny = t[1] * nx + t[5] * ny + t[9] * nz, bnz = t[2] * nx + t[6] * ny + t[10] * nz;
      const ux = wh * anx + wb * bnx + wm * 0.5 * (anx + bnx), uy = wh * any + wb * bny + wm * 0.5 * (any + bny), uz = wh * anz + wb * bnz + wm * 0.5 * (anz + bnz);
      const l = Math.hypot(ux, uy, uz) || 1; N[i * 3] = ux / l; N[i * 3 + 1] = uy / l; N[i * 3 + 2] = uz / l;
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
  let gun = weapon, shown = 'bolter', swapT = 0, swapW = 0, prevIdle = null, prevRun = null, prevFire = null, prevFirePh = 0;
  const SWAP_MESH = 0.16, SWAP_BLEND = 0.35, RECOIL_UP = 0.1, RECOIL_DECAY = 6, RECOIL_TORSO = 0.012, RECOIL_ARM = { bip01_r_clavicle: 0.04, bip01_r_upperarm: 0.3, bip01_r_forearm: 0.2, bip01_r_hand: 0.16 }, TORSO_RE = /^bip01_(spine\d?|neck\d?|head)$/;
  // stW: 0 = postura do bolter, 1 = postura da espada. A troca é gradual (STANCE_TIME); as malhas trocam no meio dela. instant = sem transição (criação do marine)
  const STANCE_TIME = 0.5, STANCE_FAST = 0.2;   // fast: saque rápido (tecla V)
  let stanceT = STANCE_TIME;
  function setWeapon(w, instant = false, fast = false) {
    if (w === 'pistol' && !kit) w = 'bolter';
    if (w === 'pistol' || w === 'bolter') { held = w; applyHeld(instant); }
    gun = w; stanceT = fast ? STANCE_FAST : STANCE_TIME;
    if (w !== 'chainsword') s.melee = null;
    s.shooting = false; s.fire = 0;
    if (instant) s.stW = w === 'chainsword' ? 1 : 0;
    syncWeaponMeshes();
  }
  function syncWeaponMeshes() {
    const rng = s.stW <= 0.5, pis = shown === 'pistol' && kit;   // shown = arma de fogo exibida (troca no meio da transição, ver applyHeld)
    // kit: a espada fica SEMPRE na mão esquerda (como no DoW) e a pistola na direita, inclusive no golpe; fora do kit a espada vai para a direita ao sacar
    // Caos (swap): espelhado = pistola na esquerda e espada sempre na DIREITA (mesma malha da espada comum)
    sword.visible = swap ? kit && (s.stW > 0.5 || (pis && rng)) : s.stW > 0.5 && !kit;
    if (swordL) swordL.visible = kit && !swap && (s.stW > 0.5 || (pis && rng));
    if (gunMesh) gunMesh.visible = rng && !pis && primary === 'bolter';
    if (primaryMesh) primaryMesh.visible = rng && !pis;
    if (sideMesh) sideMesh.visible = kit && (rng ? pis : true);
    if (hose?.mesh) hose.mesh.visible = rng && !pis;
  }

  // Eixo da elevação da mira = eixo lateral do modelo (X). O corpo já encara a direção da câmera, então X é o eixo lateral da
  // câmera: elevar o tronco em torno dele é um "assentir" puro, sem inclinar para os lados na tela. (Usar o eixo do próprio
  // peito não serve: na pose de disparo o peito fica torcido ~40° em relação à mira e a elevação virava inclinação lateral.)
  const pitchAxis = new THREE.Vector3(1, 0, 0);

  // O DoW usa coordenadas "mão esquerda": no three.js o marine chegava espelhado (bolter no lado esquerdo).
  // Espelhar em X devolve o bolter ao lado direito (e as ombreiras L/R aos lugares certos). Feito DEPOIS de ler o repouso do rig.
  model.scale.x = -1;

  // sombra falsa (blob)
  const sc = document.createElement('canvas'); sc.width = sc.height = 32;
  const sg = sc.getContext('2d');
  const grad = sg.createRadialGradient(16, 16, 2, 16, 16, 16);
  grad.addColorStop(0, 'rgba(0,0,0,0.75)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  sg.fillStyle = grad; sg.fillRect(0, 0, 32, 32);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.0),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 1;

  // idle_1 = idle de pé do DoW com o bolter junto ao peito (aim_idle é overlay de mira: braços abertos e raiz girando 360°)
  // run_3: tronco menos curvado (~30°) e mão esquerda sempre no bolter; run_1 chega a 50° e 20° de lado
  const IDLE_B = clips.idle_1, RUN_B = clips.run_3;
  let FIRE = clips.fire, IDLE_A = IDLE_B, RUN_A = RUN_B, padK = 1;   // clips em uso: ver useWeaponAnim
  // com a Chainsword: postura e corrida de corpo a corpo do DoW (melee_idle_1 / melee_run)
  // Kit espada + pistola: melee ORIGINAL do DoW, sem espelho (espada na mão esquerda, pistola na direita): clipes 'dow:marine:*' (bake_melee.py)
let IDLE_M = meleeClips['marine:melee_idle_1'], RUN_M = meleeClips['marine:melee_run'];   // ver meleeStance()
  const MELEE_IN = 0.12, MELEE_OUT = 0.2; // s: entrada e saída do golpe por cima da postura/corrida
  let FIRE_RATE = 3.2; // velocidade da animação de disparo: 1 = original do DoW (1,75 tiros/s); 3.2 = ~5,6 tiros/s
  const RUN_REF = 4.2; // velocidade (m/s) em que o ciclo toca em tempo real; maior = passada mais longa (1 ciclo = 2 passos = RUN_REF * 0,63 s de chão)
  // reação ao dano (flinch): clipe 'damage' do DoW só no tronco/braços/cabeça, por cima de idle/corrida/tiro
  // morte: um dos clipes 'die_N' do DoW assume o corpo todo (pernas e raiz inclusive) e fica no último quadro
  const HURT = clips.damage, DIES = [clips.die_1, clips.die_2, clips.die_3, clips.die_4];
  const HURT_RATE = 1.3, HURT_FADE = 0.3, HURT_AMT = 0.3; // velocidade do flinch; fração final em que ele se desfaz; intensidade (1 = clipe inteiro do DoW)
  const s = { stW: 0, idleM: 0, runM: 0, melee: null, hurt: 1, adsW: 0, die: null, diePh: 0, aimW: 0, aimYaw: 0, aimPitch: 0, legYaw: 0, dir: 1, idle: 0, run: 0, runW: 0, fire: 0, fireW: 0, shooting: false, flashT: 0, flashPending: false };

  // morto: pose do clipe de morte no corpo todo; a raiz acompanha o quadril do clipe
  function updateDead(dt, st) {
    s.diePh = Math.min(1, s.diePh + dt / s.die.duration);
    s.shooting = false; s.flashT = 0; s.flashPending = false; if (flash) flash.visible = false;
    for (const e of rig) {
      if (!sampleBone(s.die, e.name, s.diePh, _a)) _a.identity();
      e.W.copy(_a).multiply(e.restW);
      const pw = e.parent ? e.parent.W : e.parentRestW;
      if (pw) { _pw.copy(pw).invert(); e.bone.quaternion.copy(_pw.multiply(e.W)); }
      else e.bone.quaternion.copy(e.W);
      if (e.side) { e.bone.position.copy(e.restPos); e.bone.scale.setScalar(1); }
    }
    if (hips) { sampleRoot(s.die, s.diePh, _v); hips.bone.position.copy(hips.restPos).add(_v); }
    shadow.position.set(root.position.x, st.groundY + 0.03, root.position.z);
    shadow.scale.setScalar(1);
  }

  // recarga: mão esquerda por IK até o alvo da pose-chave (relativo à mão direita) e arma inclinada na mão direita
  function reloadArms(rw, p, tgt = null) {   // tgt: alvo fixo [dx,dy,dz] no referencial da arma (apoio da mão esquerda); sem ele, a pose-chave da recarga
    model.worldToLocal(armU.bone.getWorldPosition(_S));        // ombro e mão direita: pose do quadro anterior (como a mira)
    model.worldToLocal(handR.bone.getWorldPosition(_R0));
    // alvo no referencial da ARMA (não do modelo): X' = do cano para a coronha, Y' = "para baixo" da arma, Z' = lateral.
    // Na pose de mira o bolter está erguido no ombro; assim a mão acompanha o carregador onde quer que a arma esteja.
    // Y' = "cima" da arma, preso ao osso da mão direita (UP_LOCAL medido na pose de mira; acompanha o bolter inclinado do idle)
    _gx.set(-1, 0, 0);
    if (flash) { model.worldToLocal(flash.getWorldPosition(_mz)); _gx.copy(_R0).sub(_mz); if (_gx.lengthSq() > 1e-4) _gx.normalize(); else _gx.set(-1, 0, 0); }
    _gy.copy(UP_LOCAL).applyQuaternion(_qt.copy(handR.A).multiply(handR.restW));
    _gy.addScaledVector(_gx, -_gy.dot(_gx)).normalize();
    _gz.crossVectors(_gx, _gy);
    // dx negativo = para o cano (o cano está em -X' a partir da mão)
    const tv = tgt ? _w1.copy(tgt) : reloadTarget(p, _w1);
    _T.set(0, 0, 0).addScaledVector(_gx, tv.x).addScaledVector(_gy, tv.y).addScaledVector(_gz, tv.z).add(_R0);
    _w1.copy(rl.r1).applyQuaternion(armU.A); _w2.copy(rl.r2).applyQuaternion(armF.A);
    solveTwoBone(_S, _T, ELBOW_HINT, rl.L1, rl.L2, _w1, _w2, _qa, _qb);
    _qa.slerp(_qi.identity(), 1 - rw.ik); _qb.slerp(_qi.identity(), 1 - rw.ik);
    for (const e of armL) e.A.premultiply(_qa);
    for (const e of foreL) e.A.premultiply(_qb);
    // arma: rola em torno do próprio eixo longo (X) para a boca do carregador virar para o corpo
    _qt.setFromAxisAngle(pitchAxis, rw.tilt);
    for (const e of handRG) e.A.premultiply(_qt);
  }
  // recarga da pistola: a mão da pistola desce até a coxa direita, mexe um pouco (troca o pente) e volta à posição natural
  function reloadPistolArm(p) {
    const R = swap ? pisArmL : pisArmR;   // lado da pistola
    const c01 = (x) => Math.min(Math.max(x, 0), 1), w = Math.min(smooth(c01(p / 0.25)), smooth(c01((1 - p) / 0.25)));   // (o smooth deste arquivo não limita a entrada)
    if (w < 0.001) return;
    const m = Math.sin(Math.PI * Math.min(Math.max((p - 0.3) / 0.4, 0), 1) * 2) * w;   // movimento curto no meio (1 ciclo)
    model.worldToLocal(R.u.bone.getWorldPosition(_S));
    _T.copy(_S).add(R.T0); _T.y += 0.025 * m;   // só desliza um pouco para cima/baixo ao longo da coxa (sem balançar para os lados: parecia um aceno)
    _w1.copy(R.r1).applyQuaternion(R.u.A); _w2.copy(R.r2).applyQuaternion(R.f.A);
    solveTwoBone(_S, _T, R.hint, R.L1, R.L2, _w1, _w2, _qa, _qb);
    _qa.slerp(_qi.identity(), 1 - w); _qb.slerp(_qi.identity(), 1 - w);
    for (const e of R.arm) e.A.premultiply(_qa);
    for (const e of R.fore) e.A.premultiply(_qb);
    if (R.pad) R.pad.A.premultiply(_qt.identity().slerp(_qa, 0.6));   // a ombreira do mesmo lado acompanha o braço que desce (60% da rotação)
  }
  // Mistura o ajuste das 4 animações pelos pesos do estado (correndo, mirando/atirando) e reposiciona malha, bocas dos canos, eixo do cano e apoio da mão esquerda.
  function applyPrimaryPose(dt) {
    const P = primPose; if (!P || !primaryMesh) return;
    shootW += ((s.shooting ? 1 : 0) - shootW) * Math.min(1, dt * 20);
    const aimW = Math.min(1, s.fireW);
    let c = mixCalib(poseOf(P.c, 'idle'), poseOf(P.c, 'run'), s.runW);
    c = mixCalib(c, poseOf(P.c, 'aim'), aimW);
    c = mixCalib(c, poseOf(P.c, 'fire'), aimW * shootW);
    const M = calibMatrix(c).multiply(P.M0);
    primaryMesh.matrix.copy(M);
    if (P.axisFam && primAxis) primAxis.copy(P.axisFam).transformDirection(M);
    if (c.grip) { if (gripVec) gripVec.set(...c.grip); else gripVec = new THREE.Vector3(...c.grip); } else gripVec = null;
    if (twin && twinFlash) P.pts.forEach((p, i) => { twin[i].copy(p).applyMatrix4(M); twinFlash[i].position.copy(twin[i]); });
    if (primFlash && P.pts.length) {
      primFlash.set(0, 0, 0); for (const p of P.pts) primFlash.add(p); primFlash.multiplyScalar(1 / P.pts.length).applyMatrix4(M);
      if (flash && !(held === 'pistol' && kit)) flash.position.copy(primFlash);
    }
  }
  function update(dt, st) {
    if (energy.length) { const te = performance.now() / 1000; for (const e of energy) e.tick(te, s.melee ? 1 : 0); }   // golpeando: mais relâmpagos
    if (worldFx) {
      let ends = null;
      if (s.melee && energy.length) { const ph = s.melee.t / s.melee.clip.duration; if (ph > 0.08 && ph < 0.8) for (const e of energy) { const x = e.ends(); if (x) { ends = x; break; } } }   // rastro só no meio do golpe
      worldFx.step(dt, ends);
    }
    if (s.die) { updateDead(dt, st); cloakStep(dt, st.groundY, true); hoseStep(); return; }
    const target = gun === 'chainsword' ? 1 : 0;
    if (swapT > 0) { swapT -= dt; if (swapT <= 0) { shown = held === 'pistol' && kit ? 'pistol' : 'bolter'; syncWeaponMeshes(); } }
    if (swapW > 0) swapW = Math.max(0, swapW - dt / SWAP_BLEND);
    s.stW += Math.max(-dt / stanceT, Math.min(dt / stanceT, target - s.stW));   // sobe/desce linearmente até o alvo
    syncWeaponMeshes();
    const stSm = smooth(s.stW);   // peso suavizado da postura de espada
    const mel = gun === 'chainsword' || s.stW > 0.3;   // sacando/guardando: sem tiro, mira nem recarga
    const IDLE = IDLE_A, RUN = RUN_A;
    if (mel && (st.firing || st.ads || st.reload >= 0 || st.aimPoint)) st = { ...st, firing: false, ads: false, reload: -1, aimPoint: null };   // sem tiro, mira nem recarga com a espada
    // golpe: clipe de corpo a corpo por cima do corpo todo (pernas inclusive), com entrada/saída suaves
    let meleeW = 0, mc = null, mph = 0;
    if (s.melee) {
      mc = s.melee.clip; s.melee.t += dt * s.melee.rate;
      const left = mc.duration - s.melee.t;
      if (left <= 0) s.melee = null;
      else { mph = s.melee.t / mc.duration; meleeW = smooth(Math.max(0, Math.min(1, s.melee.t / MELEE_IN, left / MELEE_OUT))); }
    }
    if (s.hurt < 1) s.hurt = Math.min(1, s.hurt + (dt * HURT_RATE) / HURT.duration);
    s.adsW += ((st.ads ? 1 : 0) - s.adsW) * Math.min(1, dt * 14);   // mirando com botão direito: sem flinch
    const hurtW = s.hurt < 1 ? Math.min(1, (1 - s.hurt) / HURT_FADE) * HURT_AMT * (1 - s.adsW) : 0;
    const cycle = (clip, ph, rate) => (ph + (dt * rate) / clip.duration) % 1;
    s.idle = cycle(IDLE, s.idle, 1); s.idleM = cycle(IDLE_M, s.idleM, 1);
    // peso da corrida: 0 parado -> 1 a partir de ~1.2 m/s; no ar mantém a pose de passada
    const runT = st.grounded ? smooth(Math.min(st.speed / 1.2, 1)) : 1;
    s.runW += (runT - s.runW) * Math.min(1, dt * 14);
    // direção do movimento relativa à mira (st.moveRel: 0 = para a frente, ±90° = de lado, 180° = de costas)
    if (st.grounded && st.speed > 0.3) {
      const rel = st.moveRel || 0;
      const back = Math.abs(rel) > Math.PI * 0.62 + (s.dir < 0 ? -0.15 : 0.15); // ré só a partir de ~110°; A/D (90°) = pernas para a frente. Histerese contra oscilação
      s.dir = back ? -1 : 1;
      const target = (back ? wrap(rel + Math.PI) : rel) * LEG_TWIST; // ré: ciclo roda ao contrário
      s.legYaw += (Math.max(-1.45, Math.min(1.45, target)) - s.legYaw) * Math.min(1, dt * 12);
    } else if (st.grounded) s.legYaw *= Math.max(0, 1 - dt * 10);
    if (st.grounded && st.speed > 0.05) {
      const rate = Math.min(st.speed / RUN_REF, 1.8) * (s.dir < 0 ? 0.85 : 1) * s.dir;
      s.run = (((s.run + (dt * rate) / RUN.duration) % 1) + 1) % 1;
      s.runM = (((s.runM + (dt * rate) / RUN_M.duration) % 1) + 1) % 1;
    }
    else if (!st.grounded) { s.run += (0.3 - s.run) * Math.min(1, dt * 8); s.runM += (0.3 - s.runM) * Math.min(1, dt * 8); }

    // disparo: um tiro = clipe 'fire' inteiro; segurando o botão encadeia tiros
    if (!s.shooting && st.firing) { s.shooting = true; s.fire = 0; s.flashPending = true; if (st.onShot) st.onShot(); }
    if (s.shooting) {
      s.fire += (dt * FIRE_RATE) / FIRE.duration;
      if (s.fire >= 1) { if (st.firing) { s.fire = 0; s.flashPending = true; if (st.onShot) st.onShot(); } else { s.shooting = false; s.fire = 1; } }
    }
    // botão direito (st.ads) = pose de disparo parada: mesmo clipe 'fire', congelado no primeiro quadro, sem atirar
    const rlp = st.reload >= 0 ? st.reload : -1; // progresso da recarga (0..1) ou -1
    const rw = rlp >= 0 ? reloadWeights(rlp) : null;
    if (rw && held === 'pistol' && kit) rw.lean *= 0.8;   // pistola: inclina o tronco para a mão alcançar a coxa
    if (rw && st.ads) { rw.lean = 0; rw.tilt = 0; }   // mirando: a arma e o tronco ficam na mira, só a mão esquerda mexe
    const pisReload = rw && held === 'pistol' && kit;   // recarga da pistola: a mão desce à coxa, então nada de mira nem pose de tiro (o tronco girava para alinhar o cano ao crosshair)
    const holdAim = (s.shooting || st.ads) && !pisReload;
    s.fireW += ((holdAim ? 1 : 0) - s.fireW) * Math.min(1, dt * (s.shooting ? 30 : 14));
    if (primPose) applyPrimaryPose(dt);

    // clarão: só quando o braço já está na pose de disparo (fireW alto), dura ~55 ms, com tamanho/rotação variados
    let muzzleNow = false; // o projétil nasce DEPOIS da pose nova ser aplicada, para sair onde o clarão aparece
    if (s.flashPending && s.fireW > 0.6) { s.flashPending = false; s.flashT = 0.055; muzzleNow = !!(st.onMuzzle && flash); if (flash) { flash.userData.big.material.rotation = Math.random() * 6.28; flash.userData.big.scale.setScalar(0.75 + Math.random() * 0.35); } }
    if (s.flashT > 0) s.flashT -= dt;
    const twinOn = !!(twin && twinFlash && !(held === 'pistol' && kit));   // storm bolter em mãos: um clarão por cano em vez do clarão central
    if (flash) flash.visible = s.flashT > 0 && !twinOn && WEAPONS[held === 'pistol' && kit ? 'boltpistol' : primary].kind === 'projectile';
    if (flash && chargeGlow > 0.02 && held === 'pistol' && kit) {   // pistola de plasma carregando: bola de energia na boca do cano, cresce com a carga
      const k = 0.12 + chargeGlow * 0.75 + 0.05 * Math.sin(performance.now() * 0.045); flash.visible = true; glowWas = true;
      flash.userData.big.scale.setScalar(k); flash.userData.small.scale.setScalar(k * 0.55);
    } else if (glowWas) { glowWas = false; flash.userData.small.scale.setScalar(0.45); }
    if (twinFlash) for (const g of twinFlash) { g.visible = twinOn && s.flashT > 0; if (g.visible && s.flashT > 0.05) g.userData.big.material.rotation = Math.random() * 6.28; }   // meltagun/multi-melta têm o próprio efeito (src/weapon_fx.js)

    // --- mira: mede o erro entre o cano e o crosshair (pose do quadro anterior) e integra a correção ---
    const aiming = !!(st.aimPoint && flash && handBone && (s.shooting || st.ads) && !pisReload && (rlp < 0 || st.ads));   // recarregando sem mirar: sem correção (a arma inclinada faria o tronco girar); mirando: segue a mira
    // entra de uma vez (a arma já nasce apontada para o crosshair); só a saída é suave
    s.aimW = aiming ? 1 : Math.max(0, s.aimW - dt * 8);
    // no quadro do tiro faz 2 passadas (mede -> posa -> mede -> posa): o cano já sai alinhado com o crosshair
    for (let pass = 0; pass < (muzzleNow && aiming ? 2 : 1); pass++) {
    if (aiming) {
      flash.getWorldPosition(_mz); handBone.getWorldPosition(_hd); _tg.copy(st.aimPoint);
      if (barrelAxis) handBone.localToWorld(_cd.copy(barrelAxis));   // pistola: ponto da mão + eixo do cano (a direção mão->boca cai ~8° abaixo do cano e a arma ficava torta)
      model.worldToLocal(_mz); model.worldToLocal(_hd); model.worldToLocal(_tg);
      if (barrelAxis) { model.worldToLocal(_cd); _cd.sub(_hd); } else _cd.copy(_mz).sub(_hd);
      _cd.normalize();
      _ds.copy(_tg).sub(_mz);
      if (_ds.length() > 0.3) {   // (era 2 m: de perto o tronco parava de mirar e o cano apontava para outro lado)
        _ds.normalize();
        // erro em giro (eixo vertical) e elevação (eixo lateral) SEPARADOS: a rotação mínima entre dois vetores
        // mistura inclinação lateral e tombava o tronco para o lado do cano ao olhar para cima
        const dYaw = wrap(Math.atan2(_ds.x, _ds.z) - Math.atan2(_cd.x, _cd.z));
        const dPitch = Math.asin(Math.max(-1, Math.min(1, _ds.y))) - Math.asin(Math.max(-1, Math.min(1, _cd.y)));
        s.aimYaw = Math.max(-AIM_YAW_MAX, Math.min(AIM_YAW_MAX, s.aimYaw + dYaw * 0.88));    // ganho ~0,9: converge quase no mesmo quadro
        s.aimPitch = Math.max(-AIM_MAX, Math.min(AIM_MAX, s.aimPitch + dPitch * 0.88));
      }
    } else { const k = Math.min(1, dt * 10); s.aimYaw -= s.aimYaw * k; s.aimPitch -= s.aimPitch * k; }
    // rotação = giro (Y, por fora) * elevação (X); elevação positiva = cano sobe (rotação negativa em X)
    for (let i = 0; i < 3; i++) {
      const f = s.aimW * [0.3, 0.6, 1][i];
      _R[i].setFromAxisAngle(_up, s.aimYaw * f).multiply(_dq.setFromAxisAngle(pitchAxis, -s.aimPitch * f));
      if (rw) _R[i].premultiply(_dq.setFromAxisAngle(pitchAxis, rw.lean * [0.3, 0.6, 1][i]));   // recarga: tronco curva para olhar a arma
    }

    // recuo: sobe rápido (10% do intervalo) e desce suave até o próximo tiro
    const pisH = held === 'pistol' && kit;
    const fr = Math.min(s.fire, 1);
    const kick = pisH && s.shooting ? (fr < RECOIL_UP ? fr / RECOIL_UP : Math.exp(-(fr - RECOIL_UP) * RECOIL_DECAY)) : 0;
    for (const e of rig) {
      if (!sampleBone(IDLE, e.name, s.idle, _a)) _a.identity();
      if (s.runW > 0.001 && sampleBone(RUN, e.name, s.run, _b)) _a.slerp(_b, s.runW);
      if (swapW > 0.001 && prevIdle) {   // troca de arma: dissolve a pose da arma anterior
        if (!sampleBone(prevIdle, e.name, s.idle, _c)) _c.identity();
        if (s.runW > 0.001 && sampleBone(prevRun, e.name, s.run, _b)) _c.slerp(_b, s.runW);
        _o.copy(_c);   // pose antiga (idle/corrida); a mira antiga é somada abaixo e tudo se dissolve na nova
      }
      if (stSm > 0.001) {   // postura de espada (clipes de melee: osso omitido = identidade) por cima da postura do bolter
        if (!sampleBone(IDLE_M, e.name, s.idleM, _c)) _c.identity();
        if (s.runW > 0.001 && sampleBone(RUN_M, e.name, s.runM, _b)) _c.slerp(_b, s.runW);
        _a.slerp(_c, stSm);
      }
      if (!e.lower && s.fireW > 0.001 && sampleBone(FIRE, e.name, pisH ? 0 : s.shooting ? Math.min(s.fire, 1) : 0, _b)) _a.slerp(_b, s.fireW);
      if (swapW > 0.001 && prevIdle) {   // troca de arma (também com zoom): a pose de mira antiga se dissolve na nova
        if (!e.lower && s.fireW > 0.001 && sampleBone(prevFire, e.name, prevFirePh, _b)) _o.slerp(_b, s.fireW);
        _a.slerp(_o, smooth(swapW));
      }   // pistola: pose de mira fixa (1º quadro); o tiro é o recuo procedural abaixo
      if (hurtW > 0.001 && !e.lower && sampleBone(HURT, e.name, s.hurt, _b)) _a.slerp(_b, hurtW);
      if (kick > 0.001 && !e.lower) {   // recuo da pistola: o braço que atira sobe (cano para cima = giro negativo em X), o tronco só estremece
        const kk = RECOIL_ARM[swap ? mirName(e.name) : e.name] ??(TORSO_RE.test(e.name) ? RECOIL_TORSO : 0);
        if (kk) _a.premultiply(_dq.setFromAxisAngle(pitchAxis, -kick * kk));
      }
      // golpe: do quadril para cima sempre; pelve e pernas só quando parado (passada original do clipe), e em movimento seguem a corrida/direção
      const mw = e.lower ? meleeW * (1 - s.runW) : meleeW;
      if (mw > 0.001) { if (!sampleBone(mc, e.name, mph, _b)) _b.identity(); _a.slerp(_b, mw); }
      // mundo = delta * repouso; local = mundo_pai^-1 * mundo
      // strafe/ré: gira pelve e pernas (e parte da coluna) em torno do eixo vertical; o modelo é espelhado em X, daí o sinal
      const tw = TWIST_LEG.test(e.name) ? 1 : (TWIST[e.name] || 0);
      if (tw && Math.abs(s.legYaw) > 0.001) _a.premultiply(_yaw.setFromAxisAngle(_up, -s.legYaw * tw * s.runW));
      // mira: aplica a rotação acumulada (pelve, pernas e raiz ficam de fora)
      if ((s.aimW > 0.002 || rw) && !e.lower) _a.premultiply(e.name === 'bip01_spine' ? _R[0] : e.name === 'bip01_spine1' ? _R[1] : _R[2]);
      // ombreiras: na pose de tiro o braço cruza o peito e arrastava a ombreira para dentro do torso (buraco).
      // Enquanto a pose de tiro vale, a ombreira acompanha a orientação do peito (spine2) em vez da do braço.
      if (e.name === 'bip01_spine2') _chest.copy(_a);
      else if (PAD.test(e.name) && s.fireW * padK > 0.001) _a.slerp(_chest, s.fireW * padK);
      e.A.copy(_a);
    }
    if (rw && held === 'pistol' && kit) { if ((swap ? pisArmL : pisArmR).ok) reloadPistolArm(rlp); }   // kit: a mão da espada não sai dela
    else if (rw && rl.ok) reloadArms(rw, rlp, null);
    else if (gripVec && rl.ok && primary !== 'bolter' && !(held === 'pistol' && kit) && stSm < 0.3 && !s.melee) reloadArms(GRIP_W, 0, gripVec);   // arma de cone calibrada: a mão esquerda segura o apoio dela
    for (const e of rig) {
      e.W.copy(e.A).multiply(e.restW);
      const pw = e.parent ? e.parent.W : e.parentRestW;
      if (pw) { _pw.copy(pw).invert(); e.bone.quaternion.copy(_pw.multiply(e.W)); }
      else e.bone.quaternion.copy(e.W);
      // ombreira afastada para fora do ombro (direção lateral no espaço do modelo, convertida para o espaço do osso pai)
      if (e.side && e.parent) {
        const pk = s.fireW * padK;
        _v3.set(e.side * PAD_OUT * pk, PAD_UP * pk, -PAD_BACK * pk).applyQuaternion(_pw.copy(e.parent.W).invert());
        if (pisH && e.name === (swap ? 'space_marine_shoulder_pad_l' : 'space_marine_shoulder_pad_r'))_v3.add(_v4.set(0, PAD_R_RAISE * s.runW * (1 - s.stW) * (1 - pk), 0).applyQuaternion(_pw.copy(e.parent.W).invert()));   // pistola: a ombreira direita sobe um pouco (o braço do Sergeant a deixava baixa)
        e.bone.position.copy(e.restPos).add(_v3); e.bone.scale.setScalar(1 + PAD_SCALE * pk);
      }
    }
    // oscilação do quadril (bip01)
    if (hips) {
      sampleRoot(IDLE, s.idle, _v);
      if (s.runW > 0.001) { sampleRoot(RUN, s.run, _v2); _v.lerp(_v2, s.runW); }
      if (stSm > 0.001) {
        sampleRoot(IDLE_M, s.idleM, _v3b);
        if (s.runW > 0.001) { sampleRoot(RUN_M, s.runM, _v2); _v3b.lerp(_v2, s.runW); }
        _v.lerp(_v3b, stSm);
      }
      if (meleeW * (1 - s.runW) > 0.001) { sampleRoot(mc, mph, _v2); _v.lerp(_v2, meleeW * (1 - s.runW)); }   // golpe parado: o quadril acompanha o clipe
      hips.bone.position.copy(hips.restPos).add(_v);
    }
    }

    // passos: cada pé "toca o chão" quando desce até a parte baixa da sua própria oscilação vertical
    if (st.onStep) {
      for (const f of feet) {
        f.bone.getWorldPosition(_fp); const y = _fp.y - root.position.y;
        f.lo = Math.min(y, f.lo + dt * 0.05); f.hi = Math.max(y, f.hi - dt * 0.05);   // extremos recentes (derivam devagar)
        const span = f.hi - f.lo, moving = st.grounded && s.runW > 0.5 && span > 0.06;
        if (f.down && (!moving || y > f.lo + span * 0.5)) f.down = false;
        else if (!f.down && moving && y < f.lo + span * 0.2) { f.down = true; st.onStep(Math.max(0.4, Math.min(st.speed / RUN_REF, 1))); }
      }
    }

    if (muzzleNow) {
      const mz = flash.getWorldPosition(new THREE.Vector3());
      const dir = mz.clone().sub(handBone.getWorldPosition(new THREE.Vector3())).normalize(); // direção do cano
      if (twinOn) { handBone.updateWorldMatrix(true, false); st.onMuzzle(handBone.localToWorld(twin[0].clone()), dir, handBone.localToWorld(twin[1].clone())); }   // dois canos: A causa o dano, B é só visual
      else st.onMuzzle(mz, dir);
    }

    cloakStep(dt, st.groundY);
    hoseStep();
    shadow.position.set(root.position.x, st.groundY + 0.03, root.position.z);
    shadow.scale.setScalar(1 - Math.min((root.position.y - st.groundY) / 5, 0.6));
  }

  setWeapon(weapon, true);
  return {
    root, shadow, update,
    teethPoint,
    swordHit(x, y, z) { worldFx?.burst(x, y, z); },   // power sword: rajada de relâmpagos no acerto (mundo)
    // setLoadout(lo) { applyLoadout(model, lo); },   // customizador desativado
    // posição X/Z do quadril na cena (onde o corpo realmente aparece; a animação/espelho pode deslocá-lo da posição lógica)
    hipsXZ(out) { const e = hips ? hips.bone.matrixWorld.elements : null; return e ? out.set(e[12], e[14]) : null; },
    // centro (cena) da esfera de colisão i (ver HIT_DEFS): segue os ossos animados; null se o osso não existe
    hitPoint(i, out) {
      const d = hitDefs[i]; if (!d.A) return null;
      const e = d.A.matrixWorld.elements;
      out.set(e[12], e[13] + d.up, e[14]);
      if (d.B) { const f = d.B.matrixWorld.elements; out.lerp(_ha.set(f[12], f[13] + d.up, f[14]), d.t); }
      return out;
    },
    get dead() { return !!s.die; },
    // Espada: setWeapon('chainsword'|'bolter') (a espada é a do setMelee); melee('marine:melee_1', rate) toca um golpe (ver MELEE_CLIPS); meleeing = golpe em andamento
    setWeapon: (w, fast = false) => setWeapon(w, false, fast),
    get weapon() { return gun; },
    // arma principal: setPrimary('bolter'|'meltagun'|'multimelta') (as duas últimas exigem loadWeaponAssets()); devolve false se não houver malha para este modelo
    setPrimary, setSidearm, setMelee, get melee() { return meleeId; }, get sidearm() { return sideId; }, get held() { return held; }, get kit() { return kit; }, get primary() { return primary; }, get primaryKey() { return primaryKey; }, get gripPoint() { return gripVec; },   // primaryKey: <família>_<arma> (chave de weapon_calib.json)
    setCharge(f) { chargeGlow = f; },   // 0 = sem carga
    muzzleWorld(out) { return flash ? flash.getWorldPosition(out) : out.set(0, 0, 0); },   // boca do cano da arma atual (cena)
    barrelDir(out) { return flash && handBone ? flash.getWorldPosition(out).sub(handBone.getWorldPosition(_v)).normalize() : out.set(0, 0, 1); },
    melee(clipKey = 'marine:melee_1', rate = 1.4) {
      const clip = (kit && !swap && meleeClips['dow:' + clipKey]) || meleeClips[clipKey];   // kit: versão sem espelho do DoW
      if (!clip || s.die || gun !== 'chainsword' || s.stW < 0.85) return false;   // ainda sacando a espada: espera
      s.melee = { clip, t: 0, rate }; return true;
    },
    get meleeing() { return !!s.melee; },
    get meleePhase() { return s.melee ? s.melee.t / s.melee.clip.duration : -1; },   // progresso (0..1) do golpe em andamento, -1 sem golpe
    get sword() { return sword; },
    // levou um tiro: reinicia o flinch (só se o anterior já passou do pico, para rajadas não travarem o corpo)
    hit() { if (!s.die && s.hurt > 0.35) s.hurt = 0; },
    die() { if (!s.die) { s.melee = null; s.die = DIES[Math.floor(Math.random() * DIES.length)]; s.diePh = 0; s.hurt = 1; } },
    revive() { s.die = null; s.hurt = 1; CL.ready = false; },
  };
}
