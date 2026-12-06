/* ---------- VALORANT (protótipo) ----------
 * Páginas: Visão geral, Partidas (pós-partida), Agentes e Mapas.
 * Regras da Riot para apps do VALORANT: só os dados do próprio jogador (com login Riot) e estatísticas gerais;
 * nada de loja, nada de adversários antes da partida, nada de dicas em tempo real durante o jogo.
 * Enquanto a chave de produção não sai, tudo vem de dados de exemplo do processo principal (src/valorant.js).
 */

let val = null; // { sample, account, rank, summary, matches, meta, content }
let valSel = null;
let valRole = 'all';

const VAL_ROLE_PT = { Duelist: 'Duelista', Initiator: 'Iniciador', Controller: 'Controlador', Sentinel: 'Sentinela' };
const VAL_RES_PT = { win: 'Vitória', lose: 'Derrota', draw: 'Empate' };

const valAgent = (id) => (val && val.content.agents.find((a) => a.id === id)) || { name: '?', role: '', icon: '' };
const valMap = (id) => (val && val.content.maps.find((m) => m.id === id)) || { name: '?', splash: '', icon: '' };
const valTier = (tier) => (val && val.content.tiers.find((x) => x.tier === tier)) || null;
const valImg = (src, cls, alt = '') => (src ? h('img', { class: cls, src, alt, loading: 'lazy' }) : h('span', { class: cls }));
const valSigned = (n) => (n > 0 ? `+${n}` : String(n));
const valWhen = (at) => new Date(at).toLocaleDateString(undefined, { day: '2-digit', month: 'short' });

/* ---------- troca de jogo (barra lateral) ---------- */

function setGame(g, go = true) {
  const v = g === 'val';
  $('side-lol').hidden = v;
  $('side-val').hidden = !v;
  $('gs-lol').classList.toggle('on', !v);
  $('gs-val').classList.toggle('on', v);
  $('gs-lol').setAttribute('aria-selected', String(!v));
  $('gs-val').setAttribute('aria-selected', String(v));
  document.body.classList.toggle('game-val', v);
  try { localStorage.setItem('valGame', v ? 'val' : 'lol'); } catch { /* sem armazenamento: só não lembra */ }
  if (go) goPage(v ? 'val-home' : 'home');
}
$('gs-lol').addEventListener('click', () => setGame('lol'));
$('gs-val').addEventListener('click', () => setGame('val'));
for (const p of ['home', 'matches', 'agents', 'maps']) $(`nav-val-${p}`).addEventListener('click', () => goPage(`val-${p}`));

async function loadValorant(p) {
  if (!val) {
    try { val = await window.overlay.valorantData(); } catch (err) { val = null; }
  }
  if (!val) {
    for (const id of ['val-home-body', 'val-agents-body', 'val-maps-body']) $(id).replaceChildren(h('p', { class: 'muted pad', text: 'Não consegui carregar os dados do VALORANT.' }));
    return;
  }
  for (const el of document.querySelectorAll('.val-note')) el.replaceChildren(valNote());
  if (p === 'val-home') drawValHome();
  if (p === 'val-matches') drawValMatches();
  if (p === 'val-agents') drawValAgents();
  if (p === 'val-maps') drawValMaps();
}

/** Aviso do protótipo: dados de exemplo até o login Riot (RSO) ser liberado pela Riot. */
function valNote() {
  if (!val.sample) return h('span');
  const btn = h('button', { class: 'btn ghost', type: 'button', disabled: true, title: 'Em breve: depende da aprovação da Riot', text: 'Entrar com a conta Riot' });
  return h('div', { class: 'val-banner' },
    h('span', { class: 'val-tag', text: 'Protótipo' }),
    h('span', { text: 'Dados de exemplo. Os seus dados reais aparecem quando a Riot liberar o login Riot para o Nexo.' }),
    btn);
}

/* ---------- visão geral ---------- */

function valStat(num, label, cls = '') {
  return h('div', { class: `val-stat ${cls}` }, h('b', { text: String(num) }), h('span', { text: label }));
}

function drawValHome() {
  const s = val.summary;
  $('val-who').textContent = `${val.account.gameName} #${val.account.tagLine}`;
  const topMap = s.byMap[0] && valMap(s.byMap[0].id);
  setHero($('val-home-head'), null, topMap ? topMap.splash : null);

  const tier = valTier(val.rank.tier);
  const peak = valTier(val.rank.peak);
  const rankCard = h('section', { class: 'card val-rank' },
    valImg(tier && tier.icon, 'val-rank-ic', val.rank.name),
    h('div', { class: 'val-rank-txt' },
      h('div', { class: 'eyebrow', text: 'Elo atual' }),
      h('div', { class: 'val-rank-name', text: val.rank.name }),
      h('div', { class: 'val-rr' }, h('span', { class: 'val-rr-bar' }, h('i', { style: `width:${Math.min(100, val.rank.rr)}%` })), h('span', { class: 'muted small', text: tr('{n} RR', { n: val.rank.rr }) }))),
    h('div', { class: 'val-peak' },
      valImg(peak && peak.icon, 'val-peak-ic', val.rank.peakName),
      h('div', {}, h('div', { class: 'muted small', text: 'Melhor elo' }), h('b', { text: val.rank.peakName }))));

  const stats = h('section', { class: 'card val-stats' },
    valStat(`${s.winRate}%`, tr('vitórias em {n} partidas', { n: s.games }), s.winRate >= 50 ? 'up' : 'down'),
    valStat(s.kd, 'K/D'),
    valStat(s.acs, 'ACS'),
    valStat(s.adr, 'ADR'),
    valStat(`${s.hs}%`, 'na cabeça'),
    valStat(s.firstBloods, 'primeiras kills por partida'));

  // RR partida a partida (mais antiga à esquerda)
  const recent = val.matches.slice(0, 20).reverse();
  const maxAbs = Math.max(...recent.map((m) => Math.abs(m.rrChange)), 1);
  const rrCard = h('section', { class: 'card' },
    h('div', { class: 'card-h' }, h('h2', { text: 'RR nas últimas partidas' }), h('span', { class: 'muted small', text: tr('{n} RR no total', { n: valSigned(recent.reduce((a, m) => a + m.rrChange, 0)) }) })),
    h('div', { class: 'val-rrchart' }, ...recent.map((m) => {
      const bar = h('span', { class: `val-rrb ${m.rrChange >= 0 ? 'up' : 'down'}`, style: `height:${Math.round((Math.abs(m.rrChange) / maxAbs) * 48)}%` });
      const col = h('button', { class: 'val-rrcol', type: 'button', title: `${valMap(m.map).name} · ${valAgent(m.agent).name} · ${valSigned(m.rrChange)} RR` }, bar);
      col.addEventListener('click', () => { valSel = m.id; goPage('val-matches'); });
      return col;
    })));

  const agentRow = (a) => {
    const ag = valAgent(a.id);
    return h('div', { class: 'row-item val-ag-row' },
      valImg(ag.icon, 'val-ag-ic', ag.name),
      h('div', { style: 'min-width:0' }, h('div', { class: 'nm', text: ag.name }), h('div', { class: 'why', text: tr(a.games === 1 ? '{n} partida · {role}' : '{n} partidas · {role}', { n: a.games, role: t(VAL_ROLE_PT[ag.role] || ag.role) }) })),
      h('span', { class: `val-wr ${a.winRate >= 50 ? 'up' : 'down'}`, text: `${a.winRate}%` }),
      h('span', { class: 'muted small num-m', text: tr('{acs} ACS · {kd} K/D', { acs: a.acs, kd: a.kd }) }));
  };
  const mapRow = (m) => {
    const mp = valMap(m.id);
    return h('div', { class: 'row-item val-map-row' },
      valImg(mp.icon, 'val-map-strip', mp.name),
      h('div', { class: 'nm', text: mp.name }),
      h('span', { class: 'muted small', text: tr(m.games === 1 ? '{n} partida' : '{n} partidas', { n: m.games }) }),
      h('span', { class: `val-wr ${m.winRate >= 50 ? 'up' : 'down'}`, text: `${m.winRate}%` }));
  };

  $('val-home-body').replaceChildren(
    h('div', { class: 'val-top' }, rankCard, stats),
    rrCard,
    h('div', { class: 'val-two' },
      h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', { text: 'Seus agentes' })), h('div', { class: 'list' }, ...val.summary.byAgent.map(agentRow))),
      h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', { text: 'Seus mapas' })), h('div', { class: 'list' }, ...val.summary.byMap.map(mapRow)))));
}

/* ---------- partidas e pós-partida ---------- */

function drawValMatches() {
  if (!valSel || !val.matches.some((m) => m.id === valSel)) valSel = val.matches[0] && val.matches[0].id;
  $('val-list').replaceChildren(...val.matches.map((m) => {
    const ag = valAgent(m.agent);
    const row = h('div', { class: `row-item val-mrow ${m.result}${m.id === valSel ? ' sel' : ''}` },
      h('span', { class: 'res', title: t(VAL_RES_PT[m.result]), text: m.result === 'win' ? 'V' : m.result === 'lose' ? 'D' : 'E' }),
      valImg(ag.icon, 'ic', ag.name),
      h('div', { style: 'min-width:0' },
        h('div', { class: 'nm', text: `${valMap(m.map).name} · ${m.score[0]}–${m.score[1]}` }),
        h('div', { class: 'why', text: `${m.kills}/${m.deaths}/${m.assists} · ${m.acs} ACS · ${valWhen(m.at)}` })),
      h('span', { class: `sc val-rrc ${m.rrChange >= 0 ? 'up' : 'down'}`, text: valSigned(m.rrChange) }));
    row.addEventListener('click', () => { valSel = m.id; drawValMatches(); });
    return row;
  }));
  const m = val.matches.find((x) => x.id === valSel);
  $('val-detail').replaceChildren(m ? valDetail(m) : h('p', { class: 'muted pad', text: 'Escolha uma partida.' }));
}

function valDetail(m) {
  const ag = valAgent(m.agent);
  const mp = valMap(m.map);
  const rounds = m.score[0] + m.score[1];
  const head = h('div', { class: `val-dhead ${m.result}` },
    valImg(mp.splash, 'val-dsplash'),
    valImg(ag.icon, 'val-dag', ag.name),
    h('div', { class: 'val-dtxt' },
      h('div', { class: 'eyebrow', text: `${mp.name} · ${t('Competitivo')} · ${valWhen(m.at)}` }),
      h('div', { class: 'val-dscore' }, h('b', { text: `${m.score[0]}–${m.score[1]}` }), h('span', { text: t(VAL_RES_PT[m.result]) }), h('span', { class: `val-rrc ${m.rrChange >= 0 ? 'up' : 'down'}`, text: tr('{n} RR', { n: valSigned(m.rrChange) }) }))),
    h('div', { class: `val-grade g-${m.review.grade}`, title: 'Nota comparada com a sua média de ACS', text: m.review.grade }));

  const stat = (v, l) => h('div', { class: 'val-dstat' }, h('b', { text: String(v) }), h('span', { text: l }));
  const stats = h('div', { class: 'val-dstats' },
    stat(`${m.kills}/${m.deaths}/${m.assists}`, 'K/D/A'), stat(m.acs, 'ACS'), stat(m.adr, 'ADR'),
    stat(`${m.hs}%`, 'na cabeça'), stat(m.firstBloods, 'primeiras kills'), stat(m.firstDeaths, 'primeiras mortes'));

  // rounds: ganhos e perdidos, com a troca de lado no meio
  const strip = h('div', { class: 'val-rounds' }, ...m.rounds.flatMap((r, i) => {
    const sq = h('span', { class: `val-rd ${r.won ? 'w' : 'l'}`, title: tr('Round {n}: {res}', { n: i + 1, res: t(r.won ? 'ganho' : 'perdido') }) });
    return i === 12 ? [h('span', { class: 'val-half', title: 'Troca de lado' }), sq] : [sq];
  }));

  const list = (title, items, cls) => (items.length ? h('div', { class: `val-rev ${cls}` }, h('h3', { text: title }), h('ul', {}, ...items.map((x) => h('li', {}, x)))) : null);
  return h('div', { class: 'val-detail' },
    head,
    stats,
    h('div', { class: 'val-sec' }, h('h3', { text: tr('Rounds ({n})', { n: rounds }) }), strip),
    h('div', { class: 'val-revs' },
      list('O que foi bem', m.review.good, 'good') || h('span'),
      list('O que melhorar', m.review.bad, 'bad') || h('span')),
    h('p', { class: 'muted small pad', text: 'Análise feita depois da partida, para você aprender de um jogo para o outro. O Nexo não dá dicas durante a partida no VALORANT (regra da Riot).' }));
}

/* ---------- agentes (estatísticas gerais) ---------- */

function drawValAgents() {
  const roles = [['all', 'Todos'], ...Object.entries(VAL_ROLE_PT)];
  $('val-roles').replaceChildren(...roles.map(([k, label]) => {
    const b = h('button', { class: valRole === k ? 'on' : '', type: 'button', text: label });
    b.addEventListener('click', () => { valRole = k; drawValAgents(); });
    return b;
  }));
  const mine = new Map(val.summary.byAgent.map((a) => [a.id, a]));
  const list = val.meta.agents.filter((a) => valRole === 'all' || valAgent(a.id).role === valRole);
  $('val-agents-body').replaceChildren(h('div', { class: 'val-agents' }, ...list.map((a, i) => {
    const ag = valAgent(a.id);
    const me = mine.get(a.id);
    return h('div', { class: 'card val-agent', style: ag.color ? `--ag:#${String(ag.color).slice(0, 6)}` : '' },
      h('span', { class: 'val-rank-n', text: `#${i + 1}` }),
      valImg(ag.portrait || ag.icon, 'val-agent-art', ag.name),
      h('div', { class: 'val-agent-txt' },
        h('b', { text: ag.name }),
        h('span', { class: 'muted small', text: t(VAL_ROLE_PT[ag.role] || ag.role) }),
        h('div', { class: 'val-agent-nums' },
          h('span', { class: `val-wr ${a.winRate >= 50 ? 'up' : 'down'}`, text: `${a.winRate.toFixed(1)}%` }),
          h('span', { class: 'muted small', text: tr('{n}% escolha', { n: a.pickRate.toFixed(1) }) })),
        me ? h('span', { class: 'val-mine', text: tr('Você: {wr}% em {n}', { wr: me.winRate, n: me.games }) }) : null));
  })));
}

/* ---------- mapas ---------- */

function drawValMaps() {
  const mine = new Map(val.summary.byMap.map((m) => [m.id, m]));
  $('val-maps-body').replaceChildren(...val.meta.maps.map((s) => {
    const mp = valMap(s.id);
    const me = mine.get(s.id);
    return h('section', { class: 'card val-mapcard' },
      valImg(mp.splash, 'val-map-bg', mp.name),
      h('div', { class: 'val-map-txt' },
        h('b', { class: 'val-map-name', text: mp.name }),
        h('span', { class: 'muted small', text: tr('Bombsites {s}', { s: mp.sites }) }),
        h('div', { class: 'val-sides' },
          h('span', { class: 'val-side atk', style: `flex:${s.attack}`, text: tr('Ataque {n}%', { n: s.attack }) }),
          h('span', { class: 'val-side def', style: `flex:${s.defense}`, text: tr('Defesa {n}%', { n: s.defense }) })),
        me ? h('span', { class: 'val-mine', text: tr(me.games === 1 ? 'Você: {wr}% em {n} partida' : 'Você: {wr}% em {n} partidas', { wr: me.winRate, n: me.games }) }) : h('span', { class: 'muted small', text: 'Você ainda não jogou aqui.' })));
  }));
}

// lembra o último jogo escolhido
try { if (localStorage.getItem('valGame') === 'val') setGame('val'); } catch { /* sem armazenamento */ }
