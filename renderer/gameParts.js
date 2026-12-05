/* Peças da partida usadas pela janela principal e pelo overlay do TAB. Só funções; textos de fora sempre como texto. */

const gpText = (s) => document.createTextNode(s);
const gpNum = (n) => Number(n || 0).toLocaleString('pt-BR');
const gpDiff = (d) => `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d) >= 1000 ? `${(Math.abs(d) / 1000).toFixed(1)}k` : Math.abs(d)}`;
const gpTone = (d) => (d >= 0 ? 'up' : 'down');
const gpItem = (v, it) => (v ? h('img', { class: 'gp-it', src: itemIcon(v, it.id), alt: '' }) : h('span', { class: 'gp-it' }));
const gpChamp = (v, id, cls = '') => (v && id ? h('img', { class: cls, src: champIcon(v, id), alt: '' }) : h('span', { class: cls }));

/** Redesenha `el` só quando `key` muda (evita piscar e gastar a cada leitura do jogo). */
function gpOnce(el, key, fn) {
  const k = JSON.stringify(key);
  if (el._gpKey === k) return;
  el._gpKey = k;
  fn();
}

/* ---------- compra ---------- */

/** Barra + texto do ouro. Atualiza no lugar: a barra anda em vez de ser recriada. */
function gpPay(it, big) {
  const fill = h('i');
  const bar = h('div', { class: 'gp-bar' }, fill);
  const txt = h('span');
  const el = h('div', { class: `gp-pay${big ? ' big' : ''}` }, ...(big ? [bar, txt] : [txt, bar]));
  el._set = (x) => {
    const pct = GameLogic.payPct(x);
    bar.hidden = pct === null;
    fill.style.width = `${pct || 0}%`;
    el.classList.toggle('go', Boolean(x.canBuy));
    txt.textContent = x.canBuy ? (big ? `${gpNum(x.missing)} g` : t('Dá para comprar')) : x.needGold != null ? tr('faltam {n}', { n: gpNum(x.needGold) }) : '';
    el.title = x.missing == null ? '' : x.parts && x.parts.length
      ? tr('Custa {g} g, já descontando {parts}', { g: gpNum(x.missing), parts: x.parts.join(' + ') }) : tr('Custa {g} g', { g: gpNum(x.missing) });
  };
  el._set(it);
  return el;
}

function gpRow(v, it, label) {
  const pay = gpPay(it, false);
  const row = h('div', { class: 'gp-row' }, gpItem(v, it), h('div', { class: 'gp-tx' }, h('b', {}, gpText(label ? `${label}: ${it.name}` : it.name)), h('p', {}, gpText(it.reason || ''))), pay);
  row.title = it.reason || '';
  row._set = (x) => pay._set(x);
  return row;
}

/** Bloco de compra: bota na hora dela ou o próximo item em destaque, e as compras seguintes em linhas. */
function gpBuys(container, buys, version, ctx = {}) {
  const plan = GameLogic.buyPlan(buys);
  const shape = (x) => x && [x.id, x.reason, x.vs, Boolean(x.strong)];
  const key = JSON.stringify([version, shape(plan.hero), plan.boots.map(shape), plan.rest.map(shape), shape(plan.bootRow), plan.note, LANG]);
  if (container._gpKey !== key) {
    container._gpKey = key;
    const set = [];
    const keep = (el, pick) => { set.push([el, pick]); return el; };
    const parts = [];
    let act = null;
    if (plan.boots.length) {
      act = h('p', { class: 'gp-act' });
      parts.push(act, h('div', { class: 'gp-boots' }, ...plan.boots.map((b, i) => h('div', { class: `gp-boot${i ? '' : ' first'}` }, gpItem(version, b),
        h('div', {}, h('b', {}, gpText(b.name)), h('span', {}, gpText(b.reason || '')), keep(gpPay(b, false), (p) => p.boots[i]))))));
    } else if (plan.hero) {
      const x = plan.hero;
      act = h('div', { class: 'gp-act' });
      const pay = keep(gpPay(x, true), (p) => p.hero);
      parts.push(h('div', { class: 'gp-hero' }, gpItem(version, x), h('div', { class: 'gp-tx' }, act, h('div', { class: 'gp-name' }, gpText(x.name)), pay,
        h('div', { class: 'gp-why' }, (x.vs || []).length ? h('span', { class: 'gp-vs' }, ...x.vs.slice(0, 4).map((id) => gpChamp(version, id))) : null, h('span', {}, gpText(x.reason || ''))))));
    }
    const recall = h('p', { class: 'gp-recall' });
    parts.push(recall);
    const rows = [...plan.rest.map((x, i) => keep(gpRow(version, x), (p) => p.rest[i])), plan.bootRow ? keep(gpRow(version, plan.bootRow, t('Bota')), (p) => p.bootRow) : null].filter(Boolean);
    if (rows.length) parts.push(h('div', { class: 'gp-rest' }, ...rows));
    if (!plan.hero && !plan.boots.length) parts.push(h('p', { class: 'gp-note' }, gpText(plan.note || t('Sem sugestões agora.'))));
    container.replaceChildren(...parts);
    container._gp = { set, act, recall };
  }
  const { set, act, recall } = container._gp;
  for (const [el, pick] of set) { const x = pick(plan); if (x) el._set(x); }
  if (act) {
    const b = plan.boots[0];
    const go = b ? b.canBuy : plan.hero.canBuy;
    act.textContent = b ? t(b.canBuy && !ctx.mode ? 'Hora da bota: volte e compre' : 'Hora da bota') : t(GameLogic.buyAction(plan.hero, { ...ctx, recall: (buys && buys.recall) || '' }));
    act.classList.toggle('go', Boolean(go));
  }
  // nos modos sem volta à base, o aviso de "volte" não se aplica
  recall.textContent = ctx.mode ? '' : t(GameLogic.extraRecall(buys, plan.hero || plan.boots[0]));
  recall.hidden = !recall.textContent;
}

/** Dica do confronto (ou a primeira nota das compras). */
function gpTip(buys) {
  if (!buys) return '';
  if (buys.matchup && buys.matchup.tip) return buys.matchup.tip;
  return buys.items && buys.items.length ? (buys.notes && buys.notes[0]) || '' : '';
}

/* ---------- ouro, fases, recargas, metas ---------- */

function gpTrack(diff, max) {
  return h('div', { class: 'gp-trk' }, h('i', { class: gpTone(diff), style: `width:${Math.round((Math.abs(diff) / max) * 50)}%` }));
}
const gpMax = (lanes) => Math.max(1000, ...lanes.map((l) => Math.abs(l.diff || 0)));

const GP_PHASE = { Early: 'Começo', Mid: 'Meio', Late: 'Fim' };
/** rival: nome curto para o overlay (no app, o texto completo). */
function gpPhases(ph, rival) {
  return h('div', { class: 'gp-ph' }, ...(ph || []).map((p) => h('div', { class: p.verdict }, h('span', { text: GP_PHASE[p.label] || p.label }),
    h('b', {}, gpText(!rival ? t(p.text) : p.verdict === 'mine' ? t('Você') : p.verdict === 'theirs' ? rival : t('Igual'))))));
}

const gpCd = (a, kit) => (a.key === 'R' && kit.ult && kit.ult.cd ? String(kit.ult.cd) : String(a.cd || '').replace(/→/g, '–').replace(/\s*s$/, ''));
function gpKit(kit, names) {
  return h('div', { class: `gp-kit${names ? ' named' : ''}` }, ...kit.abilities.map((a) => {
    const el = h('div', { class: a.key === 'R' ? 'r' : '' }, h('i', {}, gpText(a.key)), h('b', {}, gpText(gpCd(a, kit))), names ? h('span', {}, gpText(a.name)) : null);
    el.title = a.name;
    return el;
  }));
}

function gpGoals(g, short) {
  const one = (label, x) => {
    const b = GameLogic.goalBar(x);
    return h('div', { class: 'gp-goal' }, h('div', { class: 'gp-gh' }, h('span', { text: label }), h('b', { class: x.ok ? 'up' : 'down' }, gpText(String(x.now)))),
      h('div', { class: 'gp-gb' }, h('i', { class: x.ok ? 'up' : 'down', style: `width:${b.fill}%` }), h('u', { style: `left:${b.mark}%` })),
      h('div', { class: 'gp-gh' }, h('span', {}, gpText(`${tr('meta {n}', { n: x.target })}${x.diff != null ? ` (${x.diff >= 0 ? '+' : ''}${x.diff} CS)` : ''}`))));
  };
  return h('div', { class: 'gp-goals' }, g.cs ? one(short ? 'CS/min' : 'CS por minuto', g.cs) : null, g.vision ? one(short ? 'Visão/min' : 'Visão por minuto', g.vision) : null);
}
