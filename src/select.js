import * as THREE from 'three';
import { psxMaterial } from './psx.js';
import { createEnv } from './env.js';

// Seletor de herói, um pódio por facção (botão no canto alterna Imperium / Chaos): os capítulos ficam num pódio de pedra, lado a lado em zigue-zague
// (fileira da frente no chão, fileira de trás na plataforma, nos vãos), cada um com o banner do capítulo pendurado em cima.
// A câmera começa fixa enquadrando todos. Clicar num marine (ou no banner, ou ENTER) dá zoom: ele fica à esquerda, na pose de arma, e a
// descrição aparece à direita (painel HTML). ESC / botão voltar / onFocus(false) retornam à visão geral; setas trocam de marine.
const SZ = 230;            // palco bem além do horizonte da cidade (torres chegam a ~170 m do centro)
const GY = 0.04;           // chão do palco 4 cm acima do piso do mundo (sem z-fighting entre os dois planos)
const SLOT = 1.35;         // distância lateral entre marines consecutivos na ordem da tela (frente e trás se alternam => 2,7 m na mesma fileira)
const PLAT_H = 0.7;        // altura da plataforma de trás
const FRONT_Z = SZ + 0.6, BACK_Z = SZ - 2.0;
const BAN_W = 0.95, BAN_H = 1.7, BAN_BOTTOM = 2.85;   // estandarte: pano de 0,95 x 1,7 m, borda de baixo a 2,85 m acima do chão do marine
const FOCUS_D = 4.3;       // distância da câmera ao marine focado
const FOV = 40;
const SPAN_PAD = 5;        // folga (m) além da largura do pódio que a câmera enquadra
const SPAN_V = 9;          // altura (m) que a câmera enquadra (chão até o topo dos estandartes)
const DIM = 0.55, HOVER = 0.85, SEL = 1.0;

// cor do pano do banner e cor do brasão (null = brasão com as cores originais do DoW)
const BANNER = {
  ultramarines: [0x2149b3, 0xe0b83a], bloodravens: [0x8a1414, 0xd8d0b0], bloodangels: [0xa01616, 0xe0b83a],
  darkangels: [0x1f4a2a, 0xd8d0b0], spacewolves: [0x7d8a96, 0x15191d], imperialfists: [0xd0a81a, 0x111111],
  ravenguard: [0x1a1a1f, 0xf0f0f0], whitescars: [0xe8e8e8, null], salamanders: [0x1f7a3a, 0x111111],
  ironhands: [0x3a3d42, 0xd0d0d0], blacktemplars: [0x141416, 0xe8e8e8],
};
const BADGE_FILE = { blacktemplars: 'blacktemplar' };
// Caos: pano escuro (cor da legião escurecida), friso e brasão na cor de detalhe; arquivo do badge do DoW por legião (null = sem badge, desenha a estrela)
const CHAOS_BADGE = { alphalegion: 'alphalegion', blacklegion: 'blacklegion', wordbearers: 'wordbearers', ironwarriors: 'ironwarriors',
  nightlords: 'nightlords', emperorschildren: 'empororschildren', worldeaters: 'worldeaters', deathguard: 'nurgle', thousandsons: null };
// símbolos desenhados do Caos
function chaosStar(g, cx, cy, R, col) {   // estrela de oito setas
  g.fillStyle = col;
  for (let k = 0; k < 8; k++) {
    g.save(); g.translate(cx, cy); g.rotate(k * Math.PI / 4);
    g.fillRect(-1.3, -R * 0.62, 2.6, R * 0.5);                                           // haste
    g.beginPath(); g.moveTo(-R * 0.2, -R * 0.62); g.lineTo(0, -R); g.lineTo(R * 0.2, -R * 0.62); g.closePath(); g.fill();   // ponta
    g.restore();
  }
}
const SYMBOL = {
  blacklegion(g, cx, cy, R, fg) {   // Olho de Horus no centro da estrela do Caos
    chaosStar(g, cx, cy, R, hex(fg));
    g.fillStyle = '#12090a'; g.beginPath(); g.arc(cx, cy, R * 0.34, 0, 7); g.fill();
    g.fillStyle = '#d8483c'; g.beginPath(); g.ellipse(cx, cy, R * 0.3, R * 0.17, 0, 0, 7); g.fill();
    g.fillStyle = '#12090a'; g.beginPath(); g.arc(cx, cy, R * 0.08, 0, 7); g.fill();
  },
  thousandsons(g, cx, cy, R, fg) {   // olho de Magnus: amêndoa dourada, íris azul e pupila
    g.fillStyle = hex(fg); g.beginPath(); g.moveTo(cx - R * 0.85, cy);
    g.quadraticCurveTo(cx, cy - R * 0.95, cx + R * 0.85, cy); g.quadraticCurveTo(cx, cy + R * 0.95, cx - R * 0.85, cy); g.fill();
    g.fillStyle = '#1b3a8a'; g.beginPath(); g.arc(cx, cy, R * 0.36, 0, 7); g.fill();
    g.fillStyle = '#05080f'; g.beginPath(); g.arc(cx, cy, R * 0.14, 0, 7); g.fill();
    g.fillStyle = hex(fg); for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(cx + sx * R * 0.95, cy); g.lineTo(cx + sx * R * 1.15, cy - 2); g.lineTo(cx + sx * R * 1.15, cy + 2); g.fill(); }
  },
};
const shade = (n, k) => { const r = (n >> 16 & 255) * k, g = (n >> 8 & 255) * k, b = (n & 255) * k; return (Math.min(255, r | 0) << 16) | (Math.min(255, g | 0) << 8) | Math.min(255, b | 0); };
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

// banner em pixel (canvas 64x160): pano, friso, brasão e rabo de andorinha (recorte por alpha)
function bannerTexture(ch, key) {
  const chaos = ch.side === 'chaos';
  const [bg, fg] = chaos ? [shade(ch.primary, 0.42), ch.trim] : (BANNER[key] || [0x444444, 0xdddddd]);
  const file = chaos ? CHAOS_BADGE[key] : (BADGE_FILE[key] || key);
  const W = 64, H = 112;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
  const draw = (badge) => {
    g.clearRect(0, 0, W, H);
    g.fillStyle = hex(bg); g.fillRect(0, 0, W, H);
    for (let i = 0; i < W; i++) { g.fillStyle = `rgba(0,0,0,${(0.05 + 0.16 * (0.5 + 0.5 * Math.sin(i * 0.62 + 1))).toFixed(3)})`; g.fillRect(i, 0, 1, H); }   // dobras verticais do tecido
    for (let j = 0; j < H; j += 3) { g.fillStyle = 'rgba(255,255,255,.035)'; g.fillRect(0, j, W, 1); }                                       // trama
    g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(0, 0, W, 7);                       // faixa escura da barra
    g.strokeStyle = fg == null ? '#c9a227' : hex(fg); g.lineWidth = 3; g.strokeRect(4.5, 10.5, W - 9, H - 22);   // friso
    if (chaos && SYMBOL[key]) {   // legiões cujo badge do DoW não serve (Black Legion = mancha amarela; Thousand Sons = sem badge): símbolo desenhado, dourado sobre disco escuro
      const cx = W / 2, cy = 46, R = 22;
      g.fillStyle = hex(shade(bg, 1.6)); g.beginPath(); g.arc(cx, cy, R + 3, 0, Math.PI * 2); g.fill();
      g.strokeStyle = hex(fg); g.lineWidth = 2; g.stroke();
      SYMBOL[key](g, cx, cy, R, fg);
    }
    if (badge && !(chaos && SYMBOL[key])) {
      const s = 40, x = (W - s) / 2, y = 26;
      const flipped = (img) => { g.save(); g.translate(x, y + s); g.scale(1, -1); g.drawImage(img, 0, 0, s, s); g.restore(); };   // os badges do DoW vêm de cabeça para baixo
      if (chaos) {   // Caos: disco claro atrás e o badge do DoW com as cores originais (pintar de uma cor só apagava os detalhes)
        g.fillStyle = hex(shade(bg, 2.1)); g.beginPath(); g.arc(32, y + s / 2, s / 2 + 3, 0, Math.PI * 2); g.fill();
        g.strokeStyle = hex(fg); g.lineWidth = 2; g.stroke();
        flipped(badge);
      } else if (fg == null) flipped(badge);
      else {
        const t = document.createElement('canvas'); t.width = t.height = 64;
        const tg = t.getContext('2d'); tg.drawImage(badge, 0, 0);
        tg.globalCompositeOperation = 'source-in'; tg.fillStyle = hex(fg); tg.fillRect(0, 0, 64, 64);
        flipped(t);
      }
    }
    // rabo de andorinha (apaga um triângulo na base e dentes nas pontas)
    g.globalCompositeOperation = 'destination-out';
    if (chaos) {   // pano surrado: manchas de sujeira/ferrugem, queimado em volta dos furos, furos, bordas laterais comidas e barra em tiras
      let sd = 1234 + key.length * 97 + key.charCodeAt(0); const r = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
      g.globalCompositeOperation = 'source-over';
      for (let i = 0; i < 22; i++) { g.fillStyle = r() < 0.6 ? 'rgba(0,0,0,.22)' : 'rgba(110,40,18,.2)'; g.beginPath(); g.ellipse(r() * W, r() * H, 3 + r() * 9, 3 + r() * 14, r() * 3, 0, 7); g.fill(); }
      const holes = [];
      for (let i = 0; i < 5; i++) holes.push([7 + r() * (W - 14), 74 + r() * 22, 1.1 + r() * 1.7]);   // pequenos, só na parte de baixo (abaixo do brasão)
      const blob = (cx, cy, rad, jit) => { g.beginPath(); for (let k = 0; k < 9; k++) { const a = k * 0.698, rr = rad * (1 - jit + r() * jit * 2); k ? g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr) : g.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } g.closePath(); g.fill(); };
      g.fillStyle = 'rgba(12,6,4,.85)'; for (const [hx, hy, hr] of holes) blob(hx, hy, hr + 1.2, 0.25);          // borda queimada
      g.globalCompositeOperation = 'destination-out';
      for (const [hx, hy, hr] of holes) blob(hx, hy, hr, 0.45);                                                 // furo
      for (let yy = 0; yy < H; yy += 3) { g.fillRect(0, yy, r() * 4.5, 3); g.fillRect(W - r() * 4.5, yy, 5, 3); }   // laterais comidas
      for (let xx = 0; xx < W; xx += 5) { const len = 5 + r() * (r() < 0.3 ? 38 : 20); g.fillRect(xx, H - len, 5 + (r() < 0.4 ? 1 : 0), len); }   // barra rasgada em tiras
    } else {
      g.beginPath(); g.moveTo(0, H - 14); g.lineTo(W / 2, H - 30); g.lineTo(W, H - 14); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  };
  draw(null);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.colorSpace = THREE.SRGBColorSpace;
  const im = new Image();
  im.onload = () => { draw(im); tex.needsUpdate = true; };
  if (file) im.src = `${import.meta.env.BASE_URL}customize/badges/${chaos ? 'chaos_marine_race' : 'space_marine_race'}/${file}.png`;
  return tex;
}

export class HeroSelect {
  constructor(scene, camera, canvas, chapters, createMarine, { onSelect, onConfirm, onFocus, env } = {}) {
    this.env = env;
    this.scene = scene; this.camera = camera; this.canvas = canvas;
    this.chapters = chapters; this.onSelect = onSelect; this.onConfirm = onConfirm;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.selected = null; this.hover = null;
    this.entries = {};       // key -> { marine, hit, mats, base, applied, side }
    this.hitMeshes = [];
    this.ray = new THREE.Raycaster();
    this.ptr = new THREE.Vector2(9, 9);
    this.active = false;
    this.fl = [];
    this.fires = [];
    this.focus = false; this.onFocus = onFocus;
    this.cpos = new THREE.Vector3(); this.clook = new THREE.Vector3(); this.snap = true;

    this.side = 'loyalist';
    this.stages = {};
    this.counts = {};
    for (const side of ['loyalist', 'chaos']) {
      const keys = Object.keys(chapters).filter((k) => chapters[k].side === side);
      this.counts[side] = keys.length;
      const stage = this.stages[side] = new THREE.Group();
      this.group.add(stage);
      if (side === 'loyalist') this._buildStage(stage, keys.length); else this._buildChaosStage(stage, keys.length);
      this._addMarines(side, keys, stage, createMarine);
    }
    canvas.addEventListener('pointermove', (e) => this._move(e));
    canvas.addEventListener('pointerdown', (e) => this._move(e));
    canvas.addEventListener('click', () => { if (this.active && this.hover) { this.select(this.hover); this.setFocus(true); } });
    this.setSide('loyalist');
  }

  _addMarines(side, keys, stage, createMarine) {
    const chapters = this.chapters, n = keys.length;
    keys.forEach((key, i) => {
      const front = i % 2 === 0;                                  // pares na frente (no chão), ímpares atrás (na plataforma)
      const x = (i - (n - 1) / 2) * SLOT;
      const gy = front ? GY : GY + PLAT_H;
      const marine = createMarine(chapters[key]);
      marine.root.position.set(x, gy, front ? FRONT_Z : BACK_Z);
      const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 2.5, 8), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.y = 1.25; hit.userData.key = key;
      marine.root.add(hit);
      this.hitMeshes.push(hit);
      const mats = [], base = [];
      marine.root.traverse((o) => { if (o.isMesh && o !== hit) { mats.push(o.material); base.push(o.material.color.clone()); } });
      this.group.add(marine.root, marine.shadow);
      // estandarte: haste fincada atrás do marine, travessa no alto e o banner pendurado, tudo no x/z dele
      const bm = new THREE.MeshBasicMaterial({ map: bannerTexture(chapters[key], key), alphaTest: 0.5, side: THREE.DoubleSide, fog: false });
      const bz = marine.root.position.z - 0.6, by = gy + BAN_BOTTOM + BAN_H / 2, top = gy + BAN_BOTTOM + BAN_H + 0.08;
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(BAN_W, BAN_H, 6, 8), bm);
      banner.position.set(x, by, bz + 0.12);   // o balanço do pano é de até ±5,5 cm: 12 cm à frente da haste (raio 4,5 cm) ele nunca a atravessa
      banner.userData.key = key;
      const chaos = side === 'chaos';
      const trim = new THREE.MeshBasicMaterial({ color: chaos ? 0x8a7a5a : 0xc9a227, fog: false }), dark = new THREE.MeshBasicMaterial({ color: chaos ? 0x121014 : 0x2a2018, fog: false });
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, top + 0.3 - gy, 6), dark);
      pole.position.set(x, gy + (top + 0.3 - gy) / 2, bz);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, BAN_W + 0.2, 6), trim);
      bar.rotation.z = Math.PI / 2; bar.position.set(x, top - 0.06, bz + 0.07);   // travessa encostada na haste e passando rente à borda de cima do pano
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.26, 6), trim);
      tip.position.set(x, top + 0.3 + 0.1, bz);
      this.group.add(banner, pole, bar, tip);
      this.hitMeshes.push(banner);
      this.entries[key] = { marine, hit, mats, base, applied: -1, bright: DIM, side, order: i, n, gy, banner, extras: [banner, pole, bar, tip, marine.shadow] };
    });
  }


  // Palco: descampado de terra com muralha em ruínas ao fundo (módulos do DoW), blindados destruídos, contêineres, sacos de areia,
  // postes e fogueiras. Só visual (sem colisão), tudo peças e texturas do DoW.
  _buildStage(g, n) {
    const env = this.env;
    const E = createEnv(g, { add() {} }, env);
    let seed = 77;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const R = (lo, hi) => lo + rnd() * (hi - lo);
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const yawAny = () => Math.floor(rnd() * 4);
    const V = { collide: false };

    // chão: textura de terra/cascalho do DoW repetida
    const im = env.tex?.det_gravel;
    let map = null;
    if (im) {
      map = new THREE.Texture(im);
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(24, 24);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      map.needsUpdate = true;
    }
    const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 28), psxMaterial(map ? { map } : { color: 0x5c5242 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(0, GY, SZ);
    g.add(ground);

    this._podium(g, n, 0x9a9288);

    // muralha ao fundo, voltada para a câmera (+z), com um portão aberto no meio; segunda fileira mais alta atrás
    const THIN = ['warehouse01_wall_01', 'warehouse01_wall_02', 'warehouse01_wall_03', 'gothic_slums_06', 'gothic_slums_doorpiece_01',
      'gothic_slums_doorpiece_03', 'factory_wall_02', 'habblock_apartment_wall_01'];
    for (const [from, to] of [[-40, -5], [5, 40]]) {
      for (let c = from; to - c > 0.4;) {
        const rem = to - c, cands = THIN.filter((n) => E.mod(n).L <= rem + 0.15);
        if (!cands.length) break;
        const n = pick(cands), L = E.mod(n).L;
        E.wallPiece(n, 'S', c + L / 2, SZ - 14, V);
        c += L;
      }
    }
    for (let c = -50; c < 50;) {
      const n = pick(['cathedral_wall_01', 'cathedral_wall_02', 'cathedral_brokenwall_01', 'cathedral_corner_03', 'gothic_slums_02', 'factory_wall_04', 'smoke_stack_00']);
      const L = E.mod(n).L;
      E.wallPiece(n, 'S', c + L / 2, SZ - 36, V);
      c += L + R(2, 8);
    }
    // laterais: muros baixos de tijolo
    for (const sx of [-1, 1]) {
      for (let z = SZ - 12; z < SZ + 8;) {
        const n = pick(['barracks_wall_03', 'barracks_wall_04']), L = E.mod(n).L;
        E.wallPiece(n, sx < 0 ? 'W' : 'E', z + L / 2, sx * 34, V);
        z += L + R(0, 3);
      }
    }
    // atrás da fileira: fogueiras em barris, caixotes, contêineres, destroços, ninhos de sacos de areia, postes
    const fz = SZ - 4.8;
    for (const fx of [-11.5, 11.5]) {
      E.place('dressing_oildrum_01', fx, fz, 0, V);
      const mk = (r, h, c, y) => {
        const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), new THREE.MeshBasicMaterial({ color: c, fog: false }));
        m.position.set(fx, y, fz); g.add(m); this.fl.push(m); return m;
      };
      mk(0.4, 1.0, 0xff6a1a, 1.7); mk(0.25, 0.75, 0xffb43a, 1.62); mk(0.12, 0.45, 0xfff0a0, 1.5);
      const light = new THREE.PointLight(0xff8a3a, 22, 16, 1.6);
      light.position.set(fx, 2.4, fz); g.add(light);
      this.fires.push(light);
    }
    // faixa livre atrás dos marines: nenhum asset (pela pegada real) invade a fileira (|x| <= 13, z >= SZ-6.5)
    const clear = (name, x, z, yaw, o) => {
      const [fx, fz] = E.footprint(name, yaw, o?.scale || 1);
      const hz = fz / 2 + 0.3;
      return Math.abs(x) - fx / 2 < 13 && z + hz > SZ - 6.5 ? SZ - 6.5 - hz : z;
    };
    const PL = (name, x, z, yaw, o) => E.place(name, x, clear(name, x, z, yaw, o), yaw, o);
    const PF = (name, x, z, dx, dz, o) => E.placeFacing(name, x, clear(name, x, z, 0, o), dx, dz, o);
    PL('russ_destroyed_01', -24, SZ - 8, 1, V); PL('chimera_02', 25, SZ - 9, 3, V);
    PL('dressing_sandbags_03', -16, SZ - 8.5, 0, V); PL('dressing_sandbags_04', 17, SZ - 8.5, 0, V);
    PL('dressing_shippingcontainer_01', -29, SZ - 2, 0, V); PL('dressing_shippingcontainer_02', 29.5, SZ - 3, 0, V);
    PL('dressing_woodcrate_01', -5, SZ - 9, 1, V); PL('dressing_woodcrate_01', -4.8, SZ - 9.1, 0, { ...V, y: 1.04 });
    PL('dressing_oildrum_stack', 4.6, SZ - 9, 2, V); PL('dressing_woodcrate_01', 13, SZ - 8.4, 3, V);
    // nada entre a câmera e a fileira: obstáculos ficam atrás dos marines (z < SZ)
    PL('tank_trap_01', -20, SZ - 4, 0, V); PL('tank_trap_01', 20, SZ - 4, 1, V);
    PL('razorwire_01', -12, SZ - 6.5, 0, V); PL('razorwire_01', 12, SZ - 6.5, 0, V);
    PF('dressing_lamppost_01', -13, SZ - 9.5, 0, 1, V); PF('dressing_lamppost_01', 13.5, SZ - 9.5, 0, 1, V);
    PL('gothic_slums_rubble_01', -22, SZ - 3, 0, V); PL('gothic_slums_rubble_02', 22, SZ - 1, 2, V);
    for (let i = 0; i < 6; i++) PL(pick(['dressing_ruble_02', 'dressing_ruble_03', 'cover_roadchunk_01', 'dressing_twistedmetal_01']), R(-30, 30) * (rnd() < 0.5 ? 1 : -1) * 0.8 + 0.01, SZ + R(-8, -2), yawAny(), V);
    E.finish();
    this.stageEnv = E;
  }

  // pódio: plataforma de pedra (fileira de trás) com um degrau na frente (tijolo velho do DoW); largura conforme o nº de marines
  _podium(g, n, tint) {
    const bim = this.env.tex?.bricks_old_01, w = (n - 1) * SLOT + 4.2;
    const stone = (ww, hh) => {
      let m = null;
      if (bim) {
        m = new THREE.Texture(bim); m.wrapS = m.wrapT = THREE.RepeatWrapping; m.repeat.set(ww / 2, hh / 2 + 0.5);
        m.colorSpace = THREE.SRGBColorSpace; m.anisotropy = 4; m.needsUpdate = true;
      }
      return psxMaterial(m ? { map: m, color: tint } : { color: 0x6a645a });
    };
    const plat = new THREE.Mesh(new THREE.BoxGeometry(w, PLAT_H, 3.6), stone(w, PLAT_H));
    plat.position.set(0, GY + PLAT_H / 2, SZ - 2.2);
    const step = new THREE.Mesh(new THREE.BoxGeometry(w + 1.4, PLAT_H / 2, 1.1), stone(w + 1.4, PLAT_H / 2));
    step.position.set(0, GY + PLAT_H / 4, SZ - 0.1);
    g.add(plat, step);
  }

  // Palco do Caos: planície escura sob um céu roxo em redemoinho, a estrela de oito setas atrás do pódio e braseiros vermelhos
  _buildChaosStage(g, n) {
    const env = this.env;
    // céu: domo com textura equirretangular desenhada em canvas (gradiente do horizonte em brasa, nebulosa, redemoinho e estrelas)
    // a câmera enxerga só ~±20° em volta do horizonte: tudo que importa (redemoinho, nebulosa, brasa) fica entre 0° e 20° de elevação
    const W = 2048, H = 1024, c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d');
    let seed = 5; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const D = W / 360;                    // pixels por grau
    const hy = H / 2;                     // linha do horizonte
    const grad = x.createLinearGradient(0, hy - 45 * D, 0, hy + 5 * D);
    grad.addColorStop(0, '#12081f'); grad.addColorStop(0.35, '#3a1260'); grad.addColorStop(0.62, '#8a2a86'); grad.addColorStop(0.86, '#d8483c'); grad.addColorStop(1, '#ff8a4a');
    x.fillStyle = '#0c0508'; x.fillRect(0, 0, W, H);
    x.fillStyle = grad; x.fillRect(0, hy - 45 * D, W, 50 * D);
    x.fillStyle = '#12081f'; x.fillRect(0, 0, W, hy - 45 * D);
    for (let i = 0; i < 160; i++) {   // nebulosa magenta/violeta
      const cx = rnd() * W, cy = hy - (2 + rnd() * 26) * D, r = (4 + rnd() * 9) * D;
      const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      const col = rnd() < 0.55 ? '220,70,190' : '110,50,210';
      rg.addColorStop(0, `rgba(${col},.30)`); rg.addColorStop(1, `rgba(${col},0)`);
      x.fillStyle = rg; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 900; i++) { x.fillStyle = `rgba(255,235,255,${(0.3 + rnd() * 0.7).toFixed(2)})`; const q = rnd() < 0.12 ? 2 : 1; x.fillRect(rnd() * W, hy - rnd() * 40 * D, q, q); }   // estrelas
    const sx = W * 0.75, sy = hy - 13 * D;   // redemoinho: 13° acima do horizonte, na direção da câmera (-z)
    for (let arm = 0; arm < 4; arm++) {
      for (let r = 1; r < 9 * D; r += 1.2) {
        const a = arm * Math.PI / 2 + r * 0.045 / (D / 2.84), px = sx + Math.cos(a) * r * 1.4, py = sy + Math.sin(a) * r, rr = 7 + r * 0.06;
        const rg = x.createRadialGradient(px, py, 0, px, py, rr);
        rg.addColorStop(0, `rgba(255,${210 - r / D * 12 | 0},245,${(0.62 - r / D / 18).toFixed(2)})`); rg.addColorStop(1, 'rgba(230,80,220,0)');
        x.fillStyle = rg; x.fillRect(px - rr, py - rr, 2 * rr, 2 * rr);
      }
    }
    const core = x.createRadialGradient(sx, sy, 0, sx, sy, 3.2 * D);
    core.addColorStop(0, 'rgba(255,252,255,1)'); core.addColorStop(0.35, 'rgba(255,215,245,.85)'); core.addColorStop(1, 'rgba(255,130,230,0)');
    x.fillStyle = core; x.fillRect(sx - 3.2 * D, sy - 3.2 * D, 6.4 * D, 6.4 * D);
    x.fillStyle = '#2a0b16'; x.beginPath(); x.moveTo(0, hy + 2 * D);   // cordilheira escura no horizonte
    for (let i = 0; i <= 180; i++) x.lineTo(i * W / 180, hy - (0.4 + 2.6 * Math.abs(Math.sin(i * 0.37) * Math.sin(i * 0.11 + 1))) * D);
    x.lineTo(W, hy + 2 * D); x.closePath(); x.fill();
    const skyTex = new THREE.CanvasTexture(c); skyTex.colorSpace = THREE.SRGBColorSpace;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(180, 28, 16), new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false }));
    dome.position.set(0, 0, SZ); dome.renderOrder = -0.5;   // o céu cinza do mundo (src/world.js) usa -1 e não escreve profundidade: o meu tem de vir depois para cobrir
    g.add(dome);

    // chão: pedra escura avermelhada (sem neblina, para casar com o céu)
    const im = env.tex?.det_rubble || env.tex?.det_gravel;
    let map = null;
    if (im) { map = new THREE.Texture(im); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(24, 24); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; map.needsUpdate = true; }
    const ground = new THREE.Mesh(new THREE.CircleGeometry(150, 32), psxMaterial({ ...(map ? { map } : {}), color: 0x6a4a52, fog: false }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(0, GY, SZ);
    g.add(ground);
    this._podium(g, n, 0x7a6a74);

    // estrela de oito setas do Caos, atrás do pódio
    const star = new THREE.Group();
    const arrow = new THREE.Shape();
    [[-0.06, 0.1], [0.06, 0.1], [0.06, 0.64], [0.2, 0.64], [0, 1], [-0.2, 0.64], [-0.06, 0.64]].forEach(([px, py], i) => (i ? arrow.lineTo(px, py) : arrow.moveTo(px, py)));
    const sm = new THREE.MeshBasicMaterial({ color: 0x0b090d, fog: false, side: THREE.DoubleSide });
    for (let k = 0; k < 8; k++) { const m = new THREE.Mesh(new THREE.ShapeGeometry(arrow), sm); m.rotation.z = -k * Math.PI / 4; star.add(m); }
    const eye = new THREE.Mesh(new THREE.CircleGeometry(0.1, 20), new THREE.MeshBasicMaterial({ color: 0xd8483c, fog: false }));
    eye.position.z = 0.01; star.add(eye);
    star.scale.setScalar(4.2); star.position.set(0, 5.9, SZ - 8);
    g.add(star);

    // braseiros nas pontas do pódio
    const E = createEnv(g, { add() {} }, env), V = { collide: false }, fz = SZ - 4.8;
    for (const fx of [-1, 1].map((q) => q * ((n - 1) * SLOT / 2 + 3.4))) {
      E.place('dressing_oildrum_01', fx, fz, 0, V);
      const mk = (r, h, col, y) => {
        const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), new THREE.MeshBasicMaterial({ color: col, fog: false }));
        m.position.set(fx, y, fz); g.add(m); this.fl.push(m);
      };
      mk(0.4, 1.0, 0xd8282a, 1.7); mk(0.25, 0.75, 0xff6a3a, 1.62); mk(0.12, 0.45, 0xffd8a0, 1.5);
      const light = new THREE.PointLight(0xff4a3a, 22, 16, 1.6);
      light.position.set(fx, 2.4, fz); g.add(light);
      this.fires.push(light);
    }
    E.finish();
  }

  _move(e) {
    const r = this.canvas.getBoundingClientRect();
    this.ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  // mostra o pódio da facção (marines, estandartes e palco); o selecionado passa a ser o primeiro dela se for da outra
  setSide(side) {
    this.side = side;
    for (const [k, st] of Object.entries(this.stages)) st.visible = k === side;
    this.snap = true;
    if (this.focus) { this.focus = false; this.onFocus?.(false); }
    if (this.entries[this.selected]?.side !== side) this.select(Object.keys(this.entries).find((k) => this.entries[k].side === side));
    else this._applyVisibility();
  }

  select(key) {
    if (!this.entries[key]) return;
    if (this.entries[key].side !== this.side) this.setSide(this.entries[key].side);
    this.selected = key;
    this._applyVisibility();
    this.onSelect?.(key, this.chapters[key]);
  }

  setFocus(on) {
    if (this.focus === on) return;
    this.focus = on;
    const sel = this.entries[this.selected];
    this._applyVisibility();
    this.onFocus?.(on, sel && this.chapters[this.selected]);
  }

  // em foco, quem está na frente do marine escolhido sai da tela (senão tapa a câmera)
  _applyVisibility() {
    const sel = this.entries[this.selected];
    for (const [k, en] of Object.entries(this.entries)) {
      const hide = en.side !== this.side || (this.focus && sel && k !== this.selected && en.marine.root.position.z > sel.marine.root.position.z + 0.5);
      en.marine.root.visible = !hide;
      for (const o of en.extras) o.visible = !hide;
    }
  }

  step(dir) { // setas: próximo/anterior na ordem da tela (esquerda -> direita)
    const keys = Object.keys(this.entries).filter((k) => this.entries[k].side === this.side);
    const i = keys.indexOf(this.selected);
    this.select(keys[(i + dir + keys.length) % keys.length]);
  }

  show(on) {
    this.active = on;
    this.snap = true;
    if (!on || this.focus) { this.focus = false; this._applyVisibility(); this.onFocus?.(false); }
    this.group.visible = on;
    this.canvas.style.cursor = '';
  }

  update(dt, t) {
    if (!this.active) return;
    const cam = this.camera;
    if (cam.fov !== FOV) { cam.fov = FOV; cam.updateProjectionMatrix(); }
    const tanH = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const span = (this.counts[this.side] - 1) * SLOT + 4.2 + SPAN_PAD;
    const dist = Math.max(SPAN_V / (2 * tanH), span / (2 * tanH * cam.aspect));
    let wantPos, wantLook;
    const se = this.entries[this.selected];
    if (this.focus && se) {
      // marine no terço esquerdo da tela: a câmera mira um ponto à direita dele
      const r = se.marine.root.position, shift = 0.4 * FOCUS_D * tanH * cam.aspect;
      wantPos = new THREE.Vector3(r.x + shift, se.gy + 1.55, r.z + FOCUS_D);
      wantLook = new THREE.Vector3(r.x + shift, se.gy + 1.3, r.z);
    } else {
      wantPos = new THREE.Vector3(Math.sin(t * 0.25) * 0.25, 2.6, FRONT_Z + dist);
      wantLook = new THREE.Vector3(0, 2.6, SZ - 1);
    }
    const k = this.snap ? 1 : Math.min(1, dt * 4);
    this.cpos.lerp(wantPos, k); this.clook.lerp(wantLook, k); this.snap = false;
    cam.position.copy(this.cpos); cam.lookAt(this.clook);

    // hover por raycast nos marines e nos banners visíveis
    this.ray.setFromCamera(this.ptr, cam);
    const vis = this.hitMeshes.filter((h) => this.entries[h.userData.key].marine.root.visible);
    const hit = this.ray.intersectObjects(vis, false)[0];
    this.hover = hit ? hit.object.userData.key : null;
    this.canvas.style.cursor = this.hover ? 'pointer' : '';

    for (const [key, en] of Object.entries(this.entries)) {
      if (en.side !== this.side) continue;
      const sel = key === this.selected;
      // olham para a câmera (metade do ângulo, para a fileira não ficar rígida)
      const root = en.marine.root;
      const yawWant = 0.5 * Math.atan2(this.cpos.x - root.position.x, this.cpos.z - root.position.z);
      root.rotation.y += (yawWant - root.rotation.y) * Math.min(1, dt * 6);
      const pos = en.banner.geometry.attributes.position;   // balanço do pano: mais solto embaixo, preso na travessa
      for (let i = 0; i < pos.count; i++) {
        const v = pos.getY(i) / BAN_H + 0.5, u = pos.getX(i);   // v: 0 embaixo, 1 no alto
        pos.setZ(i, Math.sin(u * 6 + t * 1.6 + en.order) * 0.035 * (1 - v) + Math.sin(v * 5 - t * 1.2 + en.order) * 0.02 * (1 - v));
      }
      pos.needsUpdate = true;
      en.marine.update(dt, { speed: 0, moveRel: 0, grounded: true, groundY: en.gy, firing: false, ads: sel && this.focus, aimPoint: null });
      const want = sel ? SEL : key === this.hover ? HOVER : DIM;
      en.bright += (want - en.bright) * Math.min(1, dt * 10);
      if (Math.abs(en.bright - en.applied) > 0.004) {
        en.applied = en.bright;
        en.mats.forEach((m, i) => m.color.copy(en.base[i]).multiplyScalar(en.bright));
        en.banner.material.color.setScalar(0.55 + 0.45 * en.bright);
      }
    }
    for (const f of this.fl) f.scale.set(1 + Math.sin(t * 11 + f.position.y * 7) * 0.12, 1 + Math.sin(t * 8 + f.position.y * 5) * 0.2, 1);
    this.fires.forEach((l, i) => { l.intensity = 22 + Math.sin(t * 13 + i * 2) * 3 + Math.sin(t * 7.3 + i) * 2.5; });
  }
}
