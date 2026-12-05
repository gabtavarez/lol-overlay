/* Regras da tela de Configurações e da posição dos painéis, sem DOM (usadas também pelo overlay e pelos testes). */
(function expose(root) {
  // ordem dos critérios na barra
  const MIX_KEYS = ['mastery', 'meta', 'counter', 'synergy', 'comp'];
  const PRESETS = [
    { name: 'Equilibrado', mix: [41, 23, 18, 9, 9] },
    { name: 'Meu conforto', mix: [64, 12, 12, 6, 6] },
    { name: 'Força do patch', mix: [20, 50, 15, 8, 7] },
    { name: 'Counter', mix: [22, 18, 44, 8, 8] },
  ];
  // tamanho dos painéis com dados de exemplo (px, escala 1): em partida a altura varia com o conteúdo
  const PANEL_SIZE = { buys: [346, 340], info: [346, 230], gold: [286, 240], timers: [286, 284], kit: [276, 96], goals: [276, 114], coach: [346, 200] };
  const clampNum = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

  /** Pesos salvos (qualquer soma) -> porcentagens inteiras que somam 100, na mesma proporção. */
  function mixFromWeights(weights) {
    const raw = MIX_KEYS.map((k) => Math.max(0, Number(weights && weights[k]) || 0));
    const total = raw.reduce((a, b) => a + b, 0);
    if (!total) return [20, 20, 20, 20, 20];
    const exact = raw.map((v) => (v / total) * 100);
    const mix = exact.map(Math.floor);
    const order = exact.map((v, i) => [v - mix[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let left = 100 - mix.reduce((a, b) => a + b, 0), i = 0; left > 0; left -= 1, i += 1) mix[order[i % order.length][1]] += 1;
    return mix;
  }
  const weightsFromMix = (mix) => Object.fromEntries(MIX_KEYS.map((k, i) => [k, mix[i] / 100]));
  const presetOf = (mix) => { const p = PRESETS.find((x) => x.mix.join() === mix.join()); return p ? p.name : null; };

  /** Move a divisão `i` (entre os critérios i e i+1) em `d` pontos. A soma continua 100. */
  function moveMix(mix, i, d) {
    if (d < 0 && mix[i] === 0) return i > 0 ? moveMix(mix, i - 1, d) : [...mix];
    if (d > 0 && mix[i + 1] === 0) return i + 2 < mix.length ? moveMix(mix, i + 1, d) : [...mix];
    const out = [...mix];
    const both = mix[i] + mix[i + 1];
    out[i] = clampNum(mix[i] + d, 0, both);
    out[i + 1] = both - out[i];
    return out;
  }

  /** Ajuste que desfaz `patch`: os mesmos campos, com os valores de antes. */
  function inversePatch(before, patch) {
    const out = {};
    for (const [k, v] of Object.entries(patch)) {
      const old = before ? before[k] : undefined;
      const nested = v && typeof v === 'object' && !Array.isArray(v) && old && typeof old === 'object' && !Array.isArray(old);
      out[k] = nested && !('scale' in old) ? inversePatch(old, v) : old === undefined ? null : structuredClone(old);
    }
    return out;
  }

  /** Posição inicial dos painéis. As distâncias acompanham a escala geral (size), para nada sair da tela nem se sobrepor. */
  function panelDefaults(w, h, size = 1) {
    const y = Math.round(h * 0.3);
    const px = (n) => Math.round(n * size);
    const beside = 18 + px(360);
    const above = y - px(298) >= 10; // sem espaço acima do ouro, os timers vão para o lado dele
    return {
      buys: { x: 18, y, scale: 1 }, info: { x: 18, y: Math.max(10, Math.min(y + px(376), h - px(PANEL_SIZE.info[1]) - 10)), scale: 1 },
      gold: { x: w - px(300), y, scale: 1 }, timers: above ? { x: w - px(300), y: y - px(298), scale: 1 } : { x: w - px(598), y, scale: 1 },
      kit: { x: beside, y, scale: 1 }, goals: { x: beside, y: y + px(116), scale: 1 },
      coach: { x: Math.round(w / 2) - px(160), y: 12, scale: 1 },
    };
  }
  /** Painel puxado para dentro da borda lateral se a escala o faria sair. Só na horizontal: a largura é fixa, a altura varia. */
  function fitPanel(p, name, screen) {
    return { ...p, x: clampNum(p.x, 0, Math.floor(screen.w - PANEL_SIZE[name][0] * p.scale * screen.size)) };
  }
  /** "auto" acompanha a resolução (1080p = 100%, 1440p ≈ 133%); senão, o valor escolhido. */
  function overlayScale(size, screenH) {
    if (size !== 'auto') return Number(size) || 1;
    return Math.min(1.6, Math.max(0.9, screenH / 1080));
  }
  /** Painel em % da miniatura. screen: { w, h, size (escala geral) } */
  function stageRect(p, name, screen) {
    const s = p.scale * screen.size;
    p = fitPanel(p, name, screen);
    return { left: (p.x / screen.w) * 100, top: (p.y / screen.h) * 100, width: (PANEL_SIZE[name][0] * s / screen.w) * 100, height: (PANEL_SIZE[name][1] * s / screen.h) * 100 };
  }
  /** Painel movido por uma fração da miniatura (dx, dy de -1 a 1), preso dentro da tela. */
  function stageMove(p, name, dx, dy, screen) {
    const s = p.scale * screen.size;
    return {
      x: Math.round(clampNum(p.x + dx * screen.w, 0, Math.floor(screen.w - PANEL_SIZE[name][0] * s))),
      y: Math.round(clampNum(p.y + dy * screen.h, 0, Math.floor(screen.h - PANEL_SIZE[name][1] * s))),
      scale: p.scale,
    };
  }

  const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const matches = (text, query) => plain(text).includes(plain(query).trim());

  const api = { MIX_KEYS, PRESETS, PANEL_SIZE, mixFromWeights, weightsFromMix, presetOf, moveMix, inversePatch, panelDefaults, fitPanel, overlayScale, stageRect, stageMove, matches };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SettingsLogic = api;
}(typeof window !== 'undefined' ? window : globalThis));
