// Army Painter (/painter.html): escolhe a legião/capítulo, pinta Primary/Secondary/Trim/Weapons/Eyes, badge e banner, e salva esquemas (localStorage).
// O esquema ATIVO de cada capítulo é o que aparece na partida e no multiplayer (src/painter.js).
import * as THREE from 'three';
import { createMarine, loadMarines } from './marine.js';
import { CHAPTERS } from './chapters.js';
import { CHANNELS } from './paint_wire.js';
import {
  loadPainter, painterData, PAINTER_URL, CITADEL, defaultScheme, listSchemes, activeId, setActive, saveScheme, deleteScheme,
} from './painter.js';

// Army Painter em pausa: a página não executa nada enquanto ENABLED for false (também há um redirect em painter.html).
const ENABLED = false;
if (!ENABLED) { location.replace('./'); await new Promise(() => {}); }

await loadPainter();
const $ = (id) => document.getElementById(id);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const clone = (s) => JSON.parse(JSON.stringify(s));
const toHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const fromHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const clamp8 = (v) => Math.max(0, Math.min(255, Math.round(+v) || 0));

// ---- estado ----
const q = new URLSearchParams(location.search).get('chapter');
let chapter = CHAPTERS[q] ? q : 'ultramarines';
let schemeId = null;   // esquema salvo em edição (null = baseado no original, ainda não salvo)
let work = null;       // esquema em edição
let chan = 'Primary';  // canal que recebe as cores da paleta Citadel
const loaded = new Set();

// ---- viewer ----
const host = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
host.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x14161b);
scene.add(new THREE.AmbientLight(0xffffff, 1.5));
const key = new THREE.DirectionalLight(0xfff0d8, 2.2); key.position.set(2, 4, 4); scene.add(key);
const rim = new THREE.DirectionalLight(0x6a8cff, 1.0); rim.position.set(-3, 2, -3); scene.add(rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(1.1, 40), new THREE.MeshBasicMaterial({ color: 0x1f2229 })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
let dist = 4.2, spin = 0.6, yaw = 0.5, drag = null, marine = null;
function resize() { const w = host.clientWidth, h = host.clientHeight; renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
const cv = renderer.domElement;
cv.addEventListener('pointerdown', (e) => { drag = e.clientX; spin = 0; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', (e) => { if (drag !== null) { yaw += (e.clientX - drag) * 0.01; drag = e.clientX; } });
cv.addEventListener('pointerup', () => { drag = null; });
cv.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.min(7, Math.max(1.6, dist * (1 + Math.sign(e.deltaY) * 0.08))); }, { passive: false });
let last = performance.now();
(function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  yaw += spin * dt;
  if (marine) {
    marine.root.rotation.y = yaw;
    marine.update(dt, { speed: 0, moveRel: 0, grounded: true, groundY: 0, firing: false, ads: false, aimPoint: null });
  }
  cam.position.set(0, 1.35 + (dist - 4) * 0.05, dist); cam.lookAt(0, 1.05, 0);
  renderer.render(scene, cam);
  requestAnimationFrame(loop);
})(last);

// o marine é recriado a cada mudança (a textura é repintada); várias mudanças no mesmo quadro = 1 recriação
let pending = false;
function rebuild() {
  if (pending) return; pending = true;
  requestAnimationFrame(async () => {
    pending = false;
    const model = CHAPTERS[chapter].model;
    if (!loaded.has(model)) { await loadMarines([model]); loaded.add(model); }
    if (marine) scene.remove(marine.root, marine.shadow);
    marine = createMarine(model, null, null, 'bolter', work);
    marine.root.rotation.y = yaw;
    scene.add(marine.root);
    refresh();
  });
}

// ---- painel ----
const ui = $('ui');
const section = (title) => { ui.appendChild(el('h2', '', title)); const s = el('div'); ui.appendChild(s); return s; };
const refreshers = [];
const refresh = () => refreshers.forEach((f) => f());

// legião / esquema
{
  const s = section('Army');
  const row = el('div', 'row'), sel = el('select'); row.appendChild(sel); s.appendChild(row);
  for (const [label, side] of [['Space Marines', 'loyalist'], ['Chaos Legions', 'chaos']]) {
    const g = el('optgroup'); g.label = label;
    for (const k of Object.keys(CHAPTERS).filter((x) => CHAPTERS[x].side === side)) { const o = el('option', '', CHAPTERS[k].name); o.value = k; g.appendChild(o); }
    sel.appendChild(g);
  }
  sel.onchange = () => selectChapter(sel.value);
  refreshers.push(() => { sel.value = chapter; });
}
const schemeSel = el('select'), nameIn = el('input'); nameIn.type = 'text'; nameIn.maxLength = 24; nameIn.placeholder = 'Scheme name';
{
  const s = section('Paint scheme');
  const row = el('div', 'row'); row.appendChild(schemeSel);
  const del = el('button', '', 'Delete'); row.appendChild(del); s.appendChild(row);
  const row2 = el('div', 'row'); row2.style.marginTop = '6px'; row2.appendChild(nameIn);
  const nw = el('button', '', 'New'); row2.appendChild(nw); s.appendChild(row2);
  schemeSel.onchange = () => {
    if (schemeSel.value === '') { setActive(chapter, null); schemeId = null; work = clone(defaultScheme(chapter)); nameIn.value = ''; }
    else { const x = listSchemes(chapter).find((e) => e.id === schemeSel.value); setActive(chapter, x.id); schemeId = x.id; work = clone(x.scheme); nameIn.value = x.name; }
    rebuild();
  };
  del.onclick = () => { if (!schemeId) return; deleteScheme(chapter, schemeId); schemeId = null; work = clone(defaultScheme(chapter)); nameIn.value = ''; rebuild(); };
  nw.onclick = () => { schemeId = null; nameIn.value = ''; nameIn.focus(); rebuild(); };   // próximo Save cria um esquema novo
  refreshers.push(() => {
    schemeSel.innerHTML = '';
    const o0 = el('option', '', 'Original (DoW colours)'); o0.value = ''; schemeSel.appendChild(o0);
    for (const x of listSchemes(chapter)) { const o = el('option', '', x.name + (activeId(chapter) === x.id ? '  ✓ active' : '')); o.value = x.id; schemeSel.appendChild(o); }
    schemeSel.value = schemeId || '';
  });
}

// cores
{
  const s = section('Colours');
  for (const c of CHANNELS) {
    const r = el('div', 'chan'), name = el('b', '', c.toUpperCase()), sw = el('input'), rgb = el('div', 'rgb');
    sw.type = 'color'; sw.className = 'sw'; sw.style.padding = '0';
    const ins = [0, 1, 2].map((i) => { const n = el('input'); n.type = 'number'; n.min = 0; n.max = 255; n.oninput = () => { work[c][i] = clamp8(n.value); rebuild(); }; return n; });
    rgb.append(...ins);
    sw.oninput = () => { work[c] = fromHex(sw.value); chan = c; rebuild(); };
    name.onclick = r.onclick = (e) => { if (e.target === r || e.target === name) { chan = c; refresh(); } };
    r.append(name, sw, rgb); s.appendChild(r);
    refreshers.push(() => {
      r.classList.toggle('sel', chan === c); sw.value = toHex(work[c]);
      ins.forEach((n, i) => { if (document.activeElement !== n) n.value = work[c][i]; });
    });
  }
  const h = ui.appendChild(el('h2', '', 'Citadel colours → <span id="chanName"></span>'));
  refreshers.push(() => { h.querySelector('#chanName').textContent = chan; });
  const pal = el('div', 'pal'); ui.appendChild(pal);
  for (const p of CITADEL) { const b = el('button', 'sw'); b.style.background = toHex(p.rgb); b.title = p.name; b.onclick = () => { work[chan] = [...p.rgb]; rebuild(); }; pal.appendChild(b); }
}

// badge / banner
function picker(title, field, list, kind) {
  const s = section(title), row = el('div', 'pick'), prev = el('button', '', '◀'), next = el('button', '', '▶'), img = el('img'), lab = el('span');
  row.append(prev, img, lab, next); s.appendChild(row);
  // só da facção da legião atual (Space Marines = space_marine_race, Caos = chaos_marine_race); recalculado a cada troca de legião
  const ids = () => [null, ...list.filter((id) => id.startsWith(CHAPTERS[chapter].side === 'chaos' ? 'chaos_marine_race/' : 'space_marine_race/'))];
  const step = (d) => { const l = ids(), i = Math.max(0, l.indexOf(work[field])); work[field] = l[(i + d + l.length) % l.length]; rebuild(); };
  prev.onclick = () => step(-1); next.onclick = () => step(1);
  refreshers.push(() => { img.style.visibility = work[field] ? '' : 'hidden'; if (work[field]) img.src = `${PAINTER_URL}${kind}/${work[field]}.png`; lab.textContent = work[field] ? work[field].split('/')[1] : 'none'; });
}
const D = painterData();
picker('Badge', 'badge', D.badges, 'badges');
picker('Banner', 'banner', D.banners, 'banners');
refreshers.push(() => { const b = $('banner'); b.style.display = work.banner ? '' : 'none'; if (work.banner) b.src = `${PAINTER_URL}banners/${work.banner}.png`; });

// ---- barra ----
$('rand').onclick = () => { for (const c of CHANNELS) work[c] = [0, 1, 2].map(() => Math.floor(Math.random() * 256)); rebuild(); };
$('reset').onclick = () => { setActive(chapter, null); schemeId = null; work = clone(defaultScheme(chapter)); nameIn.value = ''; rebuild(); };
$('save').onclick = (e) => {
  const name = nameIn.value.trim() || `${CHAPTERS[chapter].name} ${listSchemes(chapter).length + 1}`;
  schemeId = saveScheme(chapter, work, name, schemeId); nameIn.value = name;
  refresh(); e.target.textContent = 'Saved ✓'; setTimeout(() => { e.target.textContent = 'Save scheme'; }, 1200);
};

// ---- seleção de legião ----
function selectChapter(k) {
  chapter = k;
  const id = activeId(k), x = id ? listSchemes(k).find((e) => e.id === id) : null;
  schemeId = x ? x.id : null; work = clone(x ? x.scheme : defaultScheme(k)); nameIn.value = x ? x.name : '';
  history.replaceState(null, '', `?chapter=${k}`);
  // badge/banner de outra facção não existem na lista: volta ao padrão da legião
  const side = CHAPTERS[k].side === 'chaos' ? 'chaos_marine_race/' : 'space_marine_race/';
  for (const f of ['badge', 'banner']) if (work[f] && !work[f].startsWith(side)) work[f] = defaultScheme(k)[f];
  rebuild();
}
selectChapter(chapter);
$('load').remove();
