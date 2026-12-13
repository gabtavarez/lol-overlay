const test = require('node:test');
const assert = require('node:assert');
const { runeTree, fullBuild } = require('../src/guide');

const styles = [8000, 8100, 8200, 8300, 8400].map((id) => ({
  id, name: `S${id}`, icon: `s${id}.png`,
  slots: [0, 1, 2, 3].map((k) => ({ runes: [1, 2, 3].map((n) => ({ id: id + k * 10 + n, name: `r${id + k * 10 + n}`, icon: 'x.png' })) })),
}));

test('runeTree marca todas as opções e só as escolhidas como selecionadas', () => {
  const t = runeTree(styles, { primaryStyleId: 8100, subStyleId: 8300, perks: [8101, 8112, 8123, 8133, 8312, 8321, 5008, 5010, 5011] });
  assert.equal(t.primaryStyles.length, 5);
  assert.equal(t.secondaryStyles.length, 4);
  assert.equal(t.primary.length, 4);
  assert.equal(t.secondary.length, 3);
  assert.equal(t.primary.flat().filter((r) => r.selected).length, 4);
  assert.equal(t.secondary.flat().filter((r) => r.selected).length, 2);
  assert.deepEqual(t.shards.map((row) => row.findIndex((s) => s.selected)), [0, 1, 0]);
});

test('fullBuild: core, botas, fechamento; 6 itens sem repetir', () => {
  const b = fullBuild({ core: [1, 2, 3], boots: [9], fourth_items: [], fifth_items: [], sixth_items: [], later: [] });
  assert.deepEqual(b.slice(0, 4), [1, 9, 2, 3]);
  assert.equal(new Set(b).size, b.length);
});

test('item inicial repetido no core (Lacre Sombrio da Katarina) aparece uma vez só', () => {
  const { withoutStarter, laterItems } = require('../src/buildPath');
  const { withMatchup } = require('../src/matchup');
  const { applyPatch } = require('../src/buildLab');
  const kata = { starter: [1082, 2031], core: [1082, 3100, 4645, 3157], boots: [3020], later: [[{ ids: [1082], pick: 0.9 }, { ids: [3135], pick: 0.5 }], [], []] };
  const b = withoutStarter(kata);
  assert.deepEqual(b.core, [3100, 4645, 3157]);
  assert.deepEqual(fullBuild(b), [3100, 3020, 4645, 3157, 3135]);
  assert.deepEqual(laterItems(b), [3135]);
  assert.deepEqual(kata.core, [1082, 3100, 4645, 3157]); // não mexe no cache
  const mu = { core: [1082, 3100, 3157], coreGames: 500, boots: [], spells: [], skills: [] };
  assert.deepEqual(withMatchup(b, mu, 'LeBlanc').core, [3100, 3157]);
  assert.deepEqual(applyPatch(b, { core: [1082, 4645], starter: [1082] }).core, [4645]);
  // quem não começa com o Lacre continua com ele no core
  const ring = { starter: [1056], core: [1082, 3100] };
  assert.equal(withoutStarter(ring), ring);
  // nunca deixa o core vazio
  assert.deepEqual(withoutStarter({ starter: [1082], core: [1082] }).core, [1082]);
});
