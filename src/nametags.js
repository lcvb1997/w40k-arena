// Nomes de usuário sobre as cabeças. O jogador só vê nomes de aliados (sempre, mesmo atrás de paredes) e de inimigos
// (só com linha de visão e a curta distância). Cada tag é um <div> reaproveitado.
import * as THREE from 'three';

const ALLY_RANGE = 70, ENEMY_RANGE = 48, HEAD = 2.25, LOS_EVERY = 0.15;
const _p = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3();

export class NameTags {
  constructor(root) { this.root = root; this.tags = new Map(); }

  clear() { this.root.textContent = ''; this.tags.clear(); }

  tag(u) {
    let t = this.tags.get(u);
    if (!t) {
      const el = document.createElement('div');
      el.className = 'tag';
      el.textContent = u.name;
      this.root.appendChild(el);
      t = { el, los: false, losT: Math.random() * LOS_EVERY, shown: false };
      this.tags.set(u, t);
    }
    return t;
  }

  update(dt, camera, battle, on) {
    this.root.style.display = on ? '' : 'none';
    if (!on) return;
    camera.getWorldPosition(_o);
    const w = window.innerWidth, h = window.innerHeight;
    for (const u of battle.bots) {
      const t = this.tag(u);
      let show = false;
      if (u.alive) {
        const dx = u.pos.x - _o.x, dz = u.pos.z - _o.z, dist = Math.hypot(dx, dz);
        const ally = u.team === battle.playerTeam;
        if (ally) show = dist < ALLY_RANGE;
        else if (dist < ENEMY_RANGE) {
          t.losT -= dt;
          if (t.losT <= 0) {
            t.losT = LOS_EVERY;
            _p.set(u.pos.x, HEAD, u.pos.z);
            _d.copy(_p).sub(_o); const len = _d.length();
            t.los = !battle.world.raycast(_o, _d.divideScalar(len), len - 0.3);
          }
          show = t.los;
        }
        if (show) {
          _p.set(u.pos.x, HEAD, u.pos.z).project(camera);
          if (_p.z > 1 || Math.abs(_p.x) > 1.05 || Math.abs(_p.y) > 1.05) show = false;
          else {
            const x = (_p.x * 0.5 + 0.5) * w, y = (-_p.y * 0.5 + 0.5) * h;
            t.el.style.transform = `translate(-50%,-100%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
            t.el.style.opacity = ally ? 1 : Math.min(1, (ENEMY_RANGE - dist) / 14);
            t.el.className = ally ? 'tag ally' : 'tag foe';
          }
        }
      }
      if (show !== t.shown) { t.shown = show; t.el.style.display = show ? '' : 'none'; }
    }
  }
}
