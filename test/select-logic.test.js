const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../renderer/selectLogic');

const p = (id, position, extra = {}) => ({ champion: id ? { id, name: id } : null, position: position || '', ...extra });

test('mesa: aliados vão para a rota certa, mesmo fora de ordem', () => {
  const b = L.boardLanes([p('Leona', 'utility'), p('Ornn', 'top'), p(null, 'middle'), p('Vi', 'jungle'), p('Jinx', 'bottom')]);
  assert.equal(b.known, true);
  assert.deepEqual(b.cells.map((c) => c.player && c.player.champion && c.player.champion.id), ['Ornn', 'Vi', null, 'Jinx', 'Leona']);
  assert.ok(b.cells.every((c) => c.sure));
});

test('mesa: inimigo previsto entra na rota prevista, marcado como previsão', () => {
  const b = L.boardLanes([p('Zed', '', { predicted: 'middle', confidence: 88 }), p(null, ''), p(null, ''), p(null, ''), p(null, '')]);
  assert.equal(b.cells[2].player.champion.id, 'Zed');
  assert.equal(b.cells[2].sure, false);
  assert.equal(b.cells.length, 5);
});

test('mesa: dois previstos na mesma rota não somem; o mais certo fica nela', () => {
  const b = L.boardLanes([p('Yasuo', '', { predicted: 'middle', confidence: 55 }), p('Ahri', '', { predicted: 'middle', confidence: 90 }), p(null, ''), p(null, ''), p(null, '')]);
  assert.equal(b.cells[2].player.champion.id, 'Ahri');
  assert.equal(b.cells.filter((c) => c.player && c.player.champion).length, 2);
});

test('mesa: posição confirmada ganha da prevista', () => {
  const b = L.boardLanes([p('Yasuo', '', { predicted: 'top', confidence: 99 }), p('Ornn', 'top')]);
  assert.equal(b.cells[0].player.champion.id, 'Ornn');
  assert.equal(b.cells.filter((c) => c.player).length, 2);
});

test('mesa: sem rota nenhuma (ARAM) mantém a ordem e avisa que não há rotas', () => {
  const b = L.boardLanes([p('Ahri'), p('Lux'), p('Zed'), p(null), p('Jinx')]);
  assert.equal(b.known, false);
  assert.deepEqual(b.cells.map((c) => c.player && c.player.champion && c.player.champion.id), ['Ahri', 'Lux', 'Zed', null, 'Jinx']);
  assert.equal(L.boardLanes([]).cells.length, 5);
});

test('lista: ban na vez de banir, pick depois; a escolha manual vale até mudar a vez', () => {
  const f = (o) => L.listMode({ hasBans: true, hasPicks: true, action: null, locked: false, manual: null, ...o });
  assert.equal(f({ action: 'ban' }), 'bans');
  assert.equal(f({ action: 'pick' }), 'picks');
  assert.equal(f({}), 'bans');
  assert.equal(f({ manual: 'picks' }), 'picks');
  assert.equal(f({ hasBans: false, manual: 'bans' }), 'picks');
  assert.equal(f({ locked: true }), 'bans');
  assert.equal(f({ locked: true, hasBans: false }), null);
  assert.equal(f({ hasBans: false, hasPicks: false }), null);
});
