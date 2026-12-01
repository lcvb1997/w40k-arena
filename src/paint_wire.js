// Esquema do Army Painter (formato de rede e de armazenamento). Sem DOM: também roda na sala/servidor Node (src/room.js).
// { Primary, Secondary, Trim, Weapons, Eyes: [r,g,b] 0-255, badge: 'raça/nome' | null, banner: 'raça/nome' | null }
export const CHANNELS = ['Primary', 'Secondary', 'Trim', 'Weapons', 'Eyes'];
const id = (s) => (typeof s === 'string' && /^[a-z_]{3,24}\/[a-z0-9_]{2,32}$/.test(s) ? s : null);
const rgb = (c) => (Array.isArray(c) && c.length === 3 && c.every((v) => Number.isFinite(+v)) ? c.map((v) => Math.max(0, Math.min(255, Math.round(+v)))) : null);

// Devolve um esquema limpo ou null se faltar algum canal de cor.
export function sanitizeScheme(o) {
  if (!o || typeof o !== 'object') return null;
  const out = {};
  for (const k of CHANNELS) { const c = rgb(o[k]); if (!c) return null; out[k] = c; }
  out.badge = id(o.badge); out.banner = id(o.banner);
  return out;
}
export const sameColour = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
