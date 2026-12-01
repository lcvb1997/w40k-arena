import * as THREE from 'three';

// Câmera orbital em 3ª pessoa com offset sobre o ombro e colisão por raycast.
export class ThirdPersonCamera {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.yaw = 0;
    this.pitch = 0.22;
    this.dist = 2.7;      // câmera colada ao marine (over-the-shoulder)
    this.curDist = this.dist;
    this.ray = new THREE.Raycaster();
    this.target = new THREE.Vector3();
    this.tmp = new THREE.Vector3();
    this._h = new THREE.Vector3(); this._s = new THREE.Vector3(); this._o = new THREE.Vector3(); this._r = new THREE.Vector3();
    this.curShoulder = 1.3;
    this.zoom = 0;          // 0..1: mira com zoom (botão direito)
    this.zoomWant = 0;
    this.baseFov = camera.fov;
  }

  look(dx, dy) {
    const k = 0.0025 * THREE.MathUtils.lerp(1, 0.5, this.zoom); // sensibilidade menor com zoom
    this.yaw -= dx * k;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * k, -0.95, 1.4);
  }

  update(dt, focus, shoulder = 1.3) {
    // zoom suave: FOV fecha, câmera chega mais perto e o marine se aproxima do centro
    this.zoom += (this.zoomWant - this.zoom) * Math.min(1, dt * 12);
    const z = this.zoom, zs = z * z * (3 - 2 * z);
    const fov = THREE.MathUtils.lerp(this.baseFov, 38, zs);
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    shoulder = THREE.MathUtils.lerp(shoulder, shoulder * 0.7, zs);
    const dist = THREE.MathUtils.lerp(this.dist, 2.0, zs);
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // ponto de mira (centro da tela = crosshair): na altura do ombro/cabeça, deslocado para a direita do marine,
    // de modo que o bolter (lado direito) dispare paralelo ao eixo da câmera
    // o ombro (deslocamento lateral) encolhe se há parede ao lado do marine: sem isso o alvo da câmera acaba DENTRO da parede
    // (o raycast só enxerga sólidos por fora) e se vê o interior das texturas ao passar rente a elas
    const head = this._h.set(focus.x, focus.y + 1.65, focus.z), sdir = this._s.set(cy, 0, -sy);
    const sHit = this.world.raycast(head, sdir, shoulder + 0.45);
    const sh = sHit ? Math.max(0, sHit.distance - 0.45) : shoulder;
    this.curShoulder = sh < this.curShoulder ? sh : THREE.MathUtils.lerp(this.curShoulder, sh, Math.min(1, dt * 6));
    const sw = Math.min(this.curShoulder, shoulder);
    this.target.set(focus.x + cy * sw, focus.y + 1.65, focus.z - sy * sw);

    const dir = this.tmp.set(sy * cp, sp, cy * cp).normalize();
    // raycast do alvo para trás
    // feixe de 5 raios (centro + 4 em volta): a câmera tem volume, um raio só deixa o canto da tela entrar na parede
    let want = dist;
    const right = this._r.set(cy, 0, -sy);
    for (const [ox, oy] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.25], [0, -0.25]]) {
      const o = this._o.copy(this.target).addScaledVector(right, ox); o.y += oy;
      const hit = this.world.raycast(o, dir, dist);
      if (hit) want = Math.min(want, Math.max(0.6, hit.distance - 0.4));
    }
    // entra rápido, sai devagar
    this.curDist = want < this.curDist ? want : THREE.MathUtils.lerp(this.curDist, want, Math.min(1, dt * 4));

    this.camera.position.copy(this.target).addScaledVector(dir, this.curDist);
    this.camera.position.y = Math.max(this.camera.position.y, 0.35);
    // rede de segurança: se ainda caiu dentro de um sólido, puxa a câmera para o marine até sair
    for (let i = 0; i < 8 && this.world.insideSolid(this.camera.position); i++) { this.curDist = Math.max(0.3, this.curDist * 0.6); this.camera.position.copy(this.target).addScaledVector(dir, this.curDist); }
    this.camera.lookAt(this.target);
  }

  // câmera de menu: orbita lentamente ao redor do marine
  orbit(t, focus) {
    const a = t * 0.35 + Math.PI * 0.15;
    this.camera.position.set(focus.x + Math.sin(a) * 4.2, focus.y + 1.7, focus.z + Math.cos(a) * 4.2);
    this.camera.lookAt(focus.x, focus.y + 1.35, focus.z);
  }
}
