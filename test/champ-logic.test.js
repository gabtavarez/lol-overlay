const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../renderer/champLogic');

const core = (id, wr, play) => ({ items: [{ id }], wr, play });

test('melhor: muitos jogos com win rate bom ganha de poucos jogos com win rate alto', () => {
  assert.ok(C.solidWr(0.52, 6000) > C.solidWr(0.6, 40));
  const list = C.bestBuilds([core(1, 0.6, 40), core(2, 0.52, 6000), core(3, 0.5, 9000)]);
  assert.deepEqual(list.map((c) => c.items[0].id), [2, 3]); // 40 jogos fica abaixo de 5% da mais jogada
});

test('melhor: respeita o mínimo de jogos e ignora builds vazias', () => {
  const list = C.bestBuilds([core(1, 0.55, 300), core(2, 0.53, 1000), { items: [], wr: 0.9, play: 5000 }], 500);
  assert.deepEqual(list.map((c) => c.items[0].id), [2]);
  assert.deepEqual(C.bestBuilds(null), []);
  assert.equal(C.solidWr(0.5, 0), 0);
});

test('abas: win rate e mais comum mantêm a ordem do OP.GG', () => {
  const data = { play: { cores: [core(1, 0.5, 900), core(2, 0.55, 500)] }, wr: { cores: [core(3, 0.6, 200)] } };
  assert.deepEqual(C.tabBuilds('common', data).map((c) => c.items[0].id), [1, 2]);
  assert.deepEqual(C.tabBuilds('wr', data).map((c) => c.items[0].id), [3]);
  assert.deepEqual(C.tabBuilds('best', data).map((c) => c.items[0].id), [2, 1]);
  assert.deepEqual(C.tabBuilds('wr', {}), []);
});

test('win rate: 85% em 30 jogos não aparece quando a build mais jogada tem milhares', () => {
  const data = { play: { cores: [core(1, 0.51, 6000)] }, wr: { cores: [core(2, 0.858, 30), core(3, 0.6, 400)] } };
  assert.deepEqual(C.tabBuilds('wr', data).map((c) => c.items[0].id), [3]);
});

test('itens finais: só depois do 3º item, sem repetir o que já está na build', () => {
  const opt = (id, pick) => ({ items: [{ id }], pick });
  const slots = [{ pos: 1, options: [opt(9)] }, { pos: 4, options: [opt(1), opt(2)] }, { pos: 5, options: [opt(2), opt(3)] }];
  assert.deepEqual(C.finalOptions(slots, [1]).map((o) => o.items[0].id), [2, 3]);
});
