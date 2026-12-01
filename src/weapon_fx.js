// Efeitos da Meltagun e da Multi-melta: feixe, clarão na boca, brasas e fumaça no impacto, vapor da ventilação.
// Aproximação em three.js (sprites aditivos) dos efeitos do DoW (scripts de partículas em tools/dow/fx_melta/, texturas em public/fx/melta/tex/ por
// tools/dow/extract_melta_fx.py): meltagun_combo / melta_fire_combo / multimelta_beam / multimelta_impact. Não interpreta o Lua do DoW.
import * as THREE from 'three';

const BASE = import.meta.env.BASE_URL;
const loader = new THREE.TextureLoader();
const texCache = {};
function tex(name) {
  if (!texCache[name]) { const t = loader.load(`${BASE}fx/melta/tex/${name}.png`); t.colorSpace = THREE.SRGBColorSpace; texCache[name] = t; }
  return texCache[name];
}
const ORANGE = new THREE.Color(1.0, 0.5, 0.12), HOT = new THREE.Color(1.0, 0.85, 0.55), WHITE = new THREE.Color(1, 1, 1);
const add = (map, color = WHITE, opacity = 1) => ({ map, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
const X = new THREE.Vector3(1, 0, 0);
const _d = new THREE.Vector3(), _m = new THREE.Vector3(), _q = new THREE.Quaternion();

// Feixe: dois planos cruzados ao longo do eixo (de qualquer ângulo parece um feixe), textura 'meltabeam' rolando; largura em m.
class Beam {
  constructor(scene) {
    this.group = new THREE.Group(); this.group.visible = false;
    this.map = tex('meltabeam').clone(); this.map.wrapS = THREE.RepeatWrapping; this.map.needsUpdate = true;
    this.mat = new THREE.MeshBasicMaterial({ ...add(this.map, ORANGE), side: THREE.DoubleSide });
    this.core = new THREE.MeshBasicMaterial({ ...add(this.map, WHITE, 0.9), side: THREE.DoubleSide });
    const g = new THREE.PlaneGeometry(1, 1);
    for (const [mat, w] of [[this.mat, 1], [this.core, 0.4]]) for (const r of [0, Math.PI / 2]) {
      const m = new THREE.Mesh(g, mat); m.rotation.x = r; m.userData.w = w; m.frustumCulled = false; this.group.add(m);
    }
    this.glowA = new THREE.Sprite(new THREE.SpriteMaterial(add(tex('env_building_fire_glow'), HOT)));   // boca
    this.glowB = new THREE.Sprite(new THREE.SpriteMaterial(add(tex('env_building_fire_glow'), ORANGE)));  // ponto de impacto
    this.glowA.visible = this.glowB.visible = false;
    scene.add(this.group, this.glowA, this.glowB);
  }
  set(from, to, width, alpha, scroll, hit) {
    _d.subVectors(to, from); const len = Math.max(0.01, _d.length()); _d.divideScalar(len);
    this.group.position.copy(from).addScaledVector(_d, len / 2); this.group.quaternion.copy(_q.setFromUnitVectors(X, _d));
    for (const m of this.group.children) m.scale.set(len, width * m.userData.w, 1);
    this.map.repeat.x = Math.max(1, len / 1.6); this.map.offset.x -= scroll;
    this.mat.opacity = alpha; this.core.opacity = alpha * 0.9;
    this.group.visible = true;
    const flick = 0.85 + Math.random() * 0.3;
    this.glowA.position.copy(from); this.glowA.scale.setScalar(width * 4.5 * flick); this.glowA.material.opacity = alpha; this.glowA.visible = true;
    this.glowB.position.copy(to); this.glowB.scale.setScalar(width * 7 * flick); this.glowB.material.opacity = alpha; this.glowB.visible = hit;
  }
  hide() { this.group.visible = this.glowA.visible = this.glowB.visible = false; }
}

export class WeaponFx {
  constructor(scene) {
    this.scene = scene; this.parts = []; this.pulses = [];
    this.beam = new Beam(scene); this.pulse = new Beam(scene);
    this.light = new THREE.PointLight(0xff7a22, 0, 8); scene.add(this.light);   // brilho que ilumina o cenário perto da boca/impacto
    this._beamOn = false; this._acc = { spark: 0, puff: 0, vent: 0 };
    this.pulseT = 0; this.pulseLife = 0; this.pulseFrom = new THREE.Vector3(); this.pulseTo = new THREE.Vector3(); this.pulseHit = false;
    this.flashT = 0; this.flash = new THREE.Sprite(new THREE.SpriteMaterial(add(tex('spark_02'), HOT))); this.flash.visible = false; scene.add(this.flash);
  }

  // partícula de sprite (brasa, fumaça): vel em m/s, g = gravidade, grow = aumento de tamanho por segundo
  _emit(name, color, pos, vel, size, life, { g = 0, grow = 0, additive = true, opacity = 1 } = {}) {
    const mat = new THREE.SpriteMaterial(additive ? add(tex(name), color, opacity) : { map: tex(name), color, transparent: true, opacity, depthWrite: false, fog: false });
    const s = new THREE.Sprite(mat); s.position.copy(pos); s.scale.setScalar(size); this.scene.add(s);
    this.parts.push({ s, vel: vel.clone(), life, max: life, size, g, grow, opacity });
  }
  sparks(pos, normal, n, speed = 4) {
    for (let i = 0; i < n; i++) {
      _m.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).addScaledVector(normal, 1.2).normalize().multiplyScalar(speed * (0.4 + Math.random()));
      this._emit('spark03', Math.random() < 0.5 ? HOT : ORANGE, pos, _m, 0.07 + Math.random() * 0.06, 0.25 + Math.random() * 0.4, { g: 7 });
    }
  }
  puff(pos, normal, size = 0.5) {   // bolha de fogo/fumaça que sobe
    _m.set((Math.random() - 0.5) * 0.6, 0.6 + Math.random() * 0.8, (Math.random() - 0.5) * 0.6).addScaledVector(normal, 0.5);
    this._emit('fire_puff4', ORANGE, pos, _m, size, 0.5 + Math.random() * 0.3, { grow: size * 1.4, opacity: 0.8 });
  }
  smoke(pos, dir, size = 0.25) {   // vapor da ventilação
    _m.copy(dir).multiplyScalar(0.9 + Math.random() * 0.8); _m.y += 0.5 + Math.random() * 0.5;
    this._emit('veh_smoke', new THREE.Color(0.75, 0.78, 0.8), pos, _m, size, 0.9 + Math.random() * 0.5, { grow: size * 1.8, additive: false, opacity: 0.5 });
  }

  // Meltagun: 1 tiro = jato curto e grosso (0,25 s) da boca até `to`, clarão e brasas no acerto
  fireMeltagun(from, to, hit, normal) {
    this.pulseFrom.copy(from); this.pulseTo.copy(to); this.pulseHit = hit; this.pulseT = this.pulseLife = 0.25;
    this.flashT = 0.09; this.flash.position.copy(from); this.flash.scale.setScalar(0.9);
    if (hit) { this.sparks(to, normal, 14, 5); this.puff(to, normal, 0.7); this.puff(to, normal, 0.5); }
  }
  // Multi-melta: chame a cada quadro; on=false desliga. `hit` = o feixe está batendo em algo (brasas e brilho em `to`)
  fireBeam(on, from, to, hit, normal, dt) {
    if (!on) { this._beamOn = false; this.beam.hide(); this._lightOff(); return; }
    this._beamOn = true;
    this.beam.set(from, to, 0.2 + Math.random() * 0.04, 0.95, dt * 1.8, hit);
    this._acc.spark += dt * (hit ? 50 : 0); this._acc.puff += dt * (hit ? 7 : 0);
    while (this._acc.spark >= 1) { this._acc.spark--; this.sparks(to, normal, 1, 4); }
    while (this._acc.puff >= 1) { this._acc.puff--; this.puff(to, normal, 0.45); }
    this.light.position.copy(from).lerp(to, 0.5); this.light.intensity = 6 + Math.random() * 3; this.light.distance = 8;
  }
  vent(on, pos, dir, dt) {   // vapor saindo do cano durante o superaquecimento
    if (!on) { this._acc.vent = 0; return; }
    this._acc.vent += dt * 22; while (this._acc.vent >= 1) { this._acc.vent--; this.smoke(pos, dir); }
  }
  _lightOff() { if (this.pulseT <= 0) this.light.intensity = 0; }

  update(dt) {
    if (this.pulseT > 0) {
      this.pulseT -= dt; const k = Math.max(0, this.pulseT / this.pulseLife);
      this.pulse.set(this.pulseFrom, this.pulseTo, 0.1 + 0.4 * k, Math.min(1, k * 1.6), dt * 3, this.pulseHit);
      this.light.position.copy(this.pulseFrom).lerp(this.pulseTo, 0.5); this.light.intensity = 10 * k; this.light.distance = 10;
      if (this.pulseT <= 0) { this.pulse.hide(); this._lightOff(); }
    }
    if (this.flashT > 0) { this.flashT -= dt; this.flash.visible = this.flashT > 0; this.flash.material.rotation += dt * 9; this.flash.material.opacity = Math.max(0, this.flashT / 0.09); } else this.flash.visible = false;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i]; p.life -= dt;
      if (p.life <= 0) { this.scene.remove(p.s); p.s.material.dispose(); this.parts.splice(i, 1); continue; }
      p.vel.y -= p.g * dt; p.s.position.addScaledVector(p.vel, dt);
      const k = p.life / p.max; p.s.scale.setScalar(p.size + p.grow * (1 - k)); p.s.material.opacity = p.opacity * (k < 0.5 ? k * 2 : 1);
    }
  }
  clear() {
    this.beam.hide(); this.pulse.hide(); this.light.intensity = 0; this.flash.visible = false; this._beamOn = false; this.pulseT = 0;
    for (const p of this.parts) { this.scene.remove(p.s); p.s.material.dispose(); }
    this.parts.length = 0;
  }
}
