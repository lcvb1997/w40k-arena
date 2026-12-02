// Tabela das armas do slot principal (a chainsword é o corpo a corpo fixo, teclas 2 e V; no kit 'boltpistol' ela também fica visível na mão esquerda). Compartilhada pelo jogo, pela página de loadout (/loadout.html) e,
// na etapa 3, pelo servidor (validação de dano máximo / alcance / cadência por arma). Sem imports: roda no navegador e no Node.
//
// kind:   'projectile' = projétil (bolter, como hoje) | 'cone' = estrondo de fogo em cone que derrete tudo no caminho (meltagun, multi-melta): atinge TODOS dentro do cone
// dmg:    dano por tiro (cai linearmente até dmgFar entre range e maxRange, no projétil pela distância percorrida: bolter e pistola são armas de médio alcance); head = multiplicador de tiro na cabeça
// range:  alcance de dano cheio (m); maxRange = alcance máximo (m)
// cone:   meio ângulo do cone (graus), só kind 'cone'
// rate:   tiros por segundo; mag/reload: pente e recarga (s) (bolter)
// heat:   armas de cone superaquecem (sem pente/recarga): shots = tiros seguidos até superaquecer; lock = s travada ventilando; delay = s sem atirar até começar a esfriar (maior que o intervalo entre tiros: na cadência cheia não esfria); cool = s para esfriar do máximo a zero
// moveMult: fator da velocidade de movimento com a arma na mão; zoom: botão direito dá zoom
export const WEAPONS = {
  bolter: {
    id: 'bolter', name: 'Bolter', kind: 'projectile',
    desc: 'Standard-issue mass-reactive rifle. Reliable at any range, deadly in a burst.',
    // mesmo modelo da pistola: dmg = cabeça (cheia, não cai); corpo = dmg × body: 14 até 5 m, cai até 6 aos 25 m e fica assim até o alcance máximo (7 tiros perto, 17 longe)
    dmg: 40, dmgFar: 40, head: 1, body: 0.35, bodyFar: 0.15, bodyRange: 5, bodyMax: 25, range: 40, maxRange: 140, rate: 5.6, mag: 30, reload: 2.4, moveMult: 1, zoom: true,
  },
  stormbolter: {
    id: 'stormbolter', name: 'Storm Bolter', kind: 'projectile',
    desc: 'Two bolters bolted into one frame. A hail of lighter rounds at twice the rate of fire, with a deep drum: brutal up close, wasteful at range, and it drinks ammunition.',
    // TTK p/ 100 hp (corpo): bolter 1,25 s perto / 2,1 s a 20 m; storm bolter 0,67 s perto (11 tiros de ~10) / 2,3 s a 20 m (36 tiros de ~2,8): melhor de perto, parecido de longe; cabeça 0,2 s (4 tiros). 15 tiros/s = a cadência da rajada do som do DoW (~14/s)
    dmg: 28, dmgFar: 28, head: 1, body: 0.35, bodyFar: 0.1, bodyRange: 5, bodyMax: 20, range: 30, maxRange: 120, rate: 15, mag: 80, reload: 3.2, moveMult: 0.9, zoom: true,
  },
  boltpistol: {
    id: 'boltpistol', name: 'Bolt Pistol', short: 'Bolt Pistol', kind: 'projectile', oneHanded: true,   // arma SECUNDÁRIA (kit 'swordpistol'): fica fora de PRIMARY_IDS
    desc: 'A one-handed sidearm: lighter, faster and shorter-ranged than the bolter, with a smaller clip. Semi-automatic.',
    // dmg = tiro na cabeça (cheio, não cai); corpo = dmg × body: 0.6 até 5 m, cai até 0.28 aos 25 m e fica assim até o alcance máximo (24 → 11 de dano: 5 tiros perto, 9 longe)
    dmg: 40, dmgFar: 40, head: 1, body: 0.6, bodyFar: 0.28, bodyRange: 5, bodyMax: 25, range: 20, maxRange: 70, rate: 3.2, mag: 10, reload: 1.6, moveMult: 1.1, zoom: true,
  },
  meltagun: {
    id: 'meltagun', name: 'Meltagun', kind: 'cone',
    desc: 'A heavy shotgun of fusion fire: a blast that melts everything in its path. Narrower and weaker than the multi-melta, but fires faster and runs hot for longer.',
    dmg: 50, dmgFar: 10, head: 1, range: 2, maxRange: 7, cone: 11, rate: 1.5, heat: { shots: 7, lock: 2.5, delay: 1.0, cool: 4 }, moveMult: 1, zoom: true,
  },
  multimelta: {
    id: 'multimelta', name: 'Multi-melta', kind: 'cone',
    desc: 'A twin-barrelled fusion cannon. A wider, far deadlier blast than the meltagun, but slow to cycle, quick to overheat and heavy to carry.',
    dmg: 100, dmgFar: 15, head: 1, range: 2, maxRange: 8, cone: 14, rate: 1 / 1.6, heat: { shots: 4, lock: 3.5, delay: 2.2, cool: 5 }, moveMult: 0.7, zoom: true,
  },
};
export const PRIMARY_IDS = ['bolter', 'stormbolter', 'meltagun', 'multimelta'];   // armas da aba Primary (tecla 1)
export const WEAPON_IDS = PRIMARY_IDS;
// Aba Secondary (tecla 2): a espada sozinha (como sempre) ou o kit espada + pistola bolter. V segue sacando a espada num golpe rápido em qualquer kit.
export const SECONDARIES = {
  chainsword: { id: 'chainsword', name: 'Chainsword', pistol: false, desc: 'A roaring chain-toothed blade. Hit 2 to draw it, or tap V for a quick swing and back to your primary.' },
  swordpistol: { id: 'swordpistol', name: 'Chainsword & Bolt Pistol', pistol: true, desc: 'A duellist pair: hit 2 for the bolt pistol (the chainsword rides in your off hand). The blade is only for close work: tap V for a quick swing and you are back on the pistol or your primary.' },
};
export const SECONDARY_IDS = Object.keys(SECONDARIES);
export const DEFAULT_SECONDARY = 'chainsword';
export const DEFAULT_WEAPON = 'bolter';

// dano por segundo (rajada sustentada, sem contar a recarga, em UM alvo)
export const dps = (w) => w.dmg * w.rate;
// dano de um acerto à distância d (m): 0 além do alcance máximo
export function damageAt(w, d) {
  if (d > w.maxRange) return 0;
  if (!w.dmgFar || d <= w.range) return w.dmg;
  return w.dmg + (w.dmgFar - w.dmg) * ((d - w.range) / (w.maxRange - w.range));
}
// dano real de um acerto à distância d: cabeça = dano × head; corpo = dano × body (padrão 1), que cai de body (até w.range) a bodyFar (em w.maxRange)
export function hitDamage(w, d, head) {
  const base = damageAt(w, d);
  if (head) return base * (w.head || 1);
  if (w.body === undefined) return base;
  const r0 = w.bodyRange ?? w.range, r1 = w.bodyMax ?? w.maxRange;   // a queda do corpo pode começar/terminar antes da do dano base
  const t = r1 > r0 ? Math.max(0, Math.min(1, (d - r0) / (r1 - r0))) : 0;
  return base * (w.body + ((w.bodyFar ?? w.body) - w.body) * t);
}
// fichas: valor + barra 0..1 (escala fixa, para comparar as armas entre si)
export function statRows(w) {
  const rows = [
    { label: 'Damage', text: w.body !== undefined
        ? `${Math.round(w.dmg * w.body)} body → ${Math.round(w.dmgFar * (w.bodyFar ?? w.body))} · ${w.dmg} head`
        : `${w.dmg}${w.dmgFar ? ` → ${w.dmgFar}` : ''}${w.head > 1 ? ` (${Math.round(w.dmg * w.head)} head)` : ''}`, bar: Math.min(1, w.dmg / 100) },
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
  try { const id = localStorage.getItem(KEY); return PRIMARY_IDS.includes(id) ? id : DEFAULT_WEAPON; } catch { return DEFAULT_WEAPON; }
}
export function saveWeaponChoice(id) {
  if (!PRIMARY_IDS.includes(id)) return false;
  try { localStorage.setItem(KEY, id); } catch { /* storage cheio/bloqueado */ }
  return true;
}

const SKEY = 'w40k_secondary';
export function loadSecondaryChoice() {
  try { const id = localStorage.getItem(SKEY); return SECONDARIES[id] ? id : DEFAULT_SECONDARY; } catch { return DEFAULT_SECONDARY; }
}
export function saveSecondaryChoice(id) {
  if (!SECONDARIES[id]) return false;
  try { localStorage.setItem(SKEY, id); } catch { /* storage cheio/bloqueado */ }
  return true;
}
