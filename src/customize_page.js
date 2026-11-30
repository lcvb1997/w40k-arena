// Página de customização do Space Marine (/customize.html): viewer 3D + painel de peças, cores e brasão. Salva em localStorage (src/custom.js).
import * as THREE from 'three';
import { createMarine, loadMarines } from './marine.js';
import {
  loadCustomAssets, defaultLoadout, randomLoadout, saveLoadout, loadSavedLoadout,
  PART_KEYS, PART_LABEL, HIDEABLE, SLOTS, CHAPTER_NAMES, SWATCHES,
} from './custom.js';

await loadMarines(['sm_ultramarines']);
const A = await loadCustomAssets();
document.getElementById('load').remove();

// ---- viewer ----
const host = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
host.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x14161b);
scene.add(new THREE.AmbientLight(0xffffff, 1.5));
const key = new THREE.DirectionalLight(0xfff0d8, 2.2); key.position.set(2, 4, 4); scene.add(key);
const rim = new THREE.DirectionalLight(0x6a8cff, 1.0); rim.position.set(-3, 2, -3); scene.add(rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(1.1, 40), new THREE.MeshBasicMaterial({ color: 0x1f2229 })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
let dist = 4.2, spin = 0.6, yaw = 0.5, drag = null, lookY = null;

let lo = loadSavedLoadout() || defaultLoadout();
const marine = createMarine('sm_ultramarines', null, lo);
scene.add(marine.root);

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
  marine.root.rotation.y = yaw;
  marine.update(dt, { speed: 0, moveRel: 0, grounded: true, groundY: 0, firing: false, ads: false, aimPoint: null });
  cam.position.set(0, (lookY === null ? 1.35 + (dist - 4) * 0.05 : lookY + 0.1), dist); cam.lookAt(0, lookY === null ? 1.05 : lookY, 0);
  renderer.render(scene, cam);
  requestAnimationFrame(loop);
})(last);

// ---- painel ----
const ui = document.getElementById('ui');
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const refreshers = [];
let pending = false;
function apply() { // reconstrói o atlas no próximo quadro (várias mudanças seguidas = 1 rebuild)
  if (pending) return; pending = true;
  requestAnimationFrame(() => { pending = false; marine.setLoadout(lo); refreshers.forEach((f) => f()); });
}
const section = (title, extra) => {
  const h = el('h2', '', `<span>${title}</span>`); if (extra) h.appendChild(extra);
  ui.appendChild(h); const s = el('div'); ui.appendChild(s); return s;
};

function thumb(srcCanvas, rect, label) {
  const b = el('button', 'opt'); b.title = label;
  const c = document.createElement('canvas'), [x0, y0, x1, y1] = rect; c.width = x1 - x0; c.height = y1 - y0;
  c.getContext('2d').drawImage(srcCanvas, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height);
  b.appendChild(c); return b;
}

// preset: todas as peças de um capítulo
{
  const s = section('Chapter preset'), strip = el('div', 'strip'); s.appendChild(strip);
  for (const ch of A.manifest.chapters) {
    const b = el('button', 'chip', CHAPTER_NAMES[ch]);
    b.onclick = () => { lo = { ...defaultLoadout(ch), show: { ...lo.show }, shape: { ...lo.shape } }; apply(); };
    strip.appendChild(b);
  }
}
// peças: tira de miniaturas por peça (de qual capítulo vem)
for (const part of PART_KEYS) {
  let extra = null;
  if (HIDEABLE.includes(part)) {
    extra = el('label', 'chk', '<input type="checkbox"> show');
    const cb = extra.firstChild; cb.onchange = () => { lo.show[part] = cb.checked; apply(); };
    refreshers.push(() => { cb.checked = lo.show[part] !== false; });
  }
  const s = section(PART_LABEL[part], extra);
  if (SLOTS.includes(part)) { // formato (malha) da peça
    const shapes = el('div', 'strip'); shapes.style.marginBottom = '6px'; s.appendChild(shapes);
    const chips = [['standard', 'Standard', true], ...A.bySlot[part].filter((v) => !v.id.endsWith('_standard')).map((v) => [v.id, v.label, v.tex === 'space_marine_unit'])].map(([id, label, usesChapter]) => {
      const b = el('button', 'chip', label); b.title = usesChapter ? 'uses the chapter texture below' : 'fixed texture (colour only)';
      b.onclick = () => { lo.shape[part] = id; apply(); }; shapes.appendChild(b); return [id, b];
    });
    refreshers.push(() => chips.forEach(([id, b]) => b.classList.toggle('on', (lo.shape[part] || 'standard') === id)));
    var strip = el('div', 'strip'); s.appendChild(strip);
    refreshers.push(() => { const v = A.variants[lo.shape[part]]; strip.style.opacity = v && v.tex !== 'space_marine_unit' ? 0.3 : 1; });
  } else { var strip = el('div', 'strip'); s.appendChild(strip); }
  const btns = A.manifest.chapters.map((ch) => {
    const b = thumb(A.atlas[ch], A.vmask[`${part}_standard`]?.rect || A.manifest.parts[part].rect, CHAPTER_NAMES[ch]);
    b.onclick = () => { lo.parts[part] = ch; apply(); };
    strip.appendChild(b); return [ch, b];
  });
  refreshers.push(() => btns.forEach(([ch, b]) => b.classList.toggle('on', lo.parts[part] === ch)));
}
// cores
function colorPicker(title, field, swatches, nullLabel) {
  const clear = el('button', 'chip', nullLabel); const s = section(title, clear), row = el('div', 'row'); s.appendChild(row);
  const sws = swatches.map((c) => { const b = el('button', 'sw'); b.style.background = c; b.onclick = () => { lo[field] = c; apply(); }; row.appendChild(b); return [c, b]; });
  const inp = el('input'); inp.type = 'color'; inp.value = '#888888'; inp.oninput = () => { lo[field] = inp.value; apply(); }; row.appendChild(inp);
  clear.onclick = () => { lo[field] = null; apply(); };
  refreshers.push(() => { clear.classList.toggle('on', !lo[field]); sws.forEach(([c, b]) => b.classList.toggle('on', lo[field] === c)); if (lo[field]) inp.value = lo[field]; });
}
colorPicker('Armour colour', 'armor', SWATCHES.armor, 'original');
colorPicker('Trim (gold)', 'trim', SWATCHES.trim, 'original');
colorPicker('Bolter', 'bolter', SWATCHES.bolter, 'original');
// ombreira esquerda: brasão da casa (badges oficiais do DoW)
{
  const clear = el('button', 'chip', 'chapter default'); const s = section('Left pad emblem (house)', clear), strip = el('div', 'strip'); s.appendChild(strip);
  const btns = A.badgeIds.filter((id) => id.startsWith('space_marine_race/')).map((id) => {
    const b = thumb(A.badge[id], [0, 0, 64, 64], id.split('/')[1]);
    b.style.background = '#2a2d33'; b.onclick = () => { lo.emblem = id; apply(); }; strip.appendChild(b); return [id, b];
  });
  clear.onclick = () => { lo.emblem = null; apply(); };
  refreshers.push(() => { clear.classList.toggle('on', !lo.emblem); btns.forEach(([id, b]) => b.classList.toggle('on', lo.emblem === id)); });
}
colorPicker('Left emblem colour', 'emblemColor', SWATCHES.emblem, 'original');
// ombreira direita: marcações (seta, X)
{
  const clear = el('button', 'chip', 'original'); const s = section('Right pad marking', clear), strip = el('div', 'strip'); s.appendChild(strip);
  const btns = A.markIds.map((id) => {
    const b = thumb(A.mark[id], [0, 0, A.mark[id].width, A.mark[id].height], id);
    b.style.background = '#2a3a70'; b.onclick = () => { lo.mark = id; apply(); }; strip.appendChild(b); return [id, b];
  });
  clear.onclick = () => { lo.mark = null; apply(); };
  refreshers.push(() => { clear.classList.toggle('on', !lo.mark); btns.forEach(([id, b]) => b.classList.toggle('on', lo.mark === id)); });
}
colorPicker('Right marking colour', 'markColor', SWATCHES.emblem, 'white');

document.getElementById('rand').onclick = () => { lo = randomLoadout(); apply(); };
document.getElementById('reset').onclick = () => { lo = defaultLoadout(); apply(); };
document.getElementById('save').onclick = (e) => { saveLoadout(lo); e.target.textContent = 'Saved ✓'; setTimeout(() => { e.target.textContent = 'Save'; }, 1200); };
apply();
window.__marineCustom = { get lo() { return lo; }, set lo(v) { lo = v; apply(); }, marine, renderer, view(y, d, ty = null) { spin = 0; yaw = y; if (d) dist = d; lookY = ty; } }; // depuração
