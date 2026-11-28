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
    this.target.set(focus.x + cy * shoulder, focus.y + 1.65, focus.z - sy * shoulder);

    const dir = this.tmp.set(sy * cp, sp, cy * cp).normalize();
    // raycast do alvo para trás
    const hit = this.world.raycast(this.target, dir, dist);
    let want = dist;
    if (hit) want = Math.max(0.6, hit.distance - 0.35);
    // entra rápido, sai devagar
    this.curDist = want < this.curDist ? want : THREE.MathUtils.lerp(this.curDist, want, Math.min(1, dt * 4));

    this.camera.position.copy(this.target).addScaledVector(dir, this.curDist);
    this.camera.position.y = Math.max(this.camera.position.y, 0.35);
    this.camera.lookAt(this.target);
  }

  // câmera de menu: orbita lentamente ao redor do marine
  orbit(t, focus) {
    const a = t * 0.35 + Math.PI * 0.15;
    this.camera.position.set(focus.x + Math.sin(a) * 4.2, focus.y + 1.7, focus.z + Math.cos(a) * 4.2);
    this.camera.lookAt(focus.x, focus.y + 1.35, focus.z);
  }
}
