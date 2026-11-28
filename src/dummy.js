import * as THREE from 'three';
import { psxMaterial, noiseTexture } from './psx.js';

// Boneco de treino: leva dano dos projéteis, mostra barra de vida, tomba ao morrer e se levanta depois de um tempo.
const MAX_HP = 100;
const RESPAWN = 3;

export class Dummy {
  constructor(scene, x, z) {
    this.hp = MAX_HP;
    this.deadT = 0;
    this.hitT = 0;
    this.tilt = 0; // balanço ao levar tiro
    this.fall = 0; // 0 em pé -> 1 caído

    const strawTex = noiseTexture({ base: [150, 120, 70], variance: 22, size: 16, grid: 4, seed: 11 });
    const woodTex = noiseTexture({ base: [74, 58, 38], variance: 14, size: 16, grid: 8, seed: 9 });
    this.bodyMat = psxMaterial({ map: strawTex });
    const postMat = psxMaterial({ map: woodTex });

    this.pivot = new THREE.Group(); // gira em torno da base ao tombar
    this.pivot.position.set(x, 0, z);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.2, 0.16), postMat); post.position.y = 0.6;
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.38), this.bodyMat); torso.position.y = 1.45;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), this.bodyMat); head.position.y = 2.1;
    const arms = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.14, 0.14), postMat); arms.position.y = 1.75;
    this.pivot.add(post, torso, head, arms);
    this.meshes = [post, torso, head, arms];
    scene.add(this.pivot);
    this.pivot.updateMatrixWorld(true);

    // barra de vida (sprite que sempre olha para a câmera)
    this.barCanvas = document.createElement('canvas');
    this.barCanvas.width = 64; this.barCanvas.height = 8;
    this.barTex = new THREE.CanvasTexture(this.barCanvas);
    this.barTex.magFilter = this.barTex.minFilter = THREE.NearestFilter;
    this.barTex.generateMipmaps = false;
    this.bar = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.barTex, fog: false, depthWrite: false }));
    this.bar.scale.set(1.4, 0.175, 1);
    this.bar.position.set(x, 2.75, z);
    scene.add(this.bar);
    this.drawBar();
  }

  get alive() { return this.hp > 0; }

  drawBar() {
    const g = this.barCanvas.getContext('2d'), w = 64, h = 8, f = this.hp / MAX_HP;
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#3a0d0d'; g.fillRect(1, 1, w - 2, h - 2);
    g.fillStyle = f > 0.5 ? '#4ec04e' : f > 0.25 ? '#e0b030' : '#d03030';
    g.fillRect(1, 1, Math.round((w - 2) * f), h - 2);
    this.barTex.needsUpdate = true;
  }

  damage(amount) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - amount);
    this.hitT = 0.12;
    this.tilt = 0.18;
    if (!this.alive) this.deadT = RESPAWN;
    this.drawBar();
  }

  update(dt) {
    // pisca em vermelho ao ser atingido
    if (this.hitT > 0) this.hitT -= dt;
    this.bodyMat.emissive.setRGB(this.hitT > 0 ? 0.6 : 0, this.hitT > 0 ? 0.08 : 0, 0);
    this.tilt *= Math.max(0, 1 - dt * 8);
    if (!this.alive) {
      this.fall = Math.min(1, this.fall + dt * 3);
      this.deadT -= dt;
      if (this.deadT <= 0) { this.hp = MAX_HP; this.drawBar(); }
    } else this.fall = Math.max(0, this.fall - dt * 3);
    this.pivot.rotation.x = -this.fall * (Math.PI / 2) + this.tilt;
    this.bar.visible = this.fall < 0.5;
    this.pivot.updateMatrixWorld(true);
  }
}
