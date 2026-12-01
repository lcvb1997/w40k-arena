import * as THREE from 'three';

const R = 0.5;            // raio do jogador
const HEAD = 1.9;         // altura do marine (vãos com verga: passa por baixo se bottom >= pés + HEAD)
const STEP = 0.35;        // altura máxima de degrau
const GRAVITY = 18;
const WALK = 3.0;
const FIRE_WALK = 1.5;   // atirando: postura de andar, sem correr
const SPRINT = 4.5;
const JUMP_V = 6.0;
const COYOTE = 0.1;
const JUMP_BUFFER = 0.12;

function angleDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function overlaps(c, x, z, r) {
  if (c.type === 'box') {
    const cx = Math.max(c.minX, Math.min(x, c.maxX));
    const cz = Math.max(c.minZ, Math.min(z, c.maxZ));
    const dx = x - cx, dz = z - cz;
    return dx * dx + dz * dz < r * r;
  }
  const dx = x - c.x, dz = z - c.z;
  return dx * dx + dz * dz < (c.r + r) * (c.r + r);
}

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = world.spawn.clone();
    this.vel = new THREE.Vector3();
    this.facing = Math.PI;          // olhando para -z
    this.grounded = true;
    this.groundY = 0;
    this.coyote = 0;
    this.jumpBuf = 0;
    this.sprinting = false;
    this.moving = false;
  }

  reset() {
    this.pos.copy(this.world.spawn);
    this.vel.set(0, 0, 0);
    this.grounded = true;
  }

  // Altura do chão sob (x,z) alcançável a partir de feetY.
  groundAt(x, z, feetY) {
    let g = 0;
    for (const c of this.world.near(x, z, R + 0.2)) {
      if (c.top <= feetY + STEP && c.top > g && overlaps(c, x, z, R * 0.8)) g = c.top;
    }
    return g;
  }

  pushOut() {
    const p = this.pos;
    for (const c of this.world.near(p.x, p.z, R + 0.2)) {
      if (c.top <= p.y + STEP) continue; // dá pra pisar em cima
      if (c.bottom !== undefined && c.bottom >= p.y + HEAD - 0.01) continue; // laje/verga acima da cabeça
      if (!overlaps(c, p.x, p.z, R)) continue;
      if (c.type === 'box') {
        const cx = Math.max(c.minX, Math.min(p.x, c.maxX));
        const cz = Math.max(c.minZ, Math.min(p.z, c.maxZ));
        let dx = p.x - cx, dz = p.z - cz;
        const d = Math.hypot(dx, dz);
        if (d > 1e-5) {
          const k = (R - d) / d;
          p.x += dx * k; p.z += dz * k;
          // anula a velocidade contra a parede
          const nx = dx / d, nz = dz / d;
          const vn = this.vel.x * nx + this.vel.z * nz;
          if (vn < 0) { this.vel.x -= vn * nx; this.vel.z -= vn * nz; }
        } else { // centro dentro da caixa: sai pelo lado mais próximo
          const l = p.x - c.minX, r = c.maxX - p.x, t = p.z - c.minZ, b = c.maxZ - p.z;
          const m = Math.min(l, r, t, b);
          if (m === l) p.x = c.minX - R; else if (m === r) p.x = c.maxX + R;
          else if (m === t) p.z = c.minZ - R; else p.z = c.maxZ + R;
        }
      } else {
        const dx = p.x - c.x, dz = p.z - c.z;
        const d = Math.hypot(dx, dz) || 1e-5;
        const k = (c.r + R - d) / d;
        p.x += dx * k; p.z += dz * k;
        const nx = dx / d, nz = dz / d;
        const vn = this.vel.x * nx + this.vel.z * nz;
        if (vn < 0) { this.vel.x -= vn * nx; this.vel.z -= vn * nz; }
      }
    }
    const b = this.world.bounds;
    p.x = THREE.MathUtils.clamp(p.x, -b, b);
    p.z = THREE.MathUtils.clamp(p.z, -b, b);
  }

  // input: { x: strafe (-1..1), y: frente (-1..1), sprint, jump }
  update(dt, input, camYaw) {
    // direção desejada relativa à câmera
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
    const rx = Math.cos(camYaw), rz = -Math.sin(camYaw);
    let dx = fx * input.y + rx * input.x;
    let dz = fz * input.y + rz * input.x;
    const len = Math.hypot(dx, dz);
    this.moving = len > 0.01;
    if (len > 1) { dx /= len; dz /= len; }

    this.sprinting = input.sprint && this.moving && input.y >= 0 && !input.firing;
    const maxSpeed = (input.firing ? FIRE_WALK : this.sprinting ? SPRINT : WALK) * (input.speedMul ?? 1);   // speedMul: peso da arma (multi-melta 0,7)
    const tx = dx * maxSpeed, tz = dz * maxSpeed;

    const control = this.grounded ? 1 : 0.35;
    const accel = (this.moving ? 28 : 36) * control;
    const vx = this.vel.x, vz = this.vel.z;
    const ex = tx - vx, ez = tz - vz;
    const el = Math.hypot(ex, ez);
    const stepA = accel * dt;
    if (el <= stepA) { this.vel.x = tx; this.vel.z = tz; }
    else { this.vel.x += (ex / el) * stepA; this.vel.z += (ez / el) * stepA; }

    // virar: atirando = encara a mira (câmera); senão, a direção do movimento
    if (this.moving || input.firing || input.turn) { // parado e sem atirar/mirar: o mouse só gira a câmera, o corpo fica
      const target = input.aim ? Math.atan2(fx, fz) : Math.atan2(dx, dz);
      const d = angleDiff(this.facing, target);
      const maxTurn = (input.aim ? 16 : 9) * dt;
      this.facing += Math.abs(d) < maxTurn ? d : Math.sign(d) * maxTurn;
    }

    // pulo (coyote + buffer)
    this.coyote = this.grounded ? COYOTE : Math.max(0, this.coyote - dt);
    this.jumpBuf = input.jumpPressed ? JUMP_BUFFER : Math.max(0, this.jumpBuf - dt);
    if (this.jumpBuf > 0 && this.coyote > 0) {
      this.vel.y = JUMP_V;
      this.grounded = false;
      this.coyote = 0; this.jumpBuf = 0;
    }

    // integração horizontal (em sub-passos para não atravessar paredes)
    const speedH = Math.hypot(this.vel.x, this.vel.z);
    const n = Math.max(1, Math.ceil((speedH * dt) / 0.25));
    for (let i = 0; i < n; i++) {
      this.pos.x += (this.vel.x * dt) / n;
      this.pos.z += (this.vel.z * dt) / n;
      this.pushOut();
    }

    // vertical
    const feet0 = this.pos.y;
    this.groundY = this.groundAt(this.pos.x, this.pos.z, this.pos.y);
    if (this.grounded) {
      if (this.pos.y - this.groundY < 0.45) {
        this.pos.y = this.groundY; this.vel.y = 0;      // cola no chão (sobe e desce degraus)
      } else {
        this.grounded = false;                           // caiu de uma borda
      }
    }
    if (!this.grounded) {
      this.vel.y -= GRAVITY * dt;
      this.pos.y += this.vel.y * dt;
      if (this.pos.y <= this.groundY && this.vel.y <= 0) {
        this.pos.y = this.groundY; this.vel.y = 0; this.grounded = true;
      }
      // bate a cabeça em verga/laje (pulando por baixo de porta, toldo...)
      if (this.vel.y > 0) {
        for (const c of this.world.near(this.pos.x, this.pos.z, R + 0.2)) {
          if (c.bottom === undefined || c.bottom < feet0 + HEAD - 0.01) continue;
          if (this.pos.y + HEAD > c.bottom && overlaps(c, this.pos.x, this.pos.z, R * 0.8)) {
            this.pos.y = c.bottom - HEAD; this.vel.y = 0;
          }
        }
      }
    }
  }

  get speed() { return Math.hypot(this.vel.x, this.vel.z); }
}
