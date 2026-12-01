// Regras do modo Conquista, sem THREE nem DOM (a mesma lógica serve ao Battle no single player e, depois, à Room no multiplayer).
// Cada ponto tem um progresso `prog` de -1 (Chaos) a +1 (Imperium). Quem está sozinho no raio empurra o progresso para o seu lado;
// com os dois times dentro, o ponto fica disputado e trava. O dono muda ao cruzar 0 (vira neutro) e ao chegar em ±1.
// Bilhetes: cada time começa com TICKETS; cada abate tira 1 do time da vítima, e quem segura a maioria dos pontos faz o outro sangrar.

export const CQ = {
  TICKETS: 150,
  CAP_RATE: 0.06,     // progresso/s por jogador no ponto (1 jogador: ~17 s de neutro a dono)
  MAX_PUSH: 4,        // a partir de 4 jogadores a velocidade não aumenta mais
  BLEED_EVERY: 4,     // s entre cada sangria de bilhetes
};

export class Conquest {
  constructor(points) {
    this.points = points.map((p) => ({
      id: p.id, name: p.name, x: p.x, z: p.z, r: p.r,
      prog: p.start === 'loyal' ? 1 : p.start === 'chaos' ? -1 : 0, owner: p.start || null,
      n: { loyal: 0, chaos: 0 }, contested: false,
    }));
    this.tickets = { loyal: CQ.TICKETS, chaos: CQ.TICKETS };
    this.bleedT = 0; this.winner = null;
  }

  owned(team) { return this.points.filter((p) => p.owner === team); }

  // units: [{ team, alive, pos:{x,z} }]. Devolve os eventos do passo: { type:'capture'|'lost', point, team }
  update(dt, units) {
    const ev = [];
    if (this.winner) return ev;
    for (const p of this.points) {
      let l = 0, c = 0;
      for (const u of units) {
        if (!u.alive) continue;
        const dx = u.pos.x - p.x, dz = u.pos.z - p.z;
        if (dx * dx + dz * dz > p.r * p.r) continue;
        if (u.team === 'loyal') l++; else c++;
      }
      p.n.loyal = l; p.n.chaos = c; p.contested = l > 0 && c > 0;
      if (!p.contested && (l || c)) {
        const push = CQ.CAP_RATE * Math.min(CQ.MAX_PUSH, l || c) * dt;
        p.prog = Math.max(-1, Math.min(1, p.prog + (l ? push : -push)));
      }
      const was = p.owner;
      if (p.prog >= 1) p.owner = 'loyal';
      else if (p.prog <= -1) p.owner = 'chaos';
      else if ((p.owner === 'loyal' && p.prog <= 0) || (p.owner === 'chaos' && p.prog >= 0)) p.owner = null;
      if (p.owner !== was) {
        if (was) ev.push({ type: 'lost', point: p, team: was });
        if (p.owner) ev.push({ type: 'capture', point: p, team: p.owner });
      }
    }
    // sangria: quem tem a maioria dos pontos tira bilhetes do outro (1 por ponto de diferença a cada BLEED_EVERY s)
    const ol = this.owned('loyal').length, oc = this.owned('chaos').length, half = this.points.length / 2;
    const lead = ol > half ? 'loyal' : oc > half ? 'chaos' : null;
    if (lead) {
      this.bleedT += dt;
      while (this.bleedT >= CQ.BLEED_EVERY) {
        this.bleedT -= CQ.BLEED_EVERY;
        this.lose(lead === 'loyal' ? 'chaos' : 'loyal', Math.abs(ol - oc));
      }
    } else this.bleedT = 0;
    return ev;
  }

  // o time perde n bilhetes (abate ou sangria); devolve o vencedor quando um chega a 0
  lose(team, n = 1) {
    if (this.winner) return this.winner;
    this.tickets[team] = Math.max(0, this.tickets[team] - n);
    if (this.tickets[team] <= 0) this.winner = team === 'loyal' ? 'chaos' : 'loyal';
    return this.winner;
  }

  // ponto do time para os bots: o mais perto que ainda não é dele (ou que está sendo tomado); com tudo dele, o mais ameaçado
  goalFor(team, pos, salt = 0) {
    let best = null, bs = 1e9;
    for (const p of this.points) {
      const mine = p.owner === team && (team === 'loyal' ? p.prog : -p.prog) >= 1;
      const d = Math.hypot(p.x - pos.x, p.z - pos.z);
      let s = d + (mine ? 140 : 0) + salt * Math.sin(p.x * 0.31 + p.z * 0.17 + salt * 7) * 18;   // `salt` espalha os bots entre pontos parecidos
      if (p.n[team === 'loyal' ? 'chaos' : 'loyal'] > 0 && mine) s -= 160;                      // ponto meu sob ataque: acudir
      if (s < bs) { bs = s; best = p; }
    }
    return best;
  }
}
