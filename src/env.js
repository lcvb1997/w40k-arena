import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { psxMaterial } from './psx.js';

// Peças reais do Dawn of War (convertidas por tools/dow/whm2glb.py -> public/models/env/*.glb + dow_env.json) e
// texturas urbanas do DoW (tools/dow/extract_tex.py -> public/models/env/tex/*.png).
// loadEnv() baixa tudo; createEnv() posiciona instâncias (InstancedMesh por peça/primitiva = poucos draw calls) e cria
// os colisores a partir das caixas de voxel geradas na conversão (portas/janelas continuam passáveis).
// Rotação só em múltiplos de 90° (yaw 0..3), para os colisores ficarem alinhados aos eixos.

const BASE = `${import.meta.env.BASE_URL}models/env/`;

// visual:false => só os dados (checadores em Node passam `info` já lido do JSON)
export async function loadEnv(names, { visual = true, info = null, textures = [] } = {}) {
  info ??= await (await fetch(BASE + 'dow_env.json')).json();
  const models = new Map(), tex = {};
  if (visual) {
    const loader = new GLTFLoader();
    await Promise.all([
      ...[...new Set(names)].map(async (n) => {
        if (!info[n]) { console.warn('[env] peça ausente em dow_env.json:', n); return; }
        models.set(n, (await loader.loadAsync(`${BASE}${n}.glb`)).scene);
      }),
      ...[...new Set(textures)].map((n) => new Promise((res) => {
        const im = new Image();
        im.onload = () => { tex[n] = im; res(); };
        im.onerror = () => { console.warn('[env] textura ausente:', n); res(); };
        im.src = `${BASE}tex/${n}.png`;
      })),
    ]);
  }
  // LOD: versões com ~40% dos triângulos (tools/blender/decimate_env.py), só geometria; lod/index.json lista as peças que têm
  const lod = new Map();
  if (visual && LOD_ON) {
    try {
      const have = new Set(await (await fetch(BASE + 'lod/index.json')).json()), loader = new GLTFLoader();
      await Promise.all([...new Set(names)].filter((n) => have.has(n) && models.has(n)).map(async (n) => {
        try { lod.set(n, (await loader.loadAsync(`${BASE}lod/${n}.glb`)).scene); } catch { /* sem LOD desta peça: usa a original */ }
      }));
    } catch { /* sem pasta lod */ }
  }
  return { info, models, tex, visual, lod };
}

// ---- LOD por distância dos blocos de cenário ----
export const LOD_ON = typeof location === 'undefined' || !/[?&]nolod\b/.test(location.search);   // ?nolod desliga (para comparar no overlay ?perf)
const LOD_DIST = 70;             // m: blocos com o centro além disso usam a malha simplificada
const lodBlocks = [];            // { near, far, c: centro/raio do bloco }
const _c = new THREE.Vector3();
let lodT = 0;
// chamar todo quadro com a posição da câmera; reavalia 5x por segundo
export function updateEnvLod(camPos, dt) {
  if ((lodT -= dt) > 0) return;
  lodT = 0.2;
  for (const b of lodBlocks) {
    _c.copy(b.center).applyMatrix4(b.near.matrixWorld);
    const far = _c.distanceTo(camPos) > LOD_DIST;
    if (b.far.visible !== far) { b.far.visible = far; b.near.visible = !far; }
  }
}

// peças cuja origem (y=0 do modelo) é o chão: a fundação enterrada fica abaixo de y=0 e não deve levantar a parede
const ORIGIN_GROUND = /^(cathedral_(wall|brokenwall|corner)|chapel_door_frame)/;
const floorY = (name, d) => (ORIGIN_GROUND.test(name) ? 0 : d.min[1]);

export function createEnv(scene, solids, env) {
  const inst = new Map();   // nome -> [Matrix4]
  const placed = [];        // instâncias no mundo (AABB + dados para exportar o layout)
  const R = Math.PI / 2;

  const _m = new THREE.Matrix4(), _t = new THREE.Matrix4(), _r = new THREE.Matrix4(), _s = new THREE.Matrix4(), _c = new THREE.Matrix4();

  // transforma uma peça para o mundo (sem colocar): devolve { k, th, sc, ax, az, y0, bb, boxes }
  function compute(name, x, z, yaw, o) {
    const d = env.info[name];
    if (!d) throw new Error('peça desconhecida: ' + name);
    const k = ((yaw % 4) + 4) % 4, th = k * R;
    const sc = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1];
    const [mnx, mny, mnz] = d.min, [mxx, mxy, mxz] = d.max;
    const ax = o.anchor === 'base' ? d.base[0] : (mnx + mxx) / 2, az = o.anchor === 'base' ? d.base[1] : (mnz + mxz) / 2;
    const y0 = o.y ?? 0;
    const cos = Math.round(Math.cos(th)), sin = Math.round(Math.sin(th));
    const tx = (px, pz) => { const dx = (px - ax) * sc[0], dz = (pz - az) * sc[2]; return [x + dx * cos + dz * sin, z - dx * sin + dz * cos]; };
    const fy = floorY(name, d);
    const ty = (py) => y0 + (py - fy) * sc[1];
    const cs = [tx(mnx, mnz), tx(mxx, mnz), tx(mnx, mxz), tx(mxx, mxz)];
    const bb = { name, x, z, yaw: k, y: y0, scale: sc, anchor: o.anchor ?? 'center',
      minX: Math.min(...cs.map((c) => c[0])), maxX: Math.max(...cs.map((c) => c[0])),
      minZ: Math.min(...cs.map((c) => c[1])), maxZ: Math.max(...cs.map((c) => c[1])), minY: ty(mny), maxY: ty(mxy), collide: o.collide !== false };
    const boxes = [];
    for (const [x0, y0b, z0, x1, y1b, z1] of d.boxes) {
      const a = tx(x0, z0), b = tx(x1, z1);
      const yb = ty(y0b), yt = ty(y1b);
      boxes.push([Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]), yb - y0 < 0.06 ? y0 : yb, yt]);
    }
    return { k, th, sc, ax, az, y0, bb, boxes };
  }

  // a peça, se colocada ali, atravessaria alguma peça com colisão já colocada? (penetração > pen metros nos três eixos)
  function conflicts(name, x, z, yaw = 0, o = {}, pen = 0.1) {
    const c = compute(name, x, z, yaw, o);
    const ov = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0) > pen;
    for (const q of placed) {
      if (!q.collide) continue;
      if (!(ov(c.bb.minX, c.bb.maxX, q.minX, q.maxX) && ov(c.bb.minZ, c.bb.maxZ, q.minZ, q.maxZ) && ov(c.bb.minY, c.bb.maxY, q.minY, q.maxY))) continue;
      for (const p of c.boxes) for (const r of q.boxes) {
        if (ov(p[0], p[1], r[0], r[1]) && ov(p[2], p[3], r[2], r[3]) && ov(p[4], p[5], r[4], r[5])) return true;
      }
    }
    return false;
  }

  // yaw (0..3 x 90°) em torno do ponto de ancoragem; o = { y, scale:[sx,sy,sz]|n, anchor:'center'|'base', collide, visual }
  function place(name, x, z, yaw = 0, o = {}) {
    const c = compute(name, x, z, yaw, o);
    if (o.visual !== false) {
      _t.makeTranslation(x, c.y0, z);
      _r.makeRotationY(c.th);
      _s.makeScale(c.sc[0], c.sc[1], c.sc[2]);
      _c.makeTranslation(-c.ax, -floorY(name, env.info[name]), -c.az);
      _m.copy(_t).multiply(_r).multiply(_s).multiply(_c);
      if (!inst.has(name)) inst.set(name, []);
      inst.get(name).push(_m.clone());
    }
    const bb = c.bb;
    placed.push(bb);
    if (o.collide !== false) {
      bb.boxes = c.boxes;
      for (const b of c.boxes) solids.add(b[0], b[1], b[2], b[3], b[4], b[5]);
    }
    return bb;
  }

  // coloca só se não atravessar nada; devolve a instância ou null
  function tryPlace(name, x, z, yaw = 0, o = {}) {
    return conflicts(name, x, z, yaw, o) ? null : place(name, x, z, yaw, o);
  }

  // gira em múltiplos de 90° para que o vetor "base -> centro" (ex.: braço do poste) aponte para (dx,dz)
  function placeFacing(name, x, z, dx, dz, o = {}) {
    const d = env.info[name];
    const vx = (d.min[0] + d.max[0]) / 2 - d.base[0], vz = (d.min[2] + d.max[2]) / 2 - d.base[1];
    let best = 0, bestDot = -9;
    for (let k = 0; k < 4; k++) {
      const th = k * R, c = Math.round(Math.cos(th)), s = Math.round(Math.sin(th));
      const rx = vx * c + vz * s, rz = -vx * s + vz * c;
      const dot = rx * dx + rz * dz;
      if (dot > bestDot) { bestDot = dot; best = k; }
    }
    const oo = { anchor: 'base', ...o };
    if (o.onlyIfFree && conflicts(name, x, z, best, oo)) return null;
    return place(name, x, z, best, oo);
  }

  // tamanho no chão após o giro
  function footprint(name, yaw = 0, scale = 1) {
    const d = env.info[name], w = (d.max[0] - d.min[0]) * scale, dd = (d.max[2] - d.min[2]) * scale;
    return yaw % 2 ? [dd, w] : [w, dd];
  }

  // módulo de parede: L = comprimento, T = espessura (bbox), H = altura
  function mod(name) {
    const d = env.info[name], dx = d.max[0] - d.min[0], dz = d.max[2] - d.min[2];
    return { L: Math.max(dx, dz), T: Math.min(dx, dz), H: d.max[1] - d.min[1], longIdx: dx >= dz ? 0 : 2, haxis: d.haxis ?? (dx >= dz ? 2 : 0), front: d.front ?? 0 };
  }

  // yaw que deixa o lado comprido paralelo à parede e a "frente" da peça virada para `out` ([nx,nz], unitário)
  function wallYaw(name, out, flip = false) {
    const m = mod(name), wallAxis = out[0] !== 0 ? 2 : 0;
    const ks = m.longIdx === wallAxis ? [0, 2] : [1, 3];
    if (!m.front) return ks[flip ? 1 : 0];
    const fx = m.haxis === 0 ? m.front : 0, fz = m.haxis === 2 ? m.front : 0;
    let best = ks[0], bd = -9;
    for (const k of ks) {
      const c = Math.round(Math.cos(k * R)), s = Math.round(Math.sin(k * R));
      const dot = (fx * c + fz * s) * out[0] + (-fx * s + fz * c) * out[1];
      if (dot > bd) { bd = dot; best = k; }
    }
    return best;
  }
  const OUT = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };

  // módulo encostado numa linha: `line` = coordenada da face externa; `along` = centro ao longo da parede.
  // side = lado do prédio (N: face voltada para -z ...).
  function wallPiece(name, side, along, line, o = {}) {
    const m = mod(name), out = OUT[side];
    const yaw = wallYaw(name, out, o.flip);
    const half = m.T / 2;
    const x = side === 'N' || side === 'S' ? along : line - out[0] * half;
    const z = side === 'N' || side === 'S' ? line - out[1] * half : along;
    return place(name, x, z, yaw, o);
  }

  const matCache = new Map();
  function convert(src) {
    if (matCache.has(src)) return matCache.get(src);
    const map = src.map;
    if (map) {
      map.magFilter = THREE.NearestFilter;              // pixel duro de perto, mipmap de longe (sem tremedeira)
      map.minFilter = THREE.LinearMipmapNearestFilter;
      map.generateMipmaps = true;
      map.anisotropy = 1;
    }
    const m = psxMaterial({ map, side: THREE.DoubleSide, alphaTest: src.alphaTest || (src.transparent ? 0.5 : 0), color: 0xffffff });
    matCache.set(src, m);
    return m;
  }

  // instâncias de cada peça são divididas em blocos de 40 m: cada InstancedMesh tem esfera de contorno própria e o frustum culling
  // do three descarta o que está fora da tela (meio milhão de triângulos no mapa inteiro, mas só parte aparece por vez)
  function finish() {
    if (!env.visual) return;
    const BLOCK = 40;
    for (const [name, list] of inst) {
      const root = env.models.get(name);
      if (!root) continue;
      root.updateMatrixWorld(true);
      const buckets = new Map();
      for (const mtx of list) {
        const k = Math.floor(mtx.elements[12] / BLOCK) + ',' + Math.floor(mtx.elements[14] / BLOCK);
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(mtx);
      }
      // LOD só vale se tiver as mesmas malhas e a mesma caixa da original (senão a peça "pularia" ao trocar)
      const meshes = []; root.traverse((o) => { if (o.isMesh) meshes.push(o); });
      let lodMeshes = null;
      const lodRoot = env.lod?.get(name);
      if (lodRoot) {
        lodRoot.updateMatrixWorld(true);
        const lm = []; lodRoot.traverse((o) => { if (o.isMesh) lm.push(o); });
        const b1 = new THREE.Box3().setFromObject(root), b2 = new THREE.Box3().setFromObject(lodRoot);
        const ok = lm.length === meshes.length && b1.min.distanceTo(b2.min) < 0.2 && b1.max.distanceTo(b2.max) < 0.2;
        if (ok) lodMeshes = lm; else console.warn('[env] LOD descartado (não bate com a original):', name);
      }
      meshes.forEach((o, k) => {
        const mat = convert(o.material), local = o.matrixWorld;
        for (const items of buckets.values()) {
          const im = new THREE.InstancedMesh(o.geometry, mat, items.length);
          im.name = name;   // nome da peça (aparece no detalhamento F4 do overlay de desempenho)
          items.forEach((mtx, i) => im.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(mtx, local)));
          im.instanceMatrix.needsUpdate = true;
          im.computeBoundingSphere();
          scene.add(im);
          if (lodMeshes) {   // variante simplificada do mesmo bloco, escondida até o bloco ficar longe
            const lo = new THREE.InstancedMesh(lodMeshes[k].geometry, mat, items.length);
            lo.name = name + ' (lod)';
            const ll = lodMeshes[k].matrixWorld;
            items.forEach((mtx, i) => lo.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(mtx, ll)));
            lo.instanceMatrix.needsUpdate = true;
            lo.computeBoundingSphere();
            lo.visible = false;
            scene.add(lo);
            lodBlocks.push({ near: im, far: lo, center: im.boundingSphere.center.clone() });
          }
        }
      });
    }
  }

  return { place, tryPlace, conflicts, placeFacing, footprint, mod, wallYaw, wallPiece, finish, placed, info: env.info };
}
