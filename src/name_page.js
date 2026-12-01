// Página do nome de usuário (index.html): salva o nome em localStorage ('w40k_name') e segue para a seleção de personagem (select.html).
// O convite de sala (?room=CODIGO) atravessa a página: chega por ?next=?room=... (vindo de select.html sem nome salvo) ou direto em ?room=... (links antigos).
import { playMusic } from './audio.js';

const $ = (id) => document.getElementById(id);
let username = '';
try { username = localStorage.getItem('w40k_name') || ''; } catch { /* sem localStorage */ }
const params = new URLSearchParams(location.search);
const room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
let next = params.get('next') || (room ? `?room=${room}` : '');
if (!/^\?[A-Za-z0-9=&_.\-]*$/.test(next)) next = '';   // só uma query string (nunca uma URL): evita redirecionamento aberto

function confirmName() {
  const v = $('nameInput').value.trim();
  if (v.length < 3) { $('nameErr').textContent = 'At least 3 characters'; return; }
  if (!/^[A-Za-z0-9_.\-]+$/.test(v)) { $('nameErr').textContent = 'Only letters, numbers, _ - .'; return; }
  try { localStorage.setItem('w40k_name', v); } catch { /* ok */ }
  location.href = `./select.html${next}`;
}
$('nameInput').value = username;
$('nameOk').addEventListener('click', confirmName);
$('nameInput').addEventListener('keydown', (e) => { if (e.code === 'Enter' || e.code === 'NumpadEnter') confirmName(); });
setTimeout(() => { $('nameInput').focus(); $('nameInput').select(); }, 0);
playMusic('menu', { gain: 0.5, loop: true });   // o navegador bloqueia o som até o 1º clique/tecla; playMusic tenta de novo sozinho
