// Cliente do lobby. Três jeitos de entrar numa sala (o protocolo é o mesmo, ver src/room.js):
//  - host():      você CRIA a sala: a lógica da sala roda no seu navegador (WebRTC via PeerJS) e os outros se conectam a você pelo código.
//  - join(code):  você entra na sala de alguém pelo código.
//  - connect(url): servidor dedicado por WebSocket (server/server.mjs), se alguém hospedar um.
// O PeerJS usa o broker público gratuito só para os navegadores se encontrarem; os dados do jogo vão direto entre eles.
import { Room } from './room.js';
import { paintWire } from './painter.js';
import { loadWeaponChoice, loadSecondaryChoice } from './weapons.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sem 0/O/1/I para não confundir
const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
const PREFIX = 'w40kroom-';
const EMPTY = () => ({ phase: 'lobby', host: null, players: [] });

export class Net {
  constructor() { this.tx = null; this.peer = null; this.ws = null; this.room = null; this.code = null; this.id = null; this.lobby = EMPTY(); this.h = {}; this.pending = null; }
  on(ev, fn) { this.h[ev] = fn; return this; }
  get connected() { return !!this.tx && this.id != null; }
  get isHost() { return this.connected && this.lobby.host === this.id; }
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
    if (m.t === 'welcome') { this.id = m.id; const p = this.pending; if (p) { this.pending = null; clearTimeout(p.timer); p.resolve(); } }
    else if (m.t === 'err') { if (this.pending) this._fail(m.msg); else this.h.err?.(m.msg); }
    else if (m.t === 'lobby') { this.lobby = m; this.h.lobby?.(m); }
    else this.h[m.t]?.(m);
  }
  _lost() {   // conexão caiu (host saiu, rede...)
    if (this.pending) return this._fail('Connection closed');
    const was = this.id != null; this._teardown(); if (was) this.h.close?.();
  }
  _teardown() {
    const peer = this.peer, ws = this.ws;
    this.peer = null; this.ws = null; this.tx = null; this.room = null; this.code = null; this.id = null; this.lobby = EMPTY();
    try { peer?.destroy(); } catch {}
    if (ws) { ws.onclose = null; try { ws.close(); } catch {} }
  }
  close() { const p = this.pending; if (p) { this.pending = null; clearTimeout(p.timer); } this._teardown(); }

  // --- você cria a sala (vira o servidor) ---
  async host(name, chapter) {
    const done = this._begin(12000);
    done.catch(() => {});
    try {
      const { Peer } = await import('peerjs');
      if (!this.pending) return done;
      const room = this.room = new Room();
      let tries = 0;
      const open = () => {
        const code = newCode(), peer = new Peer(PREFIX + code);
        this.peer = peer;
        peer.on('error', (e) => {
          if (e.type === 'unavailable-id' && tries++ < 6) { try { peer.destroy(); } catch {} return open(); }
          if (this.pending) this._fail('Could not create the room (' + (e.type || 'network') + ')');
        });
        peer.on('disconnected', () => { try { peer.reconnect(); } catch {} });
        peer.on('open', () => {
          this.code = code;
          peer.on('connection', (c) => {   // um jogador entrando na sua sala
            const h = room.connect({ send: (o) => { if (c.open) c.send(o); } });
            c.on('data', (m) => h.message(m));
            c.on('close', () => h.close());
            c.on('error', () => h.close());
          });
          // você mesmo é o primeiro jogador (host), ligado à sala por uma conexão local
          const h = room.connect({ send: (o) => queueMicrotask(() => this._in(o)) });
          this.tx = (o) => queueMicrotask(() => h.message(o));
          this.send({ t: 'join', name, chapter, paint: paintWire(chapter), weapon: loadWeaponChoice(), side: loadSecondaryChoice() });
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
      peer.on('error', (e) => this._fail(e.type === 'peer-unavailable' ? 'Room not found' : 'Could not connect (' + (e.type || 'network') + ')'));
      peer.on('open', () => {
        const c = peer.connect(PREFIX + code, { serialization: 'json', reliable: true });
        c.on('open', () => { this.code = code; this.tx = (o) => { if (c.open) c.send(o); }; this.send({ t: 'join', name, chapter, paint: paintWire(chapter), weapon: loadWeaponChoice(), side: loadSecondaryChoice() }); });
        c.on('data', (m) => this._in(m));
        c.on('close', () => this._lost());
        c.on('error', () => this._lost());
      });
    } catch (e) { this._fail('Could not load the network module'); }
    return done;
  }

  // --- servidor dedicado (opcional) ---
  connect(url, name, chapter) {
    const done = this._begin(6000);
    done.catch(() => {});
    let ws; try { ws = new WebSocket(url); } catch { this._fail('Invalid address'); return done; }
    this.ws = ws;
    ws.onopen = () => { this.tx = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); }; this.send({ t: 'join', name, chapter, paint: paintWire(chapter), weapon: loadWeaponChoice(), side: loadSecondaryChoice() }); };
    ws.onerror = () => this._fail('Could not reach the server');
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this._in(m); };
    ws.onclose = () => this._lost();
    return done;
  }
}
