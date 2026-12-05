/* Regras da página de build do campeão, sem DOM (testadas em test/champ-logic.test.js). */
(function expose(root) {
  /** Win rate "garantido": o limite de baixo do intervalo de Wilson. Poucos jogos puxam para baixo. */
  function solidWr(wr, games, z = 1.96) {
    const n = Number(games) || 0;
    if (!n || wr == null) return 0;
    const z2 = z * z;
    return (wr + z2 / (2 * n) - z * Math.sqrt((wr * (1 - wr)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  }

  const valid = (cores) => (cores || []).filter((c) => c && c.items && c.items.length);
  /** Jogos mínimos: 5% da build mais jogada (e o mínimo do OP.GG). Abaixo disso o win rate é sorte. */
  const floorOf = (cores, minGames = 0) => Math.max(minGames || 0, Math.round(Math.max(0, ...valid(cores).map((c) => c.play || 0)) * 0.05));

  /** Aba "Melhor": entre as builds com jogos suficientes, a que mais vence de forma confiável vem primeiro. */
  function bestBuilds(cores, minGames = 0) {
    const floor = floorOf(cores, minGames);
    return valid(cores).filter((c) => (c.play || 0) >= floor).sort((a, b) => solidWr(b.wr, b.play) - solidWr(a.wr, a.play));
  }

  /** O que a lista mostra em cada aba. play = builds mais jogadas; wr = de maior win rate (do OP.GG), sem amostra minúscula. */
  function tabBuilds(tab, data) {
    const play = (data.play && data.play.cores) || [];
    if (tab === 'best') return bestBuilds(play, data.play && data.play.minGames);
    if (tab === 'wr') {
      const floor = floorOf(play.length ? play : data.wr && data.wr.cores, data.wr && data.wr.minGames);
      return valid(data.wr && data.wr.cores).filter((c) => (c.play || 0) >= floor);
    }
    return valid(play);
  }

  /** Itens finais (4º ao 6º): a 1ª posição com opções, sem repetir item já na ordem de compra. */
  function finalOptions(slots, used) {
    const have = new Set(used || []);
    const late = (slots || []).filter((s) => s.pos >= 4).flatMap((s) => s.options || []);
    const seen = new Set();
    return late.filter((o) => {
      const id = o.items && o.items[0] && o.items[0].id;
      if (!id || have.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    }).slice(0, 4);
  }

  const api = { solidWr, bestBuilds, tabBuilds, finalOptions };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ChampLogic = api;
}(typeof window !== 'undefined' ? window : globalThis));
