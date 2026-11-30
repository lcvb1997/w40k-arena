// base './': o build funciona em qualquer subpasta (ex.: https://usuario.github.io/repo/)
export default {
  base: './',
  build: { rollupOptions: { input: { main: 'index.html' } } },
};
