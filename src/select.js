import * as THREE from 'three';
import { psxMaterial } from './psx.js';
import { createEnv } from './env.js';

// Seletor de herói: os marines ficam em UMA fileira (2,4 m entre eles, nunca sobrepostos) num descampado fora da
// cidade; a câmera desliza até o selecionado e enquadra ele e os vizinhos. Clique na silhueta (ou setas) para escolher.
// Duas fileiras (Imperium / Chaos), alternadas pelo botão no canto.
const SZ = 230;            // palco bem além do horizonte da cidade (torres chegam a ~170 m do centro)
const GY = 0.04;           // chão do palco 4 cm acima do piso do mundo (sem z-fighting entre os dois planos)
const SPACING = 2.4;       // distância lateral entre marines vizinhos
const FOV = 40;
const CAM_D = 9.0;         // distância da câmera à fileira
const DIM = 0.55, HOVER = 0.85, SEL = 1.0;

export class HeroSelect {
  constructor(scene, camera, canvas, chapters, createMarine, { onSelect, onConfirm, env } = {}) {
    this.env = env;
    this.scene = scene; this.camera = camera; this.canvas = canvas;
    this.chapters = chapters; this.onSelect = onSelect; this.onConfirm = onConfirm;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.side = 'loyalist';
    this.selected = null; this.hover = null;
    this.entries = {};       // key -> { marine, hit, mats, base, applied, side }
    this.hitMeshes = [];
    this.ray = new THREE.Raycaster();
    this.ptr = new THREE.Vector2(9, 9);
    this.active = false;
    this.fl = [];
    this.fires = [];
    this.camX = 0; this.snap = true;

    this._buildStage();
    for (const side of ['loyalist', 'chaos']) {
      const keys = Object.keys(chapters).filter((k) => chapters[k].side === side);
      keys.forEach((key, i) => {
        const marine = createMarine(chapters[key]);
        const n = keys.length;
        const x = (i - (n - 1) / 2) * SPACING;
        marine.root.position.set(x, GY, SZ);
        const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 2.5, 8),
          new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.y = 1.25; hit.userData.key = key;
        marine.root.add(hit);
        this.hitMeshes.push(hit);
        const mats = [], base = [];
        marine.root.traverse((o) => { if (o.isMesh && o !== hit) { mats.push(o.material); base.push(o.material.color.clone()); } });
        this.group.add(marine.root, marine.shadow);
        this.entries[key] = { marine, hit, mats, base, applied: -1, bright: DIM, side, order: i, n };
      });
    }

    canvas.addEventListener('pointermove', (e) => this._move(e));
    canvas.addEventListener('pointerdown', (e) => this._move(e));
    canvas.addEventListener('click', () => { if (this.active && this.hover) this.select(this.hover); });
    canvas.addEventListener('dblclick', () => { if (this.active && this.hover) { this.select(this.hover); this.onConfirm?.(); } });
    this.setSide('loyalist');
  }

  // Palco: descampado de terra com muralha em ruínas ao fundo (módulos do DoW), blindados destruídos, contêineres, sacos de areia,
  // postes e fogueiras. Só visual (sem colisão), tudo peças e texturas do DoW.
  _buildStage() {
    const g = this.group, env = this.env;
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
    const fz = SZ - 5.5;
    for (const fx of [-9, 0, 9]) {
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
    // faixa livre atrás dos marines: nenhum asset (pela pegada real) invade a fileira (|x| <= 15, z >= SZ-2.5)
    const clear = (name, x, z, yaw, o) => {
      const [fx, fz] = E.footprint(name, yaw, o?.scale || 1);
      const hz = fz / 2 + 0.3;
      return Math.abs(x) - fx / 2 < 15 && z + hz > SZ - 2.5 ? SZ - 2.5 - hz : z;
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

  _move(e) {
    const r = this.canvas.getBoundingClientRect();
    this.ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  setSide(side) {
    this.side = side;
    this.snap = true;
    for (const [k, en] of Object.entries(this.entries)) en.marine.root.visible = en.marine.shadow.visible = en.side === side;
    if (!this.selected || this.entries[this.selected].side !== side) {
      const first = Object.keys(this.entries).find((k) => this.entries[k].side === side);
      this.select(first);
    }
  }

  select(key) {
    this.selected = key;
    const ch = this.chapters[key];
    if (this.entries[key].side !== this.side) this.setSide(this.entries[key].side);
    this.onSelect?.(key, ch);
  }

  step(dir) { // setas: próximo/anterior dentro da facção
    const keys = Object.keys(this.entries).filter((k) => this.entries[k].side === this.side);
    const i = keys.indexOf(this.selected);
    this.select(keys[(i + dir + keys.length) % keys.length]);
  }

  show(on) {
    this.active = on;
    this.snap = true;
    this.group.visible = on;
    this.canvas.style.cursor = '';
  }

  update(dt, t) {
    if (!this.active) return;
    // câmera: desliza até o selecionado (enquadra ele e ~2 vizinhos de cada lado)
    const cam = this.camera;
    if (cam.fov !== FOV) { cam.fov = FOV; cam.updateProjectionMatrix(); }
    const tx = this.entries[this.selected]?.marine.root.position.x ?? 0;
    this.camX = this.snap ? tx : this.camX + (tx - this.camX) * Math.min(1, dt * 4);
    this.snap = false;
    cam.position.set(this.camX + Math.sin(t * 0.25) * 0.2, 1.7, SZ + CAM_D);
    cam.lookAt(this.camX, 1.45, SZ);

    // hover por raycast nas silhuetas
    this.ray.setFromCamera(this.ptr, cam);
    const vis = this.hitMeshes.filter((h) => this.entries[h.userData.key].side === this.side);
    const hit = this.ray.intersectObjects(vis, false)[0];
    this.hover = hit ? hit.object.userData.key : null;
    this.canvas.style.cursor = this.hover ? 'pointer' : '';

    for (const [key, en] of Object.entries(this.entries)) {
      if (en.side !== this.side) continue;
      const sel = key === this.selected;
      // olham para a câmera (metade do ângulo, para a fileira não ficar rígida)
      const root = en.marine.root;
      const yawWant = 0.5 * Math.atan2(this.camX - root.position.x, CAM_D);
      root.rotation.y += (yawWant - root.rotation.y) * Math.min(1, dt * 6);
      en.marine.update(dt, { speed: 0, moveRel: 0, grounded: true, groundY: GY, firing: false, ads: sel, aimPoint: null });
      const want = sel ? SEL : key === this.hover ? HOVER : DIM;
      en.bright += (want - en.bright) * Math.min(1, dt * 10);
      if (Math.abs(en.bright - en.applied) > 0.004) {
        en.applied = en.bright;
        en.mats.forEach((m, i) => m.color.copy(en.base[i]).multiplyScalar(en.bright));
      }
    }
    for (const f of this.fl) f.scale.set(1 + Math.sin(t * 11 + f.position.y * 7) * 0.12, 1 + Math.sin(t * 8 + f.position.y * 5) * 0.2, 1);
    this.fires.forEach((l, i) => { l.intensity = 22 + Math.sin(t * 13 + i * 2) * 3 + Math.sin(t * 7.3 + i) * 2.5; });
  }
}
