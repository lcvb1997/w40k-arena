// Checagens do mapa (Node, sem navegador):  node tools/check_map.mjs
//  1) peças DoW com colisão atravessando outras peças (AABB + confirmação exata pelas caixas de voxel, penetração > 15 cm)
//  2) alcançabilidade: flood-fill de 0,5 m a partir do spawn (raio 0,5, degrau 0,35, cabeça 1,9) e lista de regiões isoladas
import { buildForCheck } from './_node_env.mjs';

const { world: w } = await buildForCheck();
const issues = [];
const E = w.debugEnv.filter((e) => e.collide);
const pen = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
const hit = (a, b) => pen(a.minX, a.maxX, b.minX, b.maxX) > 0.15 && pen(a.minZ, a.maxZ, b.minZ, b.maxZ) > 0.15 && pen(a.minY, a.maxY, b.minY, b.maxY) > 0.15;
const hitBox = (p, q) => pen(p[0], p[1], q[0], q[1]) > 0.15 && pen(p[2], p[3], q[2], q[3]) > 0.15 && pen(p[4], p[5], q[4], q[5]) > 0.15;
for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
  if (!hit(E[i], E[j])) continue;
  if (E[i].boxes.some((p) => E[j].boxes.some((q) => hitBox(p, q)))) issues.push(`${E[i].name} × ${E[j].name}  x ${E[i].minX.toFixed(1)}..${E[i].maxX.toFixed(1)} z ${E[i].minZ.toFixed(1)}..${E[i].maxZ.toFixed(1)}`);
}
console.log(`instâncias: ${w.debugEnv.length} (com colisão ${E.length})   colisores: ${w.colliders.length}`);
if (issues.length) { console.log(`SOBREPOSIÇÕES (${issues.length}):`); issues.slice(0, 40).forEach((s) => console.log(' -', s)); } else console.log('nenhuma peça atravessa outra');

// ---- alcançabilidade ----
const R = 0.5, STEP = 0.35, HEAD = 1.9, G = 0.5, B = Math.floor(w.bounds);
const blocked = (x, z) => w.near(x, z, R + 0.1).some((c) => {
  if (c.top <= STEP || c.bottom >= HEAD) return false;
  const cx = Math.max(c.minX, Math.min(x, c.maxX)), cz = Math.max(c.minZ, Math.min(z, c.maxZ));
  return (x - cx) ** 2 + (z - cz) ** 2 < R * R;
});
const n = Math.round((2 * B) / G) + 1, idx = (i, j) => j * n + i;
const free = new Uint8Array(n * n);
for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) free[idx(i, j)] = blocked(-B + i * G, -B + j * G) ? 0 : 1;
const si = Math.round(B / G), sj = Math.round((18 + B) / G);
console.log('spawn livre:', free[idx(si, sj)] === 1);
const comp = new Int32Array(n * n).fill(-1), sizes = [], boxes = [];
let nc = 0;
const flood = (a, b) => {
  const st = [[a, b]]; comp[idx(a, b)] = nc; let cnt = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  while (st.length) {
    const [i, j] = st.pop(); cnt++;
    const x = -B + i * G, z = -B + j * G; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a2 = i + di, b2 = j + dj;
      if (a2 < 0 || b2 < 0 || a2 >= n || b2 >= n) continue;
      const k = idx(a2, b2);
      if (free[k] && comp[k] < 0) { comp[k] = nc; st.push([a2, b2]); }
    }
  }
  sizes.push(cnt); boxes.push([x0, x1, z0, z1]); nc++;
};
flood(si, sj);                                             // componente 0 = a do spawn
for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (free[idx(i, j)] && comp[idx(i, j)] < 0) flood(i, j);
const total = sizes.reduce((a, b) => a + b, 0);
console.log(`células livres: ${total}, alcançáveis: ${sizes[0]} (${(100 * sizes[0] / total).toFixed(1)}%)`);
const isolated = sizes.map((s, k) => ({ s, k })).filter((o) => o.k > 0 && o.s >= 30).sort((a, b) => b.s - a.s).slice(0, 12);
for (const o of isolated) console.log(`  região isolada ${o.s} células (~${(o.s * G * G).toFixed(0)} m²) em x ${boxes[o.k][0].toFixed(0)}..${boxes[o.k][1].toFixed(0)} z ${boxes[o.k][2].toFixed(0)}..${boxes[o.k][3].toFixed(0)}`);
process.exit(issues.length ? 1 : 0);
