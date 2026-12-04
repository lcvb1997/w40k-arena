import * as THREE from 'three';
import { CHAPTERS } from './chapters.js';
import { createMarine, loadMarines, loadWeaponAssets } from './marine.js';
import { WEAPONS, PRIMARY_IDS, SIDEARMS, MELEES, HeatState, plasmaShot, loadWeaponChoice, loadSidearmChoice, loadMeleeChoice } from './weapons.js';
import { WeaponFx } from './weapon_fx.js';
import { buildWorld, ENV_NAMES, GROUND_TEX } from './world.js';
import { loadEnv, updateEnvLod } from './env.js';
import { buildConquestWorld, CQ_POINTS, CQ_COLORS } from './conquest_map.js';
import { CQ } from './conquest.js';
import { drawMap, pickOption } from './map_view.js';
import { WAR_FOG } from './sky.js';
import { Player } from './player.js';
import { ThirdPersonCamera } from './camera.js';
import { psxUniforms, SNAP_SCALE } from './psx.js';
import { Projectiles } from './projectiles.js';
import { HeroSelect } from './select.js';
import { Battle, GOAL, TEAM_NAME, CQ_WAIT } from './battle.js';
import { NameTags } from './nametags.js';
import { Net } from './net.js';
import { RemotePlayers, SEND_HZ } from './remote.js';
import { plasmaChargeStart, plasmaChargeStop, initAudio, playHit, playKill, playShot, playReload, playStep, playJump, playLand, playVoice, playVoiceAt, voiceBusy, playMusic, stopMusic, chainswordOn, chainswordOff, chainswordRev, playChainswordHit, playBolterDraw, playStormbolter, preloadStormbolter, playMeltagun, playMultimelta, playMeltaImpact, preloadMelta, playPistol, preloadPistol, playPowerSword, preloadPowerSword } from './audio.js';
import { loadPainter, activeScheme, paintWire, chapterOfModel } from './painter.js';
import { showLoading, hideLoading } from './loading.js';
import { createPerf } from './perf.js';

// O nome de usuário vem da página index.html: sem nome válido salvo, volta para lá antes de carregar qualquer coisa (levando o convite ?room=, se houver).
const validName = (v) => v.length >= 3 && /^[A-Za-z0-9_.\-]+$/.test(v);
{
  let saved = ''; try { saved = localStorage.getItem('w40k_name') || ''; } catch { /* sem localStorage */ }
  if (!validName(saved)) { location.replace(`./index.html${location.search ? `?next=${encodeURIComponent(location.search)}` : ''}`); await new Promise(() => {}); }
}

let RES_H = 288; // altura interna do render (o canvas é ampliado em blocos duros: visual PS1). 720 = nítido, 288 = bem pixelado

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 320);
const perf = createPerf(renderer, scene, camera);   // overlay de desempenho: ?perf na URL ou F3; F4 = triângulos por malha (src/perf.js)
const env = await loadEnv(ENV_NAMES, { textures: GROUND_TEX });   // peças e texturas reais do DoW (public/models/env)
// os mapas ficam em grupos separados: o da cidade (mata-mata) e o da Conquista (criado na primeira vez que se joga); só um fica visível
const cityRoot = new THREE.Group(); scene.add(cityRoot);
const cityWorld = buildWorld(cityRoot, env);
let world = cityWorld, cqWorld = null, cqRoot = null;
scene.background = new THREE.Color(WAR_FOG); scene.fog = new THREE.Fog(WAR_FOG, 60, 220);
const player = new Player(world);
const cam = new ThirdPersonCamera(camera, world);
const projectiles = new Projectiles(scene, world);
const wfx = new WeaponFx(scene);   // efeitos da meltagun / multi-melta (src/weapon_fx.js)
const _aim = new THREE.Vector3();
projectiles.onHit = (head, u) => playHit(head, Math.hypot(u.pos.x - player.pos.x, u.pos.z - player.pos.z));   // volume cai com a distância até o alvo   // todo tiro que acerta um marine
// hitmarker + estalo ao abater alguém (amarelo/mais agudo se foi na cabeça)
function killMarker(head) {
  const el = document.getElementById('hm');
  el.classList.remove('go', 'head'); void el.offsetWidth;
  if (head) el.classList.add('head');
  el.classList.add('go');
  playKill(!!head);
}
// facção/unidade das vozes do jogador: legiões com voz própria (World Eaters = berzerker), senão o marine comum
const LEGION_VOICE = { worldeaters: 'berzerker' };
function voiceWho() {
  if (CHAPTERS[chapterKey].side === 'loyalist') return ['space_marines', 'tactical'];
  return ['chaos_marines', LEGION_VOICE[chapterKey] || 'marine'];
}
const teamOf = () => (CHAPTERS[chapterKey].side === 'loyalist' ? 'loyal' : 'chaos');
const battle = new Battle(scene, world, projectiles, player, {
  onPlayerKill: (name, head) => { killMarker(head ?? projectiles.lastHead); feed('kill', name); setTimeout(() => say('kill', ['combat'], 0, true, 2), 250); },   // abateu um marine: aviso + grito de combate
  onPlayerAssist: (name) => feed('assist', name),
  onPlayerHit: () => {                                                              // levou tiro: voz de dano + vinheta vermelha
    say('damage', ['damage'], 2.5, true);
    if (marine) marine.hit();
    const h = document.getElementById('hit'); h.classList.add('on'); requestAnimationFrame(() => requestAnimationFrame(() => h.classList.remove('on')));
  },
  onPlayerDown: (by) => { reloadT = 0; stopReload(); say('die', ['die'], 0, true, 3); document.getElementById('deadBy').textContent = by ? `Killed by ${by}` : ''; if (by) feed('death', by); if (battle.conquest) beginDeploy(by); else document.getElementById('dead').classList.add('show'); },
  onPlayerRespawn: () => { reloadT = 0; applyPrimary(); cam.yaw = battle.spawnYaw; cam.pitch = 0.22; document.getElementById('dead').classList.remove('show'); say('respawn', ['respawn'], 0, true); },   // fala de respawn
  onEnd: (winner, time) => endMatch(winner, time),
  onPoint: (e) => pointToast(e),
  onDeployRequest: () => net.send({ t: 'deploy' }),   // multiplayer: a sala exige a espera e responde com o respawn
  onRemoteHit: (u, n) => { net.send({ t: 'hit', v: u.id, d: n, h: projectiles.lastHead ? 1 : 0, c: projectiles.lastTier | 0, b: blastSeq, w: weapon === 'pistol' ? sidearm : weapon === 'chainsword' ? 'melee' : undefined }); u.marine.hit(); },   // b: nº do estrondo (armas de cone: vários alvos por tiro)   // multiplayer: o host aplica o dano
});
const tags = new NameTags(document.getElementById('tags'));
// confirmação de abate / assistência (centro da tela, some sozinha)
const emblemImg = (team) => {   // símbolo da facção (loyal = Space Marines, chaos = Chaos)
  const img = document.createElement('img');
  img.className = 'emblem';
  img.src = team === 'loyal' ? 'images/space marines symbol.png' : 'images/chaos marines symbol.png';
  return img;
};
// "símbolo da facção - nome - defeated you": quem te abateu (o inimigo é sempre do time oposto ao seu)
function killerLine(name, cls = '') {
  const el = document.createElement('div'), b = document.createElement('b'), sm = document.createElement('small');
  el.className = cls; b.textContent = name; sm.textContent = 'defeated you';
  el.append(emblemImg(teamOf() === 'loyal' ? 'chaos' : 'loyal'), b, sm);
  return el;
}
function feed(kind, name) {
  const box = document.getElementById('feed');
  let el;
  if (kind === 'death') el = killerLine(name, 'it death');
  else {
    el = document.createElement('div');
    el.className = `it ${kind}`;
    el.innerHTML = kind === 'kill' ? '<small>Eliminated</small><b></b>' : '<small>Assist</small><b></b>';
    el.lastChild.textContent = name;
    if (kind === 'kill') el.prepend(emblemImg(teamOf()));   // emblema da facção de quem abateu, à esquerda do nome da vítima
  }
  box.appendChild(el);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => el.remove(), 2800);
}
// ---- vozes de combate do jogador (matar / levar tiro) ----
const lastSay = {};
function say(key, cats, minGap, force = false, priority = 0) {
  const now = performance.now() / 1000;
  if (state !== 'play' || now - (lastSay[key] ?? -99) < minGap || (voiceBusy() && priority < 2)) return;   // (a morte tem priority 3) fala em curso não é cortada, exceto pelo grito de abate (priority 2)
  lastSay[key] = now;
  const loyal = CHAPTERS[chapterKey].side === 'loyalist';
  playVoice(...voiceWho(), cats, { priority });
}
projectiles.onKill = () => { killMarker(false); setTimeout(() => say('kill', ['combat'], 0, true, 2), 250); };   // matou o boneco de treino: grito de combate
projectiles.onNearMiss = () => say('fire', ['under_fire'], 6);                          // tiro passou perto: "sob fogo"
// o projétil sai da ponta do cano (posição do clarão) e voa até o ponto que o crosshair está mirando
function onMuzzle(origin, barrelDir, origin2 = null) {
  // o projétil sai do cano e vai até o ponto que o crosshair está mirando
  projectiles.aimPoint(camera, _aim);
  if (WEAPONS[gunId()].kind === 'cone') { coneBlast(origin); return; }
  projectiles.fire(origin, _aim, camera.getWorldDirection(new THREE.Vector3()), player.pos.clone().setY(player.pos.y + 1.45), battle.playerTeam || 'player', 'player', battle.playerUnit, false, gunW());
  if (origin2) projectiles.fire(origin2, _aim, camera.getWorldDirection(new THREE.Vector3()), player.pos.clone().setY(player.pos.y + 1.45), battle.playerTeam || 'player', 'player', battle.playerUnit, true, WEAPONS[gunId()]);   // 2º cano (storm bolter): só visual, não causa dano
}
// meltagun / multi-melta: estrondo em cone a partir da boca do cano, na direção do crosshair (dano em todos os inimigos dentro do cone, ver Projectiles.coneBlast)
const AIM_IK_MIN = 8, _aimIK = new THREE.Vector3(), _camPos = new THREE.Vector3(), _camDir = new THREE.Vector3();
const _bd = new THREE.Vector3(), _mz = new THREE.Vector3();
function coneBlast(origin) {
  _bd.copy(_aim).sub(origin);
  if (_bd.length() < 0.3) camera.getWorldDirection(_bd);   // alvo colado no cano: usa a direção da câmera
  _bd.normalize();
  const r = projectiles.coneBlast(origin, _bd, WEAPONS[primary], battle.playerTeam || 'player', battle.playerUnit);
  wfx.fireBlast(primary, origin, r.to, r.hit, r.normal, CHAPTERS[chapterKey].side !== 'loyalist');
  if (r.hit) playMeltaImpact(0);
  if (mp) { const q = (v) => Math.round(v * 1000) / 1000; net.send({ t: 'bl', b: blastSeq, o: [q(origin.x), q(origin.y), q(origin.z)], d: [q(_bd.x), q(_bd.y), q(_bd.z)] }); }   // os outros jogadores veem e ouvem o estrondo; a sala valida
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  const rw = Math.round(RES_H * (w / h));
  renderer.setSize(rw, RES_H, false);
  psxUniforms.uRes.value.set(rw, RES_H);
  psxUniforms.uSnap.value.set(Math.round(rw * SNAP_SCALE), Math.round(RES_H * SNAP_SCALE));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
// diagnóstico de desempenho (só com o overlay ligado): F5 alterna a resolução interna 288 <-> 144. Se o FPS não mudar, o gargalo não são os pixels
window.addEventListener('keydown', (e) => { if (e.code === 'F5' && perf.on) { e.preventDefault(); RES_H = RES_H === 288 ? 144 : 288; resize(); } });

// ---------- Estado ----------
let state = 'name'; // name | menu | play | over
let username = '';
try { username = localStorage.getItem('w40k_name') || ''; } catch {}
const PREVIEW_KEY = 'w40k_loadout_chapter';   // o mesmo que o loadout usa: voltar do loadout reabre o personagem que estava lá
let chapterKey = 'ultramarines';
try { const k = sessionStorage.getItem(PREVIEW_KEY); if (CHAPTERS[k]) chapterKey = k; } catch { /* sem sessionStorage */ }
const startKey = chapterKey;   // capítulo com que a página abre (o do loadout, se houver)
let marine = null;

// marine jogável: criado só ao entrar na batalha (no menu quem aparece são os marines do seletor)
function setChapter(key) {
  chapterKey = key;
  if (marine) { scene.remove(marine.root); scene.remove(marine.shadow); }
  marine = createMarine(CHAPTERS[key].model, null, null, 'bolter', activeScheme(key));
  scene.add(marine.root, marine.shadow);
  document.getElementById('hudChapter').textContent = CHAPTERS[key].name;
  applyPrimary();   // arma principal escolhida em /loadout.html (vale em cada spawn)
}

// ---------- UI ----------
const $ = (id) => document.getElementById(id);
let select = null; // HeroSelect (criado depois do carregamento dos modelos)

function show(id, on) { $(id).classList.toggle('show', on); }
function describe(key, ch) {
  chapterKey = key;
  try { sessionStorage.setItem(PREVIEW_KEY, key); } catch { /* ok */ }
  if (typeof net !== 'undefined' && net.connected && !mp) net.send({ t: 'set', chapter: key, paint: paintWire(key), weapon: loadWeaponChoice(), sidearm: loadSidearmChoice(), melee: loadMeleeChoice() });
  $('selName').textContent = ch.name;
  $('selMotto').textContent = `“${ch.motto}”`;
  $('selDesc').textContent = ch.desc;
  $('selName').className = ch.side;
}
// ---- tela de nome de usuário (vem antes da seleção de personagem) ----
const goTo = (url, text) => { showLoading(text); setTimeout(() => { location.href = url; }, 60); };   // loading em vez de tela preta enquanto a outra página carrega
$('nameBtn').addEventListener('click', () => { if (state === 'menu' && !net.connected) goTo('./index.html', 'Loading…'); });   // dentro de uma sala não sai da página: isso derrubaria a conexão (e o host)   // trocar o nome: volta para a página do nome
// ---- modo de jogo: 'dm' (mata-mata na cidade) ou 'conquest' (mapa novo, pontos de captura) ----
let gameMode = 'dm';
try { if (localStorage.getItem('w40k_mode') === 'conquest') gameMode = 'conquest'; } catch { /* ok */ }
function setWorld(w) {
  world = w; player.world = w; cam.world = w; projectiles.world = w; battle.world = w;
  cityRoot.visible = w === cityWorld; if (cqRoot) cqRoot.visible = w !== cityWorld;
  // no menu a cidade não aparece (só o palco do seletor); as luzes do mundo ficam, porque iluminam o palco
  for (const c of cityRoot.children) c.visible = state !== 'menu' || c.isLight;
}
function setMode(m) {
  gameMode = m; try { localStorage.setItem('w40k_mode', m); } catch { /* ok */ }
  $('modeBtn').textContent = m === 'conquest' ? 'Mode: Conquest' : 'Mode: Deathmatch';
  $('modeBtn').classList.toggle('cq', m === 'conquest');
  lobbyShow($('lobby').classList.contains('show'));
}
$('modeBtn').addEventListener('click', () => {
  if (state !== 'menu' || (net.connected && !net.isHost)) return;   // na sala só o host escolhe o modo
  setMode(gameMode === 'dm' ? 'conquest' : 'dm');
  if (net.connected) net.send({ t: 'set', mode: gameMode });
});
let matchMode = 'dm';   // modo da partida em curso: no single player é o escolhido no botão; no multiplayer vem da sala (mensagem 'start')
const cqPlaying = () => matchMode === 'conquest';
function enterMenu() {
  if (starting) { starting = false; startToken++; hideLoading(); }   // voltou ao menu durante a espera da partida: cancela
  if (mp) { net.send({ t: 'leave_match' }); mp = false; remotes.clear(); }
  state = 'menu'; playMusic('menu', { gain: 0.5, loop: true });
  $('nameBtn').textContent = username;
  setWorld(cityWorld); $('pts').classList.remove('show'); $('ptTags').classList.remove('show');
  player.reset();
  battle.dispose();
  if (marine) { scene.remove(marine.root); scene.remove(marine.shadow); marine = null; }
  select.show(true);
  show('result', false); $('dead').classList.remove('show'); $('score').classList.remove('show'); $('hp').classList.remove('show');
  show('menu', true); show('pause', false); $('hud').classList.remove('show'); $('cross').classList.remove('show'); $('ammo').classList.remove('show');
  lobbyShow(net.connected || (!!urlRoom && !roomOffered)); roomOffered = true; lobbyRender();
}
// A partida não começa na hora: tela de loading por MATCH_LOADING_MS (o mapa/bots são montados por trás dela e, no multiplayer, dá tempo de todos entrarem).
// `starting` trava cliques repetidos e o 'start' da sala durante a espera; enterMenu() cancela (ex.: a conexão caiu).
const MATCH_LOADING_MS = 1800;
let starting = false, startToken = 0;
function startPlay() {
  if (starting || state === 'play') return;
  if (!mp) matchMode = gameMode;
  starting = true; const token = ++startToken;
  initAudio(); stopMusic();
  lobbyShow(false);
  try { canvas.requestPointerLock(); } catch { /* sem gesto do usuário (multiplayer): o navegador recusa; segue sem o mouse capturado */ }   // dentro do clique, antes da espera
  showLoading(cqPlaying() ? 'Deploying to the front…' : 'Preparing the arena…', { fillMs: MATCH_LOADING_MS });
  setTimeout(() => {
    if (!starting || token !== startToken) return;   // cancelada durante a espera
    starting = false;
    state = 'play';
    select.show(false);
    setChapter(chapterKey);
    camera.fov = cam.baseFov; camera.updateProjectionMatrix();
    show('menu', false); $('hud').classList.add('show'); $('cross').classList.add('show'); $('ammo').classList.add('show');
    beginMatch();
    try { canvas.requestPointerLock(); } catch { /* idem */ }
    hideLoading();
  }, MATCH_LOADING_MS);
}
// ---------- Partida: 15 x 15 bots, primeiro time a GOAL abates vence ----------
function beginMatch() {
  remotes.clear();
  ammo = WEAPONS[primary].mag || 30; ammoP = sidearmMag(); reloadT = 0;
  weapon = 'bolter'; strike = null; swing = 0;
  if (cqPlaying()) {   // Conquista: mapa novo, pontos de captura e bots dos dois lados (o mapa é criado na primeira partida)
    if (!cqWorld) { cqRoot = new THREE.Group(); scene.add(cqRoot); cqWorld = buildConquestWorld(cqRoot, env); }
    setWorld(cqWorld); player.reset();
    battle.start(teamOf(), username, !mp, null, { world: cqWorld, points: CQ_POINTS, botsPerSide: 8 });
    buildPointsHud();
  } else {
    setWorld(cityWorld); $('pts').classList.remove('show'); $('ptTags').classList.remove('show');
    battle.start(teamOf(), username, !mp);   // single player: bots dos dois lados (BOTS_PER_SIDE, src/battle.js); multiplayer: só jogadores reais. Sem boneco de treino.
  }
  tags.clear(); $('feed').textContent = '';
  cam.yaw = battle.spawnYaw; cam.pitch = 0.22;   // olha para a praça (o Imperium nasce ao sul, o Chaos ao norte)
  battle.mpId = mp ? net.id : null;
  show('result', false); $('dead').classList.remove('show');
  $('score').classList.add('show'); $('hp').classList.add('show');
  $('scLabelA').textContent = battle.conquest ? 'Imperium · tickets' : TEAM_NAME.loyal; $('scLabelB').textContent = battle.conquest ? 'Chaos · tickets' : TEAM_NAME.chaos; $('scGoal').textContent = GOAL;
  $('score').dataset.me = teamOf();
}
const fmtTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function endMatch(winner, time) {
  state = 'over'; wheelSet(false); firing = false; cam.zoomWant = 0;
  if (document.pointerLockElement) document.exitPointerLock();
  const won = winner === teamOf();
  $('resTitle').textContent = won ? 'Victory' : 'Defeat';
  $('resTitle').className = won ? 'win' : 'lose';
  $('resSub').textContent = battle.conquest
    ? `${TEAM_NAME[winner]} won in ${fmtTime(time)} · tickets Imperium ${battle.conquest.tickets.loyal} × ${battle.conquest.tickets.chaos} Chaos`
    : `${TEAM_NAME[winner]} reached ${GOAL} kills in ${fmtTime(time)} · Imperium ${battle.score.loyal} × ${battle.score.chaos} Chaos`;
  show('result', true); $('dead').classList.remove('show');
  playMusic(winner);   // vitória: tema do seu time; derrota: tema de quem venceu
}
$('again').addEventListener('click', () => { stopMusic(); enterMenu(); if (net.connected) net.send({ t: 'set', ready: true }); });   // multiplayer: sala de espera já marcado como pronto; a partida começa quando todos derem ready
$('resChange').addEventListener('click', enterMenu);
function setSide(side) {   // alterna o pódio (Imperium / Chaos)
  select.setSide(side);
  $('facBtn').textContent = side === 'loyalist' ? 'Chaos Legions' : 'Imperium';
  $('selPre').textContent = side === 'loyalist' ? 'Choose your Space Marine' : 'Choose your Chaos Marine';
}
$('facBtn').addEventListener('click', () => setSide(select.side === 'loyalist' ? 'chaos' : 'loyalist'));
window.addEventListener('keydown', (e) => {
  if (state !== 'menu' || !select) return;
  if (e.code === 'ArrowRight') select.step(1);
  else if (e.code === 'ArrowLeft') select.step(-1);
  else if (e.code === 'Escape') select.setFocus(false);
  else if (e.code === 'Enter') { if (!select.focus) select.setFocus(true); else if (!net.connected) startPlay(); }
});
$('start').addEventListener('click', startPlay);
$('backBtn').addEventListener('click', () => select.setFocus(false));

// ESC solta o mouse: mostra o botão Change marine, mas o jogo NÃO pausa (state continua 'play').
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (state === 'play') show('pause', !locked && !deploying());   // escolhendo onde reaparecer o mouse fica solto de propósito
  if (!locked && wheel.open) wheelSet(false);
});
// ESC também por tecla: quem entrou na partida sem clique (multiplayer) não tem o mouse capturado, então não haveria pointerlockchange.
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || e.repeat || state !== 'play') return;
  if (wheel.open) wheelSet(false);
  if ($('pause').classList.contains('show')) { show('pause', false); canvas.requestPointerLock(); }   // ESC de novo: fecha a tela
  else show('pause', true);
});
$('change').addEventListener('click', () => { show('pause', false); enterMenu(); });
// Loadout de dentro da partida: abre /loadout.html num iframe por cima do jogo (a partida e a sala continuam vivas; sair da página as derrubaria).
// O botão de voltar da página (modo ?embed=1) manda 'loadout-close'; o iframe é esvaziado para liberar a GPU.
const loadoutFrame = $('loadoutFrame');
$('pauseLoadout').addEventListener('click', () => { if (state !== 'play') return; loadoutFrame.src = './loadout.html?embed=1'; loadoutFrame.style.display = 'block'; if (document.pointerLockElement) document.exitPointerLock(); });
let loadoutSaved = false;
function gameNote(text, ms = 5000) {   // aviso temporário no topo da tela do jogo
  let n = document.getElementById('gameNote');
  if (!n) { n = document.createElement('div'); n.id = 'gameNote'; n.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:60;padding:8px 16px;background:rgba(10,12,16,.85);border:1px solid #c9a227;color:#e8d9a0;font:600 14px Barlow,sans-serif;letter-spacing:.04em;pointer-events:none'; document.body.appendChild(n); }
  n.textContent = text; n.style.display = 'block'; clearTimeout(n._t); n._t = setTimeout(() => { n.style.display = 'none'; }, ms);
}
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  if (e.data === 'loadout-saved') { loadoutSaved = true; return; }
  if (e.data !== 'loadout-close' || loadoutFrame.style.display === 'none') return;
  loadoutFrame.style.display = 'none'; loadoutFrame.src = 'about:blank';
  if (loadoutSaved) { loadoutSaved = false; gameNote('Your loadout will change after your next respawn.'); }
  window.focus();
  if (state === 'play') { show('pause', false); try { canvas.requestPointerLock(); } catch { /* sem gesto: a tela de pausa reaparece abaixo */ } setTimeout(() => { if (state === 'play' && document.pointerLockElement !== canvas) show('pause', true); }, 150); }
});
canvas.addEventListener('click', () => {
  if (state === 'play' && document.pointerLockElement !== canvas) canvas.requestPointerLock();
});

// ---------- Roda de comandos (segurar Q, mover o mouse, soltar) ----------
// Cada comando toca uma fala do marine comum: Imperium = pasta `tactical` (vozes baixadas), Chaos = pasta `marine`.
const WHEEL = [ // ângulo (0 = cima, horário) -> categorias de voz
  { cats: ['attack', 'combat'] },     // cima: atacar
  { cats: ['charge'] },               // direita: avançar
  { cats: ['move'] },                 // baixo: mover (indo para o local)
  { cats: ['spotting_enemy'] },       // esquerda: inimigo avistado
];
const wheel = { open: false, x: 0, y: 0, sel: -1 };
const WHEEL_R = 70, WHEEL_DEAD = 22;
function wheelSet(on) {
  wheel.open = on; wheel.x = wheel.y = 0; wheel.sel = -1;
  $('wheel').classList.toggle('show', on);
  if (on) { firing = false; cam.zoomWant = 0; wheelDraw(); }
}
function wheelMove(dx, dy) {
  wheel.x += dx; wheel.y += dy;
  const l = Math.hypot(wheel.x, wheel.y);
  if (l > WHEEL_R) { wheel.x *= WHEEL_R / l; wheel.y *= WHEEL_R / l; }
  const a = Math.atan2(wheel.x, -wheel.y); // 0 = cima
  wheel.sel = l < WHEEL_DEAD ? -1 : Math.round((((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 2)) % 4;
  wheelDraw();
}
function wheelDraw() {
  $('wheelDot').style.transform = `translate(${wheel.x * 1.6}px, ${wheel.y * 1.6}px)`;
  document.querySelectorAll('#wheel .opt').forEach((o) => o.classList.toggle('on', +o.dataset.i === wheel.sel));
}
function wheelConfirm() {
  const sel = wheel.sel; wheelSet(false);
  if (sel < 0) return;
  const loyal = CHAPTERS[chapterKey].side === 'loyalist';
  playVoice(...voiceWho(), WHEEL[sel].cats, { rate: 1 });
  if (mp) net.send({ t: 'vox', i: sel });   // multiplayer: os aliados ouvem, com volume pela distância
  else {   // single player: o aliado bot mais próximo responde ao comando, com volume/pan pela distância
    let ally = null, bd = 1e9;
    for (const u of battle.bots) { if (!u.alive || u.team !== battle.playerTeam) continue; const d = Math.hypot(u.pos.x - battle.camPos.x, u.pos.z - battle.camPos.z); if (d < bd) { bd = d; ally = u; } }
    if (ally) setTimeout(() => {
      if (state !== 'play' || !ally.alive) return;
      const dx = ally.pos.x - battle.camPos.x, dz = ally.pos.z - battle.camPos.z, dd = Math.hypot(dx, dz) || 1;
      playVoiceAt(...voiceWho(), WHEEL[sel].cats, dd, (dx * battle.camRX + dz * battle.camRZ) / dd);
    }, 700);
  }
}

// ---------- Input ----------
const keys = new Set();
let jumpPressed = false;
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyQ' && !e.repeat && state === 'play') wheelSet(true);
  if (e.code === 'KeyM' && !e.repeat && state === 'play' && !deploying()) mapSet(!$('map').classList.contains('show'));   // M: mapa tático
  if (e.code === 'KeyR' && !e.repeat && state === 'play') startReload();
  if (e.code === 'KeyV' && !e.repeat) startQuickMelee();   // V = saca a espada, golpeia e guarda
  if ((e.code === 'Digit1' || e.code === 'Numpad1') && !e.repeat) setWeapon('bolter');       // 1 = bolter
  if ((e.code === 'Digit2' || e.code === 'Numpad2') && !e.repeat) setWeapon(sidearm !== 'none' ? 'pistol' : 'chainsword');   // 2 = secundária: a pistola; sem pistola, a espada (com pistola a espada só sai no V)
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) jumpPressed = true; }
  if (e.code === 'Tab') { e.preventDefault(); if (state === 'play') boardSet(true); }   // Tab segurado: placar KDA
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => { keys.delete(e.code); if (e.code === 'KeyQ' && wheel.open) wheelConfirm(); if (e.code === 'Tab') boardSet(false); });
window.addEventListener('blur', () => { if (wheel.open) wheelSet(false); boardSet(false); keys.clear(); firing = false; cam.zoomWant = 0; });

// ---------- Placar KDA (segurar Tab) ----------
let boardOn = false, boardT = 0;
function boardSet(on) {
  boardOn = on; $('board').classList.toggle('show', on);
  if (on) boardDraw();
}
function boardDraw() {
  boardT = 0;
  const rows = battle.scoreboard(), esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const table = (team, cls) => {
    const list = rows.filter((r) => r.team === team).sort((x, y) => y.k - x.k || x.d - y.d || y.a - x.a || x.name.localeCompare(y.name));
    return `<table class="${cls}"><caption>${TEAM_NAME[team]} · ${battle.score[team]}</caption><tr><th>Player</th><th>K</th><th>D</th><th>A</th></tr>`
      + list.map((r) => `<tr class="${r.me ? 'me' : ''}"><td>${esc(r.name)}</td><td>${r.k}</td><td>${r.d}</td><td>${r.a}</td></tr>`).join('') + '</table>';
  };
  $('board').firstChild.innerHTML = table('loyal', 'a') + table('chaos', 'b');
}
let firing = false;
// ---------- Armas: 1 = arma principal, 2 = pistola (ou a espada, sem pistola), V = golpe rápido; botão esquerdo com a espada golpeia (segurar encadeia o combo) ----------
const MELEE_ARC = Math.PI * 0.4;   // cone de ~72° à frente da mira; dano, alcance e cadência vêm da espada escolhida (MELEES em src/weapons.js)
let sidearm = 'none', melee = 'chainsword';   // escolhidos em /loadout.html: pistola ('none' | 'boltpistol' | 'plasmapistol') e espada ('chainsword' | 'powersword')
const sidearmMag = () => (sidearm === 'none' ? 0 : WEAPONS[sidearm].mag || 0);
// pistola de plasma: sem pente, superaquece (sheat); botão esquerdo segurado = carga (chargeT s), soltar dispara o tiro carregado (pendingShot) e o 2º de carga cheia seguido sai sobrecarregado (overT = janela que resta)
let chargeSnd = false, sheat = null, charging = false, chargeT = 0, pendingShot = null, shotMod = null, overT = 0;
const plasmaOn = () => weapon === 'pistol' && sidearm === 'plasmapistol' && !!sheat;
const gunW = () => (plasmaOn() && shotMod ? shotMod : WEAPONS[gunId()]);   // ficha do tiro que está saindo (plasma: com dano/tamanho da carga)
function cancelCharge() { charging = false; chargeT = 0; chargeSnd = false; plasmaChargeStop(); marine?.setCharge(0); }
function releaseCharge() {
  if (!charging) return;
  const c = WEAPONS.plasmapistol.charge, frac = Math.min(1, chargeT / c.time), long = chargeT >= c.min; cancelCharge();
  if (!plasmaOn() || !sheat.canFire || battle.playerDead || state !== 'play') return;
  if (!long) { pendingShot = { tier: 0, frac: 0, ttl: 0.7 }; return; }   // toque curto: tiro rápido
  let tier = 1;
  if (frac >= 0.999) { if (overT > 0) { tier = 2; overT = 0; } else overT = c.window; }   // 1º tiro de carga cheia abre a janela; o 2º dentro dela é a sobrecarga
  pendingShot = { tier, frac, ttl: 0.7 };
}
let weapon = 'bolter', quickFrom = 'bolter', swing = 0, strike = null, swingEnd = 0;
// weapon = slot em mãos ('bolter' = arma principal, 'pistol' = a pistola escolhida, 'chainsword' = a espada escolhida, seja qual for); primary = qual é a principal (escolha de /loadout.html: bolter | meltagun | multimelta)
let primary = 'bolter', heat = null, wCooldown = 0, blastSeq = 0;   // heat: calor das armas de cone (HeatState); wCooldown: s até o próximo tiro de cone
const gunId = () => (weapon === 'pistol' ? sidearm : primary);   // arma de fogo em mãos (id em WEAPONS)
const armed = () => weapon === 'bolter' || weapon === 'pistol';       // com arma de fogo (não a espada)
function applyPrimary() {
  let id = mp ? (PRIMARY_IDS.includes(net.me()?.weapon) ? net.me().weapon : 'bolter') : loadWeaponChoice();
  sidearm = mp ? (SIDEARMS[net.me()?.sidearm] ? net.me().sidearm : 'none') : loadSidearmChoice();   // multiplayer: valem as armas registradas na sala (src/room.js), que também as valida
  melee = mp ? (MELEES[net.me()?.melee] ? net.me().melee : 'chainsword') : loadMeleeChoice();
  if (marine && !marine.setSidearm(sidearm)) sidearm = 'none';
  marine?.setMelee(melee);
  if (marine && !marine.setPrimary(id)) id = 'bolter';
  primary = id; wCooldown = 0; heat = WEAPONS[id].heat ? new HeatState(WEAPONS[id]) : null;
  sheat = sidearm === 'plasmapistol' ? new HeatState(WEAPONS.plasmapistol) : null; cancelCharge(); pendingShot = shotMod = null; overT = 0;
  stopReload(); reloadT = 0; ammo = WEAPONS[id].mag || 30; ammoP = sidearmMag();
  if (WEAPONS[id].kind === 'cone') preloadMelta();
  if (id === 'stormbolter') preloadStormbolter();
  if (sidearm !== 'none') preloadPistol();
  if (melee === 'powersword') preloadPowerSword();
  if (weapon === 'pistol' && sidearm === 'none') { weapon = 'bolter'; marine?.setWeapon('bolter', true); }
  wfx.clear();
}
// gatilho apertado e arma em condição de atirar (bolter: pente e sem recarga; cone: sem superaquecer). Usado para andar devagar e a mira.
// pistola: semiautomática (um tiro por clique): depois do tiro o gatilho só volta a valer soltando e apertando de novo
let pistolSpent = false, pistolPulse = 0;   // pistolPulse: s em que o tiro ainda vai na flag de rede (o clique pode ser mais curto que um pacote)
const semi = () => weapon === 'pistol';
const trigger = () => armed() && (!!pendingShot || (firing && !charging && !(semi() && pistolSpent))) && (plasmaOn() ? sheat.canFire : ranged() ? reloadT <= 0 && curAmmo() > 0 : !!heat && heat.canFire);
// o marine só dispara a animação/tiro quando também passou o intervalo entre tiros (cone)
const bolterFiring = () => trigger() && (ranged() || wCooldown <= 0);
let quick = false, wantSwing = false;   // V: saca a espada, golpeia e guarda de volta (quick = sacou pelo V; wantSwing = golpe pendente até a espada estar pronta)
function setWeapon(w, fast = false) {
  quick = false; wantSwing = false;   // troca manual (1/2) cancela o melee rápido
  if (w === weapon || state !== 'play' || battle.playerDead || !marine) return;
  weapon = w; firing = false; strike = null; swing = 0; cancelCharge(); pendingShot = null;
  if (w === 'chainsword') cam.zoomWant = 0;   // trocou para a espada com o botão direito apertado: solta o zoom
  stopReload(); reloadT = 0;   // trocar de arma cancela a recarga
  marine.setWeapon(w, fast);
  if (w === 'bolter' && primary === 'bolter') setTimeout(() => { if (weapon === 'bolter' && state === 'play') playBolterDraw(); }, 250);   // engatilha quando o bolter volta à mão (a troca de postura leva 0,5 s)
}
const _bp = new THREE.Vector3(), _bd2 = new THREE.Vector3(), _tt = new THREE.Vector3();
let smokeAcc = 0, smokeT = 0;
function meleeHit() {   // a lâmina acerta: tudo à frente da mira (cone de ~72°) até o alcance da espada leva o dano dela
  const M = MELEES[melee], MELEE_RANGE = M.range;
  const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), P = player.pos;
  const reach = (x, z) => { const dx = x - P.x, dz = z - P.z, d = Math.hypot(dx, dz); return d <= MELEE_RANGE && (d < 0.6 || (dx * fx + dz * fz) / d > Math.cos(MELEE_ARC)) ? d : -1; };
  for (const u of battle.units) {
    if (!u.alive || u.isPlayer || u.team === (battle.playerTeam || 'player')) continue;
    const d = reach(u.pos.x, u.pos.z); if (d < 0) continue;
    projectiles.lastHead = false; projectiles.lastTier = 0;
    if (melee === 'powersword') marine.swordHit(u.pos.x, (u.pos.y || 0) + 1.1, u.pos.z);   // relâmpagos do DoW no acerto
    else { _bp.set(u.pos.x, (u.pos.y || 0) + 1.2, u.pos.z); _bd2.set(fx, 0.15, fz); wfx.blood(_bp, _bd2); }   // chainsword: sangue do DoW no acerto
    u.damage(M.dmg, battle.playerTeam || 'player', battle.playerUnit);
  }
}
const csSide = () => (CHAPTERS[chapterKey].side === 'loyalist' ? 'loyal' : 'chaos');   // sons da espada: Space Marines ou Caos
function startQuickMelee() {   // V: saca a espada (rápido), dá um golpe e volta para a arma de antes
  if (state !== 'play' || battle.playerDead || !marine) return;
  if (armed()) { quickFrom = weapon; setWeapon('chainsword', true); quick = true; }
  wantSwing = true;
}
function meleeTick() {
  const csWant = melee === 'chainsword' && weapon === 'chainsword' && state === 'play' && !battle.playerDead && !!marine;   // motor da chainsword ligado só com ela na mão, em jogo e vivo (a espada de energia não tem motor)
  if (csWant) { chainswordOn(csSide()); chainswordRev(marine.meleeing); } else chainswordOff();
  {   // fumaça dos dentes (DoW: ~10 partículas/s; mais forte golpeando)
    const t = performance.now() / 1000, dt = Math.min(0.1, t - smokeT); smokeT = t;
    if (csWant) { smokeAcc += dt * (marine.meleeing ? 26 : 10); while (smokeAcc >= 1) { smokeAcc--; const p = marine.teethPoint(_tt); if (p) { _bd2.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw)); wfx.chainSmoke(p, _bd2); } } } else smokeAcc = 0;
  }
  if (weapon !== 'chainsword' || state !== 'play' || battle.playerDead || !marine) { strike = null; return; }
  const now = performance.now() / 1000;
  if ((wantSwing || (firing && document.pointerLockElement === canvas)) && !marine.meleeing) {
    if (now - swingEnd > 1.2) swing = 0;   // parou de golpear: o combo recomeça no melee_1
    const M = MELEES[melee], [clip, ph] = M.swings[swing % M.swings.length];
    if (marine.melee(clip, M.rate)) { wantSwing = false; swing = (swing + 1) % M.swings.length; strike = { ph, done: false }; if (melee === 'powersword') playPowerSword(0); else playChainswordHit(csSide(), 0); say('melee', ['melee'], 1.2, true); }   // som de golpe: toca ao apertar o mouse 1 (começo de cada golpe)
  }
  if (strike && marine.meleeing && !strike.done && marine.meleePhase >= strike.ph) { strike.done = true; meleeHit(); }
  if (marine.meleeing) swingEnd = now; else strike = null;
  if (quick && !wantSwing && !marine.meleeing && !firing) setWeapon(quickFrom, true);   // golpe do V terminou: guarda a espada (segurando o mouse 1 ela continua na mão)
}
// ---------- Munição ----------
// pente e recarga vêm da arma (src/weapons.js: bolter 30 / 2,4 s, pistola 14 / 1,6 s); reserva infinita (por enquanto)
function ranged() { return WEAPONS[gunId()].kind === 'projectile'; }   // arma de pente (projétil): bolter ou pistola; as de cone usam calor
function magSize() { return WEAPONS[gunId()].mag || 30; }
function reloadTime() { return WEAPONS[gunId()].reload || 2.4; }
let ammo = 30, ammoP = 14, reloadT = 0, reloadSrc = null;   // pentes separados: arma principal e pistola
const curAmmo = () => (weapon === 'pistol' ? ammoP : ammo);
const setAmmo = (n) => { if (weapon === 'pistol') ammoP = n; else ammo = n; };
function stopReload() { try { reloadSrc && reloadSrc.stop(); } catch {} reloadSrc = null; }
function startReload() {
  if (!armed() || !ranged() || plasmaOn() || reloadT > 0 || curAmmo() >= magSize() || battle.playerDead) return;   // a pistola de plasma não tem pente
  reloadT = reloadTime(); reloadSrc = playReload(2.4 / reloadTime());   // o som é de 2,4 s: acelera nas armas de recarga mais curta
}
function onShot() {
  const w = WEAPONS[gunId()];
  if (w.kind === 'cone') { heat.shot(); wCooldown = 1 / w.rate; blastSeq++; (primary === 'multimelta' ? playMultimelta : playMeltagun)(0); return; }   // cone: sem pente, o limite é o calor
  if (semi()) { pistolSpent = true; pistolPulse = 0.12; }
  if (plasmaOn()) {   // sem pente: o tiro soma calor (rápido 1, carregado 1..3, sobrecarga 5)
    const t = pendingShot || { tier: 0, frac: 0 }; pendingShot = null;
    shotMod = plasmaShot(WEAPONS.plasmapistol, t.tier, t.frac); sheat.shot(shotMod.heatCost, shotMod.tier ? WEAPONS.plasmapistol.charge.coolDelay : undefined);   // tiro carregado: 1,5 s até o calor começar a dissipar
    playPistol(CHAPTERS[chapterKey].side !== 'loyalist', true); return;
  }
  setAmmo(curAmmo() - 1); (weapon === 'pistol' ? (c) => playPistol(c, sidearm === 'plasmapistol') : primary === 'stormbolter' ? playStormbolter : playShot)(CHAPTERS[chapterKey].side !== 'loyalist'); if (curAmmo() <= 0) startReload();
}
const getPrimHeat = () => heat;   // o `heat` local de updateAmmoHud esconde o da arma principal
function updateAmmoHud() {
  const sw = weapon === 'chainsword', w = WEAPONS[sw ? primary : gunId()], pl = !sw && plasmaOn(), cone = !sw && (w.kind === 'cone' || pl), heat = pl ? sheat : getPrimHeat();   // cone e plasma: sem pente, o limite é o calor
  $('ammoN').textContent = sw ? 'MELEE' : cone ? Math.max(0, heat.n - Math.round(heat.h)) : curAmmo();   // cone: tiros restantes até superaquecer
  $('ammoSub').textContent = cone ? `/ ${heat.n}` : '/ ∞';
  $('ammoWpn').textContent = sw ? MELEES[melee].name : (w.short || w.name);
  $('ammo').classList.toggle('melee', sw);
  $('ammo').classList.toggle('cone', cone && !sw);
  const lowAmmo = Math.ceil(magSize() * 0.27);   // 8 de 30
  $('ammo').classList.toggle('empty', !sw && (cone ? heat.locked : curAmmo() <= lowAmmo));
  $('ammo').classList.toggle('reloading', !cone && reloadT > 0);
  if (cone) { $('heatFill').style.width = `${Math.round(heat.frac * 100)}%`; $('heatFill').classList.toggle('hot', heat.frac > 0.7); }
  const sname = MELEES[melee].name.toLowerCase(), two = sidearm === 'none' ? `2 · ${sname}` : weapon === 'pistol' ? `V · ${sname}` : `2 · ${WEAPONS[sidearm].name.toLowerCase()}`;   // o que vem a seguir: a espada solta (tecla 2) ou, com pistola, ela na 2 e a espada no V
  $('ammoMsg').textContent = sw ? '1 · ' + (w.short || w.name).toLowerCase() : cone ? (heat.locked ? `overheated · ${heat.lockT.toFixed(1)} s` : pl && charging ? `charge ${Math.min(100, Math.round((chargeT / WEAPONS.plasmapistol.charge.time) * 100))}%` : pl && overT > 0 ? `overcharge ready · ${two}` : two) : reloadT > 0 ? 'reloading' : curAmmo() <= lowAmmo ? 'R to reload' : two;
}
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('mousedown', (e) => { if (e.button === 2 && state === 'play' && armed()) cam.zoomWant = 1; });   // com a espada não há zoom
document.addEventListener('mouseup', (e) => { if (e.button === 2) cam.zoomWant = 0; });
document.addEventListener('mousedown', (e) => {
  if (e.button === 0 && state === 'play' && !wheel.open && document.pointerLockElement === canvas) {
    if (plasmaOn() && !battle.playerDead) { if (sheat.canFire) { charging = true; chargeT = 0; } return; }   // pistola de plasma: segurar o botão esquerdo carrega; soltar dispara (toque curto = tiro rápido)
    firing = true; pistolSpent = false;
  }
});
document.addEventListener('mouseup', (e) => { if (e.button === 0) { releaseCharge(); firing = false; pistolSpent = false; } });
document.addEventListener('mousemove', (e) => {
  if (state === 'play' && document.pointerLockElement === canvas) { if (wheel.open) wheelMove(e.movementX, e.movementY); else cam.look(e.movementX, e.movementY); }
});

// ---- HUD da Conquista: fichas A..E no topo, letras sobre os pontos no mundo e avisos de captura ----
const _pv = new THREE.Vector3();
let ptEls = [], ptTagEls = [], _ptKey = '';
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
function buildPointsHud() {
  const box = $('pts'), tg = $('ptTags'); box.textContent = ''; tg.textContent = ''; ptEls = []; ptTagEls = []; _ptKey = '';
  for (const p of CQ_POINTS) {
    const el = document.createElement('div'); el.className = 'pt'; el.innerHTML = `${p.id}<div class="bar"><i></i></div>`; box.appendChild(el); ptEls.push(el);
    const t = document.createElement('div'); t.innerHTML = `${p.id}<small></small>`; tg.appendChild(t); ptTagEls.push(t);
  }
  box.classList.add('show'); tg.classList.add('show');
}
function updatePointsHud(cq) {
  if (!ptEls.length) return;
  cqWorld.setPoints(cq.points, performance.now() / 1000);
  const pp = battle.playerUnit.pos, key = cq.points.map((p) => `${Math.round(p.prog * 50)}${p.contested ? 'c' : ''}${p.owner}`).join('|');
  cq.points.forEach((p, i) => {   // fichas: a barra enche do centro para o lado de quem domina
    const el = ptEls[i];
    const inside = battle.playerUnit.alive && Math.hypot(p.x - pp.x, p.z - pp.z) < p.r;
    el.classList.toggle('in', inside); el.classList.toggle('ct', p.contested);
    if (key !== _ptKey) {
      const bar = el.querySelector('i'), w = Math.abs(p.prog) * 50;
      bar.style.background = hex(p.prog >= 0 ? CQ_COLORS.loyal : CQ_COLORS.chaos);
      bar.style.left = p.prog >= 0 ? '50%' : `${50 - w}%`; bar.style.width = `${w}%`;
      el.style.color = p.owner ? hex(CQ_COLORS[p.owner]) : '#d8cfc0';
    }
    // letra do ponto sobre o facho, com a distância
    const t = ptTagEls[i]; _pv.set(p.x, 7, p.z).project(camera);
    const on = _pv.z < 1 && Math.abs(_pv.x) < 1.1 && Math.abs(_pv.y) < 1.1;
    t.style.display = on ? '' : 'none';
    if (on) {
      t.style.left = `${(_pv.x * 0.5 + 0.5) * 100}%`; t.style.top = `${(-_pv.y * 0.5 + 0.5) * 100}%`;
      t.style.color = p.owner ? hex(CQ_COLORS[p.owner]) : '#fff';
      t.lastChild.textContent = `${Math.round(Math.hypot(p.x - camera.position.x, p.z - camera.position.z))} m`;
    }
  });
  _ptKey = key;
}
function pointToast(e) {
  const el = $('toast'), mine = e.team === teamOf();
  el.textContent = e.type === 'capture' ? `${e.point.name} ${mine ? 'captured' : 'lost to the enemy'}` : `${e.point.name} ${mine ? 'lost' : 'neutralised'}`;
  el.style.color = e.type === 'capture' ? hex(CQ_COLORS[e.team]) : '#d8cfc0';
  el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
  if (!mine || state !== 'play' || battle.playerDead) return;
  if (e.type === 'capture') {   // zona capturada: grito de captura e, quando termina, a fala de moral restaurada
    playVoice(...voiceWho(), ['strategic_point_capture'], { priority: 2 }).then((d) => { if (d) setTimeout(() => { if (state === 'play' && !battle.playerDead) playVoice(...voiceWho(), ['morale_restored'], { priority: 1 }); }, d * 1000 + 150); });
  } else playVoice(...voiceWho(), ['morale'], { priority: 2 });   // zona perdida: moral abalada
}
// ---- mapa tático (M): você, aliados, pontos de controle e inimigos avistados ----
function mapSet(on) { $('map').classList.toggle('show', on); }
// Conquista: ao morrer o mapa abre sozinho; passados 3 s o jogador escolhe um local liberado (a base ou um ponto seu sem inimigo perto) e reaparece nele
let deploySel = null, deployDeath = null, deployOpened = false;
const deploying = () => !!battle.conquest && battle.playerDead && state === 'play';
function beginDeploy(by) {
  deploySel = null; deployDeath = { x: battle.playerUnit.pos.x, z: battle.playerUnit.pos.z };
  $('deployBy').textContent = ''; if (by) $('deployBy').appendChild(killerLine(by));   // o mesmo aviso do feed, que o mapa cobriria
  deployOpened = false;   // o mapa só abre depois de CQ_VIEW s: antes disso se vê o jogador caído
}
function doDeploy() {
  if (!deploying() || battle.playerUnit.deadT > 0 || !deploySel) return;
  if (battle.deploy(deploySel)) { if (!mp) canvas.requestPointerLock(); mapSet(false); $('map').classList.remove('dep'); }   // o clique conta como gesto: o mouse volta a ser capturado
}
$('deployBtn').addEventListener('click', doDeploy);
$('mapCv').addEventListener('click', (e) => {
  if (!deploying() || battle.playerUnit.deadT > CQ_WAIT) return;
  const o = pickOption($('mapCv'), world, battle.spawnOptions(battle.playerTeam), e.clientX, e.clientY);
  if (o && o.ok) deploySel = o.id;
});
window.addEventListener('keydown', (e) => { if (e.code === 'Enter' && !e.repeat) doDeploy(); });
function updateMap() {
  if (state !== 'play') { mapSet(false); $('map').classList.remove('dep'); return; }
  const dep = deploying() && battle.playerUnit.deadT <= CQ_WAIT && !battle.pendingDeploy;   // pedido enviado à sala: espera o respawn sem reabrir o mapa   // caído: primeiro se vê o corpo; o mapa entra quando restam CQ_WAIT s
  if (deploying() && !dep) { mapSet(false); $('map').classList.remove('dep'); return; }
  if (dep && !deployOpened) { deployOpened = true; if (document.pointerLockElement) document.exitPointerLock(); wheelSet(false); }
  $('map').classList.toggle('dep', dep);
  if (dep) mapSet(true);
  if (!$('map').classList.contains('show')) return;
  let deploy = null;
  if (dep) {
    const options = battle.spawnOptions(battle.playerTeam), cur = options.find((o) => o.id === deploySel);
    if (!cur || !cur.ok) {   // padrão: o ponto liberado mais perto de onde caiu; sem nenhum, a base
      const ok = options.filter((o) => o.ok && o.id !== 'BASE').sort((a, b) => Math.hypot(a.x - deployDeath.x, a.z - deployDeath.z) - Math.hypot(b.x - deployDeath.x, b.z - deployDeath.z));
      deploySel = (ok[0] || options[0]).id;
    }
    deploy = { options, selected: deploySel, death: deployDeath };
    const wait = battle.playerUnit.deadT, btn = $('deployBtn'), sel = options.find((o) => o.id === deploySel);
    btn.disabled = wait > 0; btn.textContent = wait > 0 ? `Deploy in ${Math.ceil(wait)}…` : `Deploy at ${sel.name}`;
    $('mapCap').innerHTML = '<b>Click</b> a green zone to choose · <b>Enter</b> deploy · red = enemies inside or close';
  } else $('mapCap').innerHTML = '<b>M</b> close · <b>you</b> arrow · <b>allies</b> dots · <b>enemies</b> only while spotted';
  drawMap($('mapCv'), { world, points: battle.conquest ? battle.conquest.points : null, battle, yaw: cam.yaw, deploy });
}
let _sc = '';
function updateScoreHud() {
  if (state === 'menu') return;
  const cq = battle.conquest;
  if (cq) updatePointsHud(cq);
  const a = cq ? cq.tickets.loyal : battle.score.loyal, b = cq ? cq.tickets.chaos : battle.score.chaos, hp = Math.max(0, Math.round(battle.playerUnit.hp));
  const key = `${a}|${b}|${hp}|${Math.floor(battle.time)}`;
  if (key === _sc) return; _sc = key;
  $('scA').textContent = a; $('scB').textContent = b; $('scTime').textContent = fmtTime(battle.time);
  const full = cq ? CQ.TICKETS : GOAL;   // Conquista: a barra é o que resta de bilhetes; mata-mata: o que falta para a meta
  $('barA').style.width = `${Math.min(100, a / full * 100)}%`; $('barB').style.width = `${Math.min(100, b / full * 100)}%`;
  $('hpFill').style.width = `${hp}%`; $('hpN').textContent = hp;
  $('hp').classList.toggle('low', hp <= 35);
}
function readInput() {
  if (battle.playerDead) { jumpPressed = false; return { x: 0, y: 0, sprint: false, jumpPressed: false, firing: false, aim: true }; }
  const k = (c) => keys.has(c) ? 1 : 0;
  const input = {
    x: k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft'),
    y: k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown'),
    sprint: (keys.has('ShiftLeft') || keys.has('ShiftRight')) && !(marine && marine.meleeing),   // sem correr durante o golpe de espada
    jumpPressed,
    firing: trigger() || cam.zoomWant > 0, // atirando ou mirando (botão direito): anda devagar, sem correr
    speedMul: armed() ? WEAPONS[gunId()].moveMult : 1,   // peso da arma na mão (multi-melta 0,7)
    turn: !!(marine && marine.meleeing), // golpe de espada: encara a mira, mas sem reduzir a velocidade
    aim: true, // o corpo sempre encara a direção da mira (mouse)
  };
  jumpPressed = false;
  return input;
}

// ---------- Multiplayer (lobby) ----------
// Servidor: server/server.mjs (npm run server). Em dev o jogo fala com ws://<host>:8787/ws; hospedado, com a mesma origem (wss:// atrás de HTTPS).
const net = new Net();
const remotes = new RemotePlayers(battle, net, () => tags.clear());
let mp = false, sendT = 0;
battle.nameOf = (id) => (net.player(id) ? net.player(id).name : '');
net.alive = () => !mp || battle.playerUnit.alive;   // vai no 'rejoin' da migração de host: quem está morto tem o respawn reagendado pelo novo host
if (import.meta.env.DEV) window.__w40k = { net, remotes, battle, player, camera, get marine() { return marine; } };   // só em dev: inspeção/teste
const urlRoom = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 5);   // link de convite: ?room=CODIGO
try { history.replaceState(null, '', location.pathname.replace(/[^/]*$/, '')); } catch { /* ok */ }   // a barra de endereço mostra só o domínio (o ?room= já foi lido acima)
let roomOffered = false;
$('lbCode').value = urlRoom;
function lobbyShow(on) { $('lobby').classList.toggle('show', on); $('mpBtn').style.display = on ? 'none' : ''; $('loadoutBtn').style.display = on ? 'none' : ''; $('modeBtn').style.display = on && net.connected && !net.isHost ? 'none' : ''; }   // na sala só o host vê o botão de modo
$('loadoutBtn').addEventListener('click', () => { if (state === 'menu') goTo('./loadout.html', 'Loading the loadout…'); });   // escolha da arma principal (src/loadout_page.js)
function lobbyRender() {
  const on = net.connected;
  $('nameBtn').style.pointerEvents = on ? 'none' : ''; $('nameBtn').style.opacity = on ? '.5' : '';   // trocar o nome sai da página: bloqueado dentro da sala
  $('lbConnect').style.display = on ? 'none' : ''; $('lbRoom').style.display = on ? 'block' : 'none';
  $('start').style.display = on ? 'none' : '';   // conectado: quem inicia a partida é o host pelo painel
  if (!on) return;
  if (awaitRoomMode) { if (net.lobby.mode === gameMode) awaitRoomMode = false; }   // sala recém-criada: o 1º lobby vem com 'dm' antes do nosso set{mode}; não deixar isso sobrescrever a escolha
  else if (net.isHost && net.lobby.mode && net.lobby.mode !== gameMode && net.lobby.phase === 'lobby') setMode(net.lobby.mode);   // host que assumiu a sala numa migração: segue o modo dela
  $('modeBtn').style.display = net.isHost ? '' : 'none';
  $('lbCodeShow').textContent = net.code || '';
  const L = net.lobby, me = net.me(), list = $('lbList'); list.textContent = '';
  for (const p of L.players) {
    const ch = CHAPTERS[p.chapter], row = document.createElement('div'), nm = document.createElement('b'), c = document.createElement('small'), st = document.createElement('small');
    row.className = 'row'; nm.textContent = p.name + (p.id === net.id ? ' (you)' : '');
    c.textContent = ch ? ch.name : p.chapter; c.className = ch ? ch.side : '';
    if (p.id === L.host) { st.textContent = p.ready ? 'host · ready' : 'host'; st.className = p.ready ? 'ok' : 'host'; } else if (p.inMatch) st.textContent = 'in match'; else if (p.ready) { st.textContent = 'ready'; st.className = 'ok'; }
    row.append(nm, c, st); list.appendChild(row);
  }
  const inPlay = L.phase === 'play', joinable = inPlay && me && !me.inMatch;
  $('lbReady').style.display = inPlay ? 'none' : '';
  $('lbReady').textContent = me && me.ready ? 'Not ready' : 'Ready';
  $('lbStart').style.display = joinable || (!inPlay && net.isHost) ? '' : 'none';
  $('lbStart').textContent = joinable ? 'Join match' : 'Start match';
  const rdy = L.players.filter((p) => p.ready).length;
  const modeTxt = (inPlay ? net.matchMode : L.mode) === 'conquest' ? 'Conquest' : 'Deathmatch';
  $('lbHint').textContent = inPlay ? `Match in progress · ${modeTxt}` : `Mode: ${modeTxt} · ${rdy}/${L.players.length} ready · starts when everyone is ready${net.isHost ? ' (or press Start)' : ''} · pick your marine with ← → · Leave if you don't want to play`;
}
let awaitRoomMode = false;
async function lobbyEnter(how) {
  awaitRoomMode = how === 'host' || how === 'quick';
  const btn = $(how === 'host' ? 'lbCreate' : how === 'quick' ? 'lbQuick' : 'lbJoin'), btnTxt = btn.textContent;
  $('lbErr').textContent = ''; $('lbJoin').disabled = $('lbCreate').disabled = $('lbQuick').disabled = true;
  btn.textContent = 'Connecting…';
  try { await (how === 'host' ? net.host(username, chapterKey) : how === 'quick' ? net.quick(username, chapterKey, gameMode) : net.join($('lbCode').value, username, chapterKey)); }
  catch (e) { $('lbErr').textContent = e.message; }
  if (awaitRoomMode && net.connected && net.mode === 'host') net.send({ t: 'set', mode: gameMode }); else awaitRoomMode = false;   // a sala nasce com o modo escolhido no botão (quick: só se criou a sala; senão vale o da sala)
  btn.textContent = btnTxt;
  $('lbJoin').disabled = $('lbCreate').disabled = $('lbQuick').disabled = false; lobbyRender();
}
net.on('lobby', lobbyRender)
  .on('start', (m) => { if (state === 'menu' || state === 'over') { mp = true; matchMode = m.mode === 'conquest' ? 'conquest' : 'dm'; startPlay(); } })
  .on('cq', (m) => { if (mp) battle.mpCq(m); })
  .on('sb', (m) => { if (mp && state === 'play') for (const e of m.s) { try { remotes.state(e[0], e); } catch (err) { console.error(err); } } })   // lote de estados: [[id, ...d], ...]
  .on('vox', (m) => {   // fala de um aliado: volume e pan pela distância até ele
    const u = remotes.map.get(m.id); if (!u || !u.got || !u.alive || !WHEEL[m.i]) return;
    const dx = u.pos.x - battle.camPos.x, dz = u.pos.z - battle.camPos.z, dd = Math.hypot(dx, dz) || 1;
    const loyal = CHAPTERS[net.player(m.id)?.chapter]?.side !== 'chaos';
    playVoiceAt(...voiceWho(), WHEEL[m.i].cats, dd, (dx * battle.camRX + dz * battle.camRZ) / dd);
  })
  .on('bl', (m) => remotes.blast(m, wfx))
  .on('gone', (m) => remotes.remove(m.id))
  .on('hp', (m) => battle.mpHp(m.hp))
  .on('kill', (m) => battle.mpKill(m))
  .on('respawn', (m) => battle.mpRespawn(m))
  .on('score', (m) => battle.mpScore(m))
  .on('end', (m) => { if (mp) battle.mpEnd(m); })
  .on('migrating', (on) => {   // o host saiu: a sala passa para outro jogador (alguns segundos); o jogo segue aberto
    let n = document.getElementById('netNote');
    if (!n) { n = document.createElement('div'); n.id = 'netNote'; n.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:60;padding:8px 16px;background:rgba(10,12,16,.85);border:1px solid #c9a227;color:#e8d9a0;font:600 14px Barlow,sans-serif;letter-spacing:.04em;pointer-events:none;display:none'; document.body.appendChild(n); }
    n.textContent = 'Host left — moving the room to another player…'; n.style.display = on ? 'block' : 'none';
  })
  .on('close', () => {
    remotes.clear(); mp = false;
    if (state === 'play' || state === 'over') { if (document.pointerLockElement) document.exitPointerLock(); enterMenu(); }
    lobbyRender(); lobbyShow(true); $('lbErr').textContent = 'Disconnected (the room was closed)';
  });
$('mpBtn').addEventListener('click', () => { if (state === 'menu') { lobbyShow(true); lobbyRender(); } });
$('lbQuick').addEventListener('click', () => lobbyEnter('quick'));
$('lbCreate').addEventListener('click', () => lobbyEnter('host'));
$('lbJoin').addEventListener('click', () => lobbyEnter('join'));
$('lbCode').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.code === 'Enter' || e.code === 'NumpadEnter') lobbyEnter('join'); });
$('lbCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(`${location.origin}${location.pathname.replace(/[^/]*$/, '')}select.html?room=${net.code}`); $('lbCopy').textContent = 'Copied!'; setTimeout(() => { $('lbCopy').textContent = 'Copy link'; }, 1500); } catch {} });
$('lbReady').addEventListener('click', () => { const me = net.me(); if (me) net.send({ t: 'set', ready: !me.ready }); });
$('lbStart').addEventListener('click', () => net.send({ t: net.lobby.phase === 'play' ? 'join_match' : 'start' }));
$('lbClose').addEventListener('click', () => { net.close(); remotes.clear(); mp = false; lobbyShow(false); lobbyRender(); });
// fechar/recarregar a aba: destrói o Peer na hora; senão o broker segue achando que a sala existe e ninguém consegue entrar nem recriá-la
addEventListener('pagehide', () => { try { net.close(); } catch { /* saindo */ } });

setMode(gameMode);   // texto do botão de modo e visibilidade do botão de multiplayer

// ---------- Loop ----------
await Promise.all([loadPainter(), loadWeaponAssets(), loadMarines(Object.values(CHAPTERS).map((c) => c.model))]);
select = new HeroSelect(scene, camera, canvas, CHAPTERS, (ch) => createMarine(ch.model, null, null, 'bolter', activeScheme(chapterOfModel(ch.model))), { onSelect: describe, onFocus: (on) => $('menu').classList.toggle('focus', on), onConfirm: () => { if (!net.connected) startPlay(); }, env });
// o construtor do HeroSelect já disparou onSelect com o 1º marine: reaplica o capítulo guardado (do loadout)
setSide(CHAPTERS[startKey].side === 'loyalist' ? 'loyalist' : 'chaos');
select.select(startKey);
const painterBtn = document.getElementById('painterBtn');   // botão desativado em index.html (Army Painter em pausa)
if (painterBtn) painterBtn.onclick = () => { location.href = `painter.html?chapter=${chapterKey}`; };
enterMenu();   // a seleção de personagem é a primeira tela desta página (o nome já foi pedido em index.html)
requestAnimationFrame(() => requestAnimationFrame(hideLoading));   // tudo carregado e o 1º quadro desenhado: tira a tela de loading (#boot)
const clock = new THREE.Clock();
let t = 0, fpsAcc = 0, fpsN = 0;

// limite de quadros: 30 FPS por padrão (estética PS1 e ritmo estável em placa fraca). ?fps=60 muda; ?fps=0 libera
const FPS_CAP = (() => { const m = /[?&]fps=(\d+)/.exec(location.search); return m ? +m[1] : 30; })();
const FRAME_MS = FPS_CAP > 0 ? 1000 / FPS_CAP : 0;
let nextFrameT = 0;

function frame() {
  requestAnimationFrame(frame);
  if (FRAME_MS) {   // pula os quadros que sobram (telas de 60/144 Hz): lógica e render rodam juntos, a 30 por segundo
    const now = performance.now();
    if (now < nextFrameT - 1.5) return;
    nextFrameT = now - nextFrameT > FRAME_MS * 2 ? now + FRAME_MS : nextFrameT + FRAME_MS;   // se atrasou muito, recomeça o relógio em vez de acumular dívida
  }
  perf.begin();
  const dt = Math.min(clock.getDelta(), 0.05);
  t += dt;

  if (boardOn) { if (state !== 'play') boardSet(false); else if ((boardT += dt) > 0.25) boardDraw(); }   // placar aberto: atualiza 4x por segundo
  if (state === 'play') {
    const wasGrounded = player.grounded, vyBefore = player.vel.y;
    player.update(dt, readInput(), cam.yaw);
    if (wasGrounded && !player.grounded && player.vel.y > 0) playJump();            // decolou (pulo; cair de borda não toca)
    else if (!wasGrounded && player.grounded && vyBefore < -2) playLand(Math.min(1, -vyBefore / 8)); // aterrissou
  } else {
    readInput();
    player.vel.set(0, 0, 0);
  }

  // câmera ANTES do marine: o ponto do crosshair e o tiro precisam da pose atual da câmera (antes ela ficava 1 quadro atrasada)
  if (state !== 'menu' && state !== 'name') { cam.update(dt, player.pos); camera.updateMatrixWorld(true); }
  perf.mark('player+cam');
  let moveRel = 0;   // fora do bloco: também é enviado aos outros jogadores (multiplayer)
  if (marine) {
  marine.root.position.copy(player.pos);
  marine.root.rotation.y = player.facing;
  if (state === 'play') {
    projectiles.aimPoint(camera, _aim); // ponto que o crosshair está mirando
    // a pose do boneco mira um ponto de no mínimo 8 m ao longo do raio da câmera: rente a uma parede/inimigo o ponto real fica quase em cima do cano
    // e a direção cano->ponto girava a cada quadro (glitch mirando para todo lado). O tiro continua indo ao ponto real (onMuzzle).
    camera.getWorldPosition(_camPos); camera.getWorldDirection(_camDir);
    _aimIK.copy(_camPos).addScaledVector(_camDir, Math.max(_camPos.distanceTo(_aim), AIM_IK_MIN));
  }
  moveRel = player.speed > 0.1 ? Math.atan2(Math.sin(Math.atan2(player.vel.x, player.vel.z) - player.facing), Math.cos(Math.atan2(player.vel.x, player.vel.z) - player.facing)) : 0;
  marine.update(dt, {
    speed: state === 'play' ? player.speed : 0,
    moveRel,
    grounded: player.grounded,
    groundY: player.groundY,
    firing: state === 'play' && bolterFiring() && !battle.playerDead,
    onShot,
    onStep: state === 'play' ? playStep : null,
    onMuzzle,
    aimPoint: state === 'play' ? _aimIK : null,
    ads: cam.zoomWant > 0,
    reload: reloadT > 0 ? 1 - reloadT / reloadTime() : -1,   // progresso da animação de recarga (0..1)
  });
  }
  perf.mark('marine');
  if (mp && marine && net.connected && state === 'play') {   // posição/animação para os outros jogadores (20 Hz)
    sendT -= dt;
    if (sendT <= 0) {
      sendT = 1 / SEND_HZ;
      const r = (v) => Math.round(v * 100) / 100, p = player.pos;
      // formato compacto (ver remote.js, decodeSt): [x, y, z, facing, speed, moveRel, flags(1=chão 2=mira 4=atirando), groundY, reload, aimX, aimY, aimZ]
      net.send({ t: 'st', d: [r(p.x), r(p.y), r(p.z), r(player.facing), r(player.speed), r(moveRel),
        (player.grounded ? 1 : 0) | (cam.zoomWant > 0 ? 2 : 0) | (state === 'play' && (bolterFiring() || pistolPulse > 0) && !battle.playerDead ? 4 : 0) | (weapon === 'pistol' ? 8 : 0),
        r(player.groundY), reloadT > 0 ? r(1 - reloadT / reloadTime()) : -1, r(_aim.x), r(_aim.y), r(_aim.z)] });
    }
  }
  meleeTick();
  if (marine) { if (battle.playerDead && !marine.dead) marine.die(); else if (!battle.playerDead && marine.dead) marine.revive(); }   // caído: animação de morte do DoW
  perf.mark('rede+melee');
  battle.update(dt, camera, state === 'play');
  perf.mark('battle(bots)');
  if (state === 'play') projectiles.update(dt);
  perf.mark('projectiles');
  if (state === 'play') {   // armas de cone: intervalo entre tiros, calor e vapor da ventilação
    wCooldown = Math.max(0, wCooldown - dt);
    if (heat) heat.update(dt);
    if (sheat) {   // pistola de plasma: esfria, carrega (segurando o botão direito) e solta vapor ao superaquecer
      sheat.update(dt, charging); overT = Math.max(0, overT - dt);
      if (pendingShot && (pendingShot.ttl -= dt) <= 0) pendingShot = null;
      if (charging) { if (!plasmaOn() || !sheat.canFire || battle.playerDead) cancelCharge(); else { chargeT = Math.min(chargeT + dt, Math.max(0, (sheat.n - sheat.h - 1) / (WEAPONS.plasmapistol.charge.heatFull - 1)) * WEAPONS.plasmapistol.charge.time);   // só carrega o que cabe na barra de calor
         if (!chargeSnd && chargeT >= WEAPONS.plasmapistol.charge.min) { chargeSnd = true; const c = WEAPONS.plasmapistol.charge; plasmaChargeStart(c.time - c.min); } } }
      const cc = WEAPONS.plasmapistol.charge; marine?.setCharge(charging && chargeT >= cc.min ? Math.min(1, chargeT / cc.time) : 0);   // o brilho só aparece depois do toque curto
    }
    const ventPl = sheat && sheat.locked && weapon === 'pistol';
    if (marine && !battle.playerDead && ((heat && heat.locked && weapon === 'bolter') || ventPl)) { marine.muzzleWorld(_mz); marine.barrelDir(_bd); wfx.vent(true, _mz, _bd, dt); } else wfx.vent(false);
  }
  perf.mark('armas');
  wfx.update(dt);
  perf.mark('weapon_fx');
  updateScoreHud();
  updateMap();
  perf.mark('hud+mapa');
  tags.update(dt, camera, battle, state === 'play');
  perf.mark('nametags');
  world.update(t, camera);
  updateEnvLod(camera.position, dt);   // blocos de cenário distantes trocam para a malha simplificada (src/env.js)
  perf.mark('world');
  pistolPulse = Math.max(0, pistolPulse - dt);
  if (state === 'play' && reloadT > 0) { reloadT -= dt; if (reloadT <= 0) { reloadT = 0; setAmmo(magSize()); } }
  updateAmmoHud();
  $('cross').classList.toggle('fire', state === 'play' && bolterFiring());
  for (const id of ['meltagun', 'multimelta']) $('cross').classList.toggle(`w-${id}`, state === 'play' && weapon === 'bolter' && primary === id);   // mira por arma
  $('cross').classList.toggle('reload', reloadT > 0);
  if (reloadT > 0) $('crossRingFg').style.strokeDashoffset = (94.25 * Math.max(0, reloadT / reloadTime())).toFixed(2);   // círculo de recarga: completa conforme a recarga avança
  $('cross').classList.toggle('ads', cam.zoomWant > 0 && state === 'play');
  if (state !== 'play') cam.zoomWant = 0;
  $('cross').style.display = state === 'over' ? 'none' : '';

  if (state === 'menu') {
    select.update(dt, t); // o seletor posiciona a própria câmera
  }

  perf.beginRender();
  renderer.render(scene, camera);
  perf.end();

  // HUD
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) {
    $('hudFps').textContent = Math.round(fpsN / fpsAcc);
    fpsAcc = 0; fpsN = 0;
  }
  $('hudSpeed').textContent = player.speed.toFixed(1);
  $('hudState').textContent = !player.grounded ? 'airborne' : player.sprinting ? 'running' : player.moving ? 'walking' : 'idle';
}
frame();
