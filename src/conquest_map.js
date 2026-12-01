import * as THREE from 'three';
import { psxMaterial, finishTexture } from './psx.js';
import { createSolids } from './solids.js';
import { createEnv } from './env.js';
import { makeWarSkyTexture, WAR_FOG } from './sky.js';

// Mapa do modo Conquista: 200 × 200 m, SÓ peças e texturas que o mapa da cidade já carrega (ENV_NAMES / GROUND_TEX de world.js).
// O Imperium nasce ao sul (z > 0), o Chaos ao norte, como no mapa da cidade. Cinco pontos: dois de cada lado e o central.
// Terreno plano (não há buraco no chão): as trincheiras são corredores de sacos de areia (1,1 m, altura do peito) com traversas em zigue-zague,
// e os pontos são anéis de sacos com uma carcaça no meio. No meio do mapa fica a terra de ninguém, com restos de blindados, arame e concreto.

export const CQ_HALF = 98;   // limite jogável (±)
export const CQ_ZONES = {    // onde cada time nasce
  loyal: { x0: -16, x1: 16, z0: 80, z1: 93 },
  chaos: { x0: -16, x1: 16, z0: -93, z1: -80 },
};
export const CQ_POINTS = [   // start: dono inicial
  { id: 'A', name: 'Alpha', x: -50, z: -52, r: 10, start: 'chaos' },
  { id: 'B', name: 'Bravo', x: 50, z: -52, r: 10, start: 'chaos' },
  { id: 'C', name: 'Charlie', x: 0, z: 0, r: 12, start: null },
  { id: 'D', name: 'Delta', x: -50, z: 52, r: 10, start: 'loyal' },
  { id: 'E', name: 'Echo', x: 50, z: 52, r: 10, start: 'loyal' },
];
export const CQ_COLORS = { loyal: 0x3d78d8, chaos: 0xc43a2a, neutral: 0xd8cfc0 };

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SB = 'cover_sandbags_01';        // 2,2 × 0,8 × 1,1 m: ao longo de x com yaw 0
const FENCE = 'concrete_fence_01';     // 0,9 × 2,7 × 6,0 m: ao longo de z com yaw 0
const WRECKS = ['russ_destroyed_01', 'chimera_02'];
const BOXES = ['dressing_shippingcontainer_01', 'dressing_shippingcontainer_02', 'dressing_shippingcontainer_03'];
const LOW = ['cover_roadchunk_01', 'cover_roadchunk_01', 'dressing_ruble_02', 'gothic_slums_rubble_01', 'dressing_sandbags_03'];
const SMALL = ['dressing_woodcrate_01', 'dressing_oildrum_stack', 'dressing_oildrum_01', 'dressing_sandbags_02', 'dressing_twistedmetal_01'];
const WIRE = ['tank_trap_01', 'tank_trap_01', 'razorwire_01', 'razorwire_02'];
const RUIN = ['broken_column_01', 'broken_column_02', 'fallen_column', 'temple_pillar_00', 'temple_pillar_rubble01'];
const SKYLINE = ['cathedral_wall_01', 'cathedral_wall_02', 'cathedral_corner_01', 'cathedral_brokenwall_01', 'smoke_stack_00', 'castle_tower_01',
  'factory_wall_04', 'habblock_apartment_wall_02', 'gothic_slums_02', 'warehouse01_wall_01'];
const GROUND = ['det_gravel', 'det_concrete_01', 'det_concrete_02', 'rubble04', 'rubble05', 'rubble06', 'rubble07', 'concrete_rubble', 'soot', 'litter01',
  'litter04', 'det_concrete_03', 'symbol02', 'cobble_round', 'rubble03_dark'];

// `group` recebe tudo (luz, céu, chão, peças): o main liga/desliga o mapa inteiro com group.visible.
export function buildConquestWorld(group, env) {
  const solids = createSolids();
  const E = createEnv(group, solids, env);
  const rnd = mulberry32(51515);
  const R = (a, b) => a + rnd() * (b - a);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

  group.add(new THREE.HemisphereLight(0xc2bcb6, 0x4a4036, 2.1));
  const sun = new THREE.DirectionalLight(0xffd2a6, 2.4);
  sun.position.set(-60, 45, -35);
  group.add(sun);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(270, 32, 20),
    new THREE.MeshBasicMaterial({ map: makeWarSkyTexture(), side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  const skyRig = new THREE.Group();
  skyRig.add(sky);
  group.add(skyRig);

  // ---- espaço ocupado (para o entulho solto não cair em cima de trincheira, ponto ou spawn) ----
  const occ = [];
  const claim = (x0, x1, z0, z1) => occ.push({ x0, x1, z0, z1 });
  const hits = (r, m = 0) => occ.some((o) => r.x0 - m < o.x1 && r.x1 + m > o.x0 && r.z0 - m < o.z1 && r.z1 + m > o.z0);
  for (const z of Object.values(CQ_ZONES)) claim(z.x0 - 8, z.x1 + 8, z.z0 - 6, z.z1 + 6);
  const trenchRects = [];     // para pintar o piso das trincheiras

  // ---- peças em linha ----
  // corrida de sacos de areia ao longo de x (z fixo) ou de z (x fixo); gaps = trechos [t0,t1] em metros a partir do início, sem sacos
  function sbRun(x0, z0, x1, z1, gaps = []) {
    const horiz = Math.abs(z1 - z0) < 1e-6, L = horiz ? Math.abs(x1 - x0) : Math.abs(z1 - z0), step = 2.2;
    const a = horiz ? Math.min(x0, x1) : Math.min(z0, z1);
    for (let i = 0; i < Math.floor(L / step); i++) {
      const t = (i + 0.5) * step;
      if (gaps.some(([g0, g1]) => t + step / 2 > g0 && t - step / 2 < g1)) continue;
      if (horiz) E.place(SB, a + t, z0, 0); else E.place(SB, x0, a + t, 1);
    }
  }
  const fenceRun = (x0, z0, x1, z1) => {   // muro de concreto (2,7 m) ao longo de x ou z
    const horiz = Math.abs(z1 - z0) < 1e-6, L = horiz ? Math.abs(x1 - x0) : Math.abs(z1 - z0), a = horiz ? Math.min(x0, x1) : Math.min(z0, z1);
    for (let t = 3; t < L + 2.9; t += 6) { const c = Math.min(t, L - 0.0); if (horiz) E.place(FENCE, a + c, z0, 1); else E.place(FENCE, x0, a + c, 0); }
  };

  // trincheira ao longo de x entre x0 e x1, no eixo zc: duas linhas de sacos a `w` m uma da outra, com travessias a cada ~24 m
  // e traversas (blocos curtos alternando de lado) a cada ~12 m, que forçam o zigue-zague e cortam o tiro ao longo do corredor
  function trench(x0, x1, zc, w = 3.6, phase = 0) {
    const L = x1 - x0, cross = [];
    for (let t = 12 + phase; t < L - 6; t += 24) cross.push(t);
    const gaps = cross.map((t) => [t - 1.6, t + 1.6]);
    sbRun(x0, zc - w / 2, x1, zc - w / 2, gaps);
    sbRun(x0, zc + w / 2, x1, zc + w / 2, gaps);
    let side = 1;
    for (let t = 6 + phase; t < L - 3; t += 12) {
      if (cross.some((c) => Math.abs(c - t) < 3.2)) continue;
      E.place(SB, x0 + t, zc + side * (w / 2 - 1.1), 1);
      side = -side;
    }
    claim(x0 - 1, x1 + 1, zc - w / 2 - 1.5, zc + w / 2 + 1.5);
    trenchRects.push({ x0, x1, z0: zc - w / 2, z1: zc + w / 2 });
  }

  // anel de sacos em volta de um ponto (lado 2*h, uma abertura de 3,2 m no meio de cada lado) + peça central
  function ring(px, pz, h = 7) {
    const g = [[h - 1.6, h + 1.6]];
    sbRun(px - h, pz - h, px + h, pz - h, g); sbRun(px - h, pz + h, px + h, pz + h, g);
    sbRun(px - h, pz - h, px - h, pz + h, g); sbRun(px + h, pz - h, px + h, pz + h, g);
    claim(px - h - 2, px + h + 2, pz - h - 2, pz + h + 2);
  }
  const center = (name, x, z, yaw = 0) => { if (!E.conflicts(name, x, z, yaw)) E.place(name, x, z, yaw); };

  // ---- limite do mapa: muro de concreto contínuo (alto demais para pular) ----
  const B = 99.5;
  fenceRun(-B, -B, -B, B); fenceRun(B, -B, B, B); fenceRun(-B, -B, B, -B); fenceRun(-B, B, B, B);

  // ---- bases: fileira de sacos atrás do spawn e de frente, com vãos ----
  for (const [zz, zf] of [[96, 78], [-96, -78]]) {
    sbRun(-20, zz, 20, zz, [[0, 4], [36, 40]]);
    sbRun(-20, zf, -7, zf); sbRun(7, zf, 20, zf);
  }
  claim(-22, 22, 76, 98); claim(-22, 22, -98, -76);

  // ---- trincheiras: linha de frente (z = ±24) e retaguarda (z = ±70), dos dois lados do centro ----
  trench(-90, -18, 24, 3.6, 0); trench(18, 90, 24, 3.6, 6);
  trench(-90, -18, -24, 3.6, 6); trench(18, 90, -24, 3.6, 0);
  trench(-86, -26, 70, 3.6, 3); trench(26, 86, 70, 3.6, 9);
  trench(-86, -26, -70, 3.6, 9); trench(26, 86, -70, 3.6, 3);

  // ---- pontos de captura ----
  ring(-50, -52); ring(50, -52); ring(-50, 52); ring(50, 52);
  center('russ_destroyed_01', -50, -52, 1); center('dressing_shippingcontainer_03', 47, -52, 1); center('dressing_shippingcontainer_01', 53, -50, 1); center('cover_roadchunk_01', 50, -57, 0);
  center('chimera_02', -50, 52, 0); center('dressing_shippingcontainer_01', 47, 52, 1); center('dressing_shippingcontainer_02', 53, 52, 1);
  for (const [x, z] of [[-50, -52], [50, -52], [-50, 52], [50, 52]]) {   // um pouco de dressing dentro de cada anel
    for (let i = 0; i < 2; i++) { const a = R(0, 6.28), d = R(4, 5.6); const n = pick(SMALL), px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d; if (!E.conflicts(n, px, pz, 0)) E.place(n, px, pz, Math.floor(R(0, 4))); }
  }
  // centro: portal de pedra largo (passa-se pelo vão) + colunas caídas e sacos em volta
  claim(-22, 22, -9, 9);
  center('dressing_gatehouse_archway_01', 0, 0, 0);
  center('fallen_column', -13, 11, 1); center('fallen_column', 13, -11, 1);
  center('broken_column_01', -9, -9, 0); center('broken_column_02', 9, 9, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) sbRun(sx * 8, sz * 14, sx * 20, sz * 14, [[5, 8.4]]);   // dois "bolsões" de sacos de cada lado do centro

  // ---- terra de ninguém: blindados, concreto, arame e entulho nas faixas livres ----
  function scatter(list, n, margin, x0 = -90, x1 = 90, z0 = -90, z1 = 90) {
    for (let i = 0; i < n; i++) {
      for (let t = 0; t < 12; t++) {
        const name = pick(list), k = Math.floor(R(0, 4)), [w, d] = E.footprint(name, k), cx = R(x0, x1), cz = R(z0, z1);
        const r = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 };
        if (hits(r, margin) || E.conflicts(name, cx, cz, k)) continue;
        E.place(name, cx, cz, k); occ.push(r); break;
      }
    }
  }
  scatter(WRECKS, 9, 3); scatter(BOXES, 10, 2); scatter(LOW, 26, 1.5); scatter(WIRE, 24, 1.2); scatter(RUIN, 8, 2); scatter(SMALL, 26, 0.8);

  // ---- horizonte: ruínas fora do muro (só visual, sem colisão) ----
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + R(-0.05, 0.05), d = R(112, 138), name = pick(SKYLINE);
    E.place(name, Math.cos(a) * d, Math.sin(a) * d, Math.floor(R(0, 4)), { collide: false });
  }
  E.finish();

  // ---- chão: terra batida, piso nos pontos e "fundo" mais escuro dentro das trincheiras ----
  const O = 120, PX = 3072, S = PX / (2 * O), MAP = 2 * O;
  const cv = document.createElement('canvas'); cv.width = cv.height = PX;
  const g = cv.getContext('2d');
  const px = (v) => (v + O) * S;
  const img = (n) => env.tex[n];
  const fillTex = (name, x0, z0, x1, z1, tile, fallback) => {
    const im = img(name), X = px(x0), Z = px(z0), W = px(x1) - X, H = px(z1) - Z;
    if (!im) { g.fillStyle = fallback; g.fillRect(X, Z, W, H); return; }
    g.save(); g.beginPath(); g.rect(X, Z, W, H); g.clip();
    const t = tile * S;
    for (let y = Z; y < Z + H; y += t) for (let x = X; x < X + W; x += t) g.drawImage(im, x, y, t, t);
    g.restore();
  };
  const decal = (name, cx, cz, w, h, rot = 0, alpha = 1) => {
    const im = img(name); if (!im) return;
    g.save(); g.translate(px(cx), px(cz)); g.rotate(rot); g.globalAlpha = alpha; g.drawImage(im, (-w / 2) * S, (-h / 2) * S, w * S, h * S); g.restore();
  };
  const shade = (x0, z0, x1, z1, col, a) => { g.save(); g.globalAlpha = a; g.fillStyle = col; g.fillRect(px(x0), px(z0), px(x1) - px(x0), px(z1) - px(z0)); g.restore(); };
  fillTex('det_gravel', -O, -O, O, O, 6, '#5c5242');
  fillTex('det_concrete_02', -26, -26, 26, 26, 8, '#555');                       // praça de concreto em volta do centro
  for (const z of Object.values(CQ_ZONES)) fillTex('det_concrete_03', z.x0 - 4, z.z0 - 3, z.x1 + 4, z.z1 + 3, 8, '#444');   // as bases
  for (const p of CQ_POINTS) { fillTex('det_concrete_01', p.x - 9, p.z - 9, p.x + 9, p.z + 9, 6, '#666'); decal('cobble_round', p.x, p.z, p.r * 1.7, p.r * 1.7, 0, 1); }
  decal('symbol02', 0, 0, 14, 7, 0, 0.8);
  const rub = ['rubble04', 'rubble05', 'rubble06', 'rubble07', 'concrete_rubble', 'rubble03_dark'];
  for (let i = 0; i < 90; i++) decal(pick(rub), R(-100, 100), R(-100, 100), R(5, 11), R(5, 11), R(0, 6.28), 0.8);
  for (let i = 0; i < 40; i++) decal('soot', R(-100, 100), R(-100, 100), R(5, 12), R(5, 12), R(0, 6.28), 0.7);
  for (let i = 0; i < 40; i++) decal(pick(['litter01', 'litter04']), R(-100, 100), R(-100, 100), R(4, 7), R(4, 7), R(0, 6.28), 0.9);
  for (const t of trenchRects) { shade(t.x0, t.z0, t.x1, t.z1, '#1a140d', 0.55); }   // o corredor da trincheira fica escurecido, como terra revolvida
  fillTex('det_gravel', -O, -O, O, -O + 0.9, 6, '#5c5242'); fillTex('det_gravel', -O, O - 0.9, O, O, 6, '#5c5242');
  fillTex('det_gravel', -O, -O, -O + 0.9, O, 6, '#5c5242'); fillTex('det_gravel', O - 0.9, -O, O, O, 6, '#5c5242');
  const floorTex = finishTexture(cv, 1);
  floorTex.wrapS = floorTex.wrapT = THREE.ClampToEdgeWrapping;
  floorTex.magFilter = THREE.LinearFilter; floorTex.minFilter = THREE.LinearMipmapLinearFilter; floorTex.generateMipmaps = true; floorTex.anisotropy = 4;
  const PLANE = 700, rep = PLANE / MAP;
  floorTex.repeat.set(rep, rep); floorTex.offset.set((1 - rep) / 2, (1 - rep) / 2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(PLANE, PLANE), psxMaterial({ map: floorTex }));
  floor.rotation.x = -Math.PI / 2;
  group.add(floor);

  // ---- marcadores dos pontos: anel no chão, disco de progresso e facho de luz que se enxerga de longe ----
  const markers = CQ_POINTS.map((p) => {
    const mk = (geo, op) => new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: CQ_COLORS.neutral, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide }));
    const ringM = mk(new THREE.RingGeometry(p.r - 0.45, p.r, 64), 0.85); ringM.rotation.x = -Math.PI / 2; ringM.position.set(p.x, 0.08, p.z);
    const disc = mk(new THREE.CircleGeometry(p.r - 0.45, 48), 0.16); disc.rotation.x = -Math.PI / 2; disc.position.set(p.x, 0.06, p.z);
    const beam = mk(new THREE.CylinderGeometry(0.35, 0.35, 46, 10, 1, true), 0.45); beam.position.set(p.x, 23, p.z);
    for (const m of [ringM, disc, beam]) { m.renderOrder = 2; group.add(m); }
    return { p, ringM, disc, beam };
  });
  const _c = new THREE.Color(), _n = new THREE.Color(CQ_COLORS.neutral), _l = new THREE.Color(CQ_COLORS.loyal), _h = new THREE.Color(CQ_COLORS.chaos);
  // prog -1..+1 (Chaos..Imperium): cor entre o cinza e a cor do lado; disputado pisca
  function setPoints(state, t = 0) {
    state.forEach((s, i) => {
      const m = markers[i]; if (!m) return;
      _c.copy(_n).lerp(s.prog >= 0 ? _l : _h, Math.min(1, Math.abs(s.prog)));
      const pulse = s.contested ? 0.55 + 0.45 * Math.sin(t * 9) : 1;
      for (const o of [m.ringM, m.disc, m.beam]) o.material.color.copy(_c);
      m.ringM.material.opacity = 0.85 * pulse; m.beam.material.opacity = 0.45 * pulse;
    });
  }

  function update(t, camera) {
    if (camera) skyRig.position.copy(camera.position);
    sky.rotation.y = t * 0.003;
  }

  return {
    colliders: solids.colliders, near: solids.near, raycast: solids.raycast, insideSolid: solids.insideSolid, update,
    bounds: CQ_HALF, spawn: new THREE.Vector3(0, 0, 86), debugEnv: E.placed,
    zones: CQ_ZONES, points: CQ_POINTS, setPoints, background: new THREE.Color(WAR_FOG),
  };
}
