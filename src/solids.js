import * as THREE from 'three';

// Colisores do cenário: caixas alinhadas aos eixos (vêm da voxelização das peças do DoW, ver env.js) numa grade 2D de 6 m.
// Serve ao jogador (near), à câmera e aos tiros (raycast) e ao teste de "ponto dentro de sólido" (insideSolid):
// só as caixas perto do raio/jogador são testadas, mesmo com dezenas de milhares de caixas no mapa.
//   colisor = { minX, maxX, minZ, maxZ, bottom, top }   (bottom > 0: vão por baixo — porta, janela, verga)

const CELL = 6;
const key = (i, j) => (i + 1024) * 4096 + (j + 1024);

export function createSolids() {
  const colliders = [];
  const cells = new Map();
  let stamp = 0;

  function add(x0, x1, z0, z1, y0, y1) {
    if (x1 - x0 < 0.02 || z1 - z0 < 0.02 || y1 - y0 < 0.02) return null;
    const c = { type: 'box', minX: x0, maxX: x1, minZ: z0, maxZ: z1, bottom: y0, top: y1, q: 0 };
    colliders.push(c);
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = key(i, j);
        let a = cells.get(k);
        if (!a) cells.set(k, (a = []));
        a.push(c);
      }
    }
    return c;
  }

  // colisores cujo retângulo toca o quadrado (x±r, z±r)
  function near(x, z, r) {
    stamp++;
    const out = [];
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const a = cells.get(key(i, j));
        if (!a) continue;
        for (const c of a) if (c.q !== stamp) { c.q = stamp; out.push(c); }
      }
    }
    return out;
  }

  function insideSolid(p) {
    const a = cells.get(key(Math.floor(p.x / CELL), Math.floor(p.z / CELL)));
    if (!a) return false;
    for (const c of a) {
      if (p.x > c.minX && p.x < c.maxX && p.z > c.minZ && p.z < c.maxZ && p.y > c.bottom && p.y < c.top) return true;
    }
    return false;
  }

  // primeiro acerto do raio (entrando por fora da caixa) até `far`; devolve { distance, point, normal } ou null
  // shrink > 0 (tiros): as caixas vêm de voxels de 0,4 m e sobram até ~0,2 m além da malha visível ("parede invisível");
  // encolhe cada caixa até `shrink` por lado (nunca abaixo de ~0,2 m de espessura) para o tiro passar rente às quinas
  function raycast(o, d, far, shrink = 0) {
    stamp++;
    let best = far, hit = null;
    let i = Math.floor(o.x / CELL), j = Math.floor(o.z / CELL);
    const si = d.x > 0 ? 1 : -1, sj = d.z > 0 ? 1 : -1;
    const tdI = d.x !== 0 ? Math.abs(CELL / d.x) : Infinity, tdJ = d.z !== 0 ? Math.abs(CELL / d.z) : Infinity;
    let tmI = d.x !== 0 ? (d.x > 0 ? (i + 1) * CELL - o.x : o.x - i * CELL) / Math.abs(d.x) : Infinity;
    let tmJ = d.z !== 0 ? (d.z > 0 ? (j + 1) * CELL - o.z : o.z - j * CELL) / Math.abs(d.z) : Infinity;
    const ix = d.x !== 0 ? 1 / d.x : Infinity, iy = d.y !== 0 ? 1 / d.y : Infinity, iz = d.z !== 0 ? 1 / d.z : Infinity;
    for (let guard = 0; guard < 400; guard++) {
      const a = cells.get(key(i, j));
      if (a) {
        for (const c of a) {
          if (c.q === stamp) continue;
          c.q = stamp;
          // slab test (eixo a eixo; raio paralelo ao eixo só passa se a origem estiver entre as faces)
          let tmin = -Infinity, tmax = Infinity, ax = 0, sg = 1, t1, t2, a0, a1;
          let mnX = c.minX, mxX = c.maxX, mnZ = c.minZ, mxZ = c.maxZ, mxY = c.top;
          if (shrink > 0) {
            const mx = Math.min(shrink, Math.max(0, (mxX - mnX - 0.2) / 2)), mz = Math.min(shrink, Math.max(0, (mxZ - mnZ - 0.2) / 2));
            mnX += mx; mxX -= mx; mnZ += mz; mxZ -= mz;
            mxY -= Math.min(shrink, Math.max(0, (c.top - c.bottom - 0.2) / 2));
          }
          if (d.x !== 0) { t1 = (mnX - o.x) * ix; t2 = (mxX - o.x) * ix; a0 = Math.min(t1, t2); a1 = Math.max(t1, t2); if (a0 > tmin) { tmin = a0; ax = 0; sg = t1 < t2 ? -1 : 1; } tmax = Math.min(tmax, a1); }
          else if (o.x <= mnX || o.x >= mxX) continue;
          if (d.y !== 0) { t1 = (c.bottom - o.y) * iy; t2 = (mxY - o.y) * iy; a0 = Math.min(t1, t2); a1 = Math.max(t1, t2); if (a0 > tmin) { tmin = a0; ax = 1; sg = t1 < t2 ? -1 : 1; } tmax = Math.min(tmax, a1); }
          else if (o.y <= c.bottom || o.y >= mxY) continue;
          if (d.z !== 0) { t1 = (mnZ - o.z) * iz; t2 = (mxZ - o.z) * iz; a0 = Math.min(t1, t2); a1 = Math.max(t1, t2); if (a0 > tmin) { tmin = a0; ax = 2; sg = t1 < t2 ? -1 : 1; } tmax = Math.min(tmax, a1); }
          else if (o.z <= mnZ || o.z >= mxZ) continue;
          if (tmax >= tmin && tmin >= 0 && tmin < best) { best = tmin; hit = { c, ax, sg }; }
        }
      }
      const tn = Math.min(tmI, tmJ);
      if (tn > best || tn > far) break;
      if (tmI < tmJ) { i += si; tmI += tdI; } else { j += sj; tmJ += tdJ; }
    }
    if (!hit) return null;
    const n = new THREE.Vector3(hit.ax === 0 ? hit.sg : 0, hit.ax === 1 ? hit.sg : 0, hit.ax === 2 ? hit.sg : 0);
    return { distance: best, point: new THREE.Vector3(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best), normal: n };
  }

  return { colliders, add, near, insideSolid, raycast };
}
