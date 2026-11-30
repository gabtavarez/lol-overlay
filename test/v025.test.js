const test = require('node:test');
const assert = require('node:assert/strict');

const { blindSafety, applyBlind } = require('../src/blind');
const { diffChampion, verdict } = require('../src/patchDiff');

test('pick às cegas: seguro, arriscado e reordenação', () => {
  const safe = { weakCounters: [{ name: 'A', oppWinRate: 0.52, games: 900 }, { name: 'B', oppWinRate: 0.51, games: 500 }] };
  const risky = { weakCounters: [{ name: 'A', oppWinRate: 0.57, games: 900 }, { name: 'B', oppWinRate: 0.55, games: 500 }, { name: 'C', oppWinRate: 0.55, games: 300 }] };
  assert.equal(blindSafety(safe).level, 'safe');
  assert.equal(blindSafety(risky).level, 'risky');
  assert.equal(blindSafety({ weakCounters: [] }), null);
  const out = applyBlind([{ id: 'R', score: 70 }, { id: 'S', score: 68 }, { id: 'X', score: 60 }], (c) => (c.id === 'R' ? risky : c.id === 'S' ? safe : null));
  assert.deepEqual(out.map((c) => c.id), ['S', 'R', 'X']);
  assert.equal(out.find((c) => c.id === 'X').blind, undefined);
});

test('patch: diferença de recarga e atributos vira buff/nerf', () => {
  const prev = { stats: { hp: 600, armor: 30 }, spells: [{ name: 'Q', cooldown: [7, 7, 7, 7, 7], cost: [50], range: [800] }] };
  const cur = { stats: { hp: 620, armor: 30 }, spells: [{ name: 'Q', cooldown: [6, 6, 6, 6, 6], cost: [50], range: [800] }] };
  const ch = diffChampion(prev, cur);
  assert.equal(ch.length, 2);
  assert.ok(ch.every((c) => c.buff === true));
  assert.equal(verdict(ch), 'buff');
  assert.equal(verdict(diffChampion(cur, prev)), 'nerf');
  assert.deepEqual(diffChampion(cur, cur), []);
});

test('bans: sem lista do cliente usa todos menos os banidos; tier list e ban rate pesam', () => {
  const { recommendBans } = require('../src/bans');
  const champs = { Ahri: { id: 'Ahri', key: '103', name: 'Ahri' }, Zed: { id: 'Zed', key: '238', name: 'Zed' }, Yasuo: { id: 'Yasuo', key: '157', name: 'Yasuo' }, Lux: { id: 'Lux', key: '99', name: 'Lux' } };
  const dd = { champions: champs };
  const out = recommendBans({
    champSelect: { myPosition: 'middle', bannable: [], bannedKeys: [157], bans: { mine: [], theirs: [] }, allies: [], me: null },
    picks: { candidates: [{ id: 'Ahri', name: 'Ahri', score: 90 }] },
    getBuild: () => ({ weakCounters: [{ name: 'Zed', value: 0.8 }] }),
    dd, meta: { tiers: {} }, settings: { picker: { pool: {} } },
    tierRows: [{ champion: 'Lux', tier: 1, rank: 2, banRate: 0.05 }, { champion: 'Yasuo', tier: 1, rank: 1, banRate: 0.3 }],
  });
  const ids = out.map((b) => b.id);
  assert.ok(ids.includes('Zed'));
  assert.ok(ids.includes('Lux'));
  assert.ok(!ids.includes('Yasuo')); // já banido
  assert.ok(!ids.includes('Ahri')); // seu pick
});
