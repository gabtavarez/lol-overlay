const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../renderer/gameLogic');
const L = require('../renderer/settingsLogic');

const item = (o) => ({ id: 1, name: 'Zhonya', cost: 3250, missing: 2000, needGold: 500, canBuy: false, reason: 'motivo', vs: [], ...o });

test('barra de ouro: quanto do item o seu ouro já paga', () => {
  assert.equal(G.payPct(item()), 75);
  assert.equal(G.payPct(item({ needGold: 2000 })), 0);
  assert.equal(G.payPct(item({ canBuy: true, needGold: 0 })), 100);
  assert.equal(G.payPct(item({ missing: null, needGold: null })), null);
  assert.equal(G.payPct(item({ missing: 0, needGold: 0, canBuy: true })), 100);
});

test('ação: volte e compre só quando dá e faz sentido voltar', () => {
  assert.equal(G.buyAction(item({ canBuy: true }), {}), 'Volte e compre');
  assert.equal(G.buyAction(item(), {}), 'Guarde ouro para');
  assert.equal(G.buyAction(item({ canBuy: true }), { mode: 'aram' }), 'Dá para comprar');
  assert.equal(G.buyAction(item({ canBuy: true, cost: 75 }), {}), 'Dá para comprar');
  assert.equal(G.buyAction(item({ canBuy: true }), { practice: true }), 'Dá para comprar');
  assert.equal(G.buyAction(item({ canBuy: true, cost: 800, name: 'Chamado' }), { recall: 'volte e compre Chamado agora' }), 'Volte e compre');
});

test('compras: bota na hora vem em destaque; fora da hora vira linha; o resto são os itens', () => {
  const buys = { items: [item({ id: 1 }), item({ id: 2 }), item({ id: 3 })], boots: { due: true, primary: item({ id: 9 }), alt: item({ id: 8 }) } };
  const due = G.buyPlan(buys);
  assert.deepEqual([due.hero, due.boots.length, due.rest.map((x) => x.id), due.bootRow], [null, 2, [1, 2], null]);
  const later = G.buyPlan({ ...buys, boots: { ...buys.boots, due: false } });
  assert.deepEqual([later.hero.id, later.boots.length, later.rest.map((x) => x.id), later.bootRow.id], [1, 0, [2, 3], 9]);
  const none = G.buyPlan({ items: [], notes: ['Sem build'] });
  assert.deepEqual([none.hero, none.rest, none.note], [null, [], 'Sem build']);
  assert.equal(G.buyPlan(null).hero, null);
});

test('aviso de volta: some quando só repete o item em destaque, fica quando diz outra coisa', () => {
  const hero = item({ canBuy: true });
  assert.equal(G.extraRecall({ recall: 'Você tem 3300 g: volte e feche Zhonya.' }, hero), '');
  assert.equal(G.extraRecall({ recall: 'Volte e compre Varinha (850 g) rumo a Zhonya.' }, item()), 'Volte e compre Varinha (850 g) rumo a Zhonya.');
  assert.equal(G.extraRecall({}, hero), '');
});

test('mesa da partida: jogadores por rota, com a diferença de ouro de cada par', () => {
  const pl = (championId, o = {}) => ({ championId, champion: championId, level: 9, scores: { kills: 1, deaths: 2, assists: 3, cs: 80 }, ...o });
  const me = pl('Ahri');
  const state = { me, allies: [pl('Ornn')], enemies: [pl('Zed', { isDead: true, respawnTimer: 12.4 }), pl('Darius')],
    advice: { gold: { team: { diff: -900 }, lanes: [{ role: 'Topo', ally: { champId: 'Ornn' }, enemy: { champId: 'Darius' }, diff: -300 }, { role: 'Meio', ally: { champId: 'Ahri', me: true }, enemy: { champId: 'Zed' }, diff: -600 }] } } };
  const b = G.gameLanes(state);
  assert.equal(b.known, true);
  assert.deepEqual(b.cols.map((c) => [c.role, c.ally.championId, c.enemy.championId, c.diff, c.mine]), [['top', 'Ornn', 'Darius', -300, false], ['middle', 'Ahri', 'Zed', -600, true]]);
  assert.equal(G.respawn(b.cols[1].enemy), 13);
  const aram = G.gameLanes({ ...state, advice: { gold: { team: { diff: 10 }, lanes: state.advice.gold.lanes.map((l) => ({ ...l, role: '' })) } } });
  assert.equal(aram.known, false);
  assert.equal(G.gameLanes({ me, allies: [], enemies: [pl('Zed')], advice: {} }).cols.length, 1);
});

test('metas: barra com a marca da meta dentro da escala', () => {
  assert.deepEqual(G.goalBar({ now: 7.5, target: 7.5 }), { fill: 75, mark: 75 });
  assert.equal(G.goalBar({ now: 99, target: 7.5 }).fill, 100);
  assert.deepEqual(G.goalBar({ now: 0, target: 0 }), { fill: 0, mark: 75 });
});

test('overlay: em 1080p a 100% os seis painéis não se cobrem, com a bota em destaque', () => {
  const d = L.panelDefaults(1920, 1080);
  const r = ['buys', 'info', 'gold', 'timers', 'kit', 'goals'].map((k) => ({ k, x: d[k].x, y: d[k].y, w: L.PANEL_SIZE[k][0], h: L.PANEL_SIZE[k][1] }));
  for (let i = 0; i < r.length; i += 1) for (let j = i + 1; j < r.length; j += 1) {
    const [a, b] = [r[i], r[j]];
    assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h, `${a.k} cobre ${b.k}`);
  }
});

test('compras: "está fed" cita só quem está fed, não o oponente de rota', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'buys.js'), 'utf8');
  const lines = src.split('\n').filter((l) => /(Armadura|Resistência mágica): \{champ\} está fed/.test(l));
  assert.equal(lines.length, 2);
  for (const l of lines) assert.match(l, /está fed', \{ champ: who\(\[carry(Ad|Ap)\]/);
});
