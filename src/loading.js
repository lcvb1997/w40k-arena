// Tela de loading (#boot, public/loading.css). O HTML de cada página já nasce com ela visível; aqui ela é escondida quando a página está pronta,
// mostrada de novo ao sair para outra página (para não ficar tela preta no meio) e usada como espera antes de a partida começar.
const el = () => document.getElementById('boot');
let hideT = 0;

// text: legenda. fillMs: se informado, a barra enche nesse tempo; senão ela só corre (carregamento de duração desconhecida).
export function showLoading(text = 'Loading…', { fillMs = 0 } = {}) {
  const b = el(); if (!b) return;
  clearTimeout(hideT);
  b.querySelector('.bl').textContent = text;
  const bar = b.querySelector('.bb i');
  if (fillMs > 0) {
    bar.className = ''; bar.style.transition = 'none'; bar.style.transform = 'scaleX(0)';
    void bar.offsetWidth;   // aplica o estado inicial antes de animar
    bar.style.transition = `transform ${fillMs}ms cubic-bezier(.3,.1,.3,1)`; bar.style.transform = 'scaleX(1)';
  } else { bar.style.transition = 'none'; bar.style.transform = ''; bar.className = 'ind'; }
  b.style.display = 'flex'; void b.offsetWidth; b.classList.remove('gone');
}

export function hideLoading() {
  const b = el(); if (!b || b.classList.contains('gone')) return;
  b.classList.add('gone');
  clearTimeout(hideT); hideT = setTimeout(() => { b.style.display = 'none'; }, 400);
}

// voltar pelo botão "voltar" do navegador pode restaurar a página já com a tela de loading por cima
window.addEventListener('pageshow', (e) => { if (e.persisted) hideLoading(); });
