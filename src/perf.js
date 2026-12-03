// Overlay de desempenho. Liga com ?perf na URL ou com F3 (qualquer página do jogo que importe isto).
// Mostra: FPS, tempo de cada trecho do quadro (CPU, ms), tempo de GPU (se o navegador deixar) e contadores do renderer.
// Uso em main.js: perf.begin(); ...; perf.mark('bots'); ...; perf.beginRender(); render; perf.end();
import * as THREE from 'three';

const AVG = 0.9;   // média móvel exponencial: valor = valor*AVG + novo*(1-AVG)

// Triângulos por grupo (nome da malha, ou do material), só objetos visíveis, contando instâncias. Não considera frustum culling.
function triBreakdown(scene, camera) {
  const g = new Map(); let total = 0;
  const fr = new THREE.Frustum(), sph = new THREE.Sphere();
  camera.updateMatrixWorld(); fr.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  scene.traverseVisible((o) => {
    if (!o.isMesh || !o.geometry) return;
    if (o.frustumCulled && !o.isSkinnedMesh) {   // como o renderer: descarta o que está fora do frustum
      if (o.isInstancedMesh) { if (!o.boundingSphere) o.computeBoundingSphere(); sph.copy(o.boundingSphere); } else { if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); sph.copy(o.geometry.boundingSphere); }
      if (!fr.intersectsSphere(sph.applyMatrix4(o.matrixWorld))) return;
    }
    const geo = o.geometry, n = (geo.index ? geo.index.count : geo.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
    let p = o; while (p.parent && p.parent !== scene && p.parent.parent !== scene) p = p.parent;   // grupo de topo (cidade, conquista, palco do menu...)
    const key = o.isSkinnedMesh ? '[skin] TODOS os marines' : (o.isInstancedMesh ? '[inst] ' : '') + (o.name || (Array.isArray(o.material) ? o.material[0]?.name : o.material?.name) || `sem nome, raiz ${scene.children.indexOf(p.parent === scene ? p : p.parent)}`);
    const e = g.get(key) || { n: 0, meshes: 0, inst: 0 }; e.n += n; e.meshes++; e.inst += o.isInstancedMesh ? o.count : 1; g.set(key, e); total += n;
  });
  const top = [...g].sort((a, b) => b[1].n - a[1].n).slice(0, 18);
  return `triângulos no frustum:${Math.round(total)}\n` + top.map(([k, v]) => `${String(Math.round(v.n)).padStart(7)}  ${String(v.inst).padStart(4)}un ${String(Math.round(v.n / v.inst)).padStart(5)}t/un ${k.slice(0, 30)}`).join('\n');
}

export function createPerf(renderer, scene, camera) {
  let on = /[?&]perf\b/.test(location.search);
  const el = document.createElement('pre');
  el.style.cssText = 'position:fixed;left:6px;top:6px;z-index:99999;margin:0;padding:6px 8px;background:rgba(0,0,0,.75);color:#7CFC8A;font:11px/1.35 monospace;pointer-events:none;white-space:pre;display:' + (on ? 'block' : 'none');
  document.body.appendChild(el);
  let breakdown = '';
  addEventListener('keydown', (e) => {
    if (e.code === 'F3') { e.preventDefault(); on = !on; el.style.display = on ? 'block' : 'none'; }
    if (e.code === 'F4' && scene) { e.preventDefault(); breakdown = breakdown ? '' : triBreakdown(scene, camera); if (breakdown) console.log(breakdown); }   // F4: liga/desliga o detalhamento de triângulos
  });

  const gl = renderer.getContext();
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const queries = []; let gpuMs = -1;

  const avg = {}; const marks = []; let tLast = 0, t0 = 0, tMark = 0, frameMs = 0, worst = 0, shown = 0, q = null;
  const put = (k, v) => { avg[k] = avg[k] === undefined ? v : avg[k] * AVG + v * (1 - AVG); };

  return {
    get on() { return on; },
    begin() {
      if (!on) return;
      t0 = tMark = performance.now();
      if (tLast) { const d = t0 - tLast; put('frame', d); worst = Math.max(worst * 0.995, d); }
      tLast = t0;
    },
    mark(name) {   // fecha o trecho que vem desde a última marca
      if (!on) return;
      const n = performance.now(); put(name, n - tMark); tMark = n;
    },
    beginRender() {
      if (!on) return;
      this.mark('update-resto');
      if (ext && !q) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
    },
    end() {
      if (!on) return;
      this.mark('render(cpu)');
      if (ext && q) { gl.endQuery(ext.TIME_ELAPSED_EXT); queries.push(q); q = null; }
      // lê as consultas que já terminaram (resultado chega com atraso de alguns quadros)
      while (queries.length) {
        const h = queries[0];
        if (!gl.getQueryParameter(h, gl.QUERY_RESULT_AVAILABLE)) break;
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) { gpuMs = gl.getQueryParameter(h, gl.QUERY_RESULT) / 1e6; put('gpu', gpuMs); }
        gl.deleteQuery(h); queries.shift();
      }
      put('cpu-total', performance.now() - t0);
      if (performance.now() - shown < 500) return;
      shown = performance.now();
      const i = renderer.info, f = (k) => (avg[k] === undefined ? '  -  ' : avg[k].toFixed(2).padStart(6));
      const lines = [
        `FPS ${(1000 / (avg.frame || 16)).toFixed(0)}   quadro ${f('frame')} ms  (pior ${worst.toFixed(1)})`,
        `CPU total ${f('cpu-total')} ms`,
        ...Object.keys(avg).filter((k) => !['frame', 'cpu-total', 'gpu', 'render(cpu)', 'update-resto'].includes(k)).map((k) => `  ${k.padEnd(12)}${f(k)}`),
        `  ${'update-resto'.padEnd(12)}${f('update-resto')}`,
        `  ${'render(cpu)'.padEnd(12)}${f('render(cpu)')}`,
        `GPU ${ext ? f('gpu') + ' ms' : 'indisponível'}`,
        `draw calls ${i.render.calls}   tris ${i.render.triangles}`,
        `geos ${i.memory.geometries}  texs ${i.memory.textures}  progs ${i.programs ? i.programs.length : '?'}`,
        `canvas ${renderer.domElement.width}x${renderer.domElement.height}`,
      ];
      el.textContent = lines.join('\n') + (breakdown ? '\n\n' + breakdown : '');
    },
  };
}
