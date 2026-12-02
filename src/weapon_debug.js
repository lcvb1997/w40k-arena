// Calibração das armas nas mãos (/weapon-debug.html, só em desenvolvimento: fora do build). Ajusta, por família (sm_* / chaos_*) e arma, onde a arma fica na mão direita
// (deslocamento + rotação) e onde a mão esquerda a segura (IK no apoio). Salva em localStorage (CALIB_KEY, lido por marine.js: vale no jogo e em /loadout.html neste
// navegador) e gera o JSON definitivo para public/models/weapon_calib.json.
import * as THREE from 'three';
import { createMarine, loadMarines, loadWeaponAssets, CALIB_KEY } from './marine.js';
import { CHAPTERS } from './chapters.js';
import { WEAPONS } from './weapons.js';
import { WeaponFx } from './weapon_fx.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const Q = new URLSearchParams(location.search);   // ?chapter=worldeaters&weapon=stormbolter&pose=idle|aim|run|fire&yaw=1.57&dist=2&lookY=1.3 (capturas automáticas)
let chapterKey = CHAPTERS[Q.get('chapter')] ? Q.get('chapter') : 'ultramarines', weaponId = Q.get('weapon') || 'meltagun', pose = Q.get('pose') || 'aim';
const assets = await loadWeaponAssets();
await loadMarines([CHAPTERS[chapterKey].model]);
$('load').remove();

// ---- viewer ----
const host = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); host.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x14161b);
scene.add(new THREE.AmbientLight(0xffffff, 1.5));
const key = new THREE.DirectionalLight(0xfff0d8, 2.2); key.position.set(2, 4, 4); scene.add(key);
const rim = new THREE.DirectionalLight(0x6a8cff, 1.0); rim.position.set(-3, 2, -3); scene.add(rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 40), new THREE.MeshBasicMaterial({ color: 0x1a1c22 })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
let dist = +Q.get('dist') || 3.4, yaw = Q.has('yaw') ? +Q.get('yaw') : 0.9, drag = null, lookY = +Q.get('lookY') || 1.15;
const fx = new WeaponFx(scene);
const cv = renderer.domElement;
cv.addEventListener('pointerdown', (e) => { drag = e.clientX; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', (e) => { if (drag !== null) { yaw += (e.clientX - drag) * 0.01; drag = e.clientX; } });
cv.addEventListener('pointerup', () => { drag = null; });
cv.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.min(8, Math.max(1.2, dist * (1 + Math.sign(e.deltaY) * 0.08))); }, { passive: false });
function resize() { const w = host.clientWidth, h = host.clientHeight; renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// ---- estado da calibração ----
// Cada animação (parado, correndo, mirando, atirando) tem o SEU ajuste: o jogo mistura os quatro pelo estado do personagem (marine.js applyPrimaryPose). Os sliders editam a pose selecionada.
const POSES = ['idle', 'run', 'aim', 'fire'];
const DEFP = () => ({ off: [0, 0, 0], rot: [0, 0, 0], grip: null });
const DEF = () => ({ poses: Object.fromEntries(POSES.map((p) => [p, DEFP()])) });
const cp = () => cur.poses[pose];   // entrada da pose em edição
const copyP = (e) => ({ off: [...(e?.off || [0, 0, 0])], rot: [...(e?.rot || [0, 0, 0])], grip: e?.grip ? [...e.grip] : null });
const fromSaved = (s) => ({ poses: Object.fromEntries(POSES.map((p) => [p, copyP(s.poses?.[p] ? { off: s.poses[p].off ?? s.off, rot: s.poses[p].rot ?? s.rot, grip: s.poses[p].grip !== undefined ? s.poses[p].grip : s.grip } : s)])) });
const ser = (c) => { const r = (a) => a.map((v) => Math.round(v * 1000) / 1000), P = Object.fromEntries(POSES.map((p) => [p, { off: r(c.poses[p].off), rot: r(c.poses[p].rot), grip: c.poses[p].grip ? r(c.poses[p].grip) : null }])); return { off: P.idle.off, rot: P.idle.rot, grip: P.idle.grip, poses: P }; };   // topo = pose parada (compatível com o formato antigo)
const isDefP = (e) => !e || (!(e.off || []).some(Boolean) && !(e.rot || []).some(Boolean) && !e.grip);
const calibOf = (c) => ({ off: c.poses.idle.off, rot: c.poses.idle.rot, grip: c.poses.idle.grip, poses: c.poses });
let local = {}; try { local = JSON.parse(localStorage.getItem(CALIB_KEY)) || {}; } catch { /* vazio */ }
let cur = DEF(), curKey = null;
const modelKey = () => `${CHAPTERS[chapterKey].model}_${weaponId}`;   // ajuste só deste modelo (tem prioridade sobre o da família)
const tk = () => (curKey && $('only').checked ? modelKey() : curKey);   // chave onde salvar
let marine = null;
function build() {
  if (marine) scene.remove(marine.root, marine.shadow);
  fx.clear();
  marine = createMarine(CHAPTERS[chapterKey].model, null, null, 'bolter', null); scene.add(marine.root, marine.shadow);
  const ok = marine.setPrimary(weaponId, { off: [0, 0, 0], rot: [0, 0, 0], grip: null });   // chave da família com ajuste zerado; depois carrega o salvo
  curKey = marine.primaryKey; $('key').textContent = curKey || '(no model for this weapon)';
  const savedM = curKey && (local[modelKey()] || assets.calib[modelKey()]); $('only').checked = !!savedM;
  const saved = savedM || (curKey && (local[curKey] || assets.calib[curKey]));
  cur = saved ? fromSaved(saved) : DEF();
  syncUi(); apply();
}
function apply() { if (marine && curKey) marine.setPrimary(weaponId, calibOf(cur)); refreshJson(); }

// ---- painel ----
const sel = $('chapter');
for (const [side, label] of [['loyalist', 'Space Marines'], ['chaos', 'Chaos Legions']]) {
  const g = el('optgroup'); g.label = label;
  for (const [k, c] of Object.entries(CHAPTERS)) if (c.side === side) { const o = el('option', '', c.name); o.value = k; g.appendChild(o); }
  sel.appendChild(g);
}
sel.value = chapterKey;
sel.onchange = async () => { chapterKey = sel.value; await loadMarines([CHAPTERS[chapterKey].model]); build(); };
const wsel = $('weapon');
for (const id of ['stormbolter', 'meltagun', 'multimelta']) { const o = el('option', '', WEAPONS[id].name); o.value = id; wsel.appendChild(o); }
wsel.value = weaponId; wsel.onchange = () => { weaponId = wsel.value; build(); };
const poseBtns = {};
for (const [id, label] of [['aim', 'Aim'], ['idle', 'Idle'], ['run', 'Run'], ['fire', 'Fire (loop)']]) {
  const b = el('button', '', label); b.onclick = () => { pose = id; for (const k in poseBtns) poseBtns[k].classList.toggle('on', k === id); syncUi(); }; $('poses').appendChild(b); poseBtns[id] = b;
}
(poseBtns[pose] || poseBtns.aim).classList.add('on');
const sliders = [];
function slider(parent, label, get, set, min, max, step) {
  const row = el('div', 'row'), out = el('output'), inp = el('input'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step;
  row.append(el('span', '', label), inp, out); parent.appendChild(row);
  const upd = () => { inp.value = get(); out.textContent = (+get()).toFixed(step < 0.1 ? 3 : 1); };
  inp.oninput = () => { set(+inp.value); out.textContent = (+inp.value).toFixed(step < 0.1 ? 3 : 1); apply(); };
  sliders.push(upd); upd();
}
['x', 'y', 'z'].forEach((a, i) => slider($('offs'), `move ${a}`, () => cp().off[i], (v) => { cp().off[i] = v; }, -0.3, 0.3, 0.005));
['x', 'y', 'z'].forEach((a, i) => slider($('offs'), `rotate ${a}°`, () => cp().rot[i], (v) => { cp().rot[i] = v; }, -60, 60, 0.5));
const GRIP_DEF = [-0.5, 0, -0.13];   // o guarda-mão do bolter (reload.js, pose-chave 0)
['dx', 'dy', 'dz'].forEach((a, i) => slider($('grips'), a, () => (cp().grip || GRIP_DEF)[i], (v) => { if (!cp().grip) cp().grip = [...GRIP_DEF]; cp().grip[i] = v; $('gripOn').checked = true; }, -0.9, 0.4, 0.005));
$('gripOn').onchange = () => { cp().grip = $('gripOn').checked ? (cp().grip || [...GRIP_DEF]) : null; syncUi(); apply(); };
function syncUi() { $('gripOn').checked = !!cp().grip; sliders.forEach((f) => f()); if (curKey) $('key').textContent = `${curKey} — editing pose: ${pose}`; }
$('reset').onclick = () => { cur = DEF(); if (curKey) delete local[tk()]; persist(); syncUi(); apply(); };
$('save').onclick = (e) => { if (!curKey) return; local[tk()] = ser(cur); persist(); refreshJson(); e.target.textContent = 'Saved ✓'; setTimeout(() => { e.target.textContent = 'Save in this browser'; }, 1200); };
const r3 = (v) => Math.round(v * 1000) / 1000;
function persist() { try { localStorage.setItem(CALIB_KEY, JSON.stringify(local)); } catch { /* storage cheio */ } }
function merged() {
  const out = { ...assets.calib, ...local };
  if (curKey && POSES.some((p) => !isDefP(cur.poses[p]))) out[tk()] = ser(cur);   // inclui o que está na tela, mesmo sem salvar
  for (const k of Object.keys(out)) if (!out[k] || (isDefP(out[k]) && !POSES.some((p) => !isDefP(out[k].poses?.[p])))) delete out[k];
  return out;
}
function refreshJson() { $('json').value = JSON.stringify(merged(), null, 2); }
$('copy').onclick = async (e) => { try { await navigator.clipboard.writeText($('json').value); e.target.textContent = 'Copied ✓'; } catch { $('json').select(); } setTimeout(() => { e.target.textContent = 'Copy'; }, 1200); };
$('dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([$('json').value + '\n'], { type: 'application/json' })); a.download = 'weapon_calib.json'; a.click(); };

// ---- loop ----
const _from = new THREE.Vector3(), _dir = new THREE.Vector3(), _to = new THREE.Vector3(), _n = new THREE.Vector3(0, 1, 0);
let fireT = 0;
const st = {
  speed: 0, moveRel: 0, grounded: true, groundY: 0, firing: false, ads: true, aimPoint: null, reload: -1,
  onMuzzle(origin) {   // mostra o estrondo saindo da boca do cano calibrada
    marine.barrelDir(_dir); _to.copy(origin).addScaledVector(_dir, 8); fx.fireBlast(weaponId, origin, _to, false, _n);
  },
};
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  st.ads = pose === 'aim' || pose === 'fire'; st.speed = pose === 'run' ? 3.2 : 0;
  fireT -= dt; st.firing = pose === 'fire' && fireT <= 0; if (st.firing) fireT = 1 / WEAPONS[weaponId].rate;
  marine.root.rotation.y = yaw; marine.update(dt, st); fx.update(dt);
  cam.position.set(0, lookY + 0.25, dist); cam.lookAt(0, lookY, 0);
  renderer.render(scene, cam);
  requestAnimationFrame(loop);
}
build();
requestAnimationFrame(loop);
window.__weaponDebug = { get marine() { return marine; }, get cur() { return cur; } };
