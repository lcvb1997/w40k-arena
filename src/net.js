// Cliente do lobby. Três jeitos de entrar numa sala (o protocolo é o mesmo, ver src/room.js):
//  - host():      você CRIA a sala: a lógica da sala roda no seu navegador (WebRTC via PeerJS) e os outros se conectam a você pelo código.
//  - join(code):  você entra na sala de alguém pelo código.
//  - connect(url): servidor dedicado por WebSocket (server/server.mjs), se alguém hospedar um.
// O PeerJS usa o broker público gratuito só para os navegadores se encontrarem; os dados do jogo vão direto entre eles.
//
// MIGRAÇÃO DE HOST (só nas salas P2P): se o host some, quem está na sala continua. Todos têm o mesmo `lobby` (ordenado por id), então todos
// concordam sobre o sucessor: o menor id ainda vivo. Ele recria a Room (fase, placar e ids vêm do que ele sabia), abre um Peer em
// `w40kroom-CODIGO-<id>` e os outros reconectam nele com `rejoin` (mesmo id, nome, arma, pronto...). O código original da sala continua valendo:
// o novo host tenta reclamá-lo num segundo Peer assim que o broker libera o id antigo. Se o sucessor não responde, passa-se ao próximo da fila.
import { Room } from './room.js';
import { paintWire } from './painter.js';
import { loadWeaponChoice, loadSidearmChoice, loadMeleeChoice } from './weapons.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sem 0/O/1/I para não confundir
const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
const PREFIX = 'w40kroom-';
const peerIdOf = (code, hostPlayerId) => PREFIX + code + (hostPlayerId ? '-' + hostPlayerId : '');   // sem id = a sala original
const EMPTY = () => ({ phase: 'lobby', host: null, players: [] });
const MIG_TRY_MS = 9000, MIG_TOTAL_MS = 30000, MIG_RETRY_MS = 1000, REJOIN_WAIT_MS = 7000, ALIAS_RETRY_MS = 3000, ALIAS_TRIES = 30;
const NOOP = () => {};

export class Net {
  constructor() {
    this.tx = null; this.peer = null; this.ws = null; this.room = null; this.code = null; this.id = null; this.lobby = EMPTY(); this.h = {}; this.pending = null;
    this.mode = null; this.conn = null; this.alias = null; this.aliasT = null; this.mig = null; this.dead = new Set(); this.score = { loyal: 0, chaos: 0 }; this.t0 = 0;
    this.matchMode = 'dm'; this.cq = null;   // modo da partida em curso e último estado dos pontos (para recriar a sala numa migração)
    this.alive = null;   // opcional: () => boolean, o jogador local está vivo? (main.js liga ao Battle; vai no rejoin para a sala reagendar o respawn)
  }
  on(ev, fn) { this.h[ev] = fn; return this; }
  get connected() { return !!this.tx && this.id != null; }
  get isHost() { return this.connected && this.lobby.host === this.id; }
  get migrating() { return !!this.mig; }
  me() { return this.lobby.players.find((p) => p.id === this.id) || null; }
  player(id) { return this.lobby.players.find((p) => p.id === id) || null; }
  send(o) { if (this.tx) this.tx(o); }

  // --- plumbing comum ---
  _begin(ms = 10000) {
    this.close();
    return new Promise((resolve, reject) => {
      const p = this.pending = { resolve, reject };
      p.timer = setTimeout(() => this._fail('Could not connect (timeout)'), ms);
    });
  }
  _fail(msg) {
    const p = this.pending; if (!p) return;
    this.pending = null; clearTimeout(p.timer); this._teardown(); p.reject(new Error(msg));
  }
  _in(m) {
    (this.rxT ||= {})[m.t] = (this.rxT[m.t] || 0) + 1;   // diagnóstico: mensagens recebidas por tipo
    if (m.t === 'welcome') { this.id = m.id; const p = this.pending; if (p) { this.pending = null; clearTimeout(p.timer); p.resolve(); } if (this.mig) this._migJoined(); }
    else if (m.t === 'err') { if (this.pending) this._fail(m.msg); else if (this.mig) this._migFail(); else this.h.err?.(m.msg); }
    else if (m.t === 'lobby') {
      const prev = this.lobby.players; this.lobby = m;
      for (const p of prev) if (!m.players.some((q) => q.id === p.id)) this.h.gone?.({ t: 'gone', id: p.id });   // quem sumiu da lista (inclusive numa migração): some do mapa
      this.h.lobby?.(m);
    } else {
      // o que um futuro host precisa saber para recriar a sala
      if (m.t === 'start') { this.score = { loyal: 0, chaos: 0 }; this.t0 = Date.now(); this.matchMode = m.mode === 'conquest' ? 'conquest' : 'dm'; this.cq = null; }
      else if (m.t === 'cq') this.cq = { p: m.p, tk: m.tk };
      else if (m.t === 'score') this.score = { loyal: m.loyal | 0, chaos: m.chaos | 0 };
      else if ((m.t === 'kill' || m.t === 'end') && m.score) this.score = { loyal: m.score.loyal | 0, chaos: m.score.chaos | 0 };
      this.h[m.t]?.(m);
    }
  }
  _lost() {   // conexão caiu (host saiu, rede...)
    if (this.pending) return this._fail('Connection closed');
    if (this.id == null || this.mig) return;
    if (this.mode === 'peer') return this._migrate();   // sala P2P: o host sumiu, a sala passa para o próximo da fila
    const was = this.id != null; this._teardown(); if (was) this.h.close?.();
  }
  _teardown() {
    const peer = this.peer, ws = this.ws, alias = this.alias, room = this.room;
    this._migClear(); clearTimeout(this.aliasT); this.aliasT = null;
    this.peer = null; this.ws = null; this.alias = null; this.tx = null; this.room = null; this.code = null; this.id = null; this.lobby = EMPTY();
    this.mode = null; this.conn = null; this.dead.clear(); this.score = { loyal: 0, chaos: 0 }; this.t0 = 0; this.matchMode = 'dm'; this.cq = null;
    try { room?.destroy(); } catch {}   // primeiro a sala (para de falar), depois as conexões
    try { peer?.destroy(); } catch {}
    try { alias?.destroy(); } catch {}
    if (ws) { ws.onclose = null; try { ws.close(); } catch {} }
  }
  close() { const p = this.pending; if (p) { this.pending = null; clearTimeout(p.timer); } this._teardown(); }

  // aceita jogadores que se conectam a este Peer (usado pelo host original e pelo host migrado)
  _serve(peer, room) {
    peer.on('connection', (c) => {
      const h = room.connect({ send: (o) => { if (c.open) c.send(o); } });
      c.on('data', (m) => h.message(m));
      c.on('close', () => h.close());
      c.on('error', () => h.close());
    });
  }
  _joinMsg(name, chapter) { return { t: 'join', name, chapter, paint: paintWire(chapter), weapon: loadWeaponChoice(), sidearm: loadSidearmChoice(), melee: loadMeleeChoice() }; }

  // --- você cria a sala (vira o servidor) ---
  async host(name, chapter, fixedCode) {   // fixedCode: sala pública (código fixo); se já existe, falha com 'Room taken'
    const done = this._begin(12000);
    done.catch(() => {});
    try {
      const { Peer } = await import('peerjs');
      if (!this.pending) return done;
      const room = this.room = new Room();
      let tries = 0;
      const open = () => {
        const code = fixedCode || newCode(), peer = new Peer(PREFIX + code);
        this.peer = peer;
        peer.on('error', (e) => {
          if (e.type === 'unavailable-id' && fixedCode) return this._fail('Room taken');
          if (e.type === 'unavailable-id' && tries++ < 6) { try { peer.destroy(); } catch {} return open(); }
          if (this.pending) this._fail('Could not create the room (' + (e.type || 'network') + ')');
        });
        peer.on('disconnected', () => { try { peer.reconnect(); } catch {} });
        peer.on('open', () => {
          this.code = code; this.mode = 'host';
          this._serve(peer, room);
          // você mesmo é o primeiro jogador (host), ligado à sala por uma conexão local
          const h = room.connect({ send: (o) => queueMicrotask(() => this._in(o)) });
          this.tx = (o) => queueMicrotask(() => h.message(o));
          this.send(this._joinMsg(name, chapter));
        });
      };
      open();
    } catch (e) { this._fail('Could not load the network module'); }
    return done;
  }

  // --- você entra na sala de alguém ---
  async join(code, name, chapter) {
    const done = this._begin(12000);
    done.catch(() => {});
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 5) { this._fail('Enter the 5-character room code'); return done; }
    try {
      const { Peer } = await import('peerjs');
      if (!this.pending) return done;
      const peer = this.peer = new Peer();
      peer.on('error', (e) => {
        if (this.mig) return this._migPeerError(e);
        this._fail(e.type === 'peer-unavailable' ? 'Room not found' : 'Could not connect (' + (e.type || 'network') + ')');
      });
      peer.on('open', () => {
        const c = this.conn = peer.connect(peerIdOf(code), { serialization: 'json', reliable: true });
        c.on('open', () => { this.code = code; this.mode = 'peer'; this.tx = (o) => { if (c.open) c.send(o); }; this.send(this._joinMsg(name, chapter)); });
        c.on('data', (m) => this._in(m));
        c.on('close', () => { if (this.conn === c) this._lost(); });
        c.on('error', () => { if (this.conn === c) this._lost(); });
      });
    } catch (e) { this._fail('Could not load the network module'); }
    return done;
  }

  // --- jogar numa sala qualquer: uma sala pública fixa por modo; entra se existir, senão cria ---
  async quick(name, chapter, mode) {
    const code = mode === 'conquest' ? 'PUBCQ' : 'PUBDM';
    let last = null;
    for (let i = 0; i < 4; i++) {
      try { await this.join(code, name, chapter); return; }
      catch (e) {
        if (e.message !== 'Room not found' && !/timeout/.test(e.message)) throw e;   // timeout: o broker ainda guarda o id de um host que fechou a aba
        try { await this.host(name, chapter, code); return; }
        catch (e2) {
          if (e2.message !== 'Room taken') throw e2;
          last = /timeout/.test(e.message) ? new Error('The room is still closing — try again in a few seconds') : e2;   // alguém criou ao mesmo tempo (ou o id antigo ainda não liberou)
          if (/timeout/.test(e.message)) throw last;
        }
      }
    }
    throw last || new Error('Could not find a room');
  }

  // --- servidor dedicado (opcional): sem migração, o servidor é a sala ---
  connect(url, name, chapter) {
    const done = this._begin(6000);
    done.catch(() => {});
    let ws; try { ws = new WebSocket(url); } catch { this._fail('Invalid address'); return done; }
    this.ws = ws; this.mode = 'ws';
    ws.onopen = () => { this.tx = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); }; this.send(this._joinMsg(name, chapter)); };
    ws.onerror = () => this._fail('Could not reach the server');
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this._in(m); };
    ws.onclose = () => this._lost();
    return done;
  }

  // =============== migração de host ===============
  _rejoinMsg() {
    const me = this.me() || {};
    return { t: 'rejoin', id: this.id, name: me.name, chapter: me.chapter, paint: me.paint, weapon: me.weapon, sidearm: me.sidearm, melee: me.melee, ready: !!me.ready, inMatch: !!me.inMatch, alive: this.alive ? !!this.alive() : true };
  }
  _migClear() {
    const g = this.mig; if (!g) return;
    this.mig = null; clearTimeout(g.total); clearTimeout(g.tryT); clearTimeout(g.retryT);
    this.h.migrating?.(false);
  }
  _migFail() {   // ninguém assumiu a sala: cai como antes (volta ao menu)
    if (!this.mig) return;
    this._teardown(); this.h.close?.();
  }
  _migrate() {
    const oldHost = this.lobby.host;
    if (oldHost != null) { this.dead.add(oldHost); this.h.gone?.({ t: 'gone', id: oldHost }); }
    this.conn = null;   // a conexão antiga está morta: eventos tardios dela não contam mais
    this.tx = NOOP;   // o jogo segue "conectado" (sem voltar ao menu); o que for enviado agora se perde
    this.mig = { total: setTimeout(() => this._migFail(), MIG_TOTAL_MS), tryT: null, retryT: null, target: null, conn: null };
    this.h.migrating?.(true);
    this._migStep();
  }
  _migCandidates() { return this.lobby.players.map((p) => p.id).filter((id) => !this.dead.has(id)).sort((a, b) => a - b); }
  _migStep() {
    const g = this.mig; if (!g) return;
    clearTimeout(g.tryT); clearTimeout(g.retryT);
    try { g.conn?.close(); } catch {}
    g.conn = null;
    const next = this._migCandidates()[0];
    if (next == null || next === this.id) return this._migHost();
    g.target = next;
    g.tryT = setTimeout(() => { this.dead.add(next); this._migStep(); }, MIG_TRY_MS);   // o sucessor não apareceu: passa ao seguinte
    this._migConnect();
  }
  _migConnect() {   // tenta falar com o sucessor; repete enquanto ele ainda não abriu o Peer (peer-unavailable)
    const g = this.mig; if (!g || g.target == null) return;
    const peer = this.peer; if (!peer || peer.destroyed) return;
    if (peer.disconnected) { try { peer.reconnect(); } catch {} }
    const target = g.target, c = g.conn = peer.connect(peerIdOf(this.code, target), { serialization: 'json', reliable: true });
    c.on('open', () => { if (this.mig === g && g.conn === c) c.send(this._rejoinMsg()); });
    c.on('data', (m) => { if (this.mig === g && g.conn === c) this._in(m); else if (this.conn === c) this._in(m); });
    c.on('close', () => { if (this.mig === g && g.conn === c) this._migRetry(); else if (this.conn === c) this._lost(); });
    c.on('error', () => { if (this.mig === g && g.conn === c) this._migRetry(); else if (this.conn === c) this._lost(); });
  }
  _migRetry() {
    const g = this.mig; if (!g) return;
    clearTimeout(g.retryT); g.retryT = setTimeout(() => this._migConnect(), MIG_RETRY_MS);
  }
  _migPeerError(e) {
    if (e.type === 'peer-unavailable') this._migRetry();   // o sucessor ainda não registrou o id no broker
    // outros erros de rede: o prazo total (MIG_TOTAL_MS) encerra a tentativa
  }
  _migJoined() {   // o novo host aceitou o rejoin (welcome com o meu id)
    const g = this.mig; if (!g) return;
    const c = g.conn;
    if (c) { this.conn = c; this.tx = (o) => { if (c.open) c.send(o); }; }   // quem não é o host novo fala pela conexão com ele
    this._migClear();
  }
  async _migHost() {   // eu sou o próximo da fila: assumo a sala
    const g = this.mig; if (!g) return;
    const me = this.me(); if (!me) return this._migFail();
    let Peer; try { ({ Peer } = await import('peerjs')); } catch { return this._migFail(); }
    if (this.mig !== g) return;
    const code = this.code, expect = this._migCandidates(), snapshot = this.lobby.players.map((p) => p.id);
    const room = new Room();
    room.restore({ phase: this.lobby.phase, score: this.score, t0: this.t0, oldMax: Math.max(0, ...snapshot) + 1, owner: this.id, expect, ms: REJOIN_WAIT_MS, mode: this.lobby.phase === 'play' ? this.matchMode : this.lobby.mode, cq: this.cq });
    try { this.peer?.destroy(); } catch {}
    const peer = this.peer = new Peer(peerIdOf(code, this.id));
    this.room = room;
    peer.on('error', (e) => { if (this.mig === g) this._migFail(); else if (e.type === 'unavailable-id' || e.type === 'network') { /* já está no ar: ignora */ } });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch {} });
    peer.on('open', () => {
      if (this.mig !== g || this.room !== room) return;
      this.mode = 'host';
      this._serve(peer, room);
      const h = room.connect({ send: (o) => queueMicrotask(() => this._in(o)) });
      this.tx = (o) => queueMicrotask(() => h.message(o));
      this.send(this._rejoinMsg());   // eu entro primeiro na sala nova, com o meu id
      this._claimCode(room, 0);
    });
  }
  // a sala nova também atende pelo código original (convites antigos, quem entra depois): tenta até o broker liberar o id do host que caiu
  _claimCode(room, tries) {
    if (this.room !== room || !this.code) return;
    import('peerjs').then(({ Peer }) => {
      if (this.room !== room) return;
      const alias = new Peer(peerIdOf(this.code));
      alias.on('open', () => { if (this.room !== room) { try { alias.destroy(); } catch {} return; } this.alias = alias; this._serve(alias, room); });
      alias.on('disconnected', () => { try { alias.reconnect(); } catch {} });
      alias.on('error', (e) => {
        if (e.type !== 'unavailable-id') return;
        try { alias.destroy(); } catch {}
        if (tries < ALIAS_TRIES) this.aliasT = setTimeout(() => this._claimCode(room, tries + 1), ALIAS_RETRY_MS);
      });
    }).catch(() => {});
  }
}
