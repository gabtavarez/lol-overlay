/* Regras da tela de champ select, sem DOM (testadas em test/select-logic.test.js). */
(function expose(root) {
  const LANES = ['top', 'jungle', 'middle', 'bottom', 'utility'];

  /**
   * Distribui um time nas 5 colunas. Posição confirmada primeiro, depois a prevista (a mais provável ganha a vaga),
   * e quem sobrar ocupa as colunas livres. sure = a coluna é mesmo a rota do jogador.
   */
  function boardLanes(players) {
    const list = (players || []).slice(0, 5);
    const cells = LANES.map(() => ({ player: null, sure: false, predicted: false }));
    const known = list.some((p) => LANES.includes(p.position) || LANES.includes(p.predicted));
    if (!known) {
      list.forEach((player, i) => { cells[i].player = player; });
      return { known, cells };
    }
    const left = new Set(list);
    const put = (p, lane, sure, predicted) => {
      const cell = cells[LANES.indexOf(lane)];
      if (!cell || cell.player) return;
      Object.assign(cell, { player: p, sure, predicted });
      left.delete(p);
    };
    for (const p of list) if (LANES.includes(p.position)) put(p, p.position, true, false);
    [...left].filter((p) => p.predicted).sort((a, b) => (b.confidence || 0) - (a.confidence || 0)).forEach((p) => put(p, p.predicted, false, true));
    // quem já tem campeão vem antes de quem ainda não escolheu
    [...left].sort((a, b) => Number(Boolean(b.champion)) - Number(Boolean(a.champion))).forEach((p) => {
      const cell = cells.find((c) => !c.player);
      if (cell) cell.player = p;
    });
    return { known, cells };
  }

  /** O que a lista mostra: 'bans' | 'picks' | null (nada: a build ocupa a tela). */
  function listMode({ hasBans, hasPicks, action, locked, manual }) {
    const canPick = hasPicks && !locked;
    if (hasBans && canPick) return manual || (action === 'pick' ? 'picks' : 'bans');
    return hasBans ? 'bans' : canPick ? 'picks' : null;
  }

  const api = { LANES, boardLanes, listMode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SelectLogic = api;
}(typeof window !== 'undefined' ? window : globalThis));
