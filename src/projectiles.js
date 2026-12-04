import * as THREE from 'three';
import { HIT_DEFS } from './marine.js';
import { WEAPONS, damageAt, hitDamage } from './weapons.js';

// Projéteis de bolter: um traço luminoso que voa do cano até o ponto da mira e explode em faíscas ao bater.
const SPEED = 95;        // m/s
const MAX_RANGE = 140;   // m
const DAMAGE = 10;       // dano por tiro nos dummies
const UNIT_DAMAGE = 14;  // dano por tiro no corpo (100 de vida): 8 tiros ≈ 1,4 s de TTK a ~5,6 tiros/s
const HEAD_MULT = 2.8;   // tiro na cabeça: 14 × 2,8 ≈ 39 → 3 tiros ≈ 0,5 s
const SPHERES = [[1.66, 0.22, true], [1.2, 0.4, false], [0.7, 0.45, false]]; // [altura, raio, cabeça?]: cabeça, peito, quadril/tronco
const FALLBACK = SPHERES.map(([h, r, head]) => ({ h, r, head }));   // unidade sem modelo (o jogador local): 3 esferas fixas
const LEN_CORE = 0.8, LEN_TRAIL = 3.2;

const sparkTexs = {};
function getSparkTex(plasma = false) {   // plasma: o mesmo clarão em azul-esverdeado
  const k = plasma ? 'plasma' : 'bolt';
  if (sparkTexs[k]) return sparkTexs[k];
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(16, 16, 0, 16, 16, 15);
  if (plasma) { rg.addColorStop(0, 'rgba(235,255,255,1)'); rg.addColorStop(0.35, 'rgba(90,200,255,0.9)'); rg.addColorStop(1, 'rgba(30,90,255,0)'); }
  else { rg.addColorStop(0, 'rgba(255,255,220,1)'); rg.addColorStop(0.35, 'rgba(255,170,60,0.9)'); rg.addColorStop(1, 'rgba(255,90,10,0)'); }
  g.fillStyle = rg; g.fillRect(0, 0, 32, 32);
  const t = sparkTexs[k] = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  return t;
}

const HIT_SHRINK = 0.15;   // encolhe os colisores do cenário para tiros (ver solids.raycast)
export class Projectiles {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.bolts = [];
    this.fx = [];
    this.targets = []; // dummies que recebem dano
    this.units = [];                       // unidades da batalha {team, pos, alive, isPlayer, damage(n, porTime, atirador)}
    this.onKill = null; this.onNearMiss = null;   // callbacks: dummy abatido pelo jogador; tiro inimigo passou perto do jogador
    this.ray = new THREE.Raycaster();
    // geometria alinhada ao +Z, com a ponta (cabeça) na origem e o rastro para trás (-Z)
    const core = new THREE.CylinderGeometry(0.035, 0.035, LEN_CORE, 5); core.rotateX(Math.PI / 2); core.translate(0, 0, -LEN_CORE / 2);
    const trail = new THREE.CylinderGeometry(0.09, 0.004, LEN_TRAIL, 5); trail.rotateX(Math.PI / 2); trail.translate(0, 0, -LEN_TRAIL / 2);
    this.coreGeo = core; this.trailGeo = trail;
    this.coreMat = new THREE.MeshBasicMaterial({ color: 0xfff0b0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    this.trailMat = new THREE.MeshBasicMaterial({ color: 0xff7a22, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, fog: false });
    this.sparkMat = new THREE.SpriteMaterial({ map: getSparkTex(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    // pistola de plasma: projétil e faíscas azuis
    this.plasmaCoreMat = new THREE.MeshBasicMaterial({ color: 0xd8ffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    this.plasmaTrailMat = new THREE.MeshBasicMaterial({ color: 0x2fa8ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6, fog: false });
    this.plasmaSparkMat = new THREE.SpriteMaterial({ map: getSparkTex(true), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    this.tmpV = new THREE.Vector3(); this.tmpV2 = new THREE.Vector3(); this.tmpV3 = new THREE.Vector3();
  }

  // esferas de colisão da unidade: as do esqueleto do modelo (HIT_DEFS) ou, sem modelo, 3 fixas
  hitOf(u) { return u.marine && u.marine.hitPoint ? HIT_DEFS : FALLBACK; }
  // centro da esfera i: segue os ossos animados; sem modelo, pos + altura fixa
  sphereCenter(u, i, out) {
    return (u.marine && u.marine.hitPoint && u.marine.hitPoint(i, out)) || out.set(u.pos.x, u.pos.y + (FALLBACK[i] ? FALLBACK[i].h : 1), u.pos.z);
  }

  // Ponto que o crosshair está mirando (raio saindo da câmera): primeiro obstáculo ou chão; sem nada, 100 m à frente.
  aimPoint(camera, out) {
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const origin = camera.getWorldPosition(new THREE.Vector3());
    let best = 100;
    this.ray.set(origin, dir); this.ray.near = 0; this.ray.far = 200;
    const wh = this.world.raycast(origin, dir, 200, HIT_SHRINK);
    if (wh) best = Math.min(best, wh.distance);
    for (const d of this.targets) { // o crosshair também "pega" os dummies
      if (!d.alive) continue;
      const th = this.ray.intersectObjects(d.meshes, false);
      if (th.length) best = Math.min(best, th[0].distance);
    }
    if (dir.y < -1e-4) best = Math.min(best, -origin.y / dir.y);
    // unidades (bots e jogadores remotos): o crosshair também "pega" o corpo deles; sem isso o ponto de mira cai atrás do alvo
    // e a bala (que sai do cano, deslocado da câmera) passa ao lado dele
    for (const u of this.units) {
      if (!u.alive || u.isPlayer) continue;
      const hs = this.hitOf(u);
      for (let i = 0; i < hs.length; i++) {
        const r = hs[i].r, sc = this.sphereCenter(u, i, this.tmpV);
        const cx = sc.x - origin.x, cy = sc.y - origin.y, cz = sc.z - origin.z;
        const t = cx * dir.x + cy * dir.y + cz * dir.z;
        if (t < 0) continue;
        const d2 = cx * cx + cy * cy + cz * cz - t * t;
        if (d2 < r * r) best = Math.min(best, t - Math.sqrt(r * r - d2));
      }
    }
    return out.copy(origin).addScaledVector(dir, best);
  }

  fire(origin, target, fallbackDir, bodyPoint, team = 'player', shooter = 'player', owner = null, cosmetic = false, w = null) {   // w: arma (src/weapons.js) para dano/alcance próprios; sem ela, o bolter. cosmetic: só visual (tiro de jogador remoto; o dano quem decide é o atirador/host)
    // 1) cano dentro de um sólido: o tiro explode ali mesmo
    if (this.world.insideSolid(origin)) { this.impact(origin.clone(), null, w); return; }
    // 2) parede entre o corpo e o cano (encostado na estrutura, cano para o outro lado): explode no ponto de contato
    if (bodyPoint) {
      const seg = origin.clone().sub(bodyPoint), len = seg.length();
      if (len > 0.01) {
        const sd = seg.divideScalar(len);
        const wh = this.world.raycast(bodyPoint, sd, len);
        if (wh) { this.impact(wh.point, wh.normal, w); return; }
      }
    }
    const dir = target.clone().sub(origin);
    // alvo colado no cano (<0,3 m) ou atrás dele: usa a direção da câmera. Antes o limite era 2 m e, de perto, o tiro seguia
    // paralelo à câmera (o cano fica deslocado do ombro) e passava ao lado do inimigo
    const dl = dir.length();
    if (dl < 0.3 || dir.dot(fallbackDir) < 0.05 * dl) dir.copy(fallbackDir);
    dir.normalize();
    const g = new THREE.Group();
    const pl = !!(w && w.plasma), core = new THREE.Mesh(this.coreGeo, pl ? this.plasmaCoreMat : this.coreMat), trail = new THREE.Mesh(this.trailGeo, pl ? this.plasmaTrailMat : this.trailMat);
    core.scale.z = trail.scale.z = 0.02;   // nasce sem comprimento e cresce com a distância (ver update)
    g.add(core, trail);
    const size = w && w.size > 1 ? w.size : 1;   // plasma carregado: projétil mais grosso (a espessura, não o comprimento)
    if (size > 1) { core.scale.x = core.scale.y = trail.scale.x = trail.scale.y = size; }
    g.position.copy(origin);
    g.lookAt(origin.clone().add(dir));
    this.scene.add(g);
    this.bolts.push({ g, dir, dist: 0, team, shooter, owner, near: false, cosmetic, pad: (size - 1) * 0.12, w: w || WEAPONS.bolter, max: w ? w.maxRange : MAX_RANGE });
  }

  impact(point, normal, w = null, k = 1) {   // w: a arma do tiro (plasma = faíscas azuis); k: tamanho do clarão (plasma carregado)
    const sm = w && w.plasma ? this.plasmaSparkMat : this.sparkMat;
    // clarão + faíscas que saltam e caem
    const flash = new THREE.Sprite(sm);
    flash.position.copy(point); flash.scale.setScalar(0.9 * k);
    this.scene.add(flash);
    this.fx.push({ obj: flash, life: 0.12, max: 0.12, vel: null, grow: 1.6 });
    for (let i = 0; i < 7; i++) {
      const s = new THREE.Sprite(sm);
      s.position.copy(point); s.scale.setScalar(0.13 + Math.random() * 0.08);
      const v = new THREE.Vector3((Math.random() - 0.5), Math.random() * 0.9 + 0.2, (Math.random() - 0.5)).multiplyScalar(3.5 + Math.random() * 3);
      if (normal) v.addScaledVector(normal, 2.5);
      this.scene.add(s);
      this.fx.push({ obj: s, life: 0.3 + Math.random() * 0.25, max: 0.55, vel: v, grow: 0 });
    }
  }

  // Onde um estrondo de cone termina: parede, chão ou o alcance máximo (efeito visual; também usado para os estrondos de outros jogadores). { to, normal, hit, dist }
  blastEnd(origin, dir, w) {
    const res = { to: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), hit: false, dist: w.maxRange };
    if (this.world.insideSolid(origin)) { res.to.copy(origin); res.normal.copy(dir).negate(); res.hit = true; res.dist = 0; return res; }   // cano dentro de um sólido: explode ali
    let len = w.maxRange;
    const wh = this.world.raycast(origin, dir, len);
    if (wh) { len = wh.distance; res.normal.copy(wh.normal); res.hit = true; }
    if (dir.y < -1e-4) { const tg = -origin.y / dir.y; if (tg >= 0 && tg < len) { len = tg; res.normal.set(0, 1, 0); res.hit = true; } }
    res.dist = len; res.to.copy(origin).addScaledVector(dir, len);
    if (!res.hit) res.normal.copy(dir).negate();
    return res;
  }

  // Estrondo em cone (meltagun / multi-melta; WEAPONS[id].kind === 'cone'): atinge TODAS as unidades inimigas e dummies dentro do cone (meio ângulo w.cone,
  // alcance w.maxRange) que o cano enxerga (parede no caminho bloqueia); o dano cai de w.dmg (até w.range) a w.dmgFar (em w.maxRange), pela distância até a
  // superfície do corpo. Aliados não levam dano. Devolve onde o estrondo termina (parede, chão ou alcance máximo) para o efeito visual.
  coneBlast(origin, dir, w, team, owner, shooter = 'player') {
    const half = (w.cone * Math.PI) / 180, res = this.blastEnd(origin, dir, w); res.victims = 0;
    if (res.dist <= 0) return res;   // cano dentro de um sólido: explode ali, sem dano
    const v = this.tmpV, c = this.tmpV2, tc = this.tmpV3;
    // distância até a superfície da esfera (centro tc, raio r) se ela está dentro do cone e à vista; senão Infinity
    const inCone = (r) => {
      v.copy(tc).sub(origin); const d = v.length();
      if (d > w.maxRange + r) return Infinity;
      const ang = d > 1e-3 ? Math.acos(Math.max(-1, Math.min(1, v.dot(dir) / d))) : 0;
      if (ang > half + Math.asin(Math.min(1, r / Math.max(d, r)))) return Infinity;
      if (d > r + 0.2 && this.world.raycast(origin, c.copy(v).divideScalar(d), d - r)) return Infinity;   // parede no caminho
      return Math.max(0, d - r);
    };
    for (const u of this.units) {
      if (!u.alive || u === owner || u.team === team) continue;
      const hs = this.hitOf(u); let best = Infinity;
      for (let si = 0; si < hs.length; si++) { this.sphereCenter(u, si, tc); best = Math.min(best, inCone(hs[si].r)); }
      if (best > w.maxRange) continue;
      this.lastHead = false; this.lastTier = 0;   // lido pelo callback de abate (main.js) durante damage()
      if (shooter === 'player' && this.onHit) this.onHit(false, u);
      u.damage(damageAt(w, best), team, owner); res.victims++;
    }
    if (shooter === 'player') for (const d of this.targets) {   // boneco de treino
      if (!d.alive) continue;
      tc.copy(d.pivot.position); tc.y += 1.1;
      const dist = inCone(0.55); if (dist > w.maxRange) continue;
      d.damage(damageAt(w, dist)); res.victims++;
      if (!d.alive && this.onKill) this.onKill(d);
    }
    return res;
  }

  update(dt) {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i], p = b.g.position, step = SPEED * dt;
      // colisão ao longo do trecho percorrido neste quadro
      this.ray.set(p, b.dir); this.ray.near = 0; this.ray.far = step;
      const wh = this.world.raycast(p, b.dir, step, HIT_SHRINK);
      let hitT = wh ? wh.distance : Infinity, normal = wh ? wh.normal : null;
      // alvos de treino (dummies): só levam dano dos tiros do jogador
      let hitTarget = null, hitUnit = null, headHit = false, hitAlly = false;
      if (b.shooter === 'player') for (const d of this.targets) {
        if (!d.alive) continue;
        const th = this.ray.intersectObjects(d.meshes, false);
        if (th.length && th[0].distance < hitT) { hitT = th[0].distance; hitTarget = d; normal = th[0].face ? th[0].face.normal.clone().transformDirection(th[0].object.matrixWorld) : null; }
      }
      if (b.dir.y < -1e-4) { const tg = -p.y / b.dir.y; if (tg >= 0 && tg < Math.min(step, hitT)) { hitT = tg; normal = new THREE.Vector3(0, 1, 0); hitTarget = null; } }
      // unidades da batalha (jogador e bots): esferas no peito e na cabeça. Inimigo leva dano; aliado BLOQUEIA o tiro (explode nele) sem levar dano;
      // o próprio atirador é ignorado. Tiro que passa perto do jogador = "sob fogo"
      for (const u of this.units) {
        if (!u.alive || u === b.owner) continue;
        const ally = u.team === b.team;
        const dx = u.pos.x - p.x, dz = u.pos.z - p.z;
        if (dx * dx + dz * dz > (step + 4) * (step + 4)) continue;
        const hs = this.hitOf(u);
        for (let si = 0; si < hs.length; si++) {
          const r = hs[si].r + b.pad, isHead = hs[si].head;   // pad: o disparo carregado de plasma é mais largo
          const c = this.tmpV.copy(this.sphereCenter(u, si, this.tmpV3)).sub(p);
          const t = Math.max(0, Math.min(step, c.dot(b.dir)));
          const d = c.sub(this.tmpV2.copy(b.dir).multiplyScalar(t)).length();
          // a cabeça vem primeiro na lista: vence empates (<=) com as esferas do corpo
          if (d < r && (t < hitT || (isHead && hitUnit === u && t <= hitT + 0.15))) { hitT = t; hitUnit = u; hitAlly = ally; hitTarget = null; normal = null; headHit = isHead; }
          else if (!ally && u.isPlayer && d < 3 && !b.near) { b.near = true; if (this.onNearMiss) this.onNearMiss(); }
        }
      }
      if (hitT <= step) {
        if (hitUnit) {
          if (!b.cosmetic && !hitAlly) {
            this.lastHead = headHit; this.lastTier = b.w.tier | 0;   // lastTier: carga do tiro de plasma (0 rápido, 1 carregado, 2 sobrecarga), vai ao host junto do acerto; lido pelo callback de abate (main.js) durante damage()
            if (b.shooter === 'player' && this.onHit) this.onHit(headHit, hitUnit);   // som de acerto (antes do dano, para o abate soar por cima)
            hitUnit.damage(hitDamage(b.w, b.dist + hitT, headHit), b.team, b.owner);
            if (headHit && this.onHeadshot && b.shooter === 'player') this.onHeadshot(hitUnit);
          }
        }
        if (hitTarget) { const was = hitTarget.alive; hitTarget.damage(hitDamage(b.w, b.dist + hitT, false) * (DAMAGE / UNIT_DAMAGE)); if (was && !hitTarget.alive && this.onKill) this.onKill(hitTarget); }   // o boneco não tem cabeça separada: sempre dano de corpo
        this.impact(p.clone().addScaledVector(b.dir, hitT), normal, b.w, b.w.size || 1);
        this.scene.remove(b.g); this.bolts.splice(i, 1); continue;
      }
      p.addScaledVector(b.dir, step); b.dist += step;
      if (b.dist < LEN_TRAIL) { b.g.children[0].scale.z = Math.max(0.02, Math.min(1, b.dist / LEN_CORE)); b.g.children[1].scale.z = Math.max(0.02, b.dist / LEN_TRAIL); }   // o rastro cresce a partir da boca (não atravessa a arma nem o corpo)
      if (b.dist > b.max) { this.scene.remove(b.g); this.bolts.splice(i, 1); }
    }
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i]; f.life -= dt;
      if (f.life <= 0) { this.scene.remove(f.obj); this.fx.splice(i, 1); continue; }
      if (f.vel) { f.vel.y -= 14 * dt; f.obj.position.addScaledVector(f.vel, dt); }
      if (f.grow) f.obj.scale.setScalar(f.obj.scale.x + f.grow * dt);
    }
  }
}
