// Lógica da sala/lobby, sem rede nem DOM: roda no navegador do host (jogador que cria a sala) e também no servidor Node dedicado.
// Cada participante entra por uma "conexão" { send(obj) }; `room.connect(conn)` devolve { message(m), close() } para alimentar com o que chega.
// Cliente -> sala: join{name,chapter} | set{chapter?,ready?} | start (só o host) | join_match | leave_match | st{...estado}
// Sala -> cliente: welcome{id} | lobby{phase,host,players[]} | start | st{id,...} | gone{id} | err{msg}
import { CHAPTERS } from './chapters.js';
import { sanitizeScheme } from './paint_wire.js';
const HP = 100, RESPAWN_MS = 4000, REGEN_DELAY = 4000, REGEN = 12, MAX_DMG = 60, ASSIST_MS = 10000;   // mesmos números do Battle (regenera 12/s após 4 s sem dano)
// rede: estados de movimento vão em lotes; quem está além de NEAR_DIST (m) recebe só 1 em cada LOD_EVERY atualizações
const STATE_FLUSH_MS = 40, NEAR_DIST = 45, LOD_EVERY = 4;
const teamOf = (chapter) => (CHAPTERS[chapter]?.side === 'chaos' ? 'chaos' : 'loyal');
const cleanName = (s) => String(s || '').replace(/[^A-Za-z0-9_.\-]/g, '').slice(0, 16);
const cleanKey = (s) => String(s || '').replace(/[^a-z_]/g, '').slice(0, 24);
const pub = (p) => ({ id: p.id, name: p.name, chapter: p.chapter, ready: p.ready, inMatch: p.inMatch, paint: p.paint || null });

export class Room {
  constructor({ max = 32, goal = 50 } = {}) {
    this.max = max; this.goal = goal; this.players = new Map(); this.nextId = 1; this.phase = 'lobby';
    this.score = { loyal: 0, chaos: 0 }; this.t0 = 0; this.timers = new Set();
  }

  // a sala (host) é a autoridade do combate: vida, abates, placar, respawn e fim da partida
  sendAll(m) { for (const p of this.players.values()) p.conn.send(m); }
  later(fn, ms) { const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms); this.timers.add(t); }
  resetMatch() {
    this.score = { loyal: 0, chaos: 0 }; this.t0 = Date.now();
    for (const t of this.timers) clearTimeout(t); this.timers.clear();
    for (const p of this.players.values()) { p.alive = true; p.hp = HP; p.lastHit = p.hpAt = 0; p.hits.clear(); }
  }
  endMatch(winner) {
    for (const t of this.timers) clearTimeout(t); this.timers.clear();
    this.phase = 'lobby';
    this.sendAll({ t: 'end', winner, score: { ...this.score }, time: (Date.now() - this.t0) / 1000 });
    for (const p of this.players.values()) { p.inMatch = false; p.ready = false; }
    this.broadcastLobby();
  }
  hit(shooter, m) {
    if (this.phase !== 'play' || !shooter.inMatch || !shooter.alive) return;
    const v = this.players.get(m.v);
    if (!v || !v.inMatch || !v.alive || v.team === shooter.team) return;
    const d = Math.max(0, Math.min(MAX_DMG, +m.d || 0)); if (!d) return;
    const now = Date.now();
    if (now < (v.protUntil || 0)) return;   // proteção de spawn
    const from = Math.max(v.lastHit + REGEN_DELAY, v.hpAt);
    if (now > from) v.hp = Math.min(HP, v.hp + ((now - from) / 1000) * REGEN);   // regeneração desde o último dano
    v.hp -= d; v.lastHit = v.hpAt = now; v.hits.set(shooter.id, now);
    if (v.hp > 0) return v.conn.send({ t: 'hp', hp: Math.round(v.hp * 10) / 10, by: shooter.id });
    v.hp = 0; v.alive = false; this.score[shooter.team]++;
    // assistências: quem deu dano na vítima nos últimos ASSIST_MS (e não foi quem matou)
    const as = [...v.hits].filter(([id, t]) => id !== shooter.id && now - t <= ASSIST_MS && this.players.get(id)?.inMatch).map(([id]) => id);
    v.hits.clear();
    this.sendAll({ t: 'kill', v: v.id, k: shooter.id, as, h: m.h ? 1 : 0, score: { ...this.score } });
    if (this.score[shooter.team] >= this.goal) return this.endMatch(shooter.team);
    this.later(() => {
      if (this.phase !== 'play' || !v.inMatch) return;
      v.alive = true; v.hp = HP; v.lastHit = v.hpAt = 0; v.protUntil = Date.now() + 2000;
      this.sendAll({ t: 'respawn', id: v.id });
    }, RESPAWN_MS);
  }

  startMatch() {
    this.phase = 'play'; this.resetMatch();
    for (const p of this.players.values()) { p.inMatch = true; p.conn.send({ t: 'start' }); }
    this.broadcastLobby();
  }
  // todos na sala deram ready (mínimo 2 jogadores): a partida começa sozinha. Quem não quer jogar de novo sai da sala.
  checkAllReady() {
    if (this.phase !== 'lobby' || this.players.size < 2) return;
    if ([...this.players.values()].every((p) => p.ready)) this.startMatch();
  }

  flushStates() {
    this.flushT = null;
    for (const p of this.players.values()) if (p.q?.length) { const s = p.q; p.q = null; if (p.inMatch) p.conn.send({ t: 'sb', s }); }
  }

  hostId() { return this.players.keys().next().value ?? null; }   // o mais antigo ainda conectado

  broadcastLobby() {
    const m = { t: 'lobby', phase: this.phase, host: this.hostId(), players: [...this.players.values()].map(pub) };
    for (const p of this.players.values()) p.conn.send(m);
  }

  leaveMatch(p) {
    if (!p.inMatch) return;
    p.inMatch = false;
    for (const o of this.players.values()) if (o !== p) o.conn.send({ t: 'gone', id: p.id });
    if (![...this.players.values()].some((q) => q.inMatch)) { this.phase = 'lobby'; for (const q of this.players.values()) q.ready = false; }
  }

  connect(conn) {
    const room = this;
    let me = null;
    return {
      message(m) {
        if (!m || typeof m.t !== 'string') return;
        if (!me) {
          if (m.t !== 'join') return;
          const name = cleanName(m.name);
          if (name.length < 3) return conn.send({ t: 'err', msg: 'Invalid name' });
          if (room.players.size >= room.max) return conn.send({ t: 'err', msg: 'Room is full' });
          if ([...room.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) return conn.send({ t: 'err', msg: 'Name already in use' });
          me = { id: room.nextId++, conn, name, chapter: cleanKey(m.chapter) || 'ultramarines', paint: sanitizeScheme(m.paint), ready: false, inMatch: false, team: 'loyal', hp: HP, alive: true, lastHit: 0, hpAt: 0, hits: new Map() };
          me.team = teamOf(me.chapter);
          room.players.set(me.id, me);
          conn.send({ t: 'welcome', id: me.id });
          room.broadcastLobby();
          if (room.phase === 'play') { me.inMatch = true; conn.send({ t: 'start' }); conn.send({ t: 'score', ...room.score }); room.broadcastLobby(); }   // entrou com a partida rolando: vai direto
          return;
        }
        if (m.t === 'set') {
          if (typeof m.chapter === 'string' && !me.inMatch) { me.chapter = cleanKey(m.chapter) || me.chapter; me.team = teamOf(me.chapter); me.paint = sanitizeScheme(m.paint); }
          if (typeof m.ready === 'boolean') me.ready = m.ready;
          if (m.ready === true && room.phase === 'lobby') { room.broadcastLobby(); return room.checkAllReady(); }
          room.broadcastLobby();
        } else if (m.t === 'start') {
          if (me.id !== room.hostId() || room.phase !== 'lobby') return;
          room.startMatch();
          room.broadcastLobby();
        } else if (m.t === 'join_match') {   // voltou ao lobby no meio da partida e quer entrar de novo
          if (room.phase !== 'play' || me.inMatch) return;
          me.inMatch = true; me.alive = true; me.hp = HP; conn.send({ t: 'start' }); conn.send({ t: 'score', ...room.score }); room.broadcastLobby();
        } else if (m.t === 'hit') { room.hit(me, m);
        } else if (m.t === 'st') {
          room.stIn = (room.stIn || 0) + 1; if (!me.inMatch) { room.stDrop = (room.stDrop || 0) + 1; return; }   // diagnóstico
          if (!Array.isArray(m.d) || m.d.length !== 12) return;
          me.x = +m.d[0]; me.z = +m.d[2]; me.n = (me.n || 0) + 1;
          const e = [me.id, ...m.d], far = me.n % LOD_EVERY !== 0;
          // não repassa na hora: junta em lotes (um envio por jogador a cada STATE_FLUSH_MS) e manda quem está longe a uma taxa menor
          for (const p of room.players.values()) {
            if (p === me || !p.inMatch) continue;
            if (far && p.x !== undefined && Math.hypot(p.x - me.x, p.z - me.z) > NEAR_DIST) continue;
            (p.q ||= []).push(e);
          }
          room.flushT ||= setTimeout(() => room.flushStates(), STATE_FLUSH_MS);
        } else if (m.t === 'vox') {   // fala da roda de comunicação: só os aliados (mesmo time) na partida ouvem; cada um ajusta volume/pan pela distância
          const i = m.i | 0; if (!me.inMatch || i < 0 || i > 3) return;
          for (const p of room.players.values()) if (p !== me && p.inMatch && p.team === me.team) p.conn.send({ t: 'vox', id: me.id, i });
        } else if (m.t === 'leave_match') { room.leaveMatch(me); me.ready = false; room.broadcastLobby(); }
      },
      close() {
        if (!me) return;
        room.leaveMatch(me); room.players.delete(me.id);
        if (room.players.size === 0) room.phase = 'lobby';
        room.broadcastLobby();
        room.checkAllReady();   // quem não estava pronto saiu: os restantes podem já estar todos prontos
        me = null;
      },
    };
  }
}
