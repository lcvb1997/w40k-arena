import * as THREE from 'three';
import { createMarine } from './marine.js';
import { CHAPTERS } from './chapters.js';
import { playShotAt } from './audio.js';

// Batalha de teste de escala: 15 Space Marines (Imperium) x 15 Marines do Chaos controlados por IA, mais o jogador no time que escolheu.
// Cada abate vale 1 ponto para o time; quem chegar a GOAL primeiro vence. Bots caídos reaparecem na zona do próprio time.
export const GOAL = 50;
export const BOTS_PER_SIDE = 0;
const HP = 100;
const RESPAWN = 4;          // s para reaparecer (bots e jogador)
const R = 0.45;             // raio de colisão dos bots
const RANGE_MAX = 28;       // acima disso o bot avança; abaixo, para e atira
const RANGE_MIN = 11;       // abaixo disso o bot recua
const ZONES = {             // onde cada time nasce / reaparece (a zona do Imperium é a área livre em volta do spawn do mapa)
  loyal: { x0: -12, x1: 9, z0: 13, z1: 24 },
  chaos: { x0: -12, x1: 12, z0: -25, z1: -14 },
};
const SPAWNS = {};            // grade de pontos de spawn por time, a cada 3 m dentro da zona (margem de 1 m)
for (const [t, z] of Object.entries(ZONES)) {
  SPAWNS[t] = [];
  for (let x = z.x0 + 1; x <= z.x1 - 1; x += 3) for (let zz = z.z0 + 1; zz <= z.z1 - 1; zz += 3) SPAWNS[t].push({ x, z: zz });
}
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
const blocks = (c) => c.top > 0.4 && !(c.bottom !== undefined && c.bottom >= 1.9);   // detritos baixos não bloqueiam

function isFree(world, x, z, r) {
  for (const c of world.near(x, z, r + 0.2)) if (blocks(c) && overlaps(c, x, z, r)) return false;
  return true;
}

// empurra o ponto para fora de colisores (mesma ideia do jogador)
function pushOut(world, p, r) {
  for (const c of world.near(p.x, p.z, r + 0.2)) {
    if (!blocks(c) || !overlaps(c, p.x, p.z, r)) continue;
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

const TEST_DUMMY = false;   // depuração de hitbox: adiciona um inimigo parado na partida (mude para false para remover)

class Bot {
  constructor(battle, team, modelKey, name) {
    this.battle = battle; this.team = team; this.isPlayer = false; this.name = name;
    this.hits = new Map();   // atacante -> instante do último dano (para assistências)
    this.marine = createMarine(modelKey);
    this.pos = new THREE.Vector3();
    this.hp = HP; this.alive = true; this.deadT = 0;
    this.target = null; this.retargetT = Math.random() * 0.8; this.los = false;
    this.firing = false; this.burstT = Math.random() * 1.5;
    this.strafe = Math.random() < 0.5 ? 1 : -1; this.strafeT = 1 + Math.random() * 2;
    this.facing = Math.random() * 6.28; this.stuckT = 0; this.avoidT = 0; this.avoidDir = 1;
    this.acc = 0; this.eye = new THREE.Vector3(); this.aim = new THREE.Vector3(); this.vel = new THREE.Vector3();
    battle.scene.add(this.marine.root, this.marine.shadow);
  }

  dispose() { this.battle.scene.remove(this.marine.root); this.battle.scene.remove(this.marine.shadow); }

  respawn() {
    if (this.home) this.pos.copy(this.home); else this.battle.place(this, this.team);
    this.hp = HP; this.alive = true; this.target = null; this.firing = false; this.stuckT = 0; this.hits.clear();
    this.marine.revive();
  }

  damage(n, byTeam, owner) {
    if (!this.alive) return;
    this.hp -= n;
    if (owner) this.hits.set(owner, this.battle.time);
    if (this.hp <= 0) { this.alive = false; this.deadT = RESPAWN; this.firing = false; this.marine.die();this.battle.addKill(byTeam, owner, this); }
    else this.marine.hit();
  }

  // Bots NÃO falam: o jogador só ouve as próprias falas; das outras só entrariam as da roda de comunicação (playVoiceAt).

  think(dt) {
    const b = this.battle;
    this.retargetT -= dt;
    if (this.retargetT <= 0 || (this.target && !this.target.alive)) {
      this.retargetT = 0.6 + Math.random() * 0.5;
      let best = null, bd = 1e9;
      for (const u of b.units) {
        if (!u.alive || u.team === this.team) continue;
        const d = (u.pos.x - this.pos.x) ** 2 + (u.pos.z - this.pos.z) ** 2;
        if (d < bd) { bd = d; best = u; }
      }
      this.target = best;
      this.los = false;
      if (best) { // linha de visão (os tiros também colidem com o cenário, mas assim o bot não atira em parede)
        this.eye.set(this.pos.x, 1.5, this.pos.z);
        const to = new THREE.Vector3(best.pos.x, best.pos.y + 1.2, best.pos.z).sub(this.eye), dist = to.length();
        this.los = !b.world.raycast(this.eye, to.divideScalar(dist), dist - 0.5);
      }
    }
  }

  update(dt, cam) {
    const b = this.battle, m = this.marine;
    if (!this.alive) {
      this.deadT -= dt;
      if (this.deadT <= 0) this.respawn();
      m.root.position.copy(this.pos);
      this.render(dt, cam, 0, 0, false);
      return;
    }
    if (this.home) {   // bot de teste parado: não pensa, não anda, não atira
      m.root.position.copy(this.pos); m.root.rotation.y = this.facing;
      this.render(dt, cam, 0, 0, false);
      return;
    }
    this.think(dt);
    const t = this.target;
    let speed = 0, mx = 0, mz = 0, yaw = this.facing;
    if (t) {
      const dx = t.pos.x - this.pos.x, dz = t.pos.z - this.pos.z, d = Math.hypot(dx, dz) || 1;
      yaw = Math.atan2(dx, dz);
      const fx = dx / d, fz = dz / d;
      if (!this.los || d > RANGE_MAX) { mx = fx; mz = fz; speed = 3.4; }          // avança até ver o alvo / chegar na distância de tiro
      else if (d < RANGE_MIN) { mx = -fx; mz = -fz; speed = 2.0; }                // perto demais: recua
      else {                                                                      // na distância ideal: desloca de lado
        this.strafeT -= dt; if (this.strafeT <= 0) { this.strafe = -this.strafe; this.strafeT = 1 + Math.random() * 2.2; }
        mx = -fz * this.strafe; mz = fx * this.strafe; speed = 1.2;
      }
      // rajadas: atira ~0,5-1,4 s, pausa ~0,6-1,6 s
      this.burstT -= dt;
      if (this.burstT <= 0) {
        this.firing = !this.firing && this.los && d < 36;
        this.burstT = this.firing ? 0.5 + Math.random() * 0.9 : 0.6 + Math.random();
      }
      if (!this.los || d >= 38) this.firing = false;
      if (this.firing) speed = Math.min(speed, 1.4);   // atirando: passo de andar
      this.aim.set(t.pos.x, t.pos.y + 1.15, t.pos.z);
    } else this.firing = false;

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
    pushOut(b.world, this.pos, R);
    const moved = Math.hypot(this.pos.x - ox, this.pos.z - oz), want = speed * dt;
    if (want > 1e-4 && moved < want * 0.3) { this.stuckT += dt; if (this.stuckT > 0.5 && this.avoidT <= 0) { this.avoidT = 0.9; this.avoidDir = Math.random() < 0.5 ? 1 : -1; this.stuckT = 0; } }
    else this.stuckT = Math.max(0, this.stuckT - dt);

    this.facing += wrap((t ? yaw : this.facing) - this.facing) * Math.min(1, dt * 9);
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
      speed, moveRel, grounded: true, groundY: 0, firing, ads: false, aimPoint: this.target ? this.aim : null,
      onShot: () => { const dx = this.pos.x - cam.x, dz = this.pos.z - cam.z, dd = Math.hypot(dx, dz) || 1; playShotAt(dd, (dx * b.camRX + dz * b.camRZ) / dd); },
      onMuzzle: (origin) => {
        if (!this.target) return;
        const dist = Math.hypot(this.target.pos.x - this.pos.x, this.target.pos.z - this.pos.z), sd = 0.3 + dist * 0.035;
        const tg = this.aim.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2 * sd, (Math.random() - 0.5) * sd, (Math.random() - 0.5) * 2 * sd));
        b.projectiles.fire(origin, tg, tg.clone().sub(origin).normalize(), this.eye.set(this.pos.x, 1.45, this.pos.z), this.team, 'bot', this);
      },
    });
  }
}

export class Battle {
  constructor(scene, world, projectiles, player, cb) {
    this.scene = scene; this.world = world; this.projectiles = projectiles; this.player = player; this.cb = cb;
    this.units = []; this.bots = [];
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
  place(unit, team) {
    const pts = SPAWNS[team], enemies = this.units.filter((u) => u !== unit && u.alive && u.team !== team);
    const cands = [];
    for (const sp of pts) {
      if (!isFree(this.world, sp.x, sp.z, 0.8)) continue;
      if (this.units.some((u) => u !== unit && u.alive && (u.pos.x - sp.x) ** 2 + (u.pos.z - sp.z) ** 2 < 2.5)) continue;   // ocupado
      let dmin = 80;
      for (const e of enemies) dmin = Math.min(dmin, Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z));
      cands.push({ sp, score: dmin + Math.random() * 4 });
    }
    if (!cands.length) { const z = ZONES[team]; unit.pos.set((z.x0 + z.x1) / 2, 0, (z.z0 + z.z1) / 2); return; }   // zona lotada: centro dela
    cands.sort((a, b) => b.score - a.score);
    const top = cands.slice(0, Math.min(3, cands.length)), c = top[Math.floor(Math.random() * top.length)].sp;
    unit.pos.set(c.x, 0, c.z);
  }
  // direção do olhar ao nascer: o Imperium nasce ao sul olhando o norte, o Chaos o contrário
  get spawnYaw() { return this.playerTeam === 'chaos' ? Math.PI : 0; }

  start(playerTeam, playerName = 'Player') {
    this.dispose();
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
      for (let i = 0; i < BOTS_PER_SIDE; i++) {
        const bot = new Bot(this, team, models[i % models.length], names[ni++ % names.length]);
        this.place(bot, team);
        this.units.push(bot); this.bots.push(bot);
      }
    }
    if (TEST_DUMMY) {   // bot de teste de hitbox: inimigo parado, 12 m à frente do jogador, virado para ele
      const et = playerTeam === 'loyal' ? 'chaos' : 'loyal';
      const model = Object.values(CHAPTERS).find((c) => c.side === (et === 'loyal' ? 'loyalist' : 'chaos')).model;
      const d = new Bot(this, et, model, 'Parado');
      const yaw = this.spawnYaw;
      d.home = new THREE.Vector3(this.player.pos.x + Math.sin(yaw) * 12, 0, this.player.pos.z + Math.cos(yaw) * 12);
      d.pos.copy(d.home); d.facing = yaw + Math.PI;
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
    this.score[team]++;
    const p = this.playerUnit;
    this.stat(victim).d++;
    if (killer && killer !== victim) this.stat(killer).k++;
    for (const [u, t] of victim.hits) if (u !== killer && this.time - t <= ASSIST_WINDOW) this.stat(u).a++;
    if (victim !== p) {
      if (killer === p) { if (this.cb.onPlayerKill) this.cb.onPlayerKill(victim.name); }
      else if (victim.hits.has(p) && this.time - victim.hits.get(p) <= ASSIST_WINDOW && this.cb.onPlayerAssist) this.cb.onPlayerAssist(victim.name);
    }
    if (victim === p) p.hits.clear();   // (os bots limpam ao renascer)
    if (this.score[team] >= GOAL) { this.over = true; this.winner = team; if (this.cb.onEnd) this.cb.onEnd(team, this.time); }
  }

  hitPlayer(n, byTeam, owner) {
    const p = this.playerUnit;
    if (!p.alive || this.over) return;
    p.hp -= n; p.lastHit = this.time;
    if (owner) p.hits.set(owner, this.time);
    if (this.cb.onPlayerHit) this.cb.onPlayerHit();
    if (p.hp <= 0) { p.alive = false; p.deadT = RESPAWN; this.addKill(byTeam, owner, p); if (this.cb.onPlayerDown) this.cb.onPlayerDown(owner ? owner.name : ''); }
  }

  get playerDead() { return !this.playerUnit.alive; }

  // ---- multiplayer: o host decide o dano; aqui só se aplica o resultado ----
  remote(id) { return this.bots.find((b) => b.isRemote && b.id === id) || null; }
  mpHp(hp) {
    const p = this.playerUnit; if (!p.alive) return;
    const lower = hp < p.hp - 0.5; p.hp = hp;
    if (lower) { p.lastHit = this.time; if (this.cb.onPlayerHit) this.cb.onPlayerHit(); }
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
      p.alive = false; p.hp = 0; p.deadT = 1e9;
      if (this.cb.onPlayerDown) this.cb.onPlayerDown(killer ? killer.name : (this.nameOf ? this.nameOf(m.k) : ''));
    } else {
      const u = this.remote(m.v);
      if (u) { u.alive = false; u.marine.die(); if (m.k === this.mpId && this.cb.onPlayerKill) this.cb.onPlayerKill(u.name, !!m.h); }
    }
  }
  mpRespawn(m) {
    if (m.id === this.mpId) { const p = this.playerUnit; p.alive = true; p.hp = HP; p.deadT = 0; this.placePlayer(); if (this.cb.onPlayerRespawn) this.cb.onPlayerRespawn(); return; }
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
      if (this.mpId == null) p.deadT -= dt;   // multiplayer: espera a mensagem de respawn do host
      if (p.deadT <= 0) { p.alive = true; p.hp = HP; this.placePlayer(); if (this.cb.onPlayerRespawn) this.cb.onPlayerRespawn(); }
    } else if (p.hp < HP && this.time - p.lastHit > 4) p.hp = Math.min(HP, p.hp + 12 * dt);   // regenera depois de 4 s sem levar tiro
    for (const b of this.bots) b.update(dt, this.camPos);
  }
}
