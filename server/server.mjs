// Servidor DEDICADO (opcional): o jogo normal não precisa dele, porque o jogador que cria a sala já é o servidor (src/net.js, WebRTC).
// Serve para quem quiser hospedar uma sala fixa: `npm run build && npm run server` (porta 8787, PORT=... para mudar).
// Serve a pasta dist e o WebSocket em /ws (funciona atrás de HTTPS como wss://). A lógica da sala é a mesma do navegador: src/room.js.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from '../src/room.js';

const PORT = +process.env.PORT || 8787, MAX = +process.env.MAX_PLAYERS || 16;
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); return res.end('ok'); }
  let f = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!f.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('Not found (run `npm run build` first)'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': f.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
  fs.createReadStream(f).pipe(res);
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const room = new Room({ max: MAX });

// ping a cada 25 s: mantém a conexão viva atrás de proxies e derruba quem sumiu
setInterval(() => { for (const ws of wss.clients) { if (ws.dead) { ws.terminate(); continue; } ws.dead = true; ws.ping(); } }, 25000);

wss.on('connection', (ws) => {
  const h = room.connect({ send: (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); } });
  ws.on('pong', () => { ws.dead = false; });
  ws.on('message', (raw) => { let m; try { m = JSON.parse(raw); } catch { return; } h.message(m); });
  ws.on('close', () => h.close());
  ws.on('error', () => {});
});
server.listen(PORT, '0.0.0.0', () => console.log(`W40k dedicated server: http://localhost:${PORT}  (game + lobby on /ws)`));
