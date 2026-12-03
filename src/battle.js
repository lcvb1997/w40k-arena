import * as THREE from 'three';
import { createMarine } from './marine.js';
import { CHAPTERS } from './chapters.js';
import { playShotAt } from './audio.js';
import { Conquest, CQ_VIEW, CQ_WAIT } from './conquest.js';

// Batalha de teste de escala: 15 Space Marines (Imperium) x 15 Marines do Chaos controlados por IA, mais o jogador no time que escolheu.
// Cada abate vale 1 ponto para o time; quem chegar a GOAL primeiro vence. Bots caídos reaparecem na zona do próprio time.
export const GOAL = 50;
export const BOTS_PER_SIDE = 5;   // jogadores por time no single player (o jogador conta como um deles)
const HP = 100;
const RESPAWN = 4;          // s para reaparecer (bots e jogador)
const SPAWN_SAFE = 22;      // m: não nascer com inimigo mais perto que isso (se houver alternativa)
const SPAWN_VIEW = 50;      // m: alcance em que um inimigo com linha de visão torna o ponto "exposto"
const SPAWN_PROT = 2;       // s de invulnerabilidade após reaparecer
const R = 0.45;            // raio de colisão dos bots
const RANGE_MAX = 28;       // acima disso o bot avança; abaixo, para e atira
const RANGE_MIN = 11;       // abaixo disso o bot recua
const ZONES = {             // onde cada time nasce / reaparece (a zona do Imperium é a área livre em volta do spawn do mapa)
  loyal: { x0: -12, x1: 9, z0: 13, z1: 24 },
  chaos: { x0: -12, x1: 12, z0: -25, z1: -14 },
};
const gridSpawns = (zones) => {   // grade de pontos de spawn por time, a cada 3 m dentro da zona (margem de 1 m)
  const out = {};
  for (const [t, z] of Object.entries(zones)) {
    out[t] = [];
    for (let x = z.x0 + 1; x <= z.x1 - 1; x += 3) for (let zz = z.z0 + 1; zz <= z.z1 - 1; zz += 3) out[t].push({ x, z: zz });
  }
  return out;
};
const SPAWNS = gridSpawns(ZONES);
export const TEAM_NAME = { loyal: 'Imperium', chaos: 'Chaos' };
const ASSIST_WINDOW = 10;   // s: dano ao abatido dentro dessa janela conta como assistência
// nomes de usuário dos outros jogadores (bots)
const NAME_POOL = ['Vael_Ironhand', 'xX_Kharn_Xx', 'BrotherAurelio', 'NovaCrusader', 'Skullbreaker88', 'Lex_Titanus', 'GrimDawn', 'Tiberion', 'ash.vandire', 'Mortis_Rex',
  'Sgt_Calgar', 'D4rkAngel', 'Hollow_Saint', 'ZeroKelvin', 'Cassian_VII', 'Rustborn', 'IronLitany', 'Vex_Oblivion', 'Orion_Pax40', 'Nightfall_Rd',
  'PurgeMaster', 'Baelor', 'ValenKrow', 'Thorne_Ash', 'Ex_Cathedra', 'BoltPrayer', 'Dreadwing', 'Marcus_Ultra', 'EmberCrown', 'Sable_Wolf',
  'Corvus_Black', 'LastRites', 'Ferrum_Rex', 'Gideon_Vance', 'HeresyHunter', 'Obsidian_K', 'Lazarus_0', 'WarpWalker', 'SilentDoom', 'Kaelen_Dusk',
  'MaulerJoe', 'Praetor_Lux', 'ByteSaint', 'Ragnar_Fell', 'Dust2Dust', 'Anvil_Heart', 'Ceres_Vox', 'Judicator9', 'OldBoltgun', 'Vandal_Spire'];

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function overlaps(c, x, z, r) {
  if (c.type === 'box') {
    const cx = Math.max(c.minX, Math.min(x, c.maxX)), cz = Math.max(c.minZ, Math.min(z, c.maxZ));
    const dx = x - cx, dz = z - cz;
    return dx * dx + dz * dz < r * r;
  }
  const dx = x - c.x, dz = z - c.z;
  return dx * dx + dz * dz < (c.r + r) * (c.r + r);
}
// Pulo dos bots: mesma física do jogador (player.js: impulso 6 m/s, gravidade 18 -> sobe ~1,0 m; degrau de 0,35 m), então vencem obstáculos de até JUMP_MAX
// (sacos de areia de 1,1 m, caixas baixas...). A colisão depende da altura `y` dos pés: o que está abaixo de y + 0,4 não bloqueia (dá para pisar em cima).
const GRAVITY = 18, JUMP_V = 6.0, STEP = 0.35, JUMP_MAX = 1.3;
const blocks = (c, y = 0) => c.top > y + 0.4 && !(c.bottom !== undefined && c.bottom >= y + 1.9);   // detritos baixos não bloqueiam

function isFree(world, x, z, r, y = 0) {
  for (const c of world.near(x, z, r + 0.2)) if (blocks(c, y) && overlaps(c, x, z, r)) return false;
  return true;
}

// chão sob (x,z) alcançável a partir da altura y dos pés (topo do obstáculo mais alto que dá para pisar)
function groundAt(world, x, z, y, r) {
  let g = 0;
  for (const c of world.near(x, z, r + 0.2)) if (c.top <= y + STEP && c.top > g && overlaps(c, x, z, r * 0.8)) g = c.top;
  return g;
}

// altura do obstáculo mais alto que bloqueia em (x,z) para quem está na altura y: 0 = livre; Infinity = alto demais para pular por cima
function hopHeight(world, x, z, y, r) {
  let h = 0;
  // (os colisores dos props são caixas empilhadas e quase todas têm `bottom`; o que está acima da cabeça já foi descartado por blocks)
  for (const c of world.near(x, z, r + 0.2)) if (blocks(c, y) && overlaps(c, x, z, r)) h = Math.max(h, c.top > JUMP_MAX ? Infinity : c.top);
  return h;
}

// empurra o ponto para fora de colisores (mesma ideia do jogador); a altura vem de p.y
function pushOut(world, p, r) {
  for (const c of world.near(p.x, p.z, r + 0.2)) {
    if (!blocks(c, p.y) || !overlaps(c, p.x, p.z, r)) continue;
    if (c.type === 'box') {
      const cx = Math.max(c.minX, Math.min(p.x, c.maxX)), cz = Math.max(c.minZ, Math.min(p.z, c.maxZ));
      const dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz);
      if (d > 1e-5) { const k = (r - d) / d; p.x += dx * k; p.z += dz * k; }
      else {
        const l = p.x - c.minX, rr = c.maxX - p.x, t = p.z - c.minZ, b = c.maxZ - p.z, m = Math.min(l, rr, t, b);
        if (m === l) p.x = c.minX - r; else if (m === rr) p.x = c.maxX + r; else if (m === t) p.z = c.minZ - r; else p.z = c.maxZ + r;
      }
    } else {
      const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz) || 1e-5, k = (c.r + r - d) / d;
      p.x += dx * k; p.z += dz * k;
    }
  }
  const b = world.bounds - 1;
  p.x = THREE.MathUtils.clamp(p.x, -b, b); p.z = THREE.MathUtils.clamp(p.z, -b, b);
}


// IA dos bots. Cada bot tem personalidade própria (skill = mira/reação, aggr = distância preferida, flank = lado por onde contorna)
// e age assim: enxerga (linha de visão) -> escolhe alvo -> reage (tempo de reação) -> atira em rajadas com mira preditiva e pente de
// MAG balas -> recarrega protegido atrás de cobertura -> se a vida cai, recua para cobertura e se recupera.
// Os aliados do jogador o acompanham em formação e só se afastam dele até um limite; os inimigos avançam contornando pelos flancos.
const MAG = 30, RELOAD = 2.4;   // mesmo pente e tempo de recarga do jogador
export { CQ_VIEW, CQ_WAIT };   // (definidos em conquest.js, que a sala do multiplayer também usa)
const SPAWN_NEAR = 18;       // m: inimigo vivo a menos de (raio do ponto + isto) torna o ponto inseguro para reaparecer
const SPOT_RANGE = 55;         // m: até onde um aliado avista um inimigo para o mapa
const VIEW = 50;                // alcance de visão
const BULLET_SPEED = 95;        // = SPEED de projectiles.js (usado para mirar à frente de quem se move)

// barra de vida do alvo de treino (sprite que olha para a câmera; só redesenha quando o valor muda)
function makeHpBar(scene) {
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 8;
  const tex = new THREE.CanvasTexture(cv); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, fog: false, depthWrite: false })); spr.scale.set(1.4, 0.175, 1); spr.visible = false; scene.add(spr);
  let last = -1;
  return {
    spr,
    set(hp, max, pos) {
      spr.visible = true; spr.position.set(pos.x, 2.5, pos.z);
      const v = Math.round(Math.max(0, hp)); if (v === last) return; last = v;
      const g = cv.getContext('2d'), f = Math.max(0, hp) / max;
      g.fillStyle = '#000'; g.fillRect(0, 0, 64, 8); g.fillStyle = '#3a0d0d'; g.fillRect(1, 1, 62, 6);
      g.fillStyle = f > 0.5 ? '#4ec04e' : f > 0.25 ? '#e0b030' : '#d03030'; g.fillRect(1, 1, Math.round(62 * f), 6); tex.needsUpdate = true;
    },
    dispose() { scene.remove(spr); spr.material.map.dispose(); spr.material.dispose(); },
  };
}

class Bot {
  constructor(battle, team, modelKey, name, idx = 0) {
    this.battle = battle; this.team = team; this.isPlayer = false; this.name = name; this.idx = idx;
    this.hits = new Map();   // atacante -> instante do último dano (para assistências)
    this.marine = createMarine(modelKey);
    this.pos = new THREE.Vector3();
    this.hp = HP; this.alive = true; this.deadT = 0; this.lastHit = -99;
    // personalidade
    this.skill = 0.72 + Math.random() * 0.28;
    this.aggr = Math.random();
    this.pref = 13 + this.aggr * 10;                       // distância de combate preferida (m)
    this.flank = Math.random() < 0.5 ? -1 : 1; this.flankAmt = 0.25 + Math.random() * 0.6;
    // estado
    this.target = null; this.threat = null; this.retargetT = Math.random() * 0.4; this.los = false; this.clear = true;
    this.firing = false; this.burstT = Math.random() * 1.2; this.react = 0; this.onT = 0;
    this.ammo = MAG; this.reloadT = 0;
    this.recovering = false; this.cover = null; this.coverT = 0;
    this.strafe = Math.random() < 0.5 ? 1 : -1; this.strafeT = 1 + Math.random() * 2;
    this.goal = null; this.goalT = 0;   // Conquista: ponto que o bot vai tomar/defender
    this.vy = 0; this.grounded = true; this.groundY = 0;   // altura/pulo (pos.y = pés)
    this.facing = Math.random() * 6.28; this.stuckT = 0; this.avoidT = 0; this.avoidDir = Math.random() < 0.5 ? 1 : -1;
    this.acc = 0; this.eye = new THREE.Vector3(); this.aim = new THREE.Vector3(); this._to = new THREE.Vector3(); this._e2 = new THREE.Vector3();
    battle.scene.add(this.marine.root, this.marine.shadow);
  }

  dispose() { this.battle.scene.remove(this.marine.root); this.battle.scene.remove(this.marine.shadow); this.bar?.dispose(); }

  respawn() {
    if (this.home) this.pos.copy(this.home); else this.battle.place(this, this.team);
    this.hp = HP; this.alive = true; this.target = null; this.threat = null; this.firing = false; this.stuckT = 0; this.hits.clear();
    this.pos.y = 0; this.vy = 0; this.grounded = true; this.groundY = 0;
    this.ammo = MAG; this.reloadT = 0; this.recovering = false; this.cover = null; this.react = 0; this.onT = 0; this.retargetT = 0; this.goal = null;
    this.marine.revive();
  }

  damage(n, byTeam, owner) {
    if (!this.alive || this.battle.time < (this.protUntil || 0)) return;
    this.hp -= n; this.lastHit = this.battle.time;
    if (owner) {
      this.hits.set(owner, this.battle.time);
      if (owner.team !== this.team && owner.alive) { this.threat = owner; this.retargetT = 0; }   // revida quem atirou nele
    }
    if (this.hp <= 0) { this.alive = false; this.deadT = RESPAWN; this.firing = false; this.pos.y = this.groundY; this.vy = 0; this.grounded = true; this.marine.die(); this.battle.addKill(byTeam, owner, this); }
    else this.marine.hit();
  }

  // Bots NÃO falam: o jogador só ouve as próprias falas; das outras só entrariam as da roda de comunicação (playVoiceAt).

  // há um aliado na linha de tiro? (o projétil explode no aliado, então não adianta atirar)
  lineClear(t) {
    const dx = t.pos.x - this.pos.x, dz = t.pos.z - this.pos.z, d = Math.hypot(dx, dz) || 1, nx = dx / d, nz = dz / d;
    for (const u of this.battle.units) {
      if (u === this || !u.alive || u.team !== this.team) continue;
      const px = u.pos.x - this.pos.x, pz = u.pos.z - this.pos.z, along = px * nx + pz * nz;
      if (along < 0.6 || along > d - 0.6) continue;
      if (Math.abs(px * nz - pz * nx) < 0.75) return false;
    }
    return true;
  }

  // percepção (~4x por segundo): escolhe o alvo e verifica visão e linha de tiro
  scan(dt) {
    this.retargetT -= dt;
    if (this.retargetT > 0 && !(this.target && !this.target.alive)) return;
    this.retargetT = 0.2 + Math.random() * 0.12;
    const b = this.battle, to = this._to;
    this.eye.set(this.pos.x, this.pos.y + 1.5, this.pos.z);
    if (this.threat && (!this.threat.alive || b.time - this.lastHit > 6)) this.threat = null;
    let best = null, bs = 1e9, bestSeen = false;
    for (const u of b.units) {
      if (!u.alive || u.team === this.team) continue;
      const dx = u.pos.x - this.pos.x, dz = u.pos.z - this.pos.z, d = Math.hypot(dx, dz);
      let vis = false;
      if (d < VIEW) { to.set(dx, u.pos.y + 1.2 - this.eye.y, dz); const len = to.length(); vis = !b.world.raycast(this.eye, to.divideScalar(len), len - 0.5); }
      let s = d;
      if (vis) s -= 30;
      if (u === this.target) s -= 6;                       // histerese: não troca de alvo à toa
      if (u === this.threat) s -= 12;                      // quem está atirando nele
      if (u.hp < 40) s -= 5;                               // finaliza feridos
      if (s < bs) { bs = s; best = u; bestSeen = vis; }
    }
    const fresh = best !== this.target || (bestSeen && !this.los);
    if (fresh) this.onT = 0;
    if (fresh && bestSeen) this.react = 0.15 + (1 - this.skill) * 1.4 * Math.random() + 0.12;   // tempo de reação ao ver um inimigo
    this.target = best; this.los = bestSeen;
    this.clear = best && bestSeen ? this.lineClear(best) : true;
  }

  // ponto de cobertura próximo: livre e sem linha de visão com a ameaça
  findCover(th) {
    const b = this.battle, e2 = this._e2, to = this._to, lim = b.world.bounds - 2;
    let best = null, bs = 1e9;
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * 6.283, r = 3 + Math.random() * 9;
      const x = this.pos.x + Math.cos(a) * r, z = this.pos.z + Math.sin(a) * r;
      if (Math.abs(x) > lim || Math.abs(z) > lim || !isFree(b.world, x, z, 0.7)) continue;
      const dx = th.pos.x - x, dz = th.pos.z - z; to.set(dx, -0.1, dz); const len = to.length();
      if (len < 5) continue;
      e2.set(x, 1.4, z);
      if (!b.world.raycast(e2, to.divideScalar(len), len - 0.5)) continue;   // exposto à ameaça
      const s = r + Math.max(0, 16 - len) * 0.6;
      if (s < bs) { bs = s; best = { x, z }; }
    }
    return best;
  }

  // contorna obstáculos à frente: tenta a direção desejada e, se estiver bloqueada, os desvios dos dois lados
  steer(mx, mz, speed) {
    const w = this.battle.world, L = 1.3 + speed * 0.3, base = Math.atan2(mx, mz), s = this.avoidDir;
    for (const off of [0, 0.6 * s, -0.6 * s, 1.2 * s, -1.2 * s, 1.9 * s, -1.9 * s]) {
      const a = base + off, sx = Math.sin(a), sz = Math.cos(a);
      const px = this.pos.x + sx * L, pz = this.pos.z + sz * L;
      // obstáculo baixo (saco de areia, caixa...) não é desvio: o bot passa por cima pulando (ver o gatilho do pulo em update)
      if (isFree(w, px, pz, R, this.pos.y) || (this.grounded && hopHeight(w, px, pz, this.pos.y, R) <= JUMP_MAX)) { if (off) this.avoidDir = Math.sign(off); return [sx, sz]; }
    }
    return [mx, mz];
  }

  update(dt, cam) {
    const b = this.battle, m = this.marine;
    if (!this.alive) {
      this.deadT -= dt;
      if (this.bar) this.bar.spr.visible = false;
      if (this.deadT <= 0) this.respawn();
      m.root.position.copy(this.pos);
      this.render(dt, cam, 0, 0, false);
      return;
    }
    if (this.home) {   // bot de teste parado: não pensa, não anda, não atira
      if (this.hp < HP && b.time - this.lastHit > 3) this.hp = Math.min(HP, this.hp + 25 * dt);   // alvo de treino: recupera a vida sozinho
      this.bar?.set(this.hp, HP, this.pos);
      m.root.position.copy(this.pos); m.root.rotation.y = this.facing;
      this.render(dt, cam, 0, 0, false);
      return;
    }
    if (this.hp < HP && b.time - this.lastHit > 4) this.hp = Math.min(HP, this.hp + 12 * dt);   // regenera como o jogador
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) { this.reloadT = 0; this.ammo = MAG; } }
    this.scan(dt);
    this.react -= dt;
    const t = this.target, reloading = this.reloadT > 0;
    let speed = 0, mx = 0, mz = 0, tYaw = this.facing, d = 1e9, fx = 0, fz = 0;
    if (t) {
      const dx = t.pos.x - this.pos.x, dz = t.pos.z - this.pos.z;
      d = Math.hypot(dx, dz) || 1; tYaw = Math.atan2(dx, dz); fx = dx / d; fz = dz / d;
    }
    // aliado do jogador? (acompanha o jogador em formação)
    const lead = this.team === b.playerTeam && b.playerUnit.alive ? b.playerUnit : null;
    const dl = lead ? Math.hypot(lead.pos.x - this.pos.x, lead.pos.z - this.pos.z) : 0;

    // recuperação: com pouca vida, sai da linha de fogo e espera regenerar
    if (this.hp < 35) this.recovering = true; else if (this.hp >= 75) this.recovering = false;
    const needCover = !!t && this.los && d > 8 && (reloading || this.recovering);
    // Conquista: escolhe o ponto-objetivo (reavalia a cada 5-10 s) e vê se já está dentro dele
    let inGoal = false;
    if (b.conquest) {
      this.goalT -= dt;
      if (!this.goal || this.goalT <= 0) { this.goal = b.conquest.goalFor(this.team, this.pos, this.idx + (this.team === 'chaos' ? 3 : 0)); this.goalT = 5 + Math.random() * 5; }
      inGoal = Math.hypot(this.goal.x - this.pos.x, this.goal.z - this.pos.z) < this.goal.r * 0.7;
    }

    if (needCover) {
      this.coverT -= dt;
      if (this.coverT <= 0 || !this.cover) { this.coverT = 0.7; this.cover = this.findCover(t); }
      if (this.cover) {
        const cx = this.cover.x - this.pos.x, cz = this.cover.z - this.pos.z, cd = Math.hypot(cx, cz);
        if (cd > 0.7) { mx = cx / cd; mz = cz / cd; speed = 3.8; }
      } else if (d < this.pref) { mx = -fx; mz = -fz; speed = 2.4; }   // sem cobertura à vista: ao menos se afasta
    } else if (this.recovering && !this.los && !reloading) {
      speed = 0;                                                   // escondido: espera a vida voltar
    } else if (b.conquest && this.goal && !this.los) {               // sem inimigo à vista: vai para o ponto e toma um posto dentro dele
      this.cover = null;
      const a = this.idx * 2.4 + (this.team === 'chaos' ? 1 : 0), g = this.goal, rr = g.r * 0.45;
      const tx = g.x + Math.cos(a) * rr - this.pos.x, tz = g.z + Math.sin(a) * rr - this.pos.z, td = Math.hypot(tx, tz);
      if (td > 1.3) { mx = tx / td; mz = tz / td; speed = td > 14 ? 4.2 : 3.2; }
    } else if (t) {
      this.cover = null;
      if (lead && !this.los && dl > 10 && !b.conquest) {                          // sem inimigo à vista: mantém a formação em volta do jogador
        const ang = this.idx * 2.1 + 0.8, sx = lead.pos.x + Math.cos(ang) * 5 - this.pos.x, sz = lead.pos.z + Math.sin(ang) * 5 - this.pos.z, sd = Math.hypot(sx, sz);
        if (sd > 1.2) { mx = sx / sd; mz = sz / sd; speed = dl > 16 ? 4.2 : 3.4; }
      } else if (!this.los || (d > this.pref + 7 && !inGoal)) {    // avança (na Conquista, quem já está no ponto não sai atrás do inimigo) (contornando pelo flanco quando está longe)
        const fl = d > 18 ? this.flank * this.flankAmt * Math.min(1, (d - 18) / 20) : 0, c = Math.cos(fl), s = Math.sin(fl);
        mx = fx * c - fz * s; mz = fx * s + fz * c; speed = this.los ? 3.0 : 3.6;
      } else if (d < this.pref - 7) { mx = -fx; mz = -fz; speed = 2.2; }   // perto demais: recua
      else {                                                       // distância boa: desloca de lado em passos imprevisíveis
        this.strafeT -= dt; if (this.strafeT <= 0) { if (Math.random() < 0.75) this.strafe = -this.strafe; this.strafeT = 0.6 + Math.random() * 1.8; }
        mx = -fz * this.strafe; mz = fx * this.strafe; speed = 1.3;
      }
    }

    // disparo: só vendo o alvo, sem aliado na frente, depois do tempo de reação e com munição
    const canFire = !!t && this.los && this.clear && this.react <= 0 && !reloading && this.ammo > 0 && d < VIEW - 6 && !needCover;
    this.burstT -= dt;
    if (this.burstT <= 0) {
      this.firing = !this.firing && canFire;
      this.burstT = this.firing ? 0.5 + this.skill * 0.9 * Math.random() + 0.3 : 0.3 + Math.random() * (1.4 - this.skill);
    }
    if (!canFire) this.firing = false;
    if (this.firing) { speed = Math.min(speed, 1.4); this.onT += dt; }
    if (t) {   // mira à frente de quem se move
      const lt = d / BULLET_SPEED, v = t.v;
      this.aim.set(t.pos.x + (v ? v.x * lt : 0), t.pos.y + 1.15, t.pos.z + (v ? v.z * lt : 0));
    }
    // sem munição ou pente baixo sem inimigo à vista: recarrega
    if (!reloading && (this.ammo <= 0 || (this.ammo < MAG * 0.4 && !this.los))) this.reloadT = RELOAD;

    if (speed > 0) [mx, mz] = this.steer(mx, mz, speed);
    // destravar: se tentou andar e quase não saiu do lugar, contorna para um lado por um instante
    if (this.avoidT > 0) {
      this.avoidT -= dt;
      const c = Math.cos(1.2 * this.avoidDir), s = Math.sin(1.2 * this.avoidDir);
      const rx = mx * c - mz * s, rz = mx * s + mz * c; mx = rx; mz = rz; speed = Math.max(speed, 2.2);
    }
    const ox = this.pos.x, oz = this.pos.z;
    this.pos.x += mx * speed * dt; this.pos.z += mz * speed * dt;
    // separação entre bots
    for (const u of b.units) {
      if (u === this || !u.alive) continue;
      const ex = this.pos.x - u.pos.x, ez = this.pos.z - u.pos.z, e2 = ex * ex + ez * ez;
      if (e2 < 1.0 && e2 > 1e-6) { const e = Math.sqrt(e2), k = (1 - e) * 0.5; this.pos.x += (ex / e) * k; this.pos.z += (ez / e) * k; }
    }
    // pulo: obstáculo baixo no caminho (a sonda anda mais longe quanto mais rápido, para o bot já estar no alto quando chegar nele)
    if (this.grounded && speed > 0.5) {
      const pl = R + 0.2 + speed * 0.2, h = hopHeight(b.world, this.pos.x + mx * pl, this.pos.z + mz * pl, this.pos.y, R);
      if (h > this.pos.y + STEP && h <= JUMP_MAX) { this.vy = JUMP_V; this.grounded = false; }
    }
    pushOut(b.world, this.pos, R);
    // vertical (como o jogador): cola no chão/degrau, cai de bordas, pulo com gravidade
    {
      const gy = this.groundY = groundAt(b.world, this.pos.x, this.pos.z, this.pos.y, R);
      if (this.grounded) { if (this.pos.y - gy < 0.45) { this.pos.y = gy; this.vy = 0; } else this.grounded = false; }
      if (!this.grounded) {
        this.vy -= GRAVITY * dt; this.pos.y += this.vy * dt;
        if (this.pos.y <= gy && this.vy <= 0) { this.pos.y = gy; this.vy = 0; this.grounded = true; }
      }
    }
    const moved = Math.hypot(this.pos.x - ox, this.pos.z - oz), want = speed * dt;
    if (want > 1e-4 && moved < want * 0.3) { this.stuckT += dt; if (this.stuckT > 0.5 && this.avoidT <= 0) { this.avoidT = 0.9; this.avoidDir = Math.random() < 0.5 ? 1 : -1; this.stuckT = 0; } }
    else this.stuckT = Math.max(0, this.stuckT - dt);

    // olha para o alvo quando o vê (ou está parado); senão, para onde anda
    const yaw = t && (this.los || speed < 0.1) ? tYaw : speed > 0.1 ? Math.atan2(mx, mz) : this.facing;
    this.facing += wrap(yaw - this.facing) * Math.min(1, dt * 9);
    const real = moved / Math.max(dt, 1e-4);
    const moveRel = real > 0.1 ? wrap(Math.atan2(mx, mz) - this.facing) : 0;
    m.root.position.copy(this.pos);
    m.root.rotation.y = this.facing;
    this.render(dt, cam, Math.min(real, speed), moveRel, this.firing && !!t);
  }

  // anima o marine; longe da câmera a animação roda em passo reduzido (escala)
  render(dt, cam, speed, moveRel, firing) {
    this.acc += dt;
    const d = Math.hypot(this.pos.x - cam.x, this.pos.z - cam.z);
    if (this.acc < (d > 45 ? 0.1 : d > 25 ? 0.05 : 0)) return;
    const step = this.acc; this.acc = 0;
    const b = this.battle;
    this.marine.update(step, {
      speed, moveRel, grounded: this.grounded, groundY: this.groundY, firing, ads: false, aimPoint: this.target ? this.aim : null,
      reload: this.reloadT > 0 ? 1 - this.reloadT / RELOAD : -1,
      onShot: () => {
        const dx = this.pos.x - cam.x, dz = this.pos.z - cam.z, dd = Math.hypot(dx, dz) || 1; playShotAt(dd, (dx * b.camRX + dz * b.camRZ) / dd, this.team === 'chaos');
        if (--this.ammo <= 0) { this.firing = false; if (this.reloadT <= 0) this.reloadT = RELOAD; }
      },
      onMuzzle: (origin) => {
        if (!this.target) return;
        // dispersão: cresce com a distância e com o movimento; diminui o tempo que está mirando no alvo
        const dist = Math.hypot(this.target.pos.x - this.pos.x, this.target.pos.z - this.pos.z);
        const settle = 1 + 1.2 * Math.exp(-this.onT / 1.1), mv = speed > 1.5 ? 1.25 : 1;
        const sd = (0.12 + dist * 0.022) * (2.0 - this.skill) * settle * mv;
        const tg = this.aim.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2 * sd, (Math.random() - 0.5) * sd, (Math.random() - 0.5) * 2 * sd));
        b.projectiles.fire(origin, tg, tg.clone().sub(origin).normalize(), this.eye.set(this.pos.x, this.pos.y + 1.45, this.pos.z), this.team, 'bot', this);
      },
    });
  }
}

export class Battle {
  constructor(scene, world, projectiles, player, cb) {
    this.scene = scene; this.world = world; this.projectiles = projectiles; this.player = player; this.cb = cb;
    this.units = []; this.bots = [];
    this.spotted = new Map();   // inimigo -> { x, z, t }: última posição vista por alguém do time do jogador (mapa, tecla M)
    this.spotT = 0;
    this.conquest = null;   // modo Conquista: Conquest (src/conquest.js) ou null no mata-mata
    this.zones = ZONES; this.spawns = SPAWNS;
    this.stats = new Map();   // unidade -> {k, d, a} (abates, mortes, assistências) para o placar (Tab)
    this.nameOf = null;  // id -> nome na sala (multiplayer), para o aviso de quem te abateu mesmo sem o marine remoto na cena
    this.mpId = null;   // id deste jogador na sala (multiplayer): vida/abates/respawn vêm do host, não daqui
    this.score = { loyal: 0, chaos: 0 }; this.time = 0; this.over = false; this.winner = null;
    this.camRX = 1; this.camRZ = 0; this.camPos = new THREE.Vector3();
    this.playerUnit = {
      isPlayer: true, name: 'Player', team: 'loyal', pos: player.pos, alive: true, hp: HP, deadT: 0, lastHit: -99, hits: new Map(),
      damage: (n, byTeam, owner) => this.hitPlayer(n, byTeam, owner),
    };
  }

  // Pontos de spawn fixos de cada time (grade na zona). Escolhe o ponto livre mais longe dos inimigos vivos
  // (e sem ninguém por perto), com sorteio entre os melhores para não nascer sempre no mesmo lugar.
  place(unit, team, baseOnly = false) {
    const pts = baseOnly ? this.spawns[team] : this.spawnPoints(team), enemies = this.units.filter((u) => u !== unit && u.alive && u.team !== team);
    const cands = [], o = new THREE.Vector3(), d = new THREE.Vector3();
    for (const sp of pts) {
      if (!isFree(this.world, sp.x, sp.z, 0.8)) continue;
      if (this.units.some((u) => u !== unit && u.alive && (u.pos.x - sp.x) ** 2 + (u.pos.z - sp.z) ** 2 < 2.5)) continue;   // ocupado
      let dmin = 80, seen = 0;
      for (const e of enemies) {
        const dx = e.pos.x - sp.x, dz = e.pos.z - sp.z, dist = Math.hypot(dx, dz);
        dmin = Math.min(dmin, dist);
        if (dist < SPAWN_VIEW) {   // inimigo com linha de visão para o ponto: ponto exposto (spawn camp)
          o.set(e.pos.x, e.pos.y + 1.5, e.pos.z); d.set(sp.x - e.pos.x, 1.2 - 1.5, sp.z - e.pos.z);
          const len = d.length(); if (!this.world.raycast(o, d.divideScalar(len), len)) seen++;
        }
      }
      // penaliza forte ponto visto por inimigo ou com inimigo perto; o resto é distância ao inimigo mais próximo
      cands.push({ sp, score: dmin - seen * 60 - (dmin < SPAWN_SAFE ? 100 : 0) + (sp.fwd ? 30 : 0) + Math.random() * 4 });
    }
    if (!cands.length) { const z = this.zones[team]; unit.pos.set((z.x0 + z.x1) / 2, 0, (z.z0 + z.z1) / 2); return; }   // zona lotada: centro dela
    cands.sort((a, b) => b.score - a.score);
    const top = cands.slice(0, Math.min(3, cands.length)), c = top[Math.floor(Math.random() * top.length)].sp;
    unit.pos.set(c.x, 0, c.z);
    unit.protUntil = this.time + SPAWN_PROT;   // invulnerável por um instante ao nascer
  }
  // locais onde o time pode reaparecer na Conquista: a base (sempre) e cada ponto que o time domina. Um ponto fica bloqueado (ok = false)
  // se há inimigo vivo dentro dele ou perto da borda (raio + SPAWN_NEAR); `foes` = quantos inimigos estão nessa faixa
  spawnOptions(team) {
    const zone = this.zones[team], opts = [{ id: 'BASE', name: 'Base', x: (zone.x0 + zone.x1) / 2, z: (zone.z0 + zone.z1) / 2, ok: true, foes: 0 }];
    if (!this.conquest) return opts;
    const enemies = this.units.filter((u) => u.alive && u.team !== team && u.got !== false);   // (remoto que ainda não mandou posição não conta)
    for (const p of this.conquest.owned(team)) {
      const foes = enemies.filter((e) => Math.hypot(e.pos.x - p.x, e.pos.z - p.z) < p.r + SPAWN_NEAR).length;
      opts.push({ id: p.id, name: p.name, x: p.x, z: p.z, r: p.r, ok: foes === 0 && !p.contested, foes });
    }
    return opts;
  }
  // pontos de spawn do time: a grade da base e, na Conquista, um círculo em volta de cada ponto liberado
  spawnPoints(team) {
    const base = this.spawns[team];
    if (!this.conquest) return base;
    const extra = [];
    for (const o of this.spawnOptions(team)) if (o.id !== 'BASE' && o.ok) extra.push(...this.ringSpots(o, 4.5, 8));
    return extra.length ? base.concat(extra) : base;
  }
  ringSpots(o, d, n) {
    const out = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + o.x; out.push({ x: o.x + Math.cos(a) * d, z: o.z + Math.sin(a) * d, fwd: true }); }
    return out;
  }
  // posiciona o jogador no local de reaparecimento escolhido (a base ou um ponto liberado)
  placeAt(o) {
    const p = this.playerUnit;
    if (o.id === 'BASE') this.place(p, this.playerTeam, true);
    else {
      const spots = this.ringSpots(o, 4.5, 8).concat(this.ringSpots(o, 7, 12)).filter((sp) => isFree(this.world, sp.x, sp.z, 0.8) && !this.units.some((u) => u !== p && u.alive && (u.pos.x - sp.x) ** 2 + (u.pos.z - sp.z) ** 2 < 2.5));
      const sp = spots.length ? spots[Math.floor(Math.random() * spots.length)] : { x: o.x, z: o.z };
      p.pos.set(sp.x, 0, sp.z); p.protUntil = this.time + SPAWN_PROT;
    }
  }
  // jogador caído escolhe onde reaparecer (Conquista): só depois da espera e num local liberado.
  // Multiplayer: só PEDE à sala (cb.onDeployRequest); quem reaparece de fato é o `respawn` dela (mpRespawn), que posiciona no local pedido.
  deploy(id) {
    const p = this.playerUnit;
    if (!this.conquest || p.alive || p.deadT > 0 || this.over) return false;
    const o = this.spawnOptions(this.playerTeam).find((x) => x.id === id);
    if (!o || !o.ok) return false;
    if (this.mpId != null) {
      if (this.pendingDeploy) return false;
      this.pendingDeploy = id; this.pendingT = this.time;
      if (this.cb.onDeployRequest) this.cb.onDeployRequest(id);
      return true;
    }
    this.placeAt(o);
    p.alive = true; p.hp = HP; p.deadT = 0; this.player.vel.set(0, 0, 0); this.player.grounded = true;
    if (this.cb.onPlayerRespawn) this.cb.onPlayerRespawn();
    return true;
  }
  // direção do olhar ao nascer: o Imperium nasce ao sul olhando o norte, o Chaos o contrário
  get spawnYaw() { return this.playerTeam === 'chaos' ? Math.PI : 0; }

  // withBots: false no multiplayer (os outros times são jogadores reais). target: { x, z, model, name } = alvo de treino, um soldado PARADO (não pensa, não anda, não atira) virado para o jogador
  start(playerTeam, playerName = 'Player', withBots = true, target = null, mode = null) {
    this.dispose(); this.spotted.clear(); this.pendingDeploy = null;
    // mode = { world, points, botsPerSide }: Conquista (o mapa novo, os pontos e os bots por lado); null = mata-mata no mapa da cidade
    this.conquest = mode ? new Conquest(mode.points) : null;
    if (mode) { this.zones = mode.world.zones; this.spawns = gridSpawns(mode.world.zones); }
    else { this.zones = ZONES; this.spawns = SPAWNS; }
    const perSide = mode?.botsPerSide ?? BOTS_PER_SIDE;
    this.playerTeam = playerTeam;
    this.playerUnit.name = playerName;
    const names = NAME_POOL.filter((n) => n.toLowerCase() !== playerName.toLowerCase());
    for (let i = names.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [names[i], names[j]] = [names[j], names[i]]; }
    let ni = 0;
    this.score.loyal = this.score.chaos = 0; this.time = 0; this.over = false; this.winner = null;
    this.stats.clear(); this.playerUnit.hits.clear();
    this.playerUnit.team = playerTeam; this.playerUnit.alive = true; this.playerUnit.hp = HP; this.playerUnit.deadT = 0;
    this.units = [this.playerUnit];
    this.projectiles.units = this.units;
    this.placePlayer();
    for (const team of ['loyal', 'chaos']) {
      const models = Object.values(CHAPTERS).filter((c) => c.side === (team === 'loyal' ? 'loyalist' : 'chaos')).map((c) => c.model);
      const n = withBots ? perSide - (team === playerTeam ? 1 : 0) : 0;
      for (let i = 0; i < n; i++) {
        const bot = new Bot(this, team, models[i % models.length], names[ni++ % names.length], i);
        this.place(bot, team);
        this.units.push(bot); this.bots.push(bot);
      }
    }
    if (target) {   // do time inimigo do jogador (leva dano de todas as armas), com o modelo pedido; revive no mesmo lugar depois de RESPAWN s
      const et = playerTeam === 'loyal' ? 'chaos' : 'loyal';
      const d = new Bot(this, et, target.model, target.name || 'Target');
      d.home = new THREE.Vector3(target.x, 0, target.z); d.bar = makeHpBar(this.scene);
      d.pos.copy(d.home); d.facing = Math.atan2(this.player.pos.x - target.x, this.player.pos.z - target.z);
      this.units.push(d); this.bots.push(d);
    }
  }

  placePlayer() {
    this.place(this.playerUnit, this.playerTeam);
    this.player.vel.set(0, 0, 0); this.player.grounded = true;
  }

  dispose() {
    for (const b of this.bots) b.dispose();
    this.bots = []; this.units = []; this.projectiles.units = this.units;
  }

  stat(u) { let s = this.stats.get(u); if (!s) this.stats.set(u, s = { k: 0, d: 0, a: 0 }); return s; }
  // linhas do placar: todos os jogadores/bots da partida, com KDA
  scoreboard() {
    return this.units.map((u) => ({ name: u.name, team: u.team, me: u === this.playerUnit, ...this.stat(u) }));
  }

  addKill(team, killer, victim) {
    if (this.over) return;
    if (!this.conquest) this.score[team]++;
    const p = this.playerUnit;
    this.stat(victim).d++;
    if (killer && killer !== victim) this.stat(killer).k++;
    for (const [u, t] of victim.hits) if (u !== killer && this.time - t <= ASSIST_WINDOW) this.stat(u).a++;
    if (victim !== p) {
      if (killer === p) { if (this.cb.onPlayerKill) this.cb.onPlayerKill(victim.name); }
      else if (victim.hits.has(p) && this.time - victim.hits.get(p) <= ASSIST_WINDOW && this.cb.onPlayerAssist) this.cb.onPlayerAssist(victim.name);
    }
    if (victim === p) p.hits.clear();   // (os bots limpam ao renascer)
    if (this.conquest) {   // Conquista: o abate custa um bilhete ao time da vítima
      const w = this.conquest.lose(victim.team, 1);
      if (w) { this.over = true; this.winner = w; if (this.cb.onEnd) this.cb.onEnd(w, this.time); }
    } else if (this.score[team] >= GOAL) { this.over = true; this.winner = team; if (this.cb.onEnd) this.cb.onEnd(team, this.time); }
  }

  hitPlayer(n, byTeam, owner) {
    const p = this.playerUnit;
    if (!p.alive || this.over || this.time < (p.protUntil || 0)) return;
    p.hp -= n; p.lastHit = this.time;
    if (owner) p.hits.set(owner, this.time);
    if (this.cb.onPlayerHit) this.cb.onPlayerHit();
    if (p.hp <= 0) { p.alive = false; p.deadT = this.conquest ? CQ_VIEW + CQ_WAIT : RESPAWN; this.addKill(byTeam, owner, p); if (this.cb.onPlayerDown) this.cb.onPlayerDown(owner ? owner.name : ''); }
  }

  get playerDead() { return !this.playerUnit.alive; }

  // ---- multiplayer: o host decide o dano; aqui só se aplica o resultado ----
  remote(id) { return this.bots.find((b) => b.isRemote && b.id === id) || null; }
  mpHp(hp) {
    const p = this.playerUnit; if (!p.alive) return;
    const lower = hp < p.hp - 0.5; p.hp = hp;
    if (lower) { p.lastHit = this.time; if (this.cb.onPlayerHit) this.cb.onPlayerHit(); }
  }
  // Conquista no multiplayer: a sala roda as regras e manda o estado (a cada ~0,25 s); aqui só se espelha e se avisam os eventos de ponto
  mpCq(m) {
    const cq = this.conquest; if (!cq) return;
    cq.apply(m);
    for (const e of m.ev || []) { const point = cq.points[e[1]]; if (point && this.cb.onPoint) this.cb.onPoint({ type: e[0], point, team: e[2] }); }
  }
  mpScore(m) { this.score.loyal = m.loyal; this.score.chaos = m.chaos; }
  mpKill(m) {
    this.score.loyal = m.score.loyal; this.score.chaos = m.score.chaos;
    const killer = m.k === this.mpId ? this.playerUnit : this.remote(m.k), p = this.playerUnit;
    // KDA: o host manda quem matou (k), quem morreu (v) e quem assistiu (as)
    const unit = (id) => (id === this.mpId ? p : this.remote(id));
    const vu = unit(m.v); if (vu) this.stat(vu).d++;
    if (killer) this.stat(killer).k++;
    for (const id of m.as || []) {
      const u = unit(id); if (u) this.stat(u).a++;
      if (id === this.mpId && this.cb.onPlayerAssist) this.cb.onPlayerAssist(vu ? vu.name : (this.nameOf ? this.nameOf(m.v) : ''));
    }
    if (m.v === this.mpId) {
      p.alive = false; p.hp = 0; p.deadT = this.conquest ? CQ_VIEW + CQ_WAIT : 1e9; this.pendingDeploy = null;   // Conquista: a espera para reaparecer conta aqui; no mata-mata o respawn vem da sala
      if (this.cb.onPlayerDown) this.cb.onPlayerDown(killer ? killer.name : (this.nameOf ? this.nameOf(m.k) : ''));
    } else {
      const u = this.remote(m.v);
      if (u) { u.alive = false; u.marine.die(); if (m.k === this.mpId && this.cb.onPlayerKill) this.cb.onPlayerKill(u.name, !!m.h); }
    }
  }
  mpRespawn(m) {
    if (m.id === this.mpId) {
      const p = this.playerUnit; p.alive = true; p.hp = HP; p.deadT = 0;
      const o = this.conquest && this.pendingDeploy ? this.spawnOptions(this.playerTeam).find((x) => x.id === this.pendingDeploy) : null;
      this.pendingDeploy = null;
      if (o) { this.placeAt(o); this.player.vel.set(0, 0, 0); this.player.grounded = true; } else this.placePlayer(); if (this.cb.onPlayerRespawn) this.cb.onPlayerRespawn(); return; }
    const u = this.remote(m.id); if (u) { u.alive = true; u.marine.revive(); u.got = false; }
  }
  mpEnd(m) { this.score.loyal = m.score.loyal; this.score.chaos = m.score.chaos; if (this.over) return; this.over = true; this.winner = m.winner; if (this.cb.onEnd) this.cb.onEnd(m.winner, m.time); }

  // active: false pausa tudo (menu/pausa/fim)
  update(dt, camera, active) {
    camera.getWorldPosition(this.camPos);
    const e = camera.matrixWorld.elements; this.camRX = e[0]; this.camRZ = e[2];
    if (!active || this.over) return;
    this.time += dt;
    const p = this.playerUnit;
    if (!p.alive) {
      if (this.mpId == null || this.conquest) p.deadT -= dt;   // multiplayer (mata-mata): espera a mensagem de respawn do host; Conquista: espera o tempo de escolher o local
      if (this.pendingDeploy && this.time - this.pendingT > 3) this.pendingDeploy = null;   // a sala não respondeu: pode pedir de novo
      if (p.deadT <= 0 && !this.conquest) { p.alive = true; p.hp = HP; this.placePlayer(); if (this.cb.onPlayerRespawn) this.cb.onPlayerRespawn(); }
    } else if (p.hp < HP && this.time - p.lastHit > 4) p.hp = Math.min(HP, p.hp + 12 * dt);   // regenera depois de 4 s sem levar tiro
    for (const u of this.units) {   // velocidade de cada unidade (suavizada): os bots miram à frente de quem se move
      if (!u._pp) { u._pp = new THREE.Vector3().copy(u.pos); u.v = new THREE.Vector3(); }
      const vx = (u.pos.x - u._pp.x) / dt, vz = (u.pos.z - u._pp.z) / dt;
      if (Math.hypot(vx, vz) > 10) u.v.set(0, 0, 0);   // teleporte (respawn)
      else { u.v.x += (vx - u.v.x) * 0.3; u.v.z += (vz - u.v.z) * 0.3; }
      u._pp.copy(u.pos);
    }
    if (this.conquest && this.mpId == null) {   // (no multiplayer a sala decide os pontos: mpCq)
      const ev = this.conquest.update(dt, this.units);
      for (const e of ev) if (this.cb.onPoint) this.cb.onPoint(e);
      if (this.conquest.winner && !this.over) { this.over = true; this.winner = this.conquest.winner; if (this.cb.onEnd) this.cb.onEnd(this.winner, this.time); }
    }
    this.spotT -= dt; if (this.spotT <= 0) { this.spotT = 0.25; this.updateSpotting(); }
    for (const b of this.bots) b.update(dt, this.camPos);
  }

  // inimigos avistados: vivo, a menos de SPOT_RANGE de algum aliado vivo (o jogador incluído) e com linha de visão livre
  updateSpotting() {
    const team = this.playerTeam, o = new THREE.Vector3(), d = new THREE.Vector3();
    const allies = this.units.filter((u) => u.alive && u.team === team);
    for (const e of this.units) {
      if (!e.alive || e.team === team) continue;
      for (const a of allies) {
        const dx = e.pos.x - a.pos.x, dz = e.pos.z - a.pos.z, dist = Math.hypot(dx, dz);
        if (dist > SPOT_RANGE) continue;
        o.set(a.pos.x, 1.5, a.pos.z); d.set(dx, 1.2 - 1.5, dz);
        const len = d.length(); if (this.world.raycast(o, d.divideScalar(len), len - 0.5)) continue;
        this.spotted.set(e, { x: e.pos.x, z: e.pos.z, t: this.time }); break;
      }
    }
  }
}
