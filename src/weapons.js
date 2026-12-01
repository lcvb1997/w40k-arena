// Tabela das armas do slot principal (a chainsword é o corpo a corpo fixo, teclas 2 e V). Compartilhada pelo jogo, pela página de loadout (/loadout.html) e,
// na etapa 3, pelo servidor (validação de dano máximo / alcance / cadência por arma). Sem imports: roda no navegador e no Node.
//
// kind:   'projectile' = projétil (bolter, como hoje) | 'hitscan' = tiro instantâneo (meltagun) | 'beam' = feixe contínuo (multi-melta)
// dmg:    dano por tiro (projectile/hitscan) ou por tique do feixe (beam); head = multiplicador de tiro na cabeça
// range:  alcance cheio (m); maxRange = alcance máximo (m). Meltagun: dano cai linearmente de range a maxRange até dmgFar.
// rate:   tiros por segundo (beam: tiques por segundo)
// mag/reload: pente e recarga (s). heat: multi-melta, sem pente: superaquece após `heat.max` s atirando e trava `heat.lock` s
// moveMult: fator da velocidade de movimento com a arma na mão; zoom: botão direito dá zoom
export const WEAPONS = {
  bolter: {
    id: 'bolter', name: 'Bolter', kind: 'projectile',
    desc: 'Standard-issue mass-reactive rifle. Reliable at any range, deadly in a burst.',
    dmg: 14, head: 2.8, range: 140, maxRange: 140, rate: 5.6, mag: 30, reload: 2.4, moveMult: 1, zoom: true,
  },
  meltagun: {
    id: 'meltagun', name: 'Meltagun', kind: 'hitscan',
    desc: 'Short-range thermal lance. One shot melts armour; the closer, the deadlier.',
    dmg: 100, dmgFar: 25, head: 1, range: 8, maxRange: 20, rate: 1 / 1.2, mag: 4, reload: 3, moveMult: 1, zoom: true,
  },
  multimelta: {
    id: 'multimelta', name: 'Multi-melta', kind: 'beam',
    desc: 'Heavy fusion beam. Sustained fire melts anything near, but it overheats and slows you down.',
    dmg: 6, head: 1, range: 16, maxRange: 16, rate: 10, heat: { max: 3, lock: 2.5 }, moveMult: 0.7, zoom: true,
  },
};
export const WEAPON_IDS = Object.keys(WEAPONS);
export const DEFAULT_WEAPON = 'bolter';

// dano por segundo (rajada sustentada, sem contar a recarga)
export const dps = (w) => w.dmg * w.rate;
// dano de um acerto à distância d (m): 0 além do alcance máximo
export function damageAt(w, d) {
  if (d > w.maxRange) return 0;
  if (!w.dmgFar || d <= w.range) return w.dmg;
  return w.dmg + (w.dmgFar - w.dmg) * ((d - w.range) / (w.maxRange - w.range));
}
// fichas: valor + barra 0..1 (escala fixa, para comparar as armas entre si)
export function statRows(w) {
  const ammo = w.heat ? `${w.heat.max} s heat` : `${w.mag} rounds`;
  return [
    { label: 'Damage', text: w.kind === 'beam' ? `${dps(w)}/s` : `${w.dmg}${w.head > 1 ? ` (${Math.round(w.dmg * w.head)} head)` : ''}`, bar: Math.min(1, (w.kind === 'beam' ? dps(w) : w.dmg) / 100) },
    { label: 'Range', text: `${w.range}${w.maxRange > w.range ? `–${w.maxRange}` : ''} m`, bar: Math.min(1, w.maxRange / 140) },
    { label: 'Rate of fire', text: `${+w.rate.toFixed(1)}/s`, bar: Math.min(1, w.rate / 10) },
    { label: 'Ammo', text: ammo, bar: w.heat ? Math.min(1, w.heat.max / 6) : Math.min(1, w.mag / 30) },
    { label: 'Mobility', text: `${Math.round(w.moveMult * 100)}%`, bar: w.moveMult },
  ];
}

// Calor da multi-melta: sobe 1 s por segundo atirando; ao chegar em heat.max trava por heat.lock s e zera; solto, esfria em metade do tempo de subida.
export class HeatState {
  constructor(w) { this.max = w.heat.max; this.lock = w.heat.lock; this.t = 0; this.lockT = 0; }
  get locked() { return this.lockT > 0; }
  get frac() { return this.locked ? 1 : Math.min(1, this.t / this.max); }
  // devolve true se o feixe está ligado neste quadro
  update(dt, wantFire) {
    if (this.lockT > 0) { this.lockT -= dt; if (this.lockT <= 0) { this.lockT = 0; this.t = 0; } return false; }
    if (wantFire) { this.t += dt; if (this.t >= this.max) { this.lockT = this.lock; return false; } return true; }
    this.t = Math.max(0, this.t - (dt * this.max) / (this.max * 0.5));
    return false;
  }
}

// escolha do jogador (vale para qualquer capítulo/legião); aplicada no próximo spawn
const KEY = 'w40k_weapon';
export function loadWeaponChoice() {
  try { const id = localStorage.getItem(KEY); return WEAPONS[id] ? id : DEFAULT_WEAPON; } catch { return DEFAULT_WEAPON; }
}
export function saveWeaponChoice(id) {
  if (!WEAPONS[id]) return false;
  try { localStorage.setItem(KEY, id); } catch { /* storage cheio/bloqueado */ }
  return true;
}
