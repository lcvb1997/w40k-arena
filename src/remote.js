// Jogadores remotos: cada um vira uma "unidade" no Battle (mesma interface dos bots: nome, time, posição, marine, update/dispose),
// então nametags, colisão de tiros e a animação (andar, mirar, atirar, recarregar) funcionam sem código especial.
// Movimento: cada um envia o próprio estado. Combate: quem atira detecta o acerto e avisa o host (src/room.js), que mantém vida, abates e placar.
import * as THREE from 'three';
import { createMarine } from './marine.js';
import { CHAPTERS } from './chapters.js';
import { playShotAt, playStep, playJump, playLand, playMeltagun, playMultimelta, playMeltaImpact, preloadMelta, playPistolAt, preloadPistol, playStormbolterAt, preloadStormbolter } from './audio.js';
import { WEAPONS, SIDEARMS, MELEES } from './weapons.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const SEND_HZ = 20;

class RemoteUnit {
  constructor(battle, info) {
    const ch = CHAPTERS[info.chapter] || CHAPTERS.ultramarines;
    this.battle = battle; this.id = info.id; this.name = info.name; this.isPlayer = false; this.isRemote = true;
    this.team = ch.side === 'loyalist' ? 'loyal' : 'chaos';
    this.alive = true; this.hp = 100; this.hits = new Map();
    this.marine = createMarine(ch.model, null, null, 'bolter', info.paint || null);
    this.weapon = WEAPONS[info.weapon] ? info.weapon : 'bolter';   // arma principal registrada na sala (src/room.js)
    this.pulse = 0; this.pis = false;   // pis: pistola do kit espada + pistola em mãos (bit 8 da flag de estado)
    if (this.weapon !== 'bolter') { this.marine.setPrimary(this.weapon); if (WEAPONS[this.weapon].kind === 'cone') preloadMelta(); if (this.weapon === 'stormbolter') preloadStormbolter(); }
    this.sidearm = WEAPONS[info.sidearm] && SIDEARMS[info.sidearm] ? info.sidearm : null;   // pistola registrada na sala (null = sem pistola)
    if (this.sidearm && this.marine.setSidearm(this.sidearm)) preloadPistol(); else this.sidearm = null;
    if (MELEES[info.melee]) this.marine.setMelee(info.melee);
    this.pos = new THREE.Vector3(); this.facing = 0; this.got = false;
    this.tgt = { x: 0, y: 0, z: 0, f: 0 };
    this.st = { speed: 0, moveRel: 0, grounded: true, groundY: 0, firing: false, ads: false, reload: -1, aim: null };
    this.aim = new THREE.Vector3();
    battle.scene.add(this.marine.root, this.marine.shadow);
    this.marine.root.visible = this.marine.shadow.visible = false;   // só aparece quando chega o primeiro estado
  }
  get cone() { return !this.pis && WEAPONS[this.weapon].kind === 'cone'; }   // cone: o tiro chega como evento `bl`, não pela flag de disparo
  apply(e) {   // e = [id, x, y, z, facing, speed, moveRel, flags, groundY, reload, aimX, aimY, aimZ]
    const m = { x: e[1], y: e[2], z: e[3], f: e[4], s: e[5], m: e[6], g: e[7] & 1, ads: e[7] & 2, fi: e[7] & 4, gy: e[8], rl: e[9], a: [e[10], e[11], e[12]] };
    const t = this.tgt; t.x = m.x; t.y = m.y; t.z = m.z; t.f = m.f;
    const pis = !!(e[7] & 8) && this.marine.kit;
    if (pis !== this.pis) { this.pis = pis; this.marine.setWeapon(pis ? 'pistol' : 'bolter', true); }
    const s = this.st, wasG = s.grounded;
    if (this.got && this.cam) { // pulo/aterrissagem de outro jogador: volume pela distância
      const dd = Math.hypot(t.x - this.cam.x, t.z - this.cam.z), att = Math.max(0, 1 - dd / 30);
      if (att > 0) { if (wasG && !m.g) playJump(att); else if (!wasG && m.g) playLand(att); }
    }
    s.speed = m.s; s.moveRel = m.m; s.grounded = !!m.g; s.groundY = m.gy; s.firing = !!m.fi && !this.cone; s.ads = !!m.ads; s.reload = m.rl;
    if (m.a) { this.aim.set(m.a[0], m.a[1], m.a[2]); s.aim = this.aim; } else s.aim = null;
    if (!this.got) { this.got = true; this.pos.set(t.x, t.y, t.z); this.facing = t.f; this.marine.root.visible = this.marine.shadow.visible = true; }
  }
  update(dt, cam) {
    if (!this.got) return;
    this.cam = cam;
    const t = this.tgt, k = Math.min(1, dt * 14);
    this.pos.x += (t.x - this.pos.x) * k; this.pos.y += (t.y - this.pos.y) * k; this.pos.z += (t.z - this.pos.z) * k;
    this.facing += wrap(t.f - this.facing) * k;
    const m = this.marine, s = this.st, b = this.battle;
    if (this.pulse > 0) this.pulse -= dt;
    m.root.position.copy(this.pos); m.root.rotation.y = this.facing;
    const dx = this.pos.x - cam.x, dz = this.pos.z - cam.z, dd = Math.hypot(dx, dz) || 1;
    m.update(dt, {
      speed: s.speed, moveRel: s.moveRel, grounded: s.grounded, groundY: s.groundY, firing: s.firing || this.pulse > 0, ads: s.ads, reload: s.reload, aimPoint: s.aim,
      onShot: () => { if (!this.cone) (this.pis ? (d, p, c) => playPistolAt(d, p, c, this.sidearm === 'plasmapistol') : this.weapon === 'stormbolter' ? (d, p) => playStormbolterAt(d, p) : playShotAt)(dd, (dx * b.camRX + dz * b.camRZ) / dd, this.team === 'chaos'); },
      onMuzzle: (origin, _dir, origin2) => {
        if (this.cone) return;   // o estrondo de cone vem pelo evento `bl` (RemotePlayers.blast)
        // projétil só visual: sai do cano rumo ao ponto mirado pelo outro jogador; o dano é decidido por quem atira (src/room.js)
        const fwd = new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
        const tg = s.aim ? this.aim.clone() : origin.clone().addScaledVector(fwd, 30);
        b.projectiles.fire(origin, tg, fwd, new THREE.Vector3(this.pos.x, 1.45, this.pos.z), this.team, 'remote', this, true, WEAPONS[this.pis ? this.sidearm : this.weapon]);
        if (origin2) b.projectiles.fire(origin2, tg, fwd, new THREE.Vector3(this.pos.x, 1.45, this.pos.z), this.team, 'remote', this, true, WEAPONS[this.weapon]);   // 2º cano: só visual
        // owner = este jogador: o tiro não bate no próprio atirador
      },
      onStep: (v) => { if (dd < 30) playStep(v * (1 - dd / 30)); },
    });
  }
  damage(n) { this.battle.cb.onRemoteHit?.(this, n); }   // o tiro acertou este jogador: avisa o host, que decide o dano
  dispose() { this.battle.scene.remove(this.marine.root); this.battle.scene.remove(this.marine.shadow); }
}

export class RemotePlayers {
  constructor(battle, net, onChange) { this.battle = battle; this.net = net; this.map = new Map(); this.onChange = onChange; }
  state(id, e) {
    let u = this.map.get(id);
    if (!u) {
      const info = this.net.player(id); if (!info) return;
      u = new RemoteUnit(this.battle, info); this.map.set(id, u);
      this.battle.bots.push(u); this.battle.units.push(u);
    }
    u.apply(e);
  }
  // estrondo de meltagun / multi-melta de outro jogador (evento `bl` da sala: id, w = arma, o = boca do cano, d = direção): efeito, som pela distância e animação de tiro
  blast(m, wfx) {
    const u = this.map.get(m.id), w = WEAPONS[m.w];
    if (!u || !u.got || !w || w.kind !== 'cone' || !Array.isArray(m.o) || !Array.isArray(m.d)) return;
    const o = new THREE.Vector3(m.o[0], m.o[1], m.o[2]), d = new THREE.Vector3(m.d[0], m.d[1], m.d[2]);
    if (d.lengthSq() < 1e-6) return;
    d.normalize(); u.pulse = 0.12;
    const cam = this.battle.camPos, dist = cam ? Math.hypot(o.x - cam.x, o.z - cam.z) : 0;
    if (dist > 140) return;   // longe demais para ver/ouvir
    const r = this.battle.projectiles.blastEnd(o, d, w);
    wfx.fireBlast(m.w, o, r.to, r.hit, r.normal, u.team === 'chaos');
    (m.w === 'multimelta' ? playMultimelta : playMeltagun)(dist);
    if (r.hit) playMeltaImpact(dist);
  }
  remove(id) {
    const u = this.map.get(id); if (!u) return;
    this.map.delete(id); u.dispose();
    this.battle.bots = this.battle.bots.filter((b) => b !== u); this.battle.units = this.battle.units.filter((b) => b !== u);
    this.battle.projectiles.units = this.battle.units;
    this.onChange?.();
  }
  clear() { for (const id of [...this.map.keys()]) this.remove(id); }
}
