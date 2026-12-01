// base './': o build funciona em qualquer subpasta (ex.: https://usuario.github.io/repo/)
// painter.html (Army Painter) fica fora do build enquanto estiver em pausa.
export default {
  base: './',
  build: { rollupOptions: { input: { main: 'index.html', select: 'select.html', loadout: 'loadout.html' } } },
};
