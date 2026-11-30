const test = require('node:test');
const assert = require('node:assert/strict');
const { detectMode } = require('../src/gameMode');
const { buildState } = require('../src/state');
const { objectiveTimers } = require('../src/timers');

test('modo: ARAM pelo nome ou pelo mapa (Abismo Uivante)', () => {
  assert.equal(detectMode({ gameMode: 'ARAM', mapNumber: 12 }), 'aram');
  assert.equal(detectMode({ gameMode: 'KIWI', mapNumber: 12 }), 'aram'); // ARAM: Desordem
  assert.equal(detectMode({ gameMode: 'QUALQUERNOVO', mapNumber: 12 }), 'aram'); // variante futura no mesmo mapa
  assert.equal(detectMode({ gameMode: 'KIWI' }), 'aram'); // sem mapa: o nome basta
});

test('modo: Arena pelo nome ou pelo mapa; Summoner\'s Rift e treino ficam sem modo', () => {
  assert.equal(detectMode({ gameMode: 'CHERRY', mapNumber: 30 }), 'arena');
  assert.equal(detectMode({ gameMode: '', mapNumber: 30 }), 'arena');
  assert.equal(detectMode({ gameMode: 'CLASSIC', mapNumber: 11 }), null);
  assert.equal(detectMode({ gameMode: 'PRACTICETOOL', mapNumber: 11 }), null);
  assert.equal(detectMode({}), null);
  assert.equal(detectMode(null), null);
});

test('estado da partida guarda o mapa e o modo detectado', () => {
  const raw = {
    activePlayer: { riotId: 'Eu#BR1', currentGold: 500, level: 3, championStats: {} },
    allPlayers: [{ riotId: 'Eu#BR1', championName: 'Ahri', team: 'ORDER', items: [], scores: {} }],
    events: { Events: [] },
    gameData: { gameTime: 60, gameMode: 'KIWI', mapNumber: 12 },
  };
  const s = buildState(raw, null);
  assert.equal(s.mapNumber, 12);
  assert.equal(s.modeKind, 'aram');
});

test('timers: sem dragão/barão no Abismo mesmo com gameMode desconhecido', () => {
  assert.deepEqual(objectiveTimers({ phase: 'ingame', gameMode: '', mapNumber: 12, gameTime: 400, events: [{ name: 'DragonKill', time: 320 }] }), []);
});
