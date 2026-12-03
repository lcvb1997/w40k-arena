// Lógica da sala/lobby, sem rede nem DOM: roda no navegador do host (jogador que cria a sala) e também no servidor Node dedicado.
// Cada participante entra por uma "conexão" { send(obj) }; `room.connect(conn)` devolve { message(m), close() } para alimentar com o que chega.
// Cliente -> sala: join{name,chapter,weapon,sidearm,melee} | set{chapter?,weapon?,ready?} | start (só o host) | join_match | leave_match | st{...estado} | hit{v,d,h,b?} | bl{b,o,d}
// Migração de host (src/net.js): o novo host chama room.restore(...) e cada jogador volta com rejoin{id,name,chapter,paint,weapon,sidearm,melee,ready,inMatch,alive} (mesmo id).
// Modo Conquista: o host escolhe o modo com set{mode:'dm'|'conquest'} (vai no lobby como `mode`); start{mode}. A sala roda o Conquest (src/conquest.js) a cada CQ_TICK_MS com a posição dos jogadores
// e manda cq{p,tk,ev} (estado dos pontos, bilhetes e eventos capture/lost). Abate = -1 bilhete; sem respawn automático: o jogador escolhe o local no mapa e pede deploy{} (a sala exige a espera e responde respawn).
// Sala -> cliente: welcome{id} | lobby{phase,host,mode,players[]} | start | st{id,...} | gone{id} | bl{id,w,o,d} | err{msg}
// Armas (src/weapons.js): a sala guarda a arma de cada jogador (escolhida no join/set, não muda durante a partida) e valida cada acerto por ELA, nunca pelo que o cliente diz:
// dano máximo, alcance e cadência (+ calor nas armas de cone). `bl` = um estrondo de meltagun/multi-melta (b = nº do tiro, o = boca do cano, d = direção), repassado aos outros jogadores.
import { CHAPTERS } from './chapters.js';
import { sanitizeScheme } from './paint_wire.js';
import { Conquest, CQ_POINTS, CQ_VIEW, CQ_WAIT } from './conquest.js';
import { WEAPONS, PRIMARY_IDS, SIDEARMS, MELEES, HeatState, plasmaShot, damageAt, hitDamage } from './weapons.js';
const HP = 100, RESPAWN_MS = 4000, REGEN_DELAY = 4000, REGEN = 12, ASSIST_MS = 10000;   // mesmos números do Battle (regenera 12/s após 4 s sem dano)
// rede: estados de movimento vão em lotes; quem está além de NEAR_DIST (m) recebe só 1 em cada LOD_EVERY atualizações
const STATE_FLUSH_MS = 40, NEAR_DIST = 45, LOD_EVERY = 4;
const teamOf = (chapter) => (CHAPTERS[chapter]?.side === 'chaos' ? 'chaos' : 'loyal');
const cleanName = (s) => String(s || '').replace(/[^A-Za-z0-9_.\-]/g, '').slice(0, 16);
const cleanKey = (s) => String(s || '').replace(/[^a-z_]/g, '').slice(0, 24);
const cleanWeapon = (s) => (PRIMARY_IDS.includes(s) ? s : 'bolter');
const cleanSidearm = (s) => (SIDEARMS[s] ? s : 'none');   // pistola: 'none' | 'boltpistol' | 'plasmapistol'
const cleanMelee = (s) => (MELEES[s] ? s : 'chainsword');   // espada: 'chainsword' | 'powersword'
const CQ_TICK_MS = 250, CQ_RESPAWN_S = CQ_VIEW + CQ_WAIT;
const RANGE_SLACK = 4;   // m de folga no alcance (latência + interpolação dos jogadores)
const BLAST_GAP = 0.7;   // fração do intervalo entre tiros que a sala exige entre dois estrondos (folga contra jitter de rede)
const LOCK_SLACK = 0.3;  // s a menos de travamento no calor da sala (jitter: o cliente destrava um pouco antes do que a sala vê)
const vec3 = (a, lim = 400) => (Array.isArray(a) && a.length === 3 && a.every((x) => Number.isFinite(+x) && Math.abs(+x) < lim) ? a.map((x) => Math.round(+x * 1000) / 1000) : null);
const pub = (p) => ({ id: p.id, name: p.name, chapter: p.chapter, ready: p.ready, inMatch: p.inMatch, paint: p.paint || null, weapon: p.weapon, sidearm: p.sidearm, melee: p.melee });

export class Room {
  constructor({ max = 32, goal = 50 } = {}) {
    this.max = max; this.goal = goal; this.players = new Map(); this.nextId = 1; this.phase = 'lobby';
    this.score = { loyal: 0, chaos: 0 }; this.t0 = 0; this.timers = new Set();
    this.nextMode = 'dm'; this.mode = 'dm'; this.cq = null; this.cqT = null;   // modo da próxima partida (escolha do host) / da partida em curso; cq = Conquest da partida
  }

  // a sala (host) é a autoridade do combate: vida, abates, placar, respawn e fim da partida
  sendAll(m) { for (const p of this.players.values()) p.conn.send(m); }
  later(fn, ms) { const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms); this.timers.add(t); }
  resetMatch() {
    this.score = { loyal: 0, chaos: 0 }; this.t0 = Date.now();
    for (const t of this.timers) clearTimeout(t); this.timers.clear();
    this.stopCq();
    for (const p of this.players.values()) { p.alive = true; p.hp = HP; p.lastHit = p.hpAt = 0; p.hits.clear(); this.setWeapon(p, p.weapon); }
  }
  // Conquista: a sala roda as regras. `tick` junta os jogadores vivos na partida (posição vem do `st`) e difunde o estado.
  startCq(snapshot) {
    this.stopCq();
    this.cq = new Conquest(CQ_POINTS); if (snapshot) this.cq.apply(snapshot);
    this.cqLast = Date.now(); this.cqSent = '';
    this.cqT = setInterval(() => this.cqTick(), CQ_TICK_MS);
  }
  stopCq() { clearInterval(this.cqT); this.cqT = null; }
  cqTick() {
    if (this.phase !== 'play' || !this.cq || this.closed) return;
    const now = Date.now(), dt = Math.min(1, (now - this.cqLast) / 1000); this.cqLast = now;
    const units = [];
    for (const p of this.players.values()) if (p.inMatch && p.alive && p.x !== undefined) units.push({ team: p.team, alive: true, pos: { x: p.x, z: p.z } });
    const ev = this.cq.update(dt, units).map((e) => [e.type, this.cq.points.indexOf(e.point), e.team]);
    const snap = this.cq.snapshot(), key = JSON.stringify(snap);
    if (ev.length || key !== this.cqSent) { this.cqSent = key; this.sendAll({ t: 'cq', ...snap, ev }); }
    if (this.cq.winner) this.endMatch(this.cq.winner);
  }
  // arma do jogador (no join / set no lobby): zera o estado de cadência e calor
  setWeapon(p, id, sidearm = p.sidearm, melee = p.melee) {
    p.weapon = cleanWeapon(id); p.sidearm = cleanSidearm(sidearm); p.melee = cleanMelee(melee); const w = WEAPONS[p.weapon];
    p.heat = w.heat ? new HeatState({ heat: { ...w.heat, lock: Math.max(0, w.heat.lock - LOCK_SLACK) } }) : null;
    const pw = WEAPONS.plasmapistol; p.sheat = p.sidearm === 'plasmapistol' ? new HeatState({ heat: { ...pw.heat, lock: Math.max(0, pw.heat.lock - LOCK_SLACK) } }) : null; p.sheatT = 0; p.chargedAt = 0;   // calor da pistola de plasma e quando saiu o último tiro carregado
    p.heatT = 0; p.lastBlast = 0; p.blastId = -1; p.blastOk = false; p.blastVictims = new Set(); p.tokens = undefined; p.tokT = 0;
  }
  // arma de cone: este tiro `b` é válido? (uma vez por tiro; vale para o `bl` e para cada `hit` do mesmo tiro) Exige intervalo mínimo e calor livre.
  acceptBlast(p, b, now) {
    const w = WEAPONS[p.weapon];
    if (w.kind !== 'cone' || !p.heat) return false;
    if (p.blastId === b) return p.blastOk;
    p.blastId = b; p.blastVictims = new Set();
    p.heat.update(p.heatT ? Math.min(10, (now - p.heatT) / 1000) : 0); p.heatT = now;
    p.blastOk = (now - p.lastBlast) / 1000 >= BLAST_GAP / w.rate && p.heat.canFire;
    if (p.blastOk) { p.heat.shot(); p.lastBlast = now; }
    return p.blastOk;
  }
  // armas de projétil: cadência por balde de fichas (rate x 1,5 por segundo, rajada de até ~4)
  takeToken(p, w, now) {
    const cap = Math.max(4, w.rate * 0.8), dt = p.tokT ? Math.max(0, (now - p.tokT) / 1000) : 0; p.tokT = now;
    p.tokens = Math.min(cap, (p.tokens ?? cap) + dt * w.rate * 1.5);
    if (p.tokens < 1) return false;
    p.tokens--; return true;
  }
  endMatch(winner) {
    for (const t of this.timers) clearTimeout(t); this.timers.clear();
    this.stopCq();
    this.phase = 'lobby';
    this.sendAll({ t: 'end', winner, score: { ...this.score }, time: (Date.now() - this.t0) / 1000 });
    for (const p of this.players.values()) { p.inMatch = false; p.ready = false; }
    this.broadcastLobby();
  }
  hit(shooter, m) {
    if (this.phase !== 'play' || !shooter.inMatch || !shooter.alive) return;
    const v = this.players.get(m.v);
    if (!v || !v.inMatch || !v.alive || v.team === shooter.team) return;
    // a flag `w` do cliente escolhe entre as ARMAS REGISTRADAS do atirador: 'melee' = golpe da espada dele (ficha de MELEES), o id da pistola dele = ficha da pistola; qualquer outro, a primária
    const M = MELEES[shooter.melee];
    let w = (m.w === 'melee' && M ? { kind: 'melee', dmg: M.dmg, head: 1, rate: M.rate * 1.5, range: M.range, maxRange: M.range } : m.w && m.w === shooter.sidearm && shooter.sidearm !== 'none' ? WEAPONS[shooter.sidearm] : WEAPONS[shooter.weapon]) || WEAPONS.bolter, now = Date.now();
    if (now < (v.protUntil || 0)) return;   // proteção de spawn
    if (w === WEAPONS.plasmapistol && shooter.sheat) {   // pistola de plasma: sem pente, o calor limita; `c` = carga do tiro (0 rápido, 1 carregado, 2 sobrecarga: só logo após um carregado)
      const ch = w.charge, hs = shooter.sheat; let tier = Math.max(0, Math.min(2, m.c | 0));
      if (tier === 2 && !(shooter.chargedAt && now - shooter.chargedAt <= (ch.window + 1) * 1000)) tier = 1;
      hs.update(shooter.sheatT ? Math.min(10, (now - shooter.sheatT) / 1000) : 0); shooter.sheatT = now;
      if (!hs.canFire) return;
      if (tier >= 1) shooter.chargedAt = tier === 2 ? 0 : now;
      const ps = plasmaShot(w, tier, 1); hs.shot(tier === 0 ? 1 : tier === 1 ? 2 : ch.overHeat, tier === 0 ? undefined : ch.coolDelay);   // carga parcial varia no cliente (calor 1..3): a sala cobra 2 por tiro carregado
      w = ps;
    }
    // cadência / calor da arma registrada do atirador (nunca a que o cliente alega)
    if (w.kind === 'cone') { if (!this.acceptBlast(shooter, m.b | 0, now) || shooter.blastVictims.has(v.id)) return; shooter.blastVictims.add(v.id); }   // cada vítima 1x por estrondo
    else if (!this.takeToken(shooter, w, now)) return;
    // alcance e dano máximo desta arma (o cone cai com a distância)
    let allowed = w.dmg * (w.head || 1);
    if (shooter.x !== undefined && v.x !== undefined) {
      const dist = Math.hypot(shooter.x - v.x, shooter.z - v.z);
      if (dist > w.maxRange + RANGE_SLACK) return;
      allowed = hitDamage(w, Math.max(0, dist - RANGE_SLACK), !!m.h);   // o servidor confia na flag de cabeça só até o teto da cabeça; corpo vale o teto reduzido   // cai com a distância (cone e projétil); cone tem head 1
    }
    const d = Math.max(0, Math.min(allowed + 0.5, +m.d || 0)); if (!d) return;
    const from = Math.max(v.lastHit + REGEN_DELAY, v.hpAt);
    if (now > from) v.hp = Math.min(HP, v.hp + ((now - from) / 1000) * REGEN);   // regeneração desde o último dano
    v.hp -= d; v.lastHit = v.hpAt = now; v.hits.set(shooter.id, now);
    if (v.hp > 0) return v.conn.send({ t: 'hp', hp: Math.round(v.hp * 10) / 10, by: shooter.id });
    v.hp = 0; v.alive = false; v.deadAt = now;
    const cqw = this.cq ? this.cq.lose(v.team, 1) : null;   // Conquista: o abate custa um bilhete ao time da vítima
    if (!this.cq) this.score[shooter.team]++;
    // assistências: quem deu dano na vítima nos últimos ASSIST_MS (e não foi quem matou)
    const as = [...v.hits].filter(([id, t]) => id !== shooter.id && now - t <= ASSIST_MS && this.players.get(id)?.inMatch).map(([id]) => id);
    v.hits.clear();
    this.sendAll({ t: 'kill', v: v.id, k: shooter.id, as, h: m.h ? 1 : 0, score: { ...this.score } });
    if (this.cq) {
      if (cqw) { this.sendAll({ t: 'cq', ...this.cq.snapshot(), ev: [] }); this.endMatch(cqw); }
      return;   // sem respawn automático: o jogador escolhe o local e pede `deploy`
    }
    if (this.score[shooter.team] >= this.goal) return this.endMatch(shooter.team);
    this.scheduleRespawn(v);
  }
  scheduleRespawn(v) {
    this.later(() => {
      if (this.phase !== 'play' || !v.inMatch) return;
      v.alive = true; v.hp = HP; v.lastHit = v.hpAt = 0; v.protUntil = Date.now() + 2000; this.setWeapon(v, v.weapon);
      this.sendAll({ t: 'respawn', id: v.id });
    }, RESPAWN_MS);
  }

  startMatch() {
    this.phase = 'play'; this.mode = this.nextMode; this.resetMatch();
    if (this.mode === 'conquest') this.startCq();
    for (const p of this.players.values()) { p.inMatch = true; p.conn.send({ t: 'start', mode: this.mode }); }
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

  // o host da sala: `owner` (quem roda a sala no navegador, definido após uma migração) ou, sem ele, o mais antigo ainda conectado (menor id)
  hostId() { if (this.players.has(this.owner)) return this.owner; let b = null; for (const id of this.players.keys()) if (b === null || id < b) b = id; return b; }

  broadcastLobby() {
    if (this.holding || this.closed) return;   // sala migrada esperando os outros jogadores voltarem: a lista só sai quando todos reentrarem (ou no fim do prazo)
    const m = { t: 'lobby', phase: this.phase, mode: this.nextMode, host: this.hostId(), players: [...this.players.values()].sort((a, b) => a.id - b.id).map(pub) };
    for (const p of this.players.values()) p.conn.send(m);
  }

  // --- migração de host: o navegador que assumiu a sala recria o Room com o que os clientes sabiam, e os outros reentram com o mesmo id ('rejoin') ---
  // oldMax: ids abaixo disso podem reentrar; expect: ids que se espera de volta; ms: prazo para esperar antes de liberar o lobby mesmo sem todos
  restore({ phase, score, t0, oldMax, owner, expect, ms, mode, cq }) {
    this.phase = phase; this.nextMode = mode === 'conquest' ? 'conquest' : 'dm';
    if (phase === 'play') { this.mode = this.nextMode; if (this.mode === 'conquest') this.startCq(cq); }   // (o modo da partida em curso é o último anunciado; vem do cliente que assumiu) this.score = { loyal: score.loyal | 0, chaos: score.chaos | 0 }; this.t0 = t0 || Date.now();
    this.nextId = oldMax; this.rejoinMax = oldMax; this.owner = owner;
    this.holding = true; this.expect = new Set(expect);
    this.holdT = setTimeout(() => this.release(), ms);
  }
  release() {
    if (!this.holding) return;
    clearTimeout(this.holdT); this.holding = false; this.expect = null;
    this.broadcastLobby();
  }
  rejoined() {
    if (this.holding) { if ([...this.expect].every((id) => this.players.has(id))) this.release(); return; }
    this.broadcastLobby();
  }
  // sala encerrada (o host saiu): calada. Sem isso, ao fechar as conexões uma a uma ela mandaria lobbies cada vez menores, e os clientes
  // que ainda estão ligados concluiriam que o jogador seguinte na fila já saiu (e cada um abriria uma sala própria na migração).
  destroy() { this.closed = true; this.stopCq(); clearTimeout(this.holdT); for (const t of this.timers) clearTimeout(t); this.timers.clear(); clearTimeout(this.flushT); }

  leaveMatch(p) {
    if (!p.inMatch) return;
    p.inMatch = false;
    for (const o of this.players.values()) if (o !== p) o.conn.send({ t: 'gone', id: p.id });
    if (![...this.players.values()].some((q) => q.inMatch)) { this.phase = 'lobby'; this.stopCq(); for (const q of this.players.values()) q.ready = false; }
  }

  connect(conn) {
    const room = this;
    let me = null;
    return {
      message(m) {
        if (!m || typeof m.t !== 'string') return;
        if (!me && m.t === 'rejoin') {   // jogador que já estava na sala antes de o host mudar: volta com o mesmo id
          const id = m.id | 0, name = cleanName(m.name);
          if (!room.rejoinMax || id < 1 || id >= room.rejoinMax || room.players.has(id) || name.length < 3 || [...room.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) return conn.send({ t: 'err', msg: 'Could not rejoin the room' });
          me = { id, conn, name, chapter: cleanKey(m.chapter) || 'ultramarines', paint: sanitizeScheme(m.paint), ready: m.ready === true, inMatch: room.phase === 'play' && m.inMatch === true, team: 'loyal', hp: HP, alive: true, lastHit: 0, hpAt: 0, hits: new Map(), protUntil: Date.now() + 3000 };
          me.team = teamOf(me.chapter); room.setWeapon(me, m.weapon, m.sidearm, m.melee);
          room.players.set(id, me);
          conn.send({ t: 'welcome', id });
          if (room.phase === 'play') {
            conn.send({ t: 'score', ...room.score });
            if (me.inMatch) {
              if (m.alive === false) { me.alive = false; me.hp = 0; if (room.cq) me.deadAt = 0; else room.scheduleRespawn(me); }   // estava morto: o temporizador de respawn ficou no host antigo
              else conn.send({ t: 'hp', hp: HP, by: 0 });
            }
          }
          room.rejoined();
          return;
        }
        if (!me) {
          if (m.t !== 'join') return;
          const name = cleanName(m.name);
          if (name.length < 3) return conn.send({ t: 'err', msg: 'Invalid name' });
          if (room.players.size >= room.max) return conn.send({ t: 'err', msg: 'Room is full' });
          if ([...room.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) return conn.send({ t: 'err', msg: 'Name already in use' });
          me = { id: room.nextId++, conn, name, chapter: cleanKey(m.chapter) || 'ultramarines', paint: sanitizeScheme(m.paint), ready: false, inMatch: false, team: 'loyal', hp: HP, alive: true, lastHit: 0, hpAt: 0, hits: new Map() };
          me.team = teamOf(me.chapter); room.setWeapon(me, m.weapon, m.sidearm, m.melee);
          room.players.set(me.id, me);
          conn.send({ t: 'welcome', id: me.id });
          room.broadcastLobby();
          if (room.phase === 'play') { me.inMatch = true; conn.send({ t: 'start', mode: room.mode }); conn.send({ t: 'score', ...room.score }); room.broadcastLobby(); }   // entrou com a partida rolando: vai direto
          return;
        }
        if (m.t === 'set') {
          if ((m.mode === 'dm' || m.mode === 'conquest') && me.id === room.hostId() && room.phase === 'lobby') room.nextMode = m.mode;   // só o host escolhe o modo
          if (typeof m.chapter === 'string' && !me.inMatch) { me.chapter = cleanKey(m.chapter) || me.chapter; me.team = teamOf(me.chapter); me.paint = sanitizeScheme(m.paint); }
          if (typeof m.weapon === 'string' && !me.inMatch) room.setWeapon(me, m.weapon, m.sidearm, m.melee);   // a arma só muda fora da partida
          if (typeof m.ready === 'boolean') me.ready = m.ready;
          if (m.ready === true && room.phase === 'lobby') { room.broadcastLobby(); return room.checkAllReady(); }
          room.broadcastLobby();
        } else if (m.t === 'start') {
          if (me.id !== room.hostId() || room.phase !== 'lobby') return;
          room.startMatch();
          room.broadcastLobby();
        } else if (m.t === 'join_match') {   // voltou ao lobby no meio da partida e quer entrar de novo
          if (room.phase !== 'play' || me.inMatch) return;
          me.inMatch = true; me.alive = true; me.hp = HP; conn.send({ t: 'start', mode: room.mode }); conn.send({ t: 'score', ...room.score }); room.broadcastLobby();
        } else if (m.t === 'deploy') {   // Conquista: o jogador caído reaparece (o cliente já escolheu o local e se posiciona ao receber o respawn)
          const now = Date.now();
          if (!room.cq || room.phase !== 'play' || !me.inMatch || me.alive || now - (me.deadAt || 0) < (CQ_RESPAWN_S - 0.7) * 1000) return;
          me.alive = true; me.hp = HP; me.lastHit = me.hpAt = 0; me.hits.clear(); me.protUntil = now + 2000; room.setWeapon(me, me.weapon);
          room.sendAll({ t: 'respawn', id: me.id });
        } else if (m.t === 'hit') { room.hit(me, m);
        } else if (m.t === 'bl') {   // estrondo de arma de cone: valida (cadência/calor da arma registrada) e repassa aos outros para verem o efeito e ouvirem o tiro
          if (room.phase !== 'play' || !me.inMatch || !me.alive) return;
          const o = vec3(m.o), d = vec3(m.d, 2); if (!o || !d || !room.acceptBlast(me, m.b | 0, Date.now())) return;
          for (const p of room.players.values()) if (p !== me && p.inMatch) p.conn.send({ t: 'bl', id: me.id, w: me.weapon, o, d });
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
        if (!me || room.closed) return;
        room.leaveMatch(me); room.players.delete(me.id);
        if (room.players.size === 0) room.phase = 'lobby';
        room.broadcastLobby();
        room.checkAllReady();   // quem não estava pronto saiu: os restantes podem já estar todos prontos
        me = null;
      },
    };
  }
}
