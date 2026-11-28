import * as THREE from 'three';
import { psxMaterial, finishTexture } from './psx.js';
import { createSolids } from './solids.js';
import { createEnv } from './env.js';
import { makeWarSkyTexture, WAR_FOG } from './sky.js';

// Cidade em ruínas, de dia, feita SÓ com peças e texturas reais do Dawn of War (ver src/env.js e tools/dow/).
// Mapa 120 × 120 m: grade 3×3 (praça no centro, 8 quarteirões, ruas de 10 m).
//   - perímetro = muralha de módulos finos em x/z = ±58..60
//   - quarteirões: x/z de ±26 a ±58 ; ruas: |x| ou |z| entre 16 e 26 ; praça: ±16
//   - spawn (0, 18) fica na rua sul: a zona em volta fica livre
// Prédios = módulos de parede do DoW (galpão, favela gótica, fábrica, habitação) encostados, com colisão por voxel.
// Único procedural que sobrou: o gradiente do céu (os céus do DoW são todos vermelhos) e as nuvens.

const SKY_TOP = 0x2f74d6, SKY_MID = 0x6fa8e8, HAZE = 0xbcd8ee;
const HALF = 60, IN = 58;
const MAP = 140;                 // área coberta pela textura do chão (m)
const PLANE = 700;               // plano do chão (o resto se estica na borda)
const PX = 2048;                 // resolução da textura do chão
const GAPW = 2.8;                // largura de um vão de porta onde a família não tem módulo de porta

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// famílias de módulos de prédio (todas têm ~13 m de altura)
const FAM = {
  WH: { walls: ['warehouse01_wall_01', 'warehouse01_wall_02', 'warehouse01_wall_03'], door: 'warehouse01_door_01', corner: 'warehouse01_corner_01' },
  GS: { walls: ['gothic_slums_06', 'gothic_slums_doorpiece_01', 'gothic_slums_doorpiece_03', 'gothic_slums_05'], door: 'gothic_slums_doorpiece_02', corner: null },
  FA: { walls: ['factory_wall_02', 'factory_wall_02', 'factory_wall_05'], door: 'factory_door_frame_01', corner: null },
  HB: { walls: ['habblock_apartment_wall_01', 'habblock_apartment_wall_02'], door: null, corner: null },
};
// módulos finos (≤ 2,1 m) para a muralha do perímetro
const PERIM = ['warehouse01_wall_01', 'warehouse01_wall_02', 'warehouse01_wall_03', 'gothic_slums_06', 'gothic_slums_doorpiece_01',
  'gothic_slums_doorpiece_03', 'factory_wall_02', 'habblock_apartment_wall_01', 'barracks_wall_02'];
const WRECKS = ['russ_destroyed_01', 'chimera_02'];
const CONTAINERS = ['dressing_shippingcontainer_01', 'dressing_shippingcontainer_02', 'dressing_shippingcontainer_03'];
const CLUTTER = ['dressing_woodcrate_01', 'dressing_woodcrate_01', 'dressing_oildrum_stack', 'dressing_oildrum_01', 'dressing_sandbags_02',
  'dressing_guard_debris_04', 'gothic_slums_rubble_03'];
const BACK = ['gothic_slums_02', 'gothic_slums_03', 'factory_wall_01', 'government_wall_01', 'warehouse01_wall_01', 'habblock_apartment_wall_02',
  'barracks_wall_01', 'gothic_slums_doorpiece_02', 'government_door_01', 'factory_wall_04'];
const SKYLINE = ['cathedral_wall_01', 'cathedral_wall_02', 'cathedral_corner_01', 'cathedral_corner_02', 'cathedral_corner_03',
  'cathedral_brokenwall_01', 'chapel_door_frame', 'cathedral_deco_wall_01', 'smoke_stack_00', 'smoke_stack_00', 'castle_tower_01',
  'gothic_slums_02', 'factory_wall_04', 'habblock_apartment_wall_02'];

// texturas de chão do DoW (public/models/env/tex)
export const GROUND_TEX = ['det_concrete', 'det_concrete_01', 'det_concrete_02', 'det_concrete_03', 'det_chfloor', 'det_gravel', 'road01', 'road02',
  'street_arrow', 'symbol02', 'symbol03', 'cobble_round', 'rubble04', 'rubble05', 'rubble06', 'rubble07', 'concrete_rubble', 'soot', 'litter01',
  'litter04', 'street_end', 'rubble03_dark'];

// peças DoW que o mapa e o palco do menu usam (main.js baixa só estas)
export const ENV_NAMES = [...new Set([
  ...Object.values(FAM).flatMap((f) => [...f.walls, f.door, f.corner].filter(Boolean)), ...PERIM, ...WRECKS, ...CONTAINERS, ...CLUTTER, ...BACK, ...SKYLINE,
  'dressing_woodcrate_01', 'dressing_oildrum_01', 'dressing_oildrum_stack', 'dressing_oildrum_down', 'cover_sandbags_01', 'cover_sandbags_02',
  'dressing_sandbags_02', 'dressing_sandbags_03', 'dressing_sandbags_04', 'tank_trap_01', 'razorwire_01', 'razorwire_02', 'concrete_fence_01',
  'dressing_lamppost_01', 'dressing_lamppost_03', 'dressing_roadsigns_01', 'dressing_roadsigns_03', 'dressing_powerpoles_01', 'dressing_twistedmetal_01',
  'dressing_ruble_02', 'dressing_ruble_03', 'cover_roadchunk_01', 'russ_destroyed_bits_01', 'marine_statue_broken', 'broken_column_01', 'broken_column_02',
  'broken_column_03', 'fallen_column', 'container_01', 'container_02', 'container_03', 'chapel_pews_01', 'chapel_pews_02', 'temple_key',
  'temple_pillar_00', 'temple_pillar_rubble01', 'temple_pillar_rubble02', 'cathedral_deco_rubble_01', 'cathedral_deco_rubble_02', 'barracks_wall_03',
  'barracks_wall_04', 'habblock_01', 'habblock_02', 'loading_bays_wall_01', 'dressing_gatehouse_archway_01', 'gothic_slums_rubble_01',
  'gothic_slums_rubble_02', 'dressing_corrugated_board_01', 'dressing_foundation_01', 'conservatory_wall_01', 'conservatory_gate_01',
])];

export function buildWorld(scene, env) {
  const solids = createSolids();
  const E = createEnv(scene, solids, env);
  const rnd = mulberry32(40000);
  const R = (a, b) => a + rnd() * (b - a);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const yawAny = () => Math.floor(rnd() * 4);

  scene.background = new THREE.Color(WAR_FOG);
  scene.fog = new THREE.Fog(WAR_FOG, 60, 220);

  // ---- Luz de zona de guerra: dia encoberto por fumaça, luz difusa e acinzentada ----
  scene.add(new THREE.HemisphereLight(0xc2bcb6, 0x4a4036, 2.1));
  const sun = new THREE.DirectionalLight(0xffd2a6, 2.4);
  sun.position.set(-60, 45, -35);
  scene.add(sun);

  // ---- Céu: cúpula com textura pintada por código (fumaça, brasa no horizonte, colunas de incêndio) ----
  const SKY_R = 270;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(SKY_R, 32, 20),
    new THREE.MeshBasicMaterial({ map: makeWarSkyTexture(), side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  const skyRig = new THREE.Group();   // acompanha a câmera: o céu nunca "acaba", em qualquer ponto do mapa/palco
  skyRig.add(sky);
  scene.add(skyRig);

  // =====================================================================
  // Ocupação / sorteio de espaço livre
  // =====================================================================
  const footprints = [];        // pisos internos (pintados no chão)
  const buildingLog = [];       // para diagnóstico: prédios colocados / falhas
  const occupied = [];          // retângulos ocupados
  const greens = [];
  const reserved = { x0: -14, x1: 10, z0: 12, z1: 25 }; // spawn (0,18) e boneco (-8,20)
  const overlap = (a, b, m = 0) => a.x0 - m < b.x1 && a.x1 + m > b.x0 && a.z0 - m < b.z1 && a.z1 + m > b.z0;
  const claim = (r) => { occupied.push(r); return r; };
  const shrink = (r, m) => ({ x0: r.x0 + m, x1: r.x1 - m, z0: r.z0 + m, z1: r.z1 - m });

  // sorteia um retângulo w×d livre dentro de `region`
  function freeSpot(region, w, d, margin = 1.2, tries = 40) {
    if (region.x1 - region.x0 < w + 2 * margin || region.z1 - region.z0 < d + 2 * margin) return null;
    for (let i = 0; i < tries; i++) {
      const cx = R(region.x0 + w / 2 + margin, region.x1 - w / 2 - margin);
      const cz = R(region.z0 + d / 2 + margin, region.z1 - d / 2 - margin);
      const r = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 };
      if (overlap(r, reserved, 1)) continue;
      if (occupied.some((o) => overlap(r, o, margin))) continue;
      return { cx, cz, r };
    }
    return null;
  }
  // peça DoW num espaço livre da região (giro aleatório; devolve o retângulo ocupado ou null)
  function envSpot(region, name, margin = 0.8, o = {}) {
    for (let t = 0; t < 14; t++) {
      const k = yawAny();
      const [w, d] = E.footprint(name, k);
      const s = freeSpot(region, w, d, margin, 3);
      if (!s) continue;
      if (E.conflicts(name, s.cx, s.cz, k, o)) continue;     // não atravessa módulo/peça já colocada
      E.place(name, s.cx, s.cz, k, o);
      claim(s.r);
      return s.r;
    }
    return null;
  }
  const placeWreck = (region, margin = 0.8) => envSpot(region, pick(WRECKS), margin);
  const placeContainer = (region, margin = 0.8) => envSpot(region, pick(CONTAINERS), margin);

  // =====================================================================
  // Prédios de módulos do DoW
  // =====================================================================
  const mod = (n) => E.mod(n);
  const len = (n) => (n === 'GAP' ? GAPW : mod(n).L);
  const sum = (list) => list.reduce((a, n) => a + len(n), 0);
  const maxT = (list) => Math.max(0.5, ...list.filter((n) => n !== 'GAP').map((n) => mod(n).T));
  const shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

  // sorteia as sequências de módulos dos quatro lados (S e W reaproveitam os módulos de N e E: somas iguais)
  function genSides(famKey, nx, nz) {
    const F = FAM[famKey];
    const mk = (n, doors) => {
      const a = [];
      for (let i = 0; i < n; i++) a.push(pick(F.walls));
      for (let d = 0; d < doors; d++) a[Math.floor(rnd() * n)] = F.door ?? 'GAP';
      return a;
    };
    const N0 = mk(nx, 1), E0 = mk(nz, rnd() < 0.6 ? 1 : 0);
    let N = N0, S = shuffle(N0);
    if (F.corner) { N = [F.corner, ...N0, F.corner]; S = [F.corner, ...S, F.corner]; }
    return { fam: famKey, N, S, E: E0, W: shuffle(E0) };
  }
  const dims = (p) => { const tN = maxT(p.N), tS = maxT(p.S); return { Wb: sum(p.N), Db: tN + sum(p.E) + tS, tN, tS }; };

  function placeShell(p, x0, z0) {
    const { Wb, Db, tN, tS } = dims(p);
    const x1 = x0 + Wb, z1 = z0 + Db;
    let c = x0;
    for (const n of p.N) { const L = len(n); if (n !== 'GAP') E.wallPiece(n, 'N', c + L / 2, z0, { flip: rnd() < 0.5 }); c += L; }
    c = x0;
    for (const n of p.S) { const L = len(n); if (n !== 'GAP') E.wallPiece(n, 'S', c + L / 2, z1, { flip: rnd() < 0.5 }); c += L; }
    c = z0 + tN;
    for (const n of p.W) { const L = len(n); if (n !== 'GAP') E.wallPiece(n, 'W', c + L / 2, x0, { flip: rnd() < 0.5 }); c += L; }
    c = z0 + tN;
    for (const n of p.E) { const L = len(n); if (n !== 'GAP') E.wallPiece(n, 'E', c + L / 2, x1, { flip: rnd() < 0.5 }); c += L; }
    return { x0, z0, x1, z1, inner: { x0: x0 + maxT(p.W), x1: x1 - maxT(p.E), z0: z0 + tN, z1: z1 - tS } };
  }

  // tenta encaixar um prédio na região (o maior entre vários sorteios); ancora num canto: 'nw' | 'ne' | 'sw' | 'se'
  function buildingIn(region, anchor, fams, minW = 7, minD = 7) {
    const rw = region.x1 - region.x0, rd = region.z1 - region.z0;
    let best = null;
    for (let t = 0; t < 60; t++) {
      const p = genSides(pick(fams), 1 + Math.floor(rnd() * 5), 1 + Math.floor(rnd() * 5));
      const d = dims(p);
      if (d.Wb > rw || d.Db > rd || d.Wb < minW || d.Db < minD) continue;
      if (!best || d.Wb * d.Db > best.d.Wb * best.d.Db) best = { p, d };
    }
    if (!best) { buildingLog.push({ fail: true, region, fams }); return null; }
    const x0 = anchor[1] === 'w' ? region.x0 : region.x1 - best.d.Wb;
    const z0 = anchor[0] === 'n' ? region.z0 : region.z1 - best.d.Db;
    const b = placeShell(best.p, x0, z0);
    buildingLog.push({ x0: +b.x0.toFixed(1), x1: +b.x1.toFixed(1), z0: +b.z0.toFixed(1), z1: +b.z1.toFixed(1), fam: best.p.fam });
    claim({ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1 });
    footprints.push({ ...b.inner, kind: 'tile' });
    furnish(b.inner);
    return b;
  }

  // divisórias de concreto (com passagens de 2,4 m), contêineres e entulho dentro do prédio
  function partition(r) {
    const w = r.x1 - r.x0, d = r.z1 - r.z0, alongZ = w >= d;
    const span = alongZ ? d : w;
    const n = Math.max(1, Math.floor((span + 2.4) / 8.4));
    const used = n * 6 + (n - 1) * 2.4;
    const off = (span - used) / 2;
    const fixed = alongZ ? r.x0 + 4.5 + rnd() * Math.max(0.1, w - 9) : r.z0 + 4.5 + rnd() * Math.max(0.1, d - 9);
    for (let i = 0; i < n; i++) {
      const c = (alongZ ? r.z0 : r.x0) + off + 3 + i * 8.4;
      if (alongZ) { if (E.tryPlace('concrete_fence_01', fixed, c, 0)) claim({ x0: fixed - 0.8, x1: fixed + 0.8, z0: c - 3, z1: c + 3 }); }
      else if (E.tryPlace('concrete_fence_01', c, fixed, 1)) claim({ x0: c - 3, x1: c + 3, z0: fixed - 0.8, z1: fixed + 0.8 });
    }
  }
  function furnish(inner) {
    const w = inner.x1 - inner.x0, d = inner.z1 - inner.z0;
    if (w < 3 || d < 3) return;
    if (Math.max(w, d) >= 13 && rnd() < 0.8) partition(inner);
    const room = shrink(inner, 1.8);               // longe das paredes: portas e vãos ficam livres
    if (w * d > 120) placeContainer(room, 0.8);
    if (w * d > 230) placeContainer(room, 0.8);
    const n = 3 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) envSpot(room, pick(CLUTTER), 0.7);
    if (w * d > 150 && rnd() < 0.6) envSpot(room, 'dressing_twistedmetal_01', 0.8);
  }

  // pátio: contêineres, destroços, caixotes, abrigos de concreto, muros baixos de tijolo
  function yardProps(r) {
    if (r.x1 - r.x0 < 5 || r.z1 - r.z0 < 5) return;
    placeContainer(r); placeWreck(r);
    if (rnd() < 0.7) envSpot(r, pick(['habblock_01', 'habblock_02']), 0.8);
    if (rnd() < 0.6) envSpot(r, pick(['barracks_wall_03', 'barracks_wall_04']), 1.0);
    for (let i = 0; i < 3; i++) envSpot(r, pick(['dressing_woodcrate_01', 'dressing_woodcrate_01', 'dressing_oildrum_stack']), 0.6);
    envSpot(r, pick(['cover_sandbags_01', 'dressing_sandbags_02', 'dressing_sandbags_03']), 0.6);
    envSpot(r, pick(['gothic_slums_rubble_01', 'gothic_slums_rubble_02', 'dressing_ruble_02']), 0.6);
  }
  // beco estreito: caixotes e barris em fila, deixando passagem
  function alleyProps(r) {
    const left = rnd() < 0.5;
    for (let z = r.z0 + 4; z < r.z1 - 3; z += R(6, 10)) {
      const name = pick(['dressing_woodcrate_01', 'dressing_oildrum_01', 'dressing_oildrum_stack']);
      const [w] = E.footprint(name, 0);
      const x = left ? r.x0 + w / 2 + 0.25 : r.x1 - w / 2 - 0.25;
      E.tryPlace(name, x, z, 0);
    }
    claim(r);
  }

  // ---- Muralha do perímetro: módulos finos do DoW (face externa em ±60), com colisão ----
  for (const side of ['N', 'S', 'W', 'E']) {
    const ns = side === 'N' || side === 'S';
    const lo = ns ? -HALF - 2 : -IN, hi = ns ? HALF + 2 : IN;
    const line = side === 'N' || side === 'W' ? -HALF : HALF;
    let c = lo;
    while (hi - c > 0.4) {
      const rem = hi - c;
      const cands = PERIM.filter((n) => mod(n).L <= rem + 0.15);
      const n = cands.length ? pick(cands) : 'warehouse01_corner_01';   // restos: pilares de 1,6 m
      const L = mod(n).L;
      if (L > rem + 0.15) break;
      E.wallPiece(n, side, c + L / 2, line, { flip: rnd() < 0.5 });
      c += L;
    }
  }

  // ---- Quarteirões ----
  const blockRegion = (ix, iz) => {
    const cx = ix * 42, cz = iz * 42;
    const x0 = cx - 16, x1 = cx + 16, z0 = cz - 16, z1 = cz + 16;
    return {
      x0: x0 + (x0 <= -IN ? 1.0 : 1.5), x1: x1 - (x1 >= IN ? 1.0 : 1.5),
      z0: z0 + (z0 <= -IN ? 1.0 : 1.5), z1: z1 - (z1 >= IN ? 1.0 : 1.5),
    };
  };
  const ALLF = ['WH', 'GS', 'FA', 'HB'];

  // A: dois prédios com beco de 3 m entre eles + pátio
  function recipeA(r) {
    const w = r.x1 - r.x0;
    const west = { x0: r.x0, x1: r.x0 + w * 0.6, z0: r.z0, z1: r.z1 };
    const b1 = buildingIn(west, 'nw', ALLF);
    const ex0 = (b1 ? b1.x1 : west.x1) + 3;
    const east = { x0: ex0, x1: r.x1, z0: r.z0, z1: r.z1 };
    buildingIn(east, rnd() < 0.5 ? 'ne' : 'se', ALLF, 6, 6);
    if (b1) alleyProps({ x0: b1.x1, x1: ex0, z0: r.z0, z1: r.z1 });
    yardProps(east);
    if (b1 && b1.z1 < r.z1 - 6) yardProps({ x0: r.x0, x1: b1.x1, z0: b1.z1 + 0.5, z1: r.z1 });
  }
  // B: um prédio grande + dois menores empilhados
  function recipeB(r) {
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    const west = { x0: r.x0, x1: r.x0 + w * 0.54, z0: r.z0, z1: r.z1 };
    const b1 = buildingIn(west, 'nw', ALLF);
    const ex0 = (b1 ? b1.x1 : west.x1) + 2.5;
    buildingIn({ x0: ex0, x1: r.x1, z0: r.z0, z1: r.z0 + d / 2 - 1.25 }, 'nw', ['WH', 'GS', 'HB'], 6, 6);
    buildingIn({ x0: ex0, x1: r.x1, z0: r.z0 + d / 2 + 1.25, z1: r.z1 }, 'sw', ['WH', 'GS', 'HB'], 6, 6);
    if (b1) alleyProps({ x0: b1.x1, x1: ex0, z0: r.z0, z1: r.z1 });
    yardProps({ x0: ex0, x1: r.x1, z0: r.z0, z1: r.z1 });
  }
  // C: galpão grande (fábrica) com pátio de carga ao lado
  function recipeC(r) {
    const west = rnd() < 0.5;
    const hall = { x0: west ? r.x0 + 6 : r.x0, x1: west ? r.x1 : r.x1 - 6, z0: r.z0, z1: r.z1 };
    buildingIn(hall, west ? 'ne' : 'nw', ['FA', 'WH'], 14, 14);
    yardProps({ x0: west ? r.x0 : r.x1 - 6.5, x1: west ? r.x0 + 6.5 : r.x1, z0: r.z0, z1: r.z1 });
  }
  // E: depósito militar / pátio de carga — contêineres, blindados, ninhos de sacos de areia, muros baixos
  function recipeE(r) {
    const dock = freeSpot(r, 23.8, 7.3, 1.0);
    if (dock) { E.place('loading_bays_wall_01', dock.cx, dock.cz, 0); claim(dock.r); }
    for (let i = 0; i < 4; i++) placeContainer(r, 1.2);
    for (let i = 0; i < 2; i++) placeWreck(r, 1.2);
    envSpot(r, 'dressing_sandbags_03', 1.0); envSpot(r, 'dressing_sandbags_04', 1.0);
    for (let i = 0; i < 2; i++) envSpot(r, pick(['barracks_wall_03', 'barracks_wall_04']), 1.2);
    for (let i = 0; i < 2; i++) envSpot(r, pick(['habblock_01', 'habblock_02']), 1.0);
    for (let i = 0; i < 6; i++) envSpot(r, pick(['dressing_woodcrate_01', 'dressing_oildrum_stack', 'dressing_oildrum_01']), 0.8);
    envSpot(r, 'tank_trap_01', 0.8);
    envSpot(r, 'gothic_slums_rubble_01', 0.8);
    greens.push({ ...r });
  }

  // ---- Catedral (quarteirão norte): paredes góticas com arcobotantes, nave com bancos, altar, entulho ----
  function cathedral(r) {
    claim({ ...r });
    // paredes laterais: arcobotantes para fora; o espaço entre elas é a nave (~9 m)
    const seq = ['cathedral_wall_01', 'cathedral_brokenwall_01'];
    for (const side of ['W', 'E']) {
      let c = r.z0 + 0.5;
      for (const n of (side === 'W' ? seq : seq.slice().reverse())) {
        E.wallPiece(n, side, c + mod(n).L / 2, side === 'W' ? r.x0 : r.x1);
        c += mod(n).L;
      }
    }
    const nave = { x0: -4.3, x1: 4.3, z0: r.z0 + 0.5, z1: r.z0 + 0.5 + 26 };
    footprints.push({ ...nave, kind: 'nave' });
    E.place('temple_key', 0, nave.z0 + 3.2, 0);                      // altar
    for (let i = 0; i < 3; i++) {                                    // bancos
      const z = nave.z0 + 9 + i * 4.4;
      if (rnd() < 0.3) E.place('chapel_pews_02', R(-1.5, 1.5), z, yawAny());
      else E.place('chapel_pews_01', 0, z, rnd() < 0.5 ? 0 : 2);
    }
    for (const n of ['cathedral_deco_rubble_02', 'temple_pillar_rubble01', 'temple_pillar_rubble02']) envSpot(nave, n, 0.3);
    greens.push({ x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 });
  }

  const recipes = {
    '-1,-1': recipeB, '0,-1': cathedral, '1,-1': recipeC,
    '-1,0': recipeC, '1,0': recipeA,
    '-1,1': recipeA, '0,1': recipeE, '1,1': recipeB,
  };
  for (const [key, fn] of Object.entries(recipes)) {
    const [ix, iz] = key.split(',').map(Number);
    fn(blockRegion(ix, iz));
  }

  // ---- Praça central ----
  E.place('marine_statue_broken', 0, 0, 0);
  claim({ x0: -7.8, x1: 7.8, z0: -7.5, z1: 7.5 });
  E.place('dressing_gatehouse_archway_01', 0, -14.6, 0);                 claim({ x0: -17.5, x1: 17.5, z0: -16, z1: -13.3 });
  E.place('russ_destroyed_01', -4, -10.5, 1);                     claim({ x0: -7.5, x1: -0.5, z0: -13.5, z1: -7.6 });
  E.place('chimera_02', 5.5, -10.5, 0);                                  claim({ x0: 2.5, x1: 8.5, z0: -14, z1: -7 });
  E.place('fallen_column', 13, -6.5, 0);                                 claim({ x0: 8.3, x1: 17.7, z0: -10, z1: -3 });
  E.place('russ_destroyed_01', -12.5, -2.5, 0);                          claim({ x0: -15.2, x1: -9.8, z0: -5.8, z1: 0.8 });
  E.place('broken_column_01', 14, 5, 0);                                 claim({ x0: 12.4, x1: 15.6, z0: 3.4, z1: 6.6 });
  E.place('broken_column_02', -13.5, 5.5, 0);                            claim({ x0: -15.1, x1: -11.9, z0: 3.9, z1: 7.1 });
  E.place('dressing_sandbags_04', 12, 10, 1);                            claim({ x0: 9.2, x1: 14.8, z0: 7, z1: 13 });
    for (const x of [-9, -1, 6.5]) E.place('concrete_fence_01', x, 11, 1); // cercas junto ao spawn (passagens de 2 m)
  greens.push({ x0: -16, x1: 16, z0: -16, z1: 16 });

  // ---- Ruas: blindados destruídos, barricadas, contêineres e postes (fora da zona do spawn) ----
  const lanes = [
    { alongX: true, c: 21 }, { alongX: true, c: -21 }, { alongX: false, c: 21 }, { alongX: false, c: -21 },
  ];
  const streetObjs = [];
  for (const ln of lanes) {
    for (let p = -50; p < 50; p += R(14, 19)) {
      if (Math.abs(p - 21) < 8 || Math.abs(p + 21) < 8) continue;   // cruzamentos
      const off = R(-2, 2);
      const cx = ln.alongX ? p : ln.c + off, cz = ln.alongX ? ln.c + off : p;
      const r = { x0: cx - 4.2, x1: cx + 4.2, z0: cz - 4.2, z1: cz + 4.2 };
      if (overlap(r, reserved, 1.5)) continue;
      streetObjs.push(r);
      const k = rnd(), yawAlong = ln.alongX ? 1 : 0;
      if (k < 0.4) E.tryPlace(pick(WRECKS), cx, cz, yawAlong + (rnd() < 0.5 ? 0 : 2));
      else if (k < 0.55) E.tryPlace('cover_sandbags_02', cx, cz, yawAny());
      else if (k < 0.75) {       // linha de ouriços de aço com arame farpado atrás
        for (let q = -1; q <= 1; q++) E.tryPlace('tank_trap_01', ln.alongX ? cx : ln.c + off + q * 3.4, ln.alongX ? ln.c + off + q * 3.4 : cz, yawAny());
        E.place('razorwire_01', ln.alongX ? cx + 3.3 : ln.c + off, ln.alongX ? ln.c + off : cz + 3.3, ln.alongX ? 1 : 0, { collide: false });
      } else {                   // cerca de concreto de um lado, ouriço de aço do outro, contêiner atrás
        const q = rnd() < 0.5 ? -1 : 1;
        E.tryPlace('concrete_fence_01', ln.alongX ? cx : ln.c + off + q * 2.9, ln.alongX ? ln.c + off + q * 2.9 : cz, ln.alongX ? 0 : 1);
        E.tryPlace('tank_trap_01', ln.alongX ? cx : ln.c + off - q * 3.4, ln.alongX ? ln.c + off - q * 3.4 : cz, yawAny());
        E.tryPlace(pick(CONTAINERS), ln.alongX ? cx + 7 : ln.c + off - q * 3.4, ln.alongX ? ln.c + off - q * 3.4 : cz + 7, yawAlong);
      }
    }
  }
  // postes de luz nas calçadas, braço apontando para o meio da rua
  for (const ln of lanes) {
    for (let p = -54; p < 54; p += 17) {
      if (Math.abs(p - 21) < 7 || Math.abs(p + 21) < 7) continue;
      for (const s of [-1, 1]) {
        if (rnd() < 0.35) continue;
        const x = ln.alongX ? p + R(-2, 2) : ln.c + s * 5.7, z = ln.alongX ? ln.c + s * 5.7 : p + R(-2, 2);
        const r = { x0: x - 1.5, x1: x + 1.5, z0: z - 1.5, z1: z + 1.5 };
        if (overlap(r, reserved, 1) || occupied.some((o) => overlap(r, o, 0.2)) || streetObjs.some((o) => overlap(r, o, 0.2))) continue;
        if (!E.placeFacing(rnd() < 0.7 ? 'dressing_lamppost_01' : 'dressing_lamppost_03', x, z, ln.alongX ? 0 : -s, ln.alongX ? -s : 0, { onlyIfFree: true })) continue;
        claim(r);
      }
    }
  }
  // placas e postes de energia nos cruzamentos
  for (const [x, z] of [[26.3, 26.3], [-26.3, 26.3], [26.3, -26.3], [-26.3, -26.3], [16.7, -16.7], [-16.7, -16.7]]) {
    const r = { x0: x - 1, x1: x + 1, z0: z - 1, z1: z + 1 };
    if (overlap(r, reserved, 1) || occupied.some((o) => overlap(r, o, 0.2))) continue;
    if (!E.placeFacing(pick(['dressing_roadsigns_03', 'dressing_powerpoles_01']), x, z, -Math.sign(x), -Math.sign(z), { onlyIfFree: true })) continue;
    claim(r);
  }
  // entulho solto nas ruas
  for (let i = 0; i < 18; i++) {
    const alongX = rnd() < 0.5, c = pick([-21, 21]);
    const cx = alongX ? R(-52, 52) : c + R(-4, 4), cz = alongX ? c + R(-4, 4) : R(-52, 52);
    if (Math.abs(cx) < 17 && Math.abs(cz) < 17) continue;
    const rr2 = { x0: cx - 3, x1: cx + 3, z0: cz - 3, z1: cz + 3 };
    if (overlap(rr2, reserved, 1) || occupied.some((o) => overlap(rr2, o, 0.3)) || streetObjs.some((o) => overlap(rr2, o, 0.5))) continue;
    if (!E.tryPlace(pick(['dressing_twistedmetal_01', 'cover_roadchunk_01', 'dressing_guard_debris_04', 'dressing_ruble_02', 'dressing_ruble_03']), cx, cz, yawAny())) continue;
    streetObjs.push(rr2);
  }

  // ---- Fundo da cidade (só visual): fachadas logo além da muralha, de frente para o centro ----
  for (const side of ['N', 'S', 'W', 'E']) {
    const inward = { N: 'S', S: 'N', W: 'E', E: 'W' }[side];
    const line = side === 'N' || side === 'W' ? -(HALF + 4) : HALF + 4;
    for (let c = -HALF - 12; c < HALF + 12;) {
      const n = pick(BACK), L = mod(n).L;
      E.wallPiece(n, inward, c + L / 2, line, { collide: false, flip: rnd() < 0.5 });
      c += L + R(0, 2.5);
    }
  }
  // ---- Horizonte: catedrais, torres e chaminés arruinadas (só visual) ----
  const towers = [];
  for (let tries = 0; tries < 800 && towers.length < 24; tries++) {
    const a = rnd() * Math.PI * 2, d = R(100, 175), name = pick(SKYLINE);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (towers.some((q) => Math.hypot(q.x - x, q.z - z) < 30)) continue;
    towers.push({ x, z });
    E.place(name, x, z, yawAny(), { collide: false });
  }

  E.finish();

  // =====================================================================
  // Chão: UMA textura pintada com as texturas e decalques urbanos do DoW
  //   (concreto rachado nas ruas e calçadas, piso ornamental imperial na praça e na nave, estrada com faixa, cruzamentos,
  //    símbolos imperiais, entulho, fuligem, lixo)
  // =====================================================================
  const S = PX / MAP, O = MAP / 2;
  const cv = document.createElement('canvas');
  cv.width = cv.height = PX;
  const g = cv.getContext('2d');
  const vis = env.visual;
  const img = (n) => (vis ? env.tex[n] : null);
  const px = (x) => Math.round((x + O) * S);
  // retângulo preenchido com um padrão repetido (tile em metros) ou, sem textura, com cor
  const fillTex = (name, x0, z0, x1, z1, tile, fallback = '#666') => {
    const im = img(name);
    const X = px(x0), Z = px(z0), W = Math.max(1, px(x1) - X), H = Math.max(1, px(z1) - Z);
    if (im) {
      g.save();
      g.beginPath(); g.rect(X, Z, W, H); g.clip();
      const pat = g.createPattern(im, 'repeat');
      const s = (tile * S) / im.width;
      pat.setTransform(new DOMMatrix([s, 0, 0, s, X % (tile * S), Z % (tile * S)]));
      g.fillStyle = pat;
      g.fillRect(X, Z, W, H);
      g.restore();
    } else { g.fillStyle = fallback; g.fillRect(X, Z, W, H); }
  };
  // decalque centrado em (cx,cz), w×h metros, girado (rad), com opacidade
  const decal = (name, cx, cz, w, h, rot = 0, alpha = 1) => {
    const im = img(name);
    if (!im) return;
    g.save();
    g.translate(px(cx), px(cz)); g.rotate(rot); g.globalAlpha = alpha;
    g.drawImage(im, (-w / 2) * S, (-h / 2) * S, w * S, h * S);
    g.restore();
  };
  const shade = (x0, z0, x1, z1, col, a) => { g.save(); g.globalAlpha = a; g.fillStyle = col; g.fillRect(px(x0), px(z0), px(x1) - px(x0), px(z1) - px(z0)); g.restore(); };

  fillTex('det_gravel', -O, -O, O, O, 6, '#5c5242');                    // terra cinzenta fora da cidade
  fillTex('det_concrete_03', -IN, -IN, IN, IN, 8, '#444');               // ruas
  for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
    if (!ix && !iz) continue;
    const cx = ix * 42, cz = iz * 42;
    fillTex('det_concrete_01', cx - 16, cz - 16, cx + 16, cz + 16, 8, '#777');   // calçadas / quarteirões
    shade(cx - 16, cz - 16, cx + 16, cz - 15.7, '#000', 0.5); shade(cx - 16, cz + 15.7, cx + 16, cz + 16, '#000', 0.5);
    shade(cx - 16, cz - 16, cx - 15.7, cz + 16, '#000', 0.5); shade(cx + 15.7, cz - 16, cx + 16, cz + 16, '#000', 0.5);
  }
  // estradas: o decalque de pista (faixa amarela) a cada 10 m, cruzamentos com faixa de pedestre
  for (const c of [-21, 21]) for (let p = -53; p <= 53; p += 10) {
    if (Math.abs(p - 21) < 6 || Math.abs(p + 21) < 6) continue;
    decal('road01', p, c, 10, 10, Math.PI / 2, 1);                        // rua ao longo de x
    decal('road01', c, p, 10, 10, 0, 1);                                  // rua ao longo de z
  }
  for (const x of [-21, 21]) for (const z of [-21, 21]) decal('road02', x, z, 10, 10, 0, 1);
  decal('street_arrow', 0, 20.5, 6, 3, -Math.PI / 2, 0.9);                // seta com caveira apontando para a praça
  // praça: piso ornamental imperial, medalhão em volta da estátua, aquilas pintadas
  fillTex('det_chfloor', -16, -16, 16, 16, 4, '#8a7e6a');
  decal('cobble_round', 0, 0, 18, 18, 0, 1);
  for (const [x, z, r] of [[-11, 12, 0], [11, 12, 0], [-11, -12, Math.PI], [11, -12, Math.PI]]) decal('symbol02', x, z, 9, 4.5, r, 0.85);
  // pisos internos: concreto em painéis; nave com piso ornamental
  for (const f of footprints) {
    if (f.kind === 'nave') fillTex('det_chfloor', f.x0, f.z0, f.x1, f.z1, 3, '#7a6e5c');
    else fillTex('det_concrete', f.x0, f.z0, f.x1, f.z1, 5, '#555');
  }
  // entulho, fuligem e lixo espalhados (sem cair em cima do spawn)
  const rubbleTex = ['rubble04', 'rubble05', 'rubble06', 'rubble07', 'concrete_rubble', 'rubble03_dark'];
  for (let i = 0; i < 70; i++) {
    const x = R(-IN, IN), z = R(-IN, IN);
    if (Math.abs(x) < 7 && Math.abs(z - 18) < 6) continue;
    decal(pick(rubbleTex), x, z, R(5, 11), R(5, 11), R(0, 6.28), 0.85);
  }
  for (let i = 0; i < 28; i++) decal('soot', R(-IN, IN), R(-IN, IN), R(5, 12), R(5, 12), R(0, 6.28), 0.7);
  for (let i = 0; i < 40; i++) decal(pick(['litter01', 'litter04']), R(-IN, IN), R(-IN, IN), R(4, 7), R(4, 7), R(0, 6.28), 0.9);
  for (let i = 0; i < 10; i++) decal('street_end', R(-IN, IN), R(-IN, IN), R(6, 10), R(6, 10), R(0, 6.28), 0.7);
  // borda externa chapada: o resto do plano se estica a partir dela sem listras
  fillTex('det_gravel', -O, -O, O, -O + 0.9, 6, '#5c5242'); fillTex('det_gravel', -O, O - 0.9, O, O, 6, '#5c5242');
  fillTex('det_gravel', -O, -O, -O + 0.9, O, 6, '#5c5242'); fillTex('det_gravel', O - 0.9, -O, O, O, 6, '#5c5242');

  const floorTex = finishTexture(cv, 1);
  floorTex.wrapS = floorTex.wrapT = THREE.ClampToEdgeWrapping;
  floorTex.magFilter = THREE.LinearFilter;
  floorTex.minFilter = THREE.LinearMipmapLinearFilter;
  floorTex.generateMipmaps = true;
  floorTex.anisotropy = 4;
  const rep = PLANE / MAP;
  floorTex.repeat.set(rep, rep);
  floorTex.offset.set((1 - rep) / 2, (1 - rep) / 2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(PLANE, PLANE), psxMaterial({ map: floorTex }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  function update(t, camera) {
    if (camera) skyRig.position.copy(camera.position);
    sky.rotation.y = t * 0.003;   // a fumaça deriva devagar
  }

  return {
    colliders: solids.colliders, near: solids.near, raycast: solids.raycast, insideSolid: solids.insideSolid, update,
    bounds: IN, spawn: new THREE.Vector3(0, 0, 18), debugEnv: E.placed, debugBuildings: buildingLog,
  };
}
