/* Regras da tela Partida e do overlay, sem DOM (testadas em test/game-logic.test.js). */
(function expose(root) {
  const ROLE_OF = { Topo: 'top', Selva: 'jungle', Meio: 'middle', Atirador: 'bottom', Suporte: 'utility' };

  /** % do que falta do item que o ouro atual já paga (componentes já descontados). null = preço desconhecido. */
  function payPct(it) {
    if (!it || it.missing === null || it.missing === undefined) return null;
    if (it.canBuy || it.missing <= 0) return 100;
    return Math.max(0, Math.min(100, Math.round(((it.missing - (it.needGold || 0)) / it.missing) * 100)));
  }

  /** ARAM e treino não pedem para voltar à base; item barato, só quando o aviso de volta fala dele. */
  function buyAction(it, { mode = null, practice = false, recall = '' } = {}) {
    if (!it.canBuy) return 'Guarde ouro para';
    return mode || practice || (it.cost < 900 && !recall.includes(it.name)) ? 'Dá para comprar' : 'Volte e compre';
  }

  /** O que mostrar: bota em destaque (na hora dela) ou o 1º item; o resto em linhas. */
  function buyPlan(buys) {
    const items = (buys && buys.items) || [];
    const b = buys && buys.boots && buys.boots.primary ? buys.boots : null;
    const due = Boolean(b && b.due);
    const note = items.length ? '' : (buys && buys.notes && buys.notes[0]) || '';
    return {
      hero: due ? null : items[0] || null,
      boots: due ? [b.primary, b.alt].filter(Boolean) : [],
      rest: due ? items.slice(0, 2) : items.slice(1, 3),
      bootRow: b && !due ? b.primary : null,
      note,
    };
  }

  /** Aviso de volta à base, só se disser algo além do item já em destaque. */
  function extraRecall(buys, hero) {
    const r = (buys && buys.recall) || '';
    return r && hero && hero.canBuy && r.includes(hero.name) ? '' : r;
  }

  /** Colunas da mesa: pares de ouro (já por rota) com os jogadores de cada lado. */
  function gameLanes(state) {
    const mates = [state.me, ...(state.allies || [])].filter(Boolean);
    const foes = state.enemies || [];
    const gold = state.advice && state.advice.gold;
    const take = (list, used, champId) => {
      const p = list.find((x) => !used.has(x) && x.championId === champId);
      if (p) used.add(p);
      return p || null;
    };
    const usedA = new Set();
    const usedE = new Set();
    const rows = gold && gold.lanes ? gold.lanes : Array.from({ length: Math.max(mates.length, foes.length) }, () => null);
    const cols = rows.slice(0, 5).map((l, i) => {
      const ally = !l ? mates[i] || null : !l.ally ? null : l.ally.me ? state.me : take(mates.filter((p) => p !== state.me), usedA, l.ally.champId);
      const enemy = !l ? foes[i] || null : l.enemy ? take(foes, usedE, l.enemy.champId) : null;
      return { role: (l && ROLE_OF[l.role]) || '', ally, enemy, diff: l ? l.diff : null, mine: Boolean(ally && ally === state.me) };
    });
    return { known: cols.some((c) => c.role), cols, team: gold && gold.team ? gold.team.diff : null };
  }

  const respawn = (p) => (p && p.isDead ? Math.ceil(p.respawnTimer || 0) : 0);

  /** A meta fica a 3/4 da barra. */
  function goalBar({ now, target }) {
    return { fill: target > 0 ? Math.min(100, Math.round((now / target) * 75)) : 0, mark: 75 };
  }

  const api = { payPct, buyAction, buyPlan, extraRecall, gameLanes, respawn, goalBar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GameLogic = api;
}(typeof window !== 'undefined' ? window : globalThis));
