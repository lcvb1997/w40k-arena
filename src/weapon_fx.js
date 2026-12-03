// Efeitos da Meltagun e da Multi-melta: o tiro é um estrondo de escopeta pesada que derrete tudo no caminho (cone de fogo, bolhas de fogo, gotas de metal
// derretido, fumaça, respingo e poça incandescente onde bate). A multi-melta é a versão maior (cone mais largo, mais fogo, brilho mais branco).
// Aproximação em three.js (sprites aditivos) dos efeitos do DoW (scripts de partículas em tools/dow/fx_melta/, texturas em public/fx/melta/tex/ por
// tools/dow/extract_melta_fx.py): meltagun_combo / melta_fire_combo / multimelta_impact. Não interpreta o Lua do DoW.
import * as THREE from 'three';

const BASE = import.meta.env.BASE_URL;
const loader = new THREE.TextureLoader();
const texCache = {};
function tex(name) {
  if (!texCache[name]) { const t = loader.load(name.startsWith('blood_') ? `${BASE}fx/blood/${name}.png` : `${BASE}fx/melta/tex/${name}.png`); t.colorSpace = THREE.SRGBColorSpace; texCache[name] = t; }
  return texCache[name];
}
const ORANGE = new THREE.Color(1.0, 0.5, 0.12), HOT = new THREE.Color(1.0, 0.85, 0.55), WHITE = new THREE.Color(1, 1, 1);
// Paleta por lado: Imperium = fogo amarelo-alaranjado (a textura do DoW é plasma roxo; a versão em cinza fire_puff4_o é tingida); Caos = plasma roxo original
const PAL = {
  loyal: { puff: 'fire_puff4_o', main: ORANGE, hot: HOT, glow: ORANGE, light: 0xff9a28 },
  chaos: { puff: 'fire_puff4', main: new THREE.Color(1, 1, 1), hot: new THREE.Color(0.85, 0.6, 1.0), glow: new THREE.Color(0.62, 0.3, 1.0), light: 0x9a4cff },
};
let pal = PAL.loyal;
const add = (map, color = WHITE, opacity = 1) => ({ map, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
const _d = new THREE.Vector3(), _m = new THREE.Vector3(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s1 = new THREE.Vector3(), _s2 = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0), _zero = new THREE.Vector3();

// Presets do estrondo. spread = tangente do meio ângulo do cone (acompanha WEAPONS[id].cone); puffs/drops = quantidade de bolhas de fogo e gotas;
// size = escala das bolhas; life = duração do cone; flash = tamanho do clarão na boca; light = intensidade da luz; hot = fração das bolhas brancas/amarelas
const BLAST = {
  meltagun:   { spread: Math.tan(11 * Math.PI / 180), puffs: 30, drops: 36, size: 1.0, life: 0.26, flash: 1.6, light: 16, hot: 0.34, smoke: 7, pool: 1.6 },
  multimelta: { spread: Math.tan(16 * Math.PI / 180), puffs: 64, drops: 70, size: 1.5, life: 0.36, flash: 2.6, light: 28, hot: 0.55, smoke: 14, pool: 2.6 },
};

export class WeaponFx {
  constructor(scene) {
    this.scene = scene; this.parts = [];
    // casca de cone (vértice na boca) que se abre e some; o resto do estrondo são partículas
    const cg = new THREE.ConeGeometry(1, 1, 24, 1, true); cg.translate(0, -0.5, 0);   // vértice na origem, base em y = -1
    this.cone = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ ...add(tex('fire_puff4'), ORANGE, 0), side: THREE.DoubleSide }));
    this.cone.visible = false; this.cone.frustumCulled = false; scene.add(this.cone);
    this.coneT = 0; this.coneLife = 0.26; this.coneLen = 8; this.coneRatio = 0.2; this.coneWhite = 0;
    this.light = new THREE.PointLight(0xff7a22, 0, 10); scene.add(this.light); this.lightT = 0; this._vent = 0;   // brilho que ilumina o cenário
    this.flashT = 0; this.flashLife = 0.12; this.flash = new THREE.Sprite(new THREE.SpriteMaterial(add(tex('spark_02'), HOT))); this.flash.visible = false; scene.add(this.flash);
  }

  // partícula de sprite (fogo, brasa, fumaça): vel em m/s, g = gravidade, grow = aumento de tamanho por segundo
  _emit(name, color, pos, vel, size, life, { g = 0, grow = 0, additive = true, opacity = 1 } = {}) {
    const mat = new THREE.SpriteMaterial(additive ? add(tex(name), color, opacity) : { map: tex(name), color, transparent: true, opacity, depthWrite: false, fog: false });
    const s = new THREE.Sprite(mat); s.position.copy(pos); s.scale.setScalar(size); this.scene.add(s);
    this.parts.push({ s, vel: vel.clone(), life, max: life, size, g, grow, opacity });
  }
  sparks(pos, normal, n, speed = 4) {
    for (let i = 0; i < n; i++) {
      _m.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).addScaledVector(normal, 1.2).normalize().multiplyScalar(speed * (0.4 + Math.random()));
      this._emit('spark03', Math.random() < 0.5 ? pal.hot : pal.main, pos, _m, 0.07 + Math.random() * 0.06, 0.25 + Math.random() * 0.4, { g: 7 });
    }
  }
  puff(pos, normal, size = 0.5) {   // bolha de fogo que sobe
    _m.set((Math.random() - 0.5) * 0.6, 0.6 + Math.random() * 0.8, (Math.random() - 0.5) * 0.6).addScaledVector(normal, 0.5);
    this._emit(pal.puff, pal.main, pos, _m, size, 0.5 + Math.random() * 0.3, { grow: size * 1.4, opacity: 0.8 });
  }

  // vapor saindo do cano enquanto a arma está superaquecida e ventilando (chame a cada quadro; on=false zera)
  vent(on, pos, dir, dt) {
    if (!on) { this._vent = 0; return; }
    this._vent += dt * 26;
    while (this._vent >= 1) {
      this._vent--;
      _m.copy(dir).multiplyScalar(0.8 + Math.random() * 0.9); _m.y += 0.6 + Math.random() * 0.6; _m.x += (Math.random() - 0.5) * 0.4; _m.z += (Math.random() - 0.5) * 0.4;
      this._emit('veh_smoke', new THREE.Color(0.78, 0.8, 0.82), pos, _m, 0.22, 0.9 + Math.random() * 0.5, { grow: 0.45, additive: false, opacity: 0.55 });
    }
  }

  // Um tiro de meltagun ('meltagun') ou de multi-melta ('multimelta'): `from` = boca do cano, `to` = fim do alcance visual, hit/normal = onde bate (chão, parede, alvo)
  fireBlast(id, from, to, hit, normal, chaos = false) {
    const P = BLAST[id] || BLAST.meltagun; pal = chaos ? PAL.chaos : PAL.loyal;
    _d.subVectors(to, from); const len = Math.max(1, _d.length()); _d.divideScalar(len);
    const side = _s1.set(0, 1, 0).cross(_d); if (side.lengthSq() < 1e-4) side.set(1, 0, 0); side.normalize();
    const up = _s2.crossVectors(_d, side).normalize();
    this.cone.position.copy(from); this.cone.quaternion.copy(_q.setFromUnitVectors(_down, _d));
    this.coneLen = len; this.coneLife = P.life; this.coneT = P.life; this.coneRatio = P.spread; this.cone.visible = true;
    this.cone.material.map = tex(pal.puff); this.cone.material.color.copy(id === 'multimelta' ? pal.hot : pal.main); this.light.color.setHex(pal.light); this.flash.material.color.copy(pal.hot);
    this.flashLife = this.flashT = 0.12 + (P.size - 1) * 0.1; this.flash.position.copy(from); this.flash.scale.setScalar(P.flash);
    for (let i = 0; i < P.puffs; i++) {   // bolhas de fogo: viajam à frente e se espalham
      const sp = len / 0.3 * (0.35 + Math.random() * 0.65), a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * P.spread * sp;
      _m.copy(_d).multiplyScalar(sp).addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r);
      _p.copy(from).addScaledVector(_d, 0.15);
      this._emit(pal.puff, Math.random() < P.hot ? pal.hot : pal.main, _p, _m, (0.25 + Math.random() * 0.2) * P.size, 0.22 + Math.random() * 0.16, { grow: (1.8 + Math.random()) * P.size, opacity: 0.9 });
    }
    for (let i = 0; i < P.drops; i++) {   // gotas de metal derretido: rápidas, caem
      const sp = 22 + Math.random() * 30, a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * P.spread * 1.3 * sp;
      _m.copy(_d).multiplyScalar(sp).addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r);
      this._emit('spark03', Math.random() < 0.5 ? pal.hot : pal.main, from, _m, (0.1 + Math.random() * 0.08) * Math.sqrt(P.size), 0.3 + Math.random() * 0.4, { g: 7 });
    }
    for (let i = 0; i < P.smoke; i++) {   // fumaça que fica no ar ao longo do caminho
      _p.copy(from).addScaledVector(_d, 0.4 + Math.random() * len * 0.6);
      _m.set((Math.random() - 0.5) * 0.5, 0.4 + Math.random() * 0.5, (Math.random() - 0.5) * 0.5);
      this._emit('veh_smoke', new THREE.Color(0.55, 0.5, 0.48), _p, _m, 0.5 * P.size, 1.1 + Math.random() * 0.6, { grow: 1.4 * P.size, additive: false, opacity: 0.45 });
    }
    if (hit) {   // respingo de metal fundido + poça incandescente
      this.sparks(to, normal, Math.round(P.drops * 0.85), 7); this.puff(to, normal, 0.9 * P.size); this.puff(to, normal, 0.65 * P.size);
      _p.copy(to).addScaledVector(normal, 0.04);
      this._emit('env_building_fire_glow_g', pal.glow, _p, _zero, P.pool, 1.8, { opacity: 0.95 });
      this._emit('env_building_fire_glow_g', pal.hot, _p, _zero, P.pool * 0.45, 0.9, { opacity: 1 });
    }
    this.light.position.copy(from).addScaledVector(_d, Math.min(3, len * 0.4)); this.light.intensity = P.light; this.light.distance = 12; this.lightT = 0.3;
  }

  // Chainsword: fumaça escura saindo dos dentes enquanto gira (unit_assault_chainsword_smoke_spray: ~10 partículas/s de VEH_SMOKE_DARK_RING, cinza (141-206), alfa baixo, cone de 65°)
  chainSmoke(pos, dir) {
    _m.set((Math.random() - 0.5) * 1.3, 0.2 + Math.random() * 0.5, (Math.random() - 0.5) * 1.3).addScaledVector(dir, 0.5 + Math.random() * 0.6);
    const c = 0.55 + Math.random() * 0.25;
    this._emit('veh_smoke', new THREE.Color(c, c, c), pos, _m, 0.12 + Math.random() * 0.08, 0.9 + Math.random() * 0.7, { grow: 0.4, additive: false, opacity: 0.32 });
  }
  // Sangue no acerto (impact_blood_hit_1_combo): leque de respingos (BLOOD_SPRAY_ALPHA_1-4, vermelho escuro, mistura normal), anel de sangue (BLOOD_SPEC_RING_1) e gotas com gravidade.
  // pos = onde a lâmina bate; dir = direção do golpe (do atacante para o alvo)
  blood(pos, dir) {
    for (let i = 0; i < 9; i++) {
      _m.set((Math.random() - 0.5) * 2.2, Math.random() * 1.6 - 0.2, (Math.random() - 0.5) * 2.2).addScaledVector(dir, 0.8 + Math.random() * 1.4);
      const r = 0.35 + Math.random() * 0.4;
      this._emit(`blood_spray_alpha_${1 + Math.floor(Math.random() * 4)}`, new THREE.Color(r, 0.02, 0.02), pos, _m, 0.22 + Math.random() * 0.2, 0.45 + Math.random() * 0.3, { g: 4, grow: 0.5, additive: false, opacity: 0.95 });
    }
    for (let i = 0; i < 14; i++) {   // gotas
      _m.set((Math.random() - 0.5) * 3.2, Math.random() * 2.6, (Math.random() - 0.5) * 3.2).addScaledVector(dir, 1 + Math.random() * 2.2);
      this._emit('blood_spray_alpha_1', new THREE.Color(0.42, 0.01, 0.01), pos, _m, 0.05 + Math.random() * 0.05, 0.5 + Math.random() * 0.4, { g: 9, additive: false, opacity: 1 });
    }
    this._emit('blood_spec_ring_1', new THREE.Color(0.55, 0.02, 0.02), pos, _zero, 0.18, 0.5, { grow: 0.9, additive: false, opacity: 0.8 });
  }

  update(dt) {
    if (this.coneT > 0) {
      this.coneT -= dt; const k = Math.max(0, this.coneT / this.coneLife), e = 1 - k;   // e: 0 -> 1 (o cone se abre)
      const R = this.coneLen * this.coneRatio * (0.25 + 0.75 * e);
      this.cone.scale.set(R, this.coneLen * (0.45 + 0.55 * Math.min(1, e * 2.5)), R);
      this.cone.material.opacity = k * 0.85; if (this.coneT <= 0) this.cone.visible = false;
    }
    if (this.lightT > 0) { this.lightT -= dt; this.light.intensity = Math.max(0, this.light.intensity - dt * 70); } else this.light.intensity = 0;
    if (this.flashT > 0) { this.flashT -= dt; this.flash.visible = this.flashT > 0; this.flash.material.rotation += dt * 9; this.flash.material.opacity = Math.max(0, this.flashT / this.flashLife); } else this.flash.visible = false;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i]; p.life -= dt;
      if (p.life <= 0) { this.scene.remove(p.s); p.s.material.dispose(); this.parts.splice(i, 1); continue; }
      p.vel.y -= p.g * dt; p.s.position.addScaledVector(p.vel, dt);
      const k = p.life / p.max; p.s.scale.setScalar(p.size + p.grow * (1 - k)); p.s.material.opacity = p.opacity * (k < 0.5 ? k * 2 : 1);
    }
  }
  clear() {
    this.cone.visible = false; this.coneT = 0; this.lightT = 0; this.light.intensity = 0; this.flash.visible = false; this.flashT = 0;
    for (const p of this.parts) { this.scene.remove(p.s); p.s.material.dispose(); }
    this.parts.length = 0;
  }
}
