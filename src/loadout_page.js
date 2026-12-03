// Página de loadout (/loadout.html): escolha da arma principal, da pistola e da espada com o marine (qualquer capítulo/legião) segurando a arma, ficha com as barras e "Testar disparo".
// A escolha vale para todas as facções e fica em localStorage ('w40k_weapon', src/weapons.js); o jogo a aplica no próximo spawn.
import * as THREE from 'three';
import { createMarine, loadMarines, loadWeaponAssets } from './marine.js';
import { CHAPTERS } from './chapters.js';
import { WEAPONS, WEAPON_IDS, SIDEARMS, SIDEARM_IDS, MELEES, MELEE_IDS, statRows, meleeRows, loadWeaponChoice, saveWeaponChoice, loadSidearmChoice, saveSidearmChoice, loadMeleeChoice, saveMeleeChoice, HeatState } from './weapons.js';
import { WeaponFx } from './weapon_fx.js';
import { showLoading, hideLoading } from './loading.js';
import { initAudio, playShot, playReload, playMeltagun, playMultimelta, playMeltaImpact, preloadMelta, playPistol, preloadPistol, playStormbolter, preloadStormbolter, playPowerSword, preloadPowerSword, playChainswordHit } from './audio.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const PREVIEW_KEY = 'w40k_loadout_chapter';
let chapterKey = 'ultramarines';
try { const k = sessionStorage.getItem(PREVIEW_KEY); if (CHAPTERS[k]) chapterKey = k; } catch { /* sem sessionStorage */ }
let weaponId = loadWeaponChoice();   // arma em exibição
let savedId = weaponId;               // arma gravada (a que o jogo usa no próximo spawn)
let sideId = loadSidearmChoice(), savedSide = sideId;       // pistola em exibição / gravada ('none' | 'boltpistol' | 'plasmapistol')
let meleeId = loadMeleeChoice(), savedMelee = meleeId;      // espada em exibição / gravada ('chainsword' | 'powersword')
let tab = 'primary';                  // aba: 'primary' (tecla 1) | 'sidearm' (tecla 2) | 'melee' (tecla V; tecla 2 sem pistola)
const TABS = ['primary', 'sidearm', 'melee'];
const gunNow = () => (tab === 'sidearm' && sideId !== 'none' ? sideId : weaponId);   // arma de fogo em teste
const meleeNow = () => tab === 'melee' || (tab === 'sidearm' && sideId === 'none');  // com a espada em mãos o teste é um golpe
const semiNow = () => !!WEAPONS[gunNow()].oneHanded;                                 // pistola: um tiro por clique

await Promise.all([loadMarines([CHAPTERS[chapterKey].model]), loadWeaponAssets()]);
hideLoading();   // tela de loading (#boot): a página já está pronta
document.querySelector('#bar a')?.addEventListener('click', () => showLoading('Back to hero select…'));   // voltar para a seleção: loading em vez de tela preta

// ---- viewer ----
const host = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
host.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x14161b);
scene.add(new THREE.AmbientLight(0xffffff, 1.5));
const key = new THREE.DirectionalLight(0xfff0d8, 2.2); key.position.set(2, 4, 4); scene.add(key);
const rim = new THREE.DirectionalLight(0x6a8cff, 1.0); rim.position.set(-3, 2, -3); scene.add(rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 48), new THREE.MeshBasicMaterial({ color: 0x1a1c22 })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
const grid = new THREE.GridHelper(28, 28, 0x2c3038, 0x22252b); grid.position.y = 0.005; scene.add(grid);
const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
let dist = 5.2, yaw = 0.75, drag = null;
const fx = new WeaponFx(scene);

let marine = null;
function buildMarine() {
  if (marine) { scene.remove(marine.root, marine.shadow); }
  fx.clear();
  marine = createMarine(CHAPTERS[chapterKey].model, null, null, 'bolter', null);
  scene.add(marine.root, marine.shadow);
  applyWeapon(false);
}

function resize() { const w = host.clientWidth, h = host.clientHeight; renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
const cv = renderer.domElement;
cv.addEventListener('pointerdown', (e) => { drag = e.clientX; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', (e) => { if (drag !== null) { yaw += (e.clientX - drag) * 0.01; drag = e.clientX; } });
cv.addEventListener('pointerup', () => { drag = null; });
cv.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.min(9, Math.max(2, dist * (1 + Math.sign(e.deltaY) * 0.08))); }, { passive: false });

// ---- teste de disparo: mesmas regras do jogo (cadência, pente/recarga, calor) ----
let swingN = 0, spent = false, holding = false, ammo = WEAPONS[gunNow()].mag || 0, reloadT = -1, cooldown = 0, heat = null, audioOn = false;
const isChaos = () => CHAPTERS[chapterKey].side !== 'loyalist';
function wake() { if (audioOn) return; audioOn = true; initAudio(); preloadMelta(); preloadPistol(); preloadStormbolter(); preloadPowerSword(); }
function resetTest() {
  const w = WEAPONS[gunNow()]; ammo = w.mag || 0; reloadT = -1; cooldown = 0; heat = w.heat ? new HeatState(w) : null;
  fx.clear();
}
function startReload() { reloadT = 0; playReload(2.4 / WEAPONS[gunNow()].reload); }

const _from = new THREE.Vector3(), _dir = new THREE.Vector3(), _to = new THREE.Vector3(), _n = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
// ponto de impacto: o chão (y = 0) ou, se o cano aponta para cima/longe, uma parede imaginária a `maxLen`
function aimTarget(maxLen) {
  marine.muzzleWorld(_from); marine.barrelDir(_dir);
  let t = maxLen; _n.copy(_dir).negate();
  if (_dir.y < -0.01) { const tf = (0.02 - _from.y) / _dir.y; if (tf > 0 && tf < t) { t = tf; _n.copy(_up); } }
  _to.copy(_from).addScaledVector(_dir, t);
}

const st = {
  speed: 0, moveRel: 0, grounded: true, groundY: 0, firing: false, ads: true, aimPoint: null, reload: -1,
  onShot() {
    const w = WEAPONS[gunNow()];
    if (w.kind === 'projectile') { if (semiNow()) spent = true; if (w.heat) heat.shot(); else ammo--; (semiNow() ? (c) => playPistol(c, gunNow() === 'plasmapistol') : gunNow() === 'stormbolter' ? playStormbolter : playShot)(isChaos()); if (!w.heat && ammo <= 0) startReload(); }   // plasma: sem pente, só calor (o tiro carregado, botão direito, só no jogo)
    else { heat.shot(); cooldown = 1 / w.rate; (weaponId === 'multimelta' ? playMultimelta : playMeltagun)(0); }
  },
  onMuzzle() {   // a arma já está na pose de tiro: o estrondo sai agora
    const w = WEAPONS[gunNow()];
    if (w.kind === 'cone') { aimTarget(WEAPONS[weaponId].maxRange); fx.fireBlast(weaponId, _from, _to, true, _n, isChaos()); playMeltaImpact(0); }
  },
};

const status = $('status'), meter = $('meter'), meterBar = meter.firstElementChild;
let last = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const w = WEAPONS[gunNow()];
  if (reloadT >= 0) { reloadT += dt; if (reloadT >= w.reload) { reloadT = -1; ammo = w.mag; } }
  cooldown = Math.max(0, cooldown - dt);
  let fire = false;
  if (!holding) spent = false;   // pistola semiautomática: um tiro por clique
  if (w.kind === 'projectile' && w.heat) { heat.update(dt); fire = holding && heat.canFire && !spent; }
  else if (w.kind === 'projectile') fire = holding && reloadT < 0 && ammo > 0 && !(semiNow() && spent);
  else { heat.update(dt); fire = holding && heat.canFire && cooldown <= 0; }   // cone: segurando, repete na cadência da arma até superaquecer
  if (meleeNow()) {   // espada: segurar repete o golpe (combo da espada escolhida)
    fire = false;
    const M = MELEES[meleeId];
    if (holding && !marine.meleeing && marine.melee(M.swings[swingN % M.swings.length][0], M.rate)) { swingN++; if (meleeId === 'powersword') playPowerSword(0); else playChainswordHit(isChaos() ? 'chaos' : 'loyal', 0); }
  }
  st.firing = fire; st.reload = reloadT >= 0 && w.reload ? reloadT / w.reload : -1;
  marine.root.rotation.y = yaw;
  marine.update(dt, st);
  fx.update(dt);
  // estado na tela
  if (heat && !meleeNow()) {
    meter.style.display = 'block'; meterBar.style.width = `${Math.round(heat.frac * 100)}%`; meterBar.classList.toggle('hot', heat.frac > 0.7);
    status.className = heat.locked ? 'warn' : ''; status.style.display = 'none';   // sem indicativo de texto (HEAT / munição) no loadout
    marine.muzzleWorld(_from); marine.barrelDir(_dir); fx.vent(heat.locked, _from, _dir, dt);
  } else {
    meter.style.display = 'none'; status.style.display = 'none';
  }
  cam.position.set(0, 1.4 + (dist - 4) * 0.05, dist); cam.lookAt(0, 1.05, 0);
  renderer.render(scene, cam);
  requestAnimationFrame(loop);
}

// ---- painel ----
const sel = $('chapter');
for (const [side, label] of [['loyalist', 'Space Marines'], ['chaos', 'Chaos Legions']]) {
  const g = el('optgroup'); g.label = label;
  for (const [k, c] of Object.entries(CHAPTERS)) if (c.side === side) { const o = el('option', '', c.name); o.value = k; g.appendChild(o); }
  sel.appendChild(g);
}
sel.value = chapterKey;
sel.onchange = async () => {
  chapterKey = sel.value; try { sessionStorage.setItem(PREVIEW_KEY, chapterKey); } catch { /* ok */ }
  status.textContent = 'LOADING…';
  await loadMarines([CHAPTERS[chapterKey].model]);
  buildMarine();
};

let cards = {};
const TAB_INFO = { primary: ['Primary weapon (key 1)', WEAPONS, WEAPON_IDS], sidearm: ['Sidearm (key 2)', SIDEARMS, SIDEARM_IDS], melee: ['Melee weapon (key V; key 2 without a sidearm)', MELEES, MELEE_IDS] };
const cur = () => (tab === 'primary' ? weaponId : tab === 'sidearm' ? sideId : meleeId);          // opção em exibição na aba
const curSaved = () => (tab === 'primary' ? savedId : tab === 'sidearm' ? savedSide : savedMelee);
function buildCards() {
  $('cards').innerHTML = ''; cards = {};
  const [title, table, ids] = TAB_INFO[tab];
  $('cardsTitle').textContent = title;
  for (const id of ids) {
    const w = table[id], b = el('button', 'card', `<b>${w.name}<i class="tag">Saved</i></b><span>${w.desc}</span>`);
    b.onclick = () => { wake(); choose(id); };
    $('cards').appendChild(b); cards[id] = b;
  }
  for (const t of TABS) $(`tab_${t}`).classList.toggle('on', t === tab);
}
for (const t of TABS) $(`tab_${t}`).onclick = () => { if (tab === t) return; tab = t; buildCards(); applyWeapon(); };
function renderStats() {
  const box = $('stats'); box.innerHTML = '';
  const add = (rows) => { for (const r of rows) box.appendChild(el('div', 'stat', `<u>${r.label}</u><div class="bar"><i style="width:${Math.round(r.bar * 100)}%"></i></div><em>${r.text}</em>`)); };
  if (tab === 'primary') add(statRows(WEAPONS[weaponId]));
  else if (tab === 'sidearm' && sideId !== 'none') { add(statRows(WEAPONS[sideId])); box.appendChild(el('h2', '', `${MELEES[meleeId].name} (V only)`)); add(meleeRows(MELEES[meleeId])); }
  else add(meleeRows(MELEES[meleeId]));
}
let toastT = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
// a prévia mostra sempre o kit completo (pistola/espada vêm da escolha de cada aba); a aba define o que está em mãos
function applyWeapon() {
  const side = marine.setSidearm(sideId);
  const ok = marine.setPrimary(weaponId);
  marine.setMelee(meleeId);
  marine.setWeapon(tab === 'primary' ? 'bolter' : tab === 'sidearm' && side ? 'pistol' : 'chainsword');
  for (const id of Object.keys(cards)) { cards[id].classList.toggle('on', id === cur()); cards[id].classList.toggle('saved', id === curSaved()); }
  $('test').textContent = meleeNow() ? 'Test swing' : 'Test fire';
  $('note').textContent = (ok && (side || sideId === 'none') ? '' : 'No model for this weapon on this armour yet: showing the default. ') + (dirtyNow() ? 'Not saved yet: press “Save loadout” to use it in battle.' : '');
  renderStats(); resetTest(); refreshSave();
}
const dirtyNow = () => weaponId !== savedId || sideId !== savedSide || meleeId !== savedMelee;
// clicar num cartão só mostra a arma; quem grava é o botão "Save loadout" (primária, pistola e espada juntas)
function choose(id) {
  if (id === cur()) return;
  if (tab === 'primary') weaponId = id; else if (tab === 'sidearm') sideId = id; else meleeId = id;
  swingN = 0; applyWeapon();
}
const saveBtn = $('save');
function refreshSave() {
  const dirty = dirtyNow();
  saveBtn.disabled = !dirty; saveBtn.classList.toggle('dirty', dirty); saveBtn.textContent = dirty ? 'Save loadout' : 'Saved ✓';
}
saveBtn.onclick = () => {
  if (!dirtyNow() || !saveWeaponChoice(weaponId) || !saveSidearmChoice(sideId) || !saveMeleeChoice(meleeId)) return;
  savedId = weaponId; savedSide = sideId; savedMelee = meleeId; applyWeapon();
  if (window.parent !== window) window.parent.postMessage('loadout-saved', location.origin);   // aberta dentro da partida: a página-mãe avisa na tela do jogo
  toast(`${WEAPONS[weaponId].name} + ${SIDEARMS[sideId].name} + ${MELEES[meleeId].name} saved. It takes effect on your next spawn (in multiplayer, when you join a room).`);
};

// botão "Testar disparo" e barra de espaço
const press = () => { wake(); holding = true; };
const release = () => { holding = false; };
const tb = $('test');
tb.addEventListener('pointerdown', (e) => { e.preventDefault(); tb.setPointerCapture(e.pointerId); press(); });
tb.addEventListener('pointerup', release); tb.addEventListener('pointercancel', release); tb.addEventListener('lostpointercapture', release);
addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat) { e.preventDefault(); press(); } });
addEventListener('keyup', (e) => { if (e.code === 'Space') release(); });
addEventListener('blur', release);

if (window.parent === window) { try { history.replaceState(null, '', location.pathname.replace(/[^/]*$/, '')); } catch { /* ok */ } }   // barra de endereço só com o domínio
// aberta de dentro da partida (iframe em select.html): o botão vira "Return to the battle" e só avisa a página-mãe
if (new URLSearchParams(location.search).get('embed') === '1' && window.parent !== window) {
  const back = $('back'); back.textContent = '← Return to the battle';
  const ret = () => window.parent.postMessage('loadout-close', location.origin);
  back.addEventListener('click', (e) => { e.preventDefault(); ret(); });
  addEventListener('keydown', (e) => { if (e.code === 'Escape') ret(); });
}
buildCards(); buildMarine();
last = performance.now(); requestAnimationFrame(loop);
window.__loadout = { get marine() { return marine; }, fx, choose, WEAPONS, SIDEARMS, MELEES };   // depuração
