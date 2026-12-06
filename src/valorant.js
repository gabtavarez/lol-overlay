/**
 * VALORANT (protótipo). Segue a política da Riot para apps do VALORANT:
 * - só dados do próprio jogador (com login Riot / RSO) e estatísticas gerais sem identificar ninguém;
 * - nada de loja, nada de ver adversários antes da partida, nada de "vá para lá agora" durante o jogo;
 * - a análise é depois da partida (aprender de uma partida para a outra).
 * Enquanto a chave de produção da Riot não sai, os dados são de exemplo (gerados aqui, sempre iguais).
 */
const { t: tr } = require('./i18n');
const content = require('../data/valorant-content.json');

const TIER_GROUPS = ['Ferro', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Diamante', 'Ascendente', 'Imortal'];

/** Nome do elo em português (a tradução fica nos dicionários): 19 -> "Diamante 2". */
function tierName(tier) {
  if (!tier || tier < 3) return tr('Sem ranque');
  if (tier >= 27) return tr('Radiante');
  const g = Math.floor((tier - 3) / 3);
  return `${tr(TIER_GROUPS[g])} ${((tier - 3) % 3) + 1}`;
}

/** Gerador pseudoaleatório com semente: os dados de exemplo saem sempre iguais (capturas e testes estáveis). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const byName = (list, name) => list.find((x) => x.name === name);
const round1 = (n) => Math.round(n * 10) / 10;

/** Partidas de exemplo do próprio jogador (formato que a API oficial de partidas vai preencher). */
function sampleMatches(now = Date.now(), n = 20) {
  const r = rng(26);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const mine = ['Jett', 'Jett', 'Jett', 'Omen', 'Omen', 'Sova', 'Reyna'].map((a) => byName(content.agents, a)).filter(Boolean);
  const maps = content.maps.filter((m) => !['Summit', 'Corrode'].includes(m.name));
  const out = [];
  let at = now - 40 * 60 * 1000;
  for (let i = 0; i < n; i++) {
    const agent = pick(mine);
    const map = pick(maps);
    const win = r() < 0.56;
    const other = 3 + Math.floor(r() * 9);
    const score = win ? [13, other] : [other, 13];
    const rounds = score[0] + score[1];
    const skill = 0.75 + r() * 0.6 + (agent.name === 'Jett' ? 0.1 : 0);
    const kills = Math.max(3, Math.round(rounds * 0.72 * skill + (win ? 2 : 0)));
    const deaths = Math.max(4, Math.round(rounds * (0.62 + r() * 0.25) - (win ? 2 : 0)));
    const assists = Math.round(rounds * (agent.role === 'Initiator' ? 0.35 : 0.18) * (0.6 + r()));
    const adr = Math.round(88 + 70 * (skill - 0.6) + r() * 22);
    // rodadas: quem venceu cada uma, com 13 para o vencedor e a última sempre do vencedor
    const seq = [...Array(score[0]).fill(true), ...Array(score[1]).fill(false)];
    for (let k = seq.length - 2; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [seq[k], seq[j]] = [seq[j], seq[k]]; }
    const lastIdx = seq.lastIndexOf(win);
    [seq[lastIdx], seq[seq.length - 1]] = [seq[seq.length - 1], seq[lastIdx]];
    out.push({
      id: `sample-${i + 1}`,
      at,
      duration: Math.round(rounds * 100 + r() * 300),
      queue: 'competitive',
      map: map.id,
      agent: agent.id,
      result: win ? 'win' : 'lose',
      score,
      kills,
      deaths,
      assists,
      acs: Math.round(adr * 1.45 + kills * 3),
      adr,
      hs: Math.round(16 + r() * 18),
      firstBloods: Math.floor(r() * (agent.role === 'Duelist' ? 6 : 3)),
      firstDeaths: Math.floor(r() * (agent.role === 'Duelist' ? 6 : 4)),
      rrChange: win ? 16 + Math.floor(r() * 9) : -(13 + Math.floor(r() * 8)),
      rounds: seq.map((won, k) => ({ won, side: k < 12 ? 'attack' : 'defense' })),
    });
    at -= (45 + r() * 600) * 60 * 1000;
  }
  return out;
}

/** Médias do jogador: por agente, por mapa e no geral. */
function summarize(matches) {
  const sum = (list, k) => list.reduce((a, m) => a + m[k], 0);
  const avg = (list, k) => (list.length ? sum(list, k) / list.length : 0);
  const wins = matches.filter((m) => m.result === 'win').length;
  const group = (key) => {
    const map = new Map();
    for (const m of matches) { if (!map.has(m[key])) map.set(m[key], []); map.get(m[key]).push(m); }
    return [...map.entries()].map(([id, list]) => ({
      id,
      games: list.length,
      winRate: Math.round((list.filter((m) => m.result === 'win').length / list.length) * 100),
      acs: Math.round(avg(list, 'acs')),
      kd: round1(sum(list, 'kills') / Math.max(1, sum(list, 'deaths'))),
    })).sort((a, b) => b.games - a.games || b.winRate - a.winRate);
  };
  return {
    games: matches.length,
    wins,
    winRate: matches.length ? Math.round((wins / matches.length) * 100) : 0,
    kd: round1(sum(matches, 'kills') / Math.max(1, sum(matches, 'deaths'))),
    acs: Math.round(avg(matches, 'acs')),
    adr: Math.round(avg(matches, 'adr')),
    hs: Math.round(avg(matches, 'hs')),
    firstBloods: round1(avg(matches, 'firstBloods')),
    firstDeaths: round1(avg(matches, 'firstDeaths')),
    byAgent: group('agent'),
    byMap: group('map'),
  };
}

/**
 * Análise pós-partida: o que foi bem e o que melhorar, comparando com a média do próprio jogador.
 * Só para refletir depois do jogo (a Riot não permite dicas em tempo real que mudem a jogada na hora).
 */
function reviewMatch(m, avg) {
  const good = [];
  const bad = [];
  const rounds = m.score[0] + m.score[1];
  if (m.hs >= 28) good.push(tr('Mira afiada: {n}% dos tiros na cabeça.', { n: m.hs }));
  else if (m.hs < 20) bad.push(tr('Só {n}% dos tiros na cabeça. Ande com a mira na altura da cabeça.', { n: m.hs }));
  if (avg && m.adr >= avg.adr * 1.15) good.push(tr('Dano por round de {n}, acima da sua média ({avg}).', { n: m.adr, avg: avg.adr }));
  else if (avg && m.adr <= avg.adr * 0.85) bad.push(tr('Dano por round de {n}, abaixo da sua média ({avg}).', { n: m.adr, avg: avg.adr }));
  if (m.firstBloods >= 4) good.push(tr('Abriu {n} rounds com a primeira kill.', { n: m.firstBloods }));
  if (m.firstDeaths >= 4) bad.push(tr('Morreu primeiro em {n} rounds. Evite entrar sozinho sem utilitária do time.', { n: m.firstDeaths }));
  if (m.deaths >= rounds * 0.8) bad.push(tr('Morreu em {n} de {r} rounds. Jogue perto de um aliado para ter a troca.', { n: m.deaths, r: rounds }));
  else if (m.deaths <= rounds * 0.5) good.push(tr('Sobreviveu bem: morreu em só {n} de {r} rounds.', { n: m.deaths, r: rounds }));
  // sequência de rounds perdidos seguidos (economia quebrada ou tilt)
  let streak = 0;
  let worst = 0;
  for (const x of m.rounds) { streak = x.won ? 0 : streak + 1; worst = Math.max(worst, streak); }
  if (worst >= 4) bad.push(tr('O time perdeu {n} rounds seguidos. Depois de 2 derrotas, combine um round econômico juntos.', { n: worst }));
  const ratio = avg && avg.acs ? m.acs / avg.acs : 1;
  const grade = ratio >= 1.25 ? 'S' : ratio >= 1.05 ? 'A' : ratio >= 0.9 ? 'B' : ratio >= 0.75 ? 'C' : 'D';
  return { grade, good, bad };
}

/** Estatísticas gerais de agentes e mapas (agregadas, sem identificar jogadores). Exemplo até haver dados reais. */
function sampleMeta() {
  const r = rng(1623);
  const agents = content.agents.map((a) => ({ id: a.id, pickRate: round1(1 + r() * 14), winRate: round1(46 + r() * 8) }))
    .sort((a, b) => b.winRate - a.winRate);
  const maps = content.maps.map((m) => { const atk = round1(44 + r() * 10); return { id: m.id, attack: atk, defense: round1(100 - atk) }; });
  return { agents, maps };
}

/** Tudo o que as páginas do VALORANT mostram. */
function sampleData(now = Date.now()) {
  const matches = sampleMatches(now);
  const avg = summarize(matches);
  return {
    sample: true,
    account: { gameName: 'Gabriel', tagLine: 'BR1' },
    rank: { tier: 19, name: tierName(19), rr: 64, peak: 21, peakName: tierName(21) },
    summary: avg,
    matches: matches.map((m) => ({ ...m, review: reviewMatch(m, avg) })),
    meta: sampleMeta(),
    content,
  };
}

module.exports = { sampleData, sampleMatches, summarize, reviewMatch, tierName, sampleMeta, rng };
