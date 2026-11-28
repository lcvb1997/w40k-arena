// Jogador falso para testar o multiplayer sem 2º navegador: entra no lobby, fica pronto e anda em círculo (atira de vez em quando).
// uso: node tools/mp_bot.mjs [nome] [capítulo] [url]
import WebSocket from 'ws';
const [name = 'BotTest', chapter = 'blacklegion', url = 'ws://localhost:8787/ws'] = process.argv.slice(2);
const ws = new WebSocket(url); let t = 0, timer = null, playing = false;
ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, chapter })));
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.t === 'welcome') { ws.send(JSON.stringify({ t: 'set', ready: true })); console.log('joined as', name, 'id', m.id); }
  if (m.t === 'start' && !playing) {
    playing = true; console.log('match started');
    timer = setInterval(() => {
      t += 0.05; const cx = 0, cz = -20, R = 5, a = t * 0.5, sp = 3;
      ws.send(JSON.stringify({ t: 'st', x: cx + Math.cos(a) * R, y: 0, z: cz + Math.sin(a) * R, f: -a, s: sp, m: 0, g: 1, gy: 0, ads: 0, fi: Math.floor(t / 3) % 2, rl: -1, a: [cx + Math.cos(a) * 30, 1.5, cz - Math.sin(a) * 30] }));
    }, 50);
  }
});
ws.on('close', () => { clearInterval(timer); process.exit(0); });
