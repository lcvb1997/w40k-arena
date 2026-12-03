// Sons extraídos do Dawn of War: Dark Crusade (tools/dow/export_audio.py -> public/audio/*.wav).
let ctx = null;
const buffers = {};
const BASE = import.meta.env.BASE_URL;   // './' no build (funciona em qualquer subpasta, ex.: GitHub Pages); '/' no dev
const NAMES = ['bolter_1', 'bolter_2', 'bolter_3', 'bolter_tail_1', 'bolter_tail_2', 'bolter_tail_3', 'reload', 'bolter_draw', ...Array.from({ length: 4 }, (_, i) => `chaos_bolter_${i + 1}`), ...Array.from({ length: 4 }, (_, i) => `chaos_bolter_tail_${i + 1}`), ...Array.from({ length: 6 }, (_, i) => `hit_flesh_${i + 1}`), ...Array.from({ length: 6 }, (_, i) => `hit_armor_${i + 1}`), ...Array.from({ length: 8 }, (_, i) => `step_${i + 1}`)];

// Deve ser chamado a partir de um gesto do usuário (clique em "Entrar na batalha").
export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  for (const n of NAMES) {
    fetch(`${BASE}audio/${n}.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => { buffers[n] = buf; }).catch(() => {});
  }
}

function play(name, { gain = 1, rate = 1 } = {}, buf = null) {
  if (!ctx || (!buf && !buffers[name])) return;
  const src = ctx.createBufferSource();
  src.buffer = buf || buffers[name];
  src.playbackRate.value = rate;
  const g = ctx.createGain(); g.gain.value = gain;
  src.connect(g).connect(ctx.destination);
  src.start();
  src._g = g;
  return src;
}

let last = -1;
let cur = null;      // tiro anterior ainda soando: {src, g}
let tailTimer = 0;
let tailCur = null;  // estampido tocando agora   // estampido agendado para depois do último tiro
// chaos = bolter do Caos (tools/dow/export_chaos_bolter.py: chaos_bolter_1..4 + estampidos); senão o dos Space Marines (bolter_1..3)
const bolterSet = (chaos) => (chaos ? { pre: 'chaos_bolter', n: 4 } : { pre: 'bolter', n: 3 });
export function playShot(chaos = false) {
  const B = bolterSet(chaos);
  // Cada tiro é só o 1º estampido seco do bolter. O estampido final (decaimento) só toca se nenhum outro
  // tiro vier logo depois: tiro único = tiro + estampido; rajada = tiros secos e o estampido no último.
  clearTimeout(tailTimer);
  if (tailCur && ctx) { // novo tiro durante o estampido: abafa o estampido
    const t = ctx.currentTime, g = tailCur.g.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.04);
    tailCur.src.stop(t + 0.05); tailCur = null;
  }
  if (cur && ctx) {
    const t = ctx.currentTime;
    cur.g.gain.cancelScheduledValues(t); cur.g.gain.setValueAtTime(cur.g.gain.value, t);
    cur.g.gain.linearRampToValueAtTime(0, t + 0.05);
    cur.src.stop(t + 0.06);
  }
  let i; do { i = 1 + Math.floor(Math.random() * B.n); } while (i === last); last = i; // não repete a mesma variação
  const rate = 0.97 + Math.random() * 0.06;
  const src = play(`${B.pre}_${i}`, { gain: 0.8, rate });
  if (!src) return;
  cur = { src, g: src._g };
  src.onended = () => { if (cur && cur.src === src) cur = null; };
  // o estampido entra ainda durante o tiro (sobreposição ~0,15 s com fade-in) para os dois soarem como um só som
  tailTimer = setTimeout(() => {
    const t = play(`${B.pre}_tail_${i}`, { gain: 0, rate });
    if (!t || !ctx) return;
    tailCur = { src: t, g: t._g }; t.onended = () => { if (tailCur && tailCur.src === t) tailCur = null; };
    const n = ctx.currentTime;
    t._g.gain.setValueAtTime(0, n); t._g.gain.linearRampToValueAtTime(0.55, n + 0.12);
  }, (src.buffer.duration - 0.17) / rate * 1000);
}
// Tiro de outro atirador (bots), leve para dezenas de tiros por segundo: só o disparo seco, volume e pan pela posição, limite de vozes.
let activeOther = 0;
export function playShotAt(dist, pan = 0, chaos = false) {
  if (!ctx || dist > 70 || activeOther >= 12) return;
  const B = bolterSet(chaos), name = `${B.pre}_${1 + Math.floor(Math.random() * B.n)}`;
  if (!buffers[name]) return;
  const src = ctx.createBufferSource(); src.buffer = buffers[name];
  src.playbackRate.value = 0.95 + Math.random() * 0.1;
  const g = ctx.createGain(); g.gain.value = 0.7 / (1 + dist / 7);
  const nodes = [g];
  if (ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = Math.max(-0.9, Math.min(0.9, pan)); src.connect(pn).connect(g); } else src.connect(g);
  g.connect(ctx.destination);
  activeOther++; src.onended = () => { activeOther--; };
  src.start(0, 0, 0.32);   // só o primeiro disparo, sem estampido
}
// Cada tiro do jogador que acerta um marine (Imperium ou Chaos): impacto de bala em armadura pesada do DoW.
let lastArmor = -1;
// `dist` = distância (m) entre o atirador e o alvo: quanto mais longe, mais baixo (≈0,32 colado → ≈0,09 a 60 m).
export function playHit(head = false, dist = 0) {
  let i; do { i = 1 + Math.floor(Math.random() * 6); } while (i === lastArmor); lastArmor = i;
  const att = 1 / (1 + dist / 12);
  play(`hit_armor_${i}`, { gain: (head ? 0.4 : 0.32) * Math.max(0.25, att) * 1.0 + 0.02, rate: (head ? 1.05 : 0.97) + Math.random() * 0.06 });
}
// Estalo de abate: impacto de bala em carne do DoW (toca junto do impacto de armadura do tiro final). Se os WAVs ainda não carregaram, usa o estalo sintetizado.
export function playKill(head = false) {
  if (!ctx) return;
  if (buffers.hit_flesh_1 && buffers.hit_armor_1) {
    play(`hit_flesh_${1 + Math.floor(Math.random() * 6)}`, { gain: head ? 1 : 0.85, rate: (head ? 1.04 : 0.96) + Math.random() * 0.08 });
    return;
  }
  const t = ctx.currentTime, out = ctx.createGain(); out.gain.value = head ? 0.9 : 0.65; out.connect(ctx.destination);
  const nb = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.05), ctx.sampleRate), d = nb.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
  const n = ctx.createBufferSource(); n.buffer = nb;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = head ? 3200 : 2200;
  n.connect(hp).connect(out); n.start(t);
  const tone = (f0, f1, dur, type, vol) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.02);
  };
  tone(head ? 2600 : 1900, head ? 1500 : 1100, 0.14, 'triangle', 0.5);
  tone(150, 55, 0.12, 'sine', 0.7);
}
// ---- Chainsword (tools/dow/export_chainsword.py -> public/audio/chainsword/*.wav): motor em laço + acerto no alvo ----
// loyal = Space Marines (6 idle, 8 hit); chaos = Chaos (5 idle, 5 hit). Carrega sob demanda, na primeira vez que a espada é sacada.
const CS_COUNT = { loyal: { idle: 6, hit: 8 }, chaos: { idle: 5, hit: 5 } };
const csBufs = {}, csLoading = {};
function csLoad(side) {
  if (!csLoading[side]) csLoading[side] = Promise.all(['idle', 'hit'].flatMap((k) => Array.from({ length: CS_COUNT[side][k] }, (_, i) => {
    const n = `${side}_${k}_${i + 1}`;
    return fetch(`${BASE}audio/chainsword/${n}.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => { csBufs[n] = buf; }).catch(() => {});
  })));
  return csLoading[side];
}
const CS_IDLE_GAIN = 0.36, CS_REV_GAIN = 0.55, CS_XFADE = 0.15;
let cs = null;   // { side, master, timer, next, last, srcs }
export function chainswordOn(side) {
  if (!ctx || (cs && cs.side === side)) return;
  chainswordOff();
  const master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
  cs = { side, master, timer: 0, next: 0, last: -1, srcs: new Set(), rev: false };
  const me = cs;
  csLoad(side).then(() => {
    if (cs !== me) return;
    me.next = ctx.currentTime + 0.02;
    master.gain.setTargetAtTime(CS_IDLE_GAIN, ctx.currentTime, 0.08);
    const tick = () => {   // agenda o próximo trecho de motor (emendado com um pequeno cruzamento) sempre com ~1 s de folga
      while (me.next < ctx.currentTime + 1) {
        let i; do { i = 1 + Math.floor(Math.random() * CS_COUNT[side].idle); } while (i === me.last && CS_COUNT[side].idle > 1);
        const buf = csBufs[`${side}_idle_${i}`]; if (!buf) break;
        me.last = i;
        const src = ctx.createBufferSource(); src.buffer = buf;
        const g = ctx.createGain(), t0 = me.next, t1 = t0 + buf.duration;
        g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(1, t0 + CS_XFADE); g.gain.setValueAtTime(1, t1 - CS_XFADE); g.gain.linearRampToValueAtTime(0, t1);
        src.connect(g).connect(master); src.start(t0); me.srcs.add(src); src.onended = () => me.srcs.delete(src);
        me.next = t1 - CS_XFADE;
      }
    };
    tick(); me.timer = setInterval(tick, 250);
  });
}
export function chainswordOff() {
  if (!cs) return;
  const me = cs; cs = null; clearInterval(me.timer);
  me.master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
  setTimeout(() => { for (const src of me.srcs) { try { src.stop(); } catch {} } me.master.disconnect(); }, 400);
}
export function chainswordRev(on) {   // golpeando: motor mais alto
  if (!cs || cs.rev === on) return;
  cs.rev = on; cs.master.gain.setTargetAtTime(on ? CS_REV_GAIN : CS_IDLE_GAIN, ctx.currentTime, on ? 0.04 : 0.25);
}
let lastCsHit = -1, csHitSrc = null;
export function playChainswordHit(side, dist = 0) {
  if (!ctx) return;
  const n = CS_COUNT[side].hit; let i; do { i = 1 + Math.floor(Math.random() * n); } while (i === lastCsHit && n > 1); lastCsHit = i;
  const buf = csBufs[`${side}_hit_${i}`]; if (!buf) return;
  if (csHitSrc) { try { csHitSrc._g.gain.setTargetAtTime(0, ctx.currentTime, 0.04); } catch {} }   // um acerto novo abafa o anterior
  csHitSrc = play(`${side}_hit_${i}`, { gain: 0, rate: 0.97 + Math.random() * 0.06 }, buf);
  if (csHitSrc) csHitSrc._g.gain.value = (side === 'chaos' ? 0.3 : 0.85) * Math.max(0.3, 1 / (1 + dist / 12));   // hits do Caos mais baixos
}
// ---- Meltagun / Multi-melta (tools/dow/export_melta.py -> public/audio/melta/*.wav): um tiro por disparo e impacto. Carrega sob demanda. ----
const MELTA_COUNT = { meltagun: 4, multimelta: 4, impact: 5 };
const mBufs = {};
let mLoading = null;
function meltaLoad() {
  if (!ctx) return null;
  if (!mLoading) mLoading = Promise.all(Object.entries(MELTA_COUNT).flatMap(([k, n]) => Array.from({ length: n }, (_, i) => {
    const name = `${k}_${i + 1}`;
    return fetch(`${BASE}audio/melta/${name}.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => { mBufs[name] = buf; }).catch(() => {});
  })));
  return mLoading;
}
const lastM = {};
function pickMelta(k) {
  const n = MELTA_COUNT[k]; let i; do { i = 1 + Math.floor(Math.random() * n); } while (i === lastM[k] && n > 1); lastM[k] = i;
  return mBufs[`${k}_${i}`];
}
export function preloadMelta() { return meltaLoad(); }
export function playMeltagun(dist = 0) {   // 1 tiro; `dist` (m) abaixa o volume para quem ouve de longe
  if (!ctx) return;
  meltaLoad();
  const buf = pickMelta('meltagun'); if (!buf) return;
  return play('', { gain: 0.9 * Math.max(0.25, 1 / (1 + dist / 25)), rate: 0.97 + Math.random() * 0.06 }, buf);
}
let lastImpactT = -1;
export function playMeltaImpact(dist = 0) {   // no máximo 1 a cada 0,3 s (o feixe acerta o tempo todo)
  if (!ctx || ctx.currentTime - lastImpactT < 0.3) return;
  const buf = pickMelta('impact'); if (!buf) return;
  lastImpactT = ctx.currentTime;
  return play('', { gain: 0.5 * Math.max(0.2, 1 / (1 + dist / 20)), rate: 0.95 + Math.random() * 0.1 }, buf);
}
export function playMultimelta(dist = 0) {   // 1 tiro, mais grave e pesado que o da meltagun
  if (!ctx) return;
  meltaLoad();
  const buf = pickMelta('multimelta'); if (!buf) return;
  return play('', { gain: 1.0 * Math.max(0.25, 1 / (1 + dist / 25)), rate: 0.93 + Math.random() * 0.05 }, buf);
}
// ---- Pistolas (tools/dow/export_pistol.py -> public/audio/pistol/*.wav, bolter: marines sm_1..5, Caos chaos_1..4; tools/dow/export_blades.py -> public/audio/plasma/*.wav, plasma: sm_1..7, chaos_1..5).
// Um tiro por disparo. Carrega sob demanda. ----
const PISTOL_SETS = { bolt: { dir: 'pistol', sm: 5, chaos: 4 }, plasma: { dir: 'plasma', sm: 7, chaos: 5 } };
const pBufs = {};
let pLoading = null;
function pistolLoad() {
  if (!ctx) return null;
  if (!pLoading) pLoading = Promise.all(Object.entries(PISTOL_SETS).flatMap(([kind, set]) => ['sm', 'chaos'].flatMap((fam) => Array.from({ length: set[fam] }, (_, i) => {
    const name = `${kind}_${fam}_${i + 1}`;
    return fetch(`${BASE}audio/${set.dir}/${fam}_${i + 1}.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => { pBufs[name] = buf; }).catch(() => {});
  }))));
  return pLoading;
}
export function preloadPistol() { pcEnsure(); return pistolLoad(); }
const pLast = { bolt: -1, plasma: -1 };
let pCur = null;   // tiro anterior ainda soando (o sample dura ~1,5 s e a cadência é de ~3 tiros/s): o novo corta o antigo
function pickPistol(chaos, plasma) {
  const kind = plasma ? 'plasma' : 'bolt', fam = chaos ? 'chaos' : 'sm', n = PISTOL_SETS[kind][fam]; let i; do { i = 1 + Math.floor(Math.random() * n); } while (i === pLast[kind] && n > 1); pLast[kind] = i;
  return pBufs[`${kind}_${fam}_${i}`];
}
// Som de carga da pistola de plasma (pc_charge.fda do DoW, tools/dow/export_plasma_charge.py): toca ao passar do toque curto e acompanha a carga; some ao soltar/cancelar
let pcBuf = null, pcLoad = false, pcCur = null;
function pcEnsure() { if (!ctx || pcLoad) return; pcLoad = true; fetch(`${BASE}audio/plasma/charge.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((b) => { pcBuf = b; }).catch(() => {}); }
export function plasmaChargeStart(dur = 0.9) {
  if (!ctx) return;
  if (!pcBuf) { pcEnsure(); return; }
  plasmaChargeStop(0.02);
  const src = play('', { gain: 0.7, rate: Math.min(1.6, Math.max(0.6, pcBuf.duration / dur)) }, pcBuf); if (!src) return;
  pcCur = { src, g: src._g }; src.onended = () => { if (pcCur && pcCur.src === src) pcCur = null; };
}
export function plasmaChargeStop(fade = 0.08) {
  if (!pcCur || !ctx) return;
  const t = ctx.currentTime, g = pcCur.g.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + fade); pcCur.src.stop(t + fade + 0.01); pcCur = null;
}
export function playPistol(chaos = false, plasma = false) {   // tiro do jogador local
  if (!ctx) return;
  pistolLoad();
  const buf = pickPistol(chaos, plasma); if (!buf) return;
  if (pCur) { const t = ctx.currentTime, g = pCur.g.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.05); pCur.src.stop(t + 0.06); pCur = null; }
  const src = play('', { gain: plasma ? 0.8 : 0.85, rate: 0.97 + Math.random() * 0.06 }, buf);
  if (!src) return;
  pCur = { src, g: src._g }; src.onended = () => { if (pCur && pCur.src === src) pCur = null; };
}
export function playPistolAt(dist, pan = 0, chaos = false, plasma = false) {   // tiro de outro atirador: volume e pan pela posição, só o começo do sample, limite de vozes
  if (!ctx || dist > 70 || activeOther >= 12) return;
  pistolLoad();
  const buf = pickPistol(chaos, plasma); if (!buf) return;
  const src = ctx.createBufferSource(); src.buffer = buf;
  src.playbackRate.value = 0.95 + Math.random() * 0.1;
  const g = ctx.createGain(); g.gain.value = 0.7 / (1 + dist / 7);
  if (ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = Math.max(-0.9, Math.min(0.9, pan)); src.connect(pn).connect(g); } else src.connect(g);
  g.connect(ctx.destination);
  activeOther++; src.onended = () => { activeOther--; };
  src.start(0, 0, 0.6);
}
// ---- Espada de energia (tools/dow/export_blades.py -> public/audio/powersword/hit_1..4.wav; o DoW não tem sons próprios dela para o Caos): zumbido/corte a cada golpe. ----
const PS_COUNT = 4, psBufs = [];
let psLoading = null, psLast = -1, psCur = null;
function psLoad() {
  if (!ctx) return null;
  if (!psLoading) psLoading = Promise.all(Array.from({ length: PS_COUNT }, (_, i) => fetch(`${BASE}audio/powersword/hit_${i + 1}.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => { psBufs[i] = buf; }).catch(() => {})));
  return psLoading;
}
export function preloadPowerSword() { return psLoad(); }
export function playPowerSword(dist = 0) {
  if (!ctx) return;
  psLoad();
  let i; do { i = Math.floor(Math.random() * PS_COUNT); } while (i === psLast && PS_COUNT > 1); psLast = i;
  const buf = psBufs[i]; if (!buf) return;
  if (psCur) { try { psCur._g.gain.setTargetAtTime(0, ctx.currentTime, 0.04); } catch {} }   // um golpe novo abafa o anterior
  psCur = play('', { gain: 0, rate: 0.97 + Math.random() * 0.06 }, buf);
  if (psCur) psCur._g.gain.value = 0.8 * Math.max(0.3, 1 / (1 + dist / 12));
}
// ---- Storm bolter (tools/dow/export_stormbolter.py -> public/audio/stormbolter/sb_1..5.wav): cada amostra é uma RAJADA contínua de ~2,4 s (~14 tiros/s), não um tiro.
// Laço = 20 períodos exatos de 70,57 ms (3112 amostras) começando 3 períodos depois do 1º tiro: sem emenda audível. Jogador local: a rajada toca em laço enquanto os tiros chegam e cai com fade ~0,2 s depois do último. Outros atiradores: uma fatia curta da rajada por tiro. ----
const SB_COUNT = 5, SB_LOOP = [0.2534, 1.6647], sbBufs = [];
let sbLoading = null, sbCur = null, sbTimer = 0;
function sbLoad() {
  if (!ctx) return null;
  if (!sbLoading) sbLoading = Promise.all(Array.from({ length: SB_COUNT }, (_, i) => fetch(`${BASE}audio/stormbolter/sb_${i + 1}.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => { sbBufs[i] = buf; }).catch(() => {})));
  return sbLoading;
}
export function preloadStormbolter() { return sbLoad(); }
function sbStop() {
  if (!sbCur || !ctx) return;
  const t = ctx.currentTime, g = sbCur.g.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.12); sbCur.src.stop(t + 0.14); sbCur = null;
}
export function playStormbolter() {   // chamado a cada tiro do jogador local
  if (!ctx) return;
  sbLoad();
  clearTimeout(sbTimer); sbTimer = setTimeout(sbStop, 210);
  if (sbCur) return;
  const buf = sbBufs[Math.floor(Math.random() * SB_COUNT)] || sbBufs.find(Boolean); if (!buf) return;
  const src = play('', { gain: 0.42 }, buf); if (!src) return;
  src.loop = true; src.loopStart = SB_LOOP[0]; src.loopEnd = SB_LOOP[1];
  sbCur = { src, g: src._g }; src.onended = () => { if (sbCur && sbCur.src === src) sbCur = null; };
}
export function stopStormbolter() { clearTimeout(sbTimer); sbStop(); }
export function playStormbolterAt(dist, pan = 0) {   // tiro de outro atirador
  if (!ctx || dist > 70 || activeOther >= 12) return;
  sbLoad();
  const buf = sbBufs[Math.floor(Math.random() * SB_COUNT)] || sbBufs.find(Boolean); if (!buf) return;
  const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = 0.95 + Math.random() * 0.1;
  const g = ctx.createGain(); g.gain.value = 0.32 / (1 + dist / 7);
  if (ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = Math.max(-0.9, Math.min(0.9, pan)); src.connect(pn).connect(g); } else src.connect(g);
  g.connect(ctx.destination);
  activeOther++; src.onended = () => { activeOther--; };
  src.start(0, 0.2 + Math.random() * 1.5, 0.11);
}
export function playReload(rate = 1) { return play('reload', { gain: 0.9, rate }); }
// Sacar o bolter (tecla 1): o engatilhar do fim da recarga (reload.wav, 2,34 s em diante), cortado em bolter_draw.wav
export function playBolterDraw() { return play('bolter_draw', { gain: 0.8 }); }

let lastStep = -1;
// Passo do marine (DoW, piso duro). `vol` 0..1 (andando < correndo).
export function playStep(vol = 1) {
  let i; do { i = 1 + Math.floor(Math.random() * 8); } while (i === lastStep); lastStep = i;
  play(`step_${i}`, { gain: 0.55 * vol, rate: 0.95 + Math.random() * 0.1 });
}

// Pulo: impulso da decolagem (passo pesado e grave) / aterrissagem (passo duplo, mais forte). `vol` 0..1.
export function playJump(vol = 1) {
  let i; do { i = 1 + Math.floor(Math.random() * 8); } while (i === lastStep); lastStep = i;
  play(`step_${i}`, { gain: 0.8 * vol, rate: 0.8 + Math.random() * 0.08 });
}
export function playLand(vol = 1) {
  let i; do { i = 1 + Math.floor(Math.random() * 8); } while (i === lastStep); lastStep = i;
  play(`step_${i}`, { gain: 1.0 * vol, rate: 0.72 + Math.random() * 0.08 });
}

// ---------- Vozes (public/audio/voz, ver tools/dow/export_voices.py) ----------
let voiceManifest = null;
const voiceBufs = {};      // arquivo -> {buf, t0, t1} (início/fim sem silêncio)
let voiceCur = null;
const voiceLast = {};
function loadManifest() {
  if (!voiceManifest) voiceManifest = fetch(`${BASE}audio/voz/manifest.json`, { cache: 'no-store' }).then((r) => r.json()).catch(() => { voiceManifest = null; return {}; });
  return voiceManifest;
}
function trimmed(buf) { // corta o silêncio do começo e do fim
  const x = buf.getChannelData(0), th = 0.02;
  let a = 0, b = x.length - 1;
  while (a < b && Math.abs(x[a]) < th) a++;
  while (b > a && Math.abs(x[b]) < th) b--;
  return { buf, t0: Math.max(0, a / buf.sampleRate - 0.03), t1: Math.min(buf.duration, b / buf.sampleRate + 0.08) };
}
// Toca uma fala aleatória da categoria (uma de cada vez). Devolve a duração (s) ou 0.
// Se já há uma fala tocando, a nova é descartada (a em curso termina antes), EXCETO o grito de abate (priority 2), que interrompe e toma a frente.
let voiceCurPri = 0;
export async function playVoice(faction, unit, cats, { gain = 0.9, rate = 1, priority = 0 } = {}) {
  if (!ctx) return 0;
  if (voiceBusy() && (priority < 2 || priority < voiceCurPri)) return 0;   // uma fala só termina quando acaba; exceção: abate (2) e morte (3) interrompem; a morte nunca é cortada por menor prioridade
  const m = (await loadManifest())?.[faction]?.[unit];
  const list = [].concat(cats).flatMap((c) => m?.[c] || []);
  if (!list.length) return 0;
  const key = faction + unit + cats;
  let f; do { f = list[Math.floor(Math.random() * list.length)]; } while (list.length > 1 && f.file === voiceLast[key]);
  voiceLast[key] = f.file;
  let v = voiceBufs[f.file];
  if (!v) {
    try { v = voiceBufs[f.file] = trimmed(await ctx.decodeAudioData(await (await fetch(`${BASE}audio/voz/${f.file}`)).arrayBuffer())); } catch { return 0; }
  }
  if (voiceBusy() && (priority < 2 || priority < voiceCurPri)) return 0;   // outra fala começou enquanto carregava este arquivo: não corta, descarta
  if (voiceCur) { try { voiceCur.stop(); } catch {} }   // só o grito de abate (priority 2) chega aqui com fala tocando: toma a frente
  voiceCurPri = priority;
  const src = ctx.createBufferSource(); src.buffer = v.buf;
  src.playbackRate.value = rate;
  const g = ctx.createGain(); g.gain.value = gain;
  src.connect(g).connect(ctx.destination);
  src.start(0, v.t0, v.t1 - v.t0);
  voiceCur = src; src.onended = () => { if (voiceCur === src) { voiceCur = null; voiceCurPri = 0; } };
  voiceUntil = ctx.currentTime + (v.t1 - v.t0) / rate;
  return (v.t1 - v.t0) / rate;
}
// Fala de OUTRO marine (ex.: grito de morte de um bot): não corta a fala do jogador; volume e pan pela distância/posição.
let activeVox = 0;
// priority: o grito de abate (combat) ignora o limite de vozes simultâneas; as demais (morte etc.) cedem a ele.
export async function playVoiceAt(faction, unit, cats, dist, pan = 0, priority = 0) {
  if (!ctx || dist > 60 || (priority < 2 && activeVox >= 4)) return;
  const m = (await loadManifest())?.[faction]?.[unit];
  const list = [].concat(cats).flatMap((c) => m?.[c] || []);
  if (!list.length) return;
  const f = list[Math.floor(Math.random() * list.length)];
  let v = voiceBufs[f.file];
  if (!v) {
    try { v = voiceBufs[f.file] = trimmed(await ctx.decodeAudioData(await (await fetch(`${BASE}audio/voz/${f.file}`)).arrayBuffer())); } catch { return; }
  }
  const src = ctx.createBufferSource(); src.buffer = v.buf;
  src.playbackRate.value = 0.95 + Math.random() * 0.1;
  const g = ctx.createGain(); g.gain.value = 0.9 / (1 + dist / 12);
  if (ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = Math.max(-0.9, Math.min(0.9, pan)); src.connect(pn).connect(g); } else src.connect(g);
  g.connect(ctx.destination);
  activeVox++; src.onended = () => { activeVox--; };
  src.start(0, v.t0, v.t1 - v.t0);
}
let voiceUntil = 0;
export function voiceBusy() { return !!ctx && ctx.currentTime < voiceUntil; }

// ---------- Música de fim de partida (public/audio/victory) ----------
const THEMES = { loyal: 'Dawn of War - Space Marines Theme.mp3', chaos: 'Dawn of War - Chaos Theme.mp3', menu: 'Dawn of War Main Theme.mp3' };
let music = null, musicFade = 0, musicTeam = null;
// Toca o tema de uma facção ('loyal' | 'chaos') com fade-in. Vitória = tema do seu time; derrota = tema do time que venceu.
export function playMusic(team, { gain = 0.7, fadeIn = 1.2, loop = false } = {}) {
  if (music && musicTeam === team && !music.ended && loop) return;   // já tocando esse tema em loop: não reinicia
  stopMusic(0);
  musicTeam = team;
  const a = new Audio(encodeURI(`${BASE}audio/victory/${THEMES[team]}`));
  a.volume = 0; a.loop = loop;
  // autoplay bloqueado até o 1º gesto do usuário: tenta de novo no primeiro clique/tecla
  const retry = () => { if (music === a) a.play().catch(() => {}); };
  a.play().catch(() => { for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, retry, { once: true }); });
  const t0 = performance.now();
  clearInterval(musicFade);
  musicFade = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / (fadeIn * 1000));
    a.volume = gain * k;
    if (k >= 1) clearInterval(musicFade);
  }, 50);
  music = a;
}
export function stopMusic(fadeOut = 0.6) {
  clearInterval(musicFade);
  const a = music; music = null;
  if (!a) return;
  if (fadeOut <= 0) { a.pause(); return; }
  const v0 = a.volume, t0 = performance.now();
  const iv = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / (fadeOut * 1000));
    a.volume = v0 * (1 - k);
    if (k >= 1) { clearInterval(iv); a.pause(); }
  }, 50);
}
