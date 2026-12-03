// Tabela das armas: slot principal (tecla 1), SECUNDÁRIA de tiro (pistola, tecla 2) e CORPO A CORPO (espada, tecla V; tecla 2 se não houver pistola). Com pistola, a espada também fica visível na mão livre. Compartilhada pelo jogo, pela página de loadout (/loadout.html) e,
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
  plasmapistol: {
    id: 'plasmapistol', name: 'Plasma Pistol', short: 'Plasma Pistol', kind: 'projectile', oneHanded: true, plasma: true,   // arma SECUNDÁRIA: fora de PRIMARY_IDS
    desc: 'A sidearm that fires a superheated bolt and runs hot like a melta: no clip, only heat. Tap the left mouse button for quick plasma bolts; hold it to charge a heavier shot, release to fire. Two fully charged shots in a row release a bigger, deadlier overcharged blast.',
    // dmg = cabeça (cheia, não cai); corpo = dmg × body, com a mesma janela de queda da pistola bolter (5 a 25 m): rápido 30 -> 9; carga cheia (x2) 60 -> 18, então 2 cargas cheias matam (100) até ~9 m e 3+ mais longe. Sem pente: superaquece como a melta (heat.shots = calor máximo; tiro rápido = 1, carregado = 1..3, sobrecarga = 5)
    dmg: 60, dmgFar: 60, head: 1, body: 0.5, bodyFar: 0.15, bodyRange: 5, bodyMax: 25, range: 18, maxRange: 60, rate: 2.2, moveMult: 1.05, zoom: true,
    heat: { shots: 10, lock: 5, delay: 1.0, cool: 3.5 },
    // tiro carregado: segurar o botão esquerdo por `time` s = carga cheia (soltar antes de `min` s = tiro rápido); dano e tamanho do projétil sobem de 1 até dmgMul / sizeMul; calor 1 + 2 × carga.
    // Dois tiros de carga cheia seguidos (o 2º até `window` s depois do 1º) = SOBRECARGA: o 2º sai com overDmg / overSize e custa overHeat de calor
    charge: { time: 1.2, min: 0.3, dmgMul: 2, sizeMul: 2.2, heatFull: 3, window: 5, coolDelay: 1.5, overDmg: 3, overSize: 3.4, overHeat: 5 },
  },
  meltagun: {
    id: 'meltagun', name: 'Meltagun', kind: 'cone',
    desc: 'A heavy shotgun of fusion fire: a blast that melts everything in its path. Narrower and weaker than the multi-melta, but fires faster and runs hot for longer.',
    dmg: 50, dmgFar: 10, head: 1, range: 2, maxRange: 8, cone: 11, rate: 1.5, heat: { shots: 7, lock: 2.5, delay: 1.0, cool: 4 }, moveMult: 1, zoom: true,
  },
  multimelta: {
    id: 'multimelta', name: 'Multi-melta', kind: 'cone',
    desc: 'A twin-barrelled fusion cannon. A wider, far deadlier blast than the meltagun, but slow to cycle, quick to overheat and heavy to carry.',
    dmg: 100, dmgFar: 15, head: 1, range: 2, maxRange: 7, cone: 14, rate: 1 / 1.6, heat: { shots: 4, lock: 3.5, delay: 2.2, cool: 5 }, moveMult: 0.7, zoom: true,
  },
};
export const PRIMARY_IDS = ['bolter', 'stormbolter', 'meltagun', 'multimelta'];   // armas da aba Primary (tecla 1)
export const WEAPON_IDS = PRIMARY_IDS;
// Secundária de tiro (tecla 2): 'none' = sem pistola (a tecla 2 saca a espada) ou uma pistola; a espada do slot de corpo a corpo fica na mão livre. Cada id (menos 'none') é também uma ficha em WEAPONS.
export const SIDEARMS = {
  none: { id: 'none', name: 'None', desc: 'No sidearm: key 2 draws your melee weapon.' },
  boltpistol: { id: 'boltpistol', name: 'Bolt Pistol', desc: 'Hit 2 to draw it: lighter, faster and shorter-ranged than the bolter, semi-automatic, small clip. Your blade rides in the off hand.' },
  plasmapistol: { id: 'plasmapistol', name: 'Plasma Pistol', desc: 'Hit 2 to draw it: no clip, it overheats like a melta. Tap the left button for quick bolts, hold it for a charged shot; two full charges in a row overcharge the blast. Your blade rides in the off hand.' },
};
export const SIDEARM_IDS = Object.keys(SIDEARMS);
export const DEFAULT_SIDEARM = 'none';
// Corpo a corpo (botão esquerdo com a espada; V = golpe rápido a partir de qualquer arma): dmg por golpe, range (m), rate = velocidade de reprodução do clipe (golpes/s ~ rate/2,03),
// swings = [clipe, fase do clipe em que a lâmina acerta] em sequência (combo). Chainsword: 3 golpes derrubam 100 de vida; espada de energia: 2 golpes, mas é mais lenta.
export const MELEES = {
  chainsword: { id: 'chainsword', name: 'Chainsword', desc: 'A roaring chain-toothed blade. Fast swings, three to bring a man down.', dmg: 34, range: 2.6, rate: 1.5,
    swings: [['marine:melee_1', 0.2], ['marine:melee_2', 0.41]] },
  powersword: { id: 'powersword', name: 'Power Sword', desc: 'A blade wrapped in a disruptor field that shears through plate. Slower and a little longer than the chainsword, but two clean blows kill.', dmg: 50, range: 2.8, rate: 0.9,
    swings: [['ps:power_sword_melee_1', 0.2], ['ps:power_sword_melee_2', 0.44], ['ps:power_sword_melee_3', 0.52]] },
};
export const MELEE_IDS = Object.keys(MELEES);
export const DEFAULT_MELEE = 'chainsword';
export const DEFAULT_WEAPON = 'bolter';

// Tiro da pistola de plasma carregado: `tier` 0 = rápido, 1 = carregado (frac 0..1 da carga), 2 = sobrecarga. Devolve a ficha da arma com dano/tamanho/calor deste tiro (`w.size`, `w.heatCost`).
export function plasmaShot(base, tier = 0, frac = 0) {
  const c = base.charge; if (!c || tier <= 0) return { ...base, size: 1, heatCost: 1 };
  const f = Math.max(0, Math.min(1, frac)), over = tier >= 2, mul = over ? c.overDmg : 1 + (c.dmgMul - 1) * f;
  return { ...base, dmg: base.dmg * mul, dmgFar: base.dmgFar * mul, size: over ? c.overSize : 1 + (c.sizeMul - 1) * f, heatCost: over ? c.overHeat : 1 + (c.heatFull - 1) * f, tier };
}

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
  if (w.charge) rows.push({ label: 'Charged shot', text: `×${w.charge.dmgMul} dmg · ${w.charge.time} s`, bar: Math.min(1, w.charge.dmgMul / 3) }, { label: 'Overcharge (2nd full)', text: `×${w.charge.overDmg} dmg`, bar: Math.min(1, w.charge.overDmg / 3) });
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
  constructor(w) { this.n = w.heat.shots; this.lock = w.heat.lock; this.delay = w.heat.delay; this.cool = w.heat.cool; this.h = 0; this.lockT = 0; this.since = 99; this.dly = this.delay; }
  get locked() { return this.lockT > 0; }
  get frac() { return this.locked ? 1 : Math.min(1, this.h / this.n); }
  get canFire() { return this.lockT <= 0; }
  shot(cost = 1, delay = this.delay) { this.h += cost; this.since = 0; this.dly = delay; if (this.h >= this.n) { this.lockT = this.lock; return true; } return false; }   // true = superaqueceu
  update(dt, hold = false) {   // hold: carregando um tiro (a plasma não esfria)
    if (hold && this.lockT <= 0) { this.since = 0; return; }
    if (this.lockT > 0) { this.lockT -= dt; if (this.lockT <= 0) { this.lockT = 0; this.h = 0; this.since = 99; } return; }
    this.since += dt;
    if (this.since > this.dly) this.h = Math.max(0, this.h - (dt * this.n) / this.cool);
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

const SIDE_KEY = 'w40k_sidearm', MELEE_KEY = 'w40k_melee';
export function loadSidearmChoice() {
  try {
    const id = localStorage.getItem(SIDE_KEY); if (SIDEARMS[id]) return id;
    if (localStorage.getItem('w40k_secondary') === 'swordpistol') return 'boltpistol';   // escolha antiga (kit chainsword + pistola bolter)
  } catch { /* storage bloqueado */ }
  return DEFAULT_SIDEARM;
}
export function saveSidearmChoice(id) {
  if (!SIDEARMS[id]) return false;
  try { localStorage.setItem(SIDE_KEY, id); } catch { /* storage cheio/bloqueado */ }
  return true;
}
export function loadMeleeChoice() {
  try { const id = localStorage.getItem(MELEE_KEY); return MELEES[id] ? id : DEFAULT_MELEE; } catch { return DEFAULT_MELEE; }
}
export function saveMeleeChoice(id) {
  if (!MELEES[id]) return false;
  try { localStorage.setItem(MELEE_KEY, id); } catch { /* storage cheio/bloqueado */ }
  return true;
}
// linhas da ficha de uma espada
export function meleeRows(m) {
  return [{ label: 'Damage', text: `${m.dmg}`, bar: Math.min(1, m.dmg / 100) }, { label: 'Reach', text: `${m.range} m`, bar: Math.min(1, m.range / 4) },
    { label: 'Swings', text: `${m.rate}/s`, bar: Math.min(1, m.rate / 3) }, { label: 'Mobility', text: '100%', bar: 1 }];
}
