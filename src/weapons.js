// Tabela das armas do slot principal (a chainsword é o corpo a corpo fixo, teclas 2 e V). Compartilhada pelo jogo, pela página de loadout (/loadout.html) e,
// na etapa 3, pelo servidor (validação de dano máximo / alcance / cadência por arma). Sem imports: roda no navegador e no Node.
//
// kind:   'projectile' = projétil (bolter, como hoje) | 'cone' = estrondo de fogo em cone que derrete tudo no caminho (meltagun, multi-melta): atinge TODOS dentro do cone
// dmg:    dano por tiro (no cone: dano a queima-roupa; cai linearmente até dmgFar entre range e maxRange); head = multiplicador de tiro na cabeça
// range:  alcance de dano cheio (m); maxRange = alcance máximo (m)
// cone:   meio ângulo do cone (graus), só kind 'cone'
// rate:   tiros por segundo; mag/reload: pente e recarga (s) (bolter)
// heat:   armas de cone superaquecem (sem pente/recarga): shots = tiros seguidos até superaquecer; lock = s travada ventilando; delay = s sem atirar até começar a esfriar (maior que o intervalo entre tiros: na cadência cheia não esfria); cool = s para esfriar do máximo a zero
// moveMult: fator da velocidade de movimento com a arma na mão; zoom: botão direito dá zoom
export const WEAPONS = {
  bolter: {
    id: 'bolter', name: 'Bolter', kind: 'projectile',
    desc: 'Standard-issue mass-reactive rifle. Reliable at any range, deadly in a burst.',
    dmg: 14, head: 2.8, range: 140, maxRange: 140, rate: 5.6, mag: 30, reload: 2.4, moveMult: 1, zoom: true,
  },
  meltagun: {
    id: 'meltagun', name: 'Meltagun', kind: 'cone',
    desc: 'A heavy shotgun of fusion fire: a blast that melts everything in its path. Narrower and weaker than the multi-melta, but fires faster and runs hot for longer.',
    dmg: 30, dmgFar: 5, head: 1, range: 2.5, maxRange: 6.5, cone: 11, rate: 1.5, heat: { shots: 7, lock: 2.5, delay: 1.0, cool: 4 }, moveMult: 1, zoom: true,
  },
  multimelta: {
    id: 'multimelta', name: 'Multi-melta', kind: 'cone',
    desc: 'A twin-barrelled fusion cannon. A wider, far deadlier blast than the meltagun, but slow to cycle, quick to overheat and heavy to carry.',
    dmg: 55, dmgFar: 10, head: 1, range: 3, maxRange: 8, cone: 14, rate: 1 / 1.6, heat: { shots: 4, lock: 3.5, delay: 2.2, cool: 5 }, moveMult: 0.7, zoom: true,
  },
};
export const WEAPON_IDS = Object.keys(WEAPONS);
export const DEFAULT_WEAPON = 'bolter';

// dano por segundo (rajada sustentada, sem contar a recarga, em UM alvo)
export const dps = (w) => w.dmg * w.rate;
// dano de um acerto à distância d (m): 0 além do alcance máximo
export function damageAt(w, d) {
  if (d > w.maxRange) return 0;
  if (!w.dmgFar || d <= w.range) return w.dmg;
  return w.dmg + (w.dmgFar - w.dmg) * ((d - w.range) / (w.maxRange - w.range));
}
// fichas: valor + barra 0..1 (escala fixa, para comparar as armas entre si)
export function statRows(w) {
  const rows = [
    { label: 'Damage', text: `${w.dmg}${w.head > 1 ? ` (${Math.round(w.dmg * w.head)} head)` : ''}`, bar: Math.min(1, w.dmg / 100) },
    { label: 'Range', text: `${w.range}${w.maxRange > w.range ? `–${w.maxRange}` : ''} m`, bar: Math.min(1, w.maxRange / 140) },
  ];
  if (w.cone) rows.push({ label: 'Blast cone', text: `${w.cone * 2}°`, bar: Math.min(1, w.cone / 20) });
  rows.push(
    { label: 'Rate of fire', text: `${+w.rate.toFixed(2)}/s`, bar: Math.min(1, w.rate / 6) },
    w.heat ? { label: 'Overheats after', text: `${w.heat.shots} shots`, bar: Math.min(1, w.heat.shots / 10) } : { label: 'Ammo', text: `${w.mag} rounds`, bar: Math.min(1, w.mag / 30) },
    ...(w.heat ? [{ label: 'Vent time', text: `${w.heat.lock} s`, bar: Math.min(1, w.heat.lock / 5) }] : []),
    { label: 'Mobility', text: `${Math.round(w.moveMult * 100)}%`, bar: w.moveMult },
  );
  return rows;
}

// Calor das armas de cone: cada tiro soma 1; ao chegar em heat.shots a arma trava heat.lock s ventilando e zera. Sem atirar por heat.delay s, esfria linearmente.
export class HeatState {
  constructor(w) { this.n = w.heat.shots; this.lock = w.heat.lock; this.delay = w.heat.delay; this.cool = w.heat.cool; this.h = 0; this.lockT = 0; this.since = 99; }
  get locked() { return this.lockT > 0; }
  get frac() { return this.locked ? 1 : Math.min(1, this.h / this.n); }
  get canFire() { return this.lockT <= 0; }
  shot() { this.h++; this.since = 0; if (this.h >= this.n) { this.lockT = this.lock; return true; } return false; }   // true = superaqueceu
  update(dt) {
    if (this.lockT > 0) { this.lockT -= dt; if (this.lockT <= 0) { this.lockT = 0; this.h = 0; this.since = 99; } return; }
    this.since += dt;
    if (this.since > this.delay) this.h = Math.max(0, this.h - (dt * this.n) / this.cool);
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
