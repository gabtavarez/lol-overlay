const test = require('node:test');
const assert = require('node:assert');
const val = require('../src/valorant');
const content = require('../data/valorant-content.json');

const NOW = Date.parse('2026-12-06T20:00:00Z');

test('valorant: catálogo tem agentes, mapas competitivos e elos com imagem', () => {
  assert.ok(content.agents.length >= 25);
  assert.ok(content.agents.every((a) => a.id && a.name && ['Duelist', 'Initiator', 'Controller', 'Sentinel'].includes(a.role) && /^https:\/\/media\.valorant-api\.com\//.test(a.icon)));
  assert.ok(content.maps.length >= 10 && content.maps.every((m) => m.splash && /A\/B/.test(m.sites)));
  assert.ok(content.tiers.some((x) => x.tier === 27) && content.tiers.every((x) => x.icon));
});

test('valorant: nomes de elo', () => {
  assert.equal(val.tierName(0), 'Sem ranque');
  assert.equal(val.tierName(3), 'Ferro 1');
  assert.equal(val.tierName(19), 'Diamante 2');
  assert.equal(val.tierName(23), 'Ascendente 3');
  assert.equal(val.tierName(27), 'Radiante');
});

test('valorant: partidas de exemplo são sempre iguais e coerentes', () => {
  const a = val.sampleMatches(NOW);
  const b = val.sampleMatches(NOW);
  assert.deepEqual(a, b);
  assert.equal(a.length, 20);
  for (const m of a) {
    const [mine, theirs] = m.score;
    assert.ok(m.result === 'win' ? mine === 13 && theirs < 13 : theirs === 13 && mine < 13, `placar ${m.score}`);
    assert.equal(m.rounds.length, mine + theirs);
    assert.equal(m.rounds.filter((r) => r.won).length, mine);
    assert.equal(m.rounds[m.rounds.length - 1].won, m.result === 'win', 'o último round é de quem venceu');
    assert.ok(m.result === 'win' ? m.rrChange > 0 : m.rrChange < 0);
    assert.ok(content.agents.some((x) => x.id === m.agent) && content.maps.some((x) => x.id === m.map));
  }
  for (let i = 1; i < a.length; i++) assert.ok(a[i].at < a[i - 1].at, 'mais recente primeiro');
});

test('valorant: resumo por agente e por mapa', () => {
  const m = (agent, map, result, k, d) => ({ agent, map, result, kills: k, deaths: d, acs: 200, adr: 130, hs: 25, firstBloods: 1, firstDeaths: 1 });
  const s = val.summarize([m('A', 'X', 'win', 20, 10), m('A', 'Y', 'lose', 10, 20), m('B', 'X', 'win', 15, 15)]);
  assert.equal(s.games, 3);
  assert.equal(s.winRate, 67);
  assert.equal(s.kd, 1);
  assert.deepEqual(s.byAgent.map((x) => [x.id, x.games, x.winRate]), [['A', 2, 50], ['B', 1, 100]]);
  assert.deepEqual(s.byMap.map((x) => [x.id, x.games, x.winRate]), [['X', 2, 100], ['Y', 1, 0]]);
  assert.equal(val.summarize([]).winRate, 0);
});

test('valorant: análise pós-partida aponta o que foi bem e o que melhorar', () => {
  const rounds = (seq) => seq.split('').map((c) => ({ won: c === 'w' }));
  const avg = { adr: 130, acs: 200 };
  const great = val.reviewMatch({ score: [13, 5], hs: 31, adr: 170, acs: 290, kills: 25, deaths: 8, firstBloods: 5, firstDeaths: 1, rounds: rounds('wwlwwwlwwwlwwlwwlw') }, avg);
  assert.equal(great.grade, 'S');
  assert.equal(great.bad.length, 0);
  assert.ok(great.good.length >= 3);
  const bad = val.reviewMatch({ score: [6, 13], hs: 14, adr: 95, acs: 140, kills: 9, deaths: 17, firstBloods: 0, firstDeaths: 5, rounds: rounds('wllllwwlwlllllwwlwl') }, avg);
  assert.equal(bad.grade, 'D');
  assert.ok(bad.bad.some((x) => /cabeça/.test(x)));
  assert.ok(bad.bad.some((x) => /primeiro/.test(x)));
  assert.ok(bad.bad.some((x) => /seguidos/.test(x)));
});

test('valorant: só dados do próprio jogador e nada de loja (regras da Riot)', () => {
  const d = val.sampleData(NOW);
  assert.equal(d.sample, true);
  assert.ok(d.matches.every((m) => m.review && !('players' in m) && !('enemies' in m)), 'nenhum dado de outros jogadores');
  assert.ok(!('store' in d) && !('shop' in d), 'sem loja');
  assert.equal(d.summary.games, d.matches.length);
  assert.ok(d.meta.agents.length === content.agents.length && d.meta.maps.every((m) => Math.abs(m.attack + m.defense - 100) < 0.2));
});
