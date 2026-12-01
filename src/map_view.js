// Mapa tático (tecla M): vista de cima do mundo atual, com você, aliados, pontos de controle e inimigos avistados.
// Norte (-z) em cima: o Imperium nasce embaixo. O fundo (colisores) é desenhado uma vez por mundo e reaproveitado.
const SIZE = 1000;
const COL = { loyal: '#3d78d8', chaos: '#d4412f', neutral: '#d8cfc0' };
const SPOT_FADE = 6;   // s: o inimigo some do mapa depois de tanto tempo sem ser visto
const bgCache = new WeakMap();

function background(world) {
  let cv = bgCache.get(world);
  if (cv) return cv;
  cv = document.createElement('canvas'); cv.width = cv.height = SIZE;
  const g = cv.getContext('2d'), h = world.bounds + 2, k = SIZE / (2 * h);
  g.fillStyle = '#2a251f'; g.fillRect(0, 0, SIZE, SIZE);
  for (const c of world.colliders) {
    if (c.type && c.type !== 'box') continue;
    if (!(c.top > 0.4) || (c.bottom !== undefined && c.bottom >= 1.9)) continue;
    g.fillStyle = c.top < 1.5 ? '#6b6050' : '#9a917f';   // baixo (sacos, entulho) mais escuro; alto (muros, prédios) mais claro
    g.fillRect((c.minX + h) * k, (c.minZ + h) * k, Math.max(1, (c.maxX - c.minX) * k), Math.max(1, (c.maxZ - c.minZ) * k));
  }
  g.strokeStyle = '#6b5420'; g.lineWidth = 3; g.strokeRect((-world.bounds + h) * k, (-world.bounds + h) * k, 2 * world.bounds * k, 2 * world.bounds * k);
  bgCache.set(world, cv);
  return cv;
}

// state: { world, points: [{id,x,z,r,owner,prog,contested}] | null, battle, player: {x,z}, yaw }
export function drawMap(canvas, { world, points, battle, yaw, deploy = null }) {
  const g = canvas.getContext('2d'), h = world.bounds + 2, k = SIZE / (2 * h);
  const X = (x) => (x + h) * k, Z = (z) => (z + h) * k;
  g.clearRect(0, 0, SIZE, SIZE);
  g.drawImage(background(world), 0, 0);
  const me = battle.playerUnit, team = battle.playerTeam, foe = team === 'loyal' ? 'chaos' : 'loyal';

  if (points) for (const p of points) {
    const c = p.owner ? COL[p.owner] : COL.neutral;
    g.beginPath(); g.arc(X(p.x), Z(p.z), p.r * k, 0, 6.2832);
    g.fillStyle = c + '33'; g.fill();
    g.lineWidth = 3; g.strokeStyle = p.contested ? '#f1d27a' : c; g.setLineDash(p.contested ? [10, 8] : []); g.stroke(); g.setLineDash([]);
    if (Math.abs(p.prog) > 0 && Math.abs(p.prog) < 1) {   // captura em andamento: arco de progresso
      g.beginPath(); g.arc(X(p.x), Z(p.z), p.r * k * 0.72, -Math.PI / 2, -Math.PI / 2 + Math.abs(p.prog) * 6.2832);
      g.lineWidth = 6; g.strokeStyle = p.prog > 0 ? COL.loyal : COL.chaos; g.stroke();
    }
    g.fillStyle = '#fff'; g.font = 'bold 30px serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 5; g.strokeStyle = '#000'; g.strokeText(p.id, X(p.x), Z(p.z)); g.fillText(p.id, X(p.x), Z(p.z));
  }

  // seleção de reaparecimento: verde = liberado, vermelho = inimigo dentro ou perto; o escolhido ganha anel branco
  if (deploy) {
    g.textAlign = 'center'; g.textBaseline = 'top'; g.font = 'bold 17px sans-serif';
    for (const o of deploy.options) {
      const x = X(o.x), z = Z(o.z), rr = (o.r || 9) * k + 8, sel = o.id === deploy.selected;
      g.beginPath(); g.arc(x, z, rr, 0, 6.2832); g.lineWidth = sel ? 8 : 4; g.strokeStyle = o.ok ? '#6fe06f' : '#e04a3a'; g.setLineDash(o.ok ? [] : [12, 8]); g.stroke(); g.setLineDash([]);
      if (sel) { g.beginPath(); g.arc(x, z, rr + 7, 0, 6.2832); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke(); }
      const label = o.id === 'BASE' ? 'BASE' : o.ok ? 'SPAWN' : `ENEMY NEAR (${o.foes})`;
      g.fillStyle = o.ok ? '#b8f0b8' : '#ff9a8a'; g.lineWidth = 4; g.strokeStyle = '#000'; g.strokeText(label, x, z + rr + 5); g.fillText(label, x, z + rr + 5);
    }
    if (deploy.death) { g.strokeStyle = '#888'; g.lineWidth = 4; const x = X(deploy.death.x), z = Z(deploy.death.z); g.beginPath(); g.moveTo(x - 7, z - 7); g.lineTo(x + 7, z + 7); g.moveTo(x + 7, z - 7); g.lineTo(x - 7, z + 7); g.stroke(); }
  }

  // inimigos avistados: o último lugar em que foram vistos, esmaecendo
  for (const [u, s] of battle.spotted) {
    const age = battle.time - s.t;
    if (age > SPOT_FADE || !u.alive) continue;
    const live = age < 0.6;   // visto agora: posição atual; senão, a última conhecida
    const x = X(live ? u.pos.x : s.x), z = Z(live ? u.pos.z : s.z), r = 9;
    g.globalAlpha = Math.max(0.2, 1 - age / SPOT_FADE);
    g.strokeStyle = COL[foe]; g.lineWidth = 5;
    g.beginPath(); g.moveTo(x - r, z - r); g.lineTo(x + r, z + r); g.moveTo(x + r, z - r); g.lineTo(x - r, z + r); g.stroke();
    g.globalAlpha = 1;
  }

  // aliados
  g.font = '15px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'bottom';
  for (const u of battle.units) {
    if (u === me || u.team !== team || !u.alive) continue;
    g.beginPath(); g.arc(X(u.pos.x), Z(u.pos.z), 7, 0, 6.2832);
    g.fillStyle = COL[team]; g.fill(); g.lineWidth = 2; g.strokeStyle = '#000'; g.stroke();
    g.fillStyle = '#d8cfc0'; g.lineWidth = 3; g.strokeStyle = '#000';
    g.strokeText(u.name, X(u.pos.x), Z(u.pos.z) - 10); g.fillText(u.name, X(u.pos.x), Z(u.pos.z) - 10);
  }

  // você: seta dourada apontando para onde a câmera olha
  if (me.alive) {
    g.save(); g.translate(X(me.pos.x), Z(me.pos.z)); g.rotate(Math.atan2(-Math.sin(yaw), Math.cos(yaw)));
    g.beginPath(); g.moveTo(0, -15); g.lineTo(10, 11); g.lineTo(0, 6); g.lineTo(-10, 11); g.closePath();
    g.fillStyle = '#f1d27a'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#000'; g.stroke();
    g.restore();
  }
}

// opção de reaparecimento sob o clique (coordenadas de tela), ou null
export function pickOption(canvas, world, options, clientX, clientY) {
  const r = canvas.getBoundingClientRect(), h = world.bounds + 2, k = SIZE / (2 * h);
  const wx = ((clientX - r.left) / r.width) * SIZE / k - h, wz = ((clientY - r.top) / r.height) * SIZE / k - h;
  let best = null, bd = 1e9;
  for (const o of options) { const d = Math.hypot(o.x - wx, o.z - wz); if (d < (o.r || 9) + 6 && d < bd) { bd = d; best = o; } }
  return best;
}
