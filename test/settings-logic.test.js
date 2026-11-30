const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../renderer/settingsLogic');
const { sanitize, DEFAULTS } = require('../src/settings');

const sum = (a) => a.reduce((x, y) => x + y, 0);

test('pesos: viram porcentagem que soma 100 e mantêm a proporção', () => {
  assert.deepEqual(L.mixFromWeights(DEFAULTS.picker.weights), [41, 23, 18, 9, 9]);
  for (const w of [{ mastery: 1, meta: 1, counter: 1, comp: 0, synergy: 0 }, { mastery: 0.3, meta: 0.3, counter: 0.3, comp: 0.3, synergy: 0.3 }, { mastery: 0, meta: 0, counter: 0, comp: 0, synergy: 0 }]) {
    assert.equal(sum(L.mixFromWeights(w)), 100);
  }
  assert.deepEqual(L.mixFromWeights({ mastery: 1, meta: 0, counter: 0, comp: 0, synergy: 0 }), [100, 0, 0, 0, 0]);
  const back = L.weightsFromMix([64, 12, 12, 6, 6]);
  assert.deepEqual(back, { mastery: 0.64, meta: 0.12, counter: 0.12, synergy: 0.06, comp: 0.06 });
});

test('pesos: perfis somam 100 e o padrão do app é o Equilibrado', () => {
  for (const p of L.PRESETS) assert.equal(sum(p.mix), 100, p.name);
  assert.equal(L.presetOf(L.mixFromWeights(DEFAULTS.picker.weights)), 'Equilibrado');
  assert.equal(L.presetOf([50, 20, 10, 10, 10]), null);
});

test('barra: arrastar a divisão conserva 100, aceita 0 e não passa do limite', () => {
  assert.deepEqual(L.moveMix([41, 23, 18, 9, 9], 0, 5), [46, 18, 18, 9, 9]);
  assert.deepEqual(L.moveMix([41, 23, 18, 9, 9], 0, 90), [64, 0, 18, 9, 9]);
  assert.deepEqual(L.moveMix([41, 23, 18, 9, 9], 3, -90), [41, 23, 18, 0, 18]);
  // divisão encostada em um critério zerado: empurra a vizinha em vez de travar
  assert.deepEqual(L.moveMix([60, 0, 22, 9, 9], 1, -10), [50, 10, 22, 9, 9]);
  assert.deepEqual(L.moveMix([60, 0, 22, 9, 9], 0, 10), [60, 10, 12, 9, 9]);
  assert.deepEqual(L.moveMix([0, 0, 100, 0, 0], 0, -5), [0, 0, 100, 0, 0]);
});

test('desfazer: volta só o que o ajuste mudou', () => {
  const before = sanitize({ mainRole: 'top', picker: { pool: { top: ['Garen'] } }, overlay: { panels: { buys: { x: 10, y: 20, scale: 1 } } } }, DEFAULTS);
  const patch = { mainRole: 'middle', picker: { pool: { top: [] } }, overlay: { panels: { buys: null, gold: { x: 1, y: 2, scale: 1 } } } };
  const undo = L.inversePatch(before, patch);
  assert.deepEqual(undo, { mainRole: 'top', picker: { pool: { top: ['Garen'] } }, overlay: { panels: { buys: { x: 10, y: 20, scale: 1 }, gold: null } } });
  assert.deepEqual(sanitize(undo, sanitize(patch, before)), before);
});

test('overlay: posição padrão e miniatura usam a tela real', () => {
  const d = L.panelDefaults(1920, 1080);
  assert.deepEqual(d.buys, { x: 18, y: 324, scale: 1 });
  assert.deepEqual(d.gold, { x: 1620, y: 324, scale: 1 });
  assert.equal(L.overlayScale('auto', 1080), 1);
  assert.equal(L.overlayScale('auto', 2160), 1.6);
  assert.equal(L.overlayScale(1.15, 1080), 1.15);
  const r = L.stageRect({ x: 960, y: 540, scale: 1 }, 'buys', { w: 1920, h: 1080, size: 1 });
  assert.equal(r.left, 50);
  assert.equal(r.top, 50);
  // arrastar além da borda prende dentro da tela e volta em pixels do jogo
  const p = L.stageMove({ x: 960, y: 540, scale: 1.2 }, 'buys', 5, 5, { w: 1920, h: 1080, size: 1 });
  assert.equal(p.scale, 1.2);
  assert.ok(p.x + L.PANEL_SIZE.buys[0] * 1.2 <= 1920 && p.y + L.PANEL_SIZE.buys[1] * 1.2 <= 1080);
  assert.deepEqual(L.stageMove({ x: 960, y: 540, scale: 1 }, 'buys', -5, -5, { w: 1920, h: 1080, size: 1 }), { x: 0, y: 0, scale: 1 });
});

test('busca: ignora acento e caixa', () => {
  assert.equal(L.matches('Rota principal', 'ROTA'), true);
  assert.equal(L.matches('Atualizar automático', 'automatico'), true);
  assert.equal(L.matches('Tecla do Flash', 'idioma'), false);
});

test('overlay: nenhum painel padrão passa da borda, em qualquer escala e tela', () => {
  for (const [w, h] of [[1280, 720], [1366, 768], [1920, 1032], [1920, 1080], [2560, 1440], [3440, 1440], [3840, 2160]]) {
    for (const size of [0.9, 1, 1.15, 1.3, 1.5, L.overlayScale('auto', h)]) {
      const d = L.panelDefaults(w, h, size);
      for (const key of ['buys', 'info', 'gold', 'timers', 'kit', 'goals']) {
        assert.ok(d[key].x >= 0 && d[key].x + L.PANEL_SIZE[key][0] * size <= w, `${key} ${w}x${h} a ${size}`);
        assert.ok(d[key].y >= 0 && d[key].y < h, `${key} vertical ${w}x${h} a ${size}`);
      }
      // kit e metas continuam ao lado de Compras, sem ficar por cima
      const right = d.buys.x + L.PANEL_SIZE.buys[0] * size;
      assert.ok(d.kit.x >= right - 2 * size - 1 && d.goals.x >= right - 2 * size - 1, `sobreposição ${w}x${h} a ${size}`);
    }
  }
});

test('overlay: painel posicionado à mão não é cortado quando a escala aumenta; em 100% nada muda', () => {
  assert.deepEqual(L.fitPanel({ x: 1620, y: 324, scale: 1 }, 'gold', { w: 1920, h: 1080, size: 1.15 }), { x: 1579, y: 324, scale: 1 });
  const ok = { x: 300, y: 200, scale: 1.2 };
  assert.deepEqual(L.fitPanel(ok, 'buys', { w: 1920, h: 1080, size: 1 }), ok);
});
