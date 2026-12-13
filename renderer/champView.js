/* Página de build do campeão (tier list > campeão). Carrega antes do renderer.js: aqui só há funções. */

const CV_TABS = [['best', 'Melhor'], ['wr', 'Win rate'], ['common', 'Mais comum']];
const cvPct = (x) => `${(x * (x <= 1 ? 100 : 1)).toFixed(1).replace('.', LANG === 'en' ? '.' : ',')}%`;
const cvGames = (n) => tr('{n} jogos', { n: Number(n || 0).toLocaleString('pt-BR') });
const cvItem = (it) => icon(ddVerImg(`item/${it.id}.png`), 'cv-it', it.name || '', '');

/** Builds do laboratório (mais jogadas e maior win rate) para a lista da esquerda. */
function cvLoadLists(cv) {
  const ask = `${cv.id}:${cv.role}:${cv.vs || ''}:${(settings && settings.buildTier) || ''}`;
  if (cv.listsAsk === ask) return;
  cv.listsAsk = ask;
  cv.lists = {};
  for (const mode of ['play', 'wr']) {
    window.overlay.getLab({ id: cv.id, role: cv.role, vs: cv.vs || null, mode, source: 'opgg' }).then((d) => {
      if (champView !== cv || cv.listsAsk !== ask) return;
      cv.lists[mode] = d;
      if (d && d.pending) setTimeout(() => { if (champView === cv && cv.listsAsk === ask) { cv.listsAsk = ''; cvLoadLists(cv); drawChamp(); } }, 2500);
      drawChamp();
    }).catch(() => {});
  }
  if (otp.id !== cv.id) {
    otp = { id: cv.id, data: null };
    window.overlay.getOtp(cv.id).then((d) => { if (otp.id === cv.id) { otp.data = d; if (champView === cv) drawChamp(); } }).catch(() => {});
  }
}

function cvBuildRow(b, key, cv, label) {
  const on = cv.sel === key;
  const el = h('button', { class: 'cv-bl', type: 'button', 'aria-pressed': String(on) },
    h('span', { class: 'cv-bn' }, document.createTextNode(label)),
    h('span', { class: `cv-bw ${wrTone(b.wr)}` }, document.createTextNode(cvPct(b.wr)), h('small', {}, document.createTextNode(cvGames(b.play)))),
    h('span', { class: 'cv-its' }, ...b.items.slice(0, 4).map(cvItem)));
  el.title = b.items.map((it) => it.name).join(' › ');
  if (b.play < 100) el.classList.add('few');
  el.addEventListener('click', () => { cv.sel = key; drawChamp(); });
  return el;
}

function cvList(cv) {
  const lists = cv.lists || {};
  const locked = (lists.play && lists.play.locked) || (lists.wr && lists.wr.locked);
  const tabs = h('div', { class: 'st-seg cv-tabs', role: 'group', 'aria-label': t('Builds') }, ...CV_TABS.map(([k, label]) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(cv.tab === k) }, h('span', { text: label }));
    b.addEventListener('click', () => { cv.tab = k; cv.sel = null; drawChamp(); });
    return b;
  }));
  const parts = [tabs];
  if (locked) parts.push(proLock('lab'));
  else {
    const rows = ChampLogic.tabBuilds(cv.tab, { play: lists.play, wr: lists.wr }).slice(0, 5);
    parts.push(h('div', { class: 'cv-grp' }, h('i'), h('b', { text: t(TIER_PT_UI[buildTierLabel()] || buildTierLabel()) })));
    if (!lists.play || (lists.play.pending && !rows.length)) parts.push(skel('list', 3));
    else if (!rows.length) parts.push(h('p', { class: 'cv-none', text: 'Sem amostra suficiente para listar builds.' }));
    rows.forEach((b, i) => {
      parts.push(cvBuildRow(b, `${cv.tab}:${i}`, cv, i === 0 ? t(cv.tab === 'best' ? 'Melhor build' : cv.tab === 'wr' ? 'Maior win rate' : 'Mais jogada') : tr('{n}ª opção', { n: i + 1 })));
    });
  }
  const ot = otp.id === cv.id && otp.data && otp.data.list ? otp.data.list.filter((p) => p.build && p.build.items && p.build.items.length >= 3).slice(0, 3) : [];
  if (ot.length) {
    parts.push(h('div', { class: 'cv-grp' }, h('i', { class: 'otp' }), h('b', { text: 'One-tricks' })));
    ot.forEach((p, i) => {
      const key = `o${i}`;
      const el = h('button', { class: 'cv-bl otp', type: 'button', 'aria-pressed': String(cv.sel === key) },
        h('span', { class: 'cv-bn' }, document.createTextNode(p.riotId.split('#')[0])),
        h('span', { class: 'cv-bw' }, h('small', {}, document.createTextNode(p.tier ? `${tierName(p.tier)}${p.division ? ` ${p.division}` : ''}` : '')), h('small', {}, document.createTextNode(p.lp != null ? `${p.lp} ${t('PDL')}` : ''))),
        h('span', { class: 'cv-its' }, ...p.build.items.slice(0, 4).map((id) => cvItem({ id }))));
      el.title = p.riotId;
      el.addEventListener('click', () => { cv.sel = key; drawChamp(); });
      parts.push(el);
    });
  }
  return h('div', { class: 'cv-col cv-list' }, ...parts);
}

/** A build escolhida na lista (ou a recomendada pelo guia, enquanto a lista carrega). */
function cvChosen(cv, g) {
  const lists = cv.lists || {};
  if (cv.sel && /^o\d$/.test(cv.sel)) { // one-trick
    const p = otp.data && otp.data.list ? otp.data.list.filter((x) => x.build && x.build.items && x.build.items.length >= 3)[Number(cv.sel.slice(1))] : null;
    if (p) return { core: p.build.items.slice(0, 6).map((id) => ({ id })), spells: [{ keys: p.build.spellKeys, note: tr('última partida de {who}', { who: p.riotId.split('#')[0] }) }], source: 'otp' };
  }
  const rows = ChampLogic.tabBuilds(cv.tab, { play: lists.play, wr: lists.wr });
  const i = cv.sel ? Number(cv.sel.split(':')[1]) : 0;
  const b = rows[i] || rows[0];
  const lab = lists[cv.tab === 'wr' ? 'wr' : 'play'] || lists.play;
  if (!b || !lab) {
    return { core: g.fullBuild.filter((it) => !g.boots.some((x) => x.id === it.id)), boots: g.boots, starter: g.starterCounts,
      spells: g.spells.length ? [{ keys: g.spells.map((s) => s.key), names: g.spells.map((s) => s.name) }] : [], finals: [], source: 'guide' };
  }
  const st = lab.starters && lab.starters[0];
  const bt = lab.boots && lab.boots[0];
  return { core: coreAfterStart(b.items, st ? st.items : g.starterCounts), boots: bt ? bt.items : [], starter: st ? st.items.map((it) => ({ ...it, count: 1 })) : g.starterCounts,
    spells: (lab.spells || []).slice(0, 2), finals: ChampLogic.finalOptions(lab.slots, [...b.items, ...(bt ? bt.items : [])].map((it) => it.id)), skills: lab.skills && lab.skills[0], source: 'lab' };
}

function cvRunes(cv, d) {
  const pages = d.runePages || [];
  const page = pages[cv.runePage] || pages[0] || null;
  const box = h('div', { class: 'cv-col cv-mid' });
  if (!page || !page.runeTree) return box;
  box.append(h('div', { class: 'cv-ch' }, h('h2', { text: 'Runas' }), h('small', {}, document.createTextNode(`${page.view.primaryStyleName} + ${page.view.subStyleName}`))));
  if (pages.length > 1 || (page.stats && page.stats.games)) {
    box.append(h('div', { class: 'cv-pages', role: 'group', 'aria-label': t('Páginas de runas') }, ...pages.map((p, i) => {
      const st = p.stats || {};
      const k = p.view.perks[0];
      const b = h('button', { class: 'cv-pg', type: 'button', 'aria-pressed': String(i === cv.runePage) },
        k && k.icon ? h('img', { src: ddImg(k.icon), alt: '' }) : null,
        h('span', {}, h('b', { class: wrTone(st.winRate) }, document.createTextNode(st.winRate ? cvPct(st.winRate) : (k && k.name) || p.label)),
          h('small', {}, document.createTextNode(st.games ? cvGames(st.games) : st.pickRate ? `${Math.round(st.pickRate * 100)}% pick` : ''))));
      b.title = `${k ? k.name : ''}${st.pickRate ? ` · ${Math.round(st.pickRate * 100)}% pick` : ''}`;
      b.addEventListener('click', () => { cv.runePage = i; drawChamp(); });
      return b;
    })));
  }
  box.append(editableRunes(page.runeTree, `c:${cv.id}:${cv.role}:${cv.runePage}`, drawChamp), h('p', { class: 'cv-hint', text: 'Clique numa runa para trocar antes de importar.' }));
  return box;
}

function cvSkills(g, chosen) {
  const order = (chosen.skills && chosen.skills.order) || g.skills;
  if (!order || !order.length) return null;
  const { prio } = skillPrio(order);
  const ic = g.skillIcons ? g.skillIcons.spells : [];
  const idx = { Q: 0, W: 1, E: 2, R: 3 };
  const share = chosen.skills && chosen.skills.play ? chosen.skills : null;
  return h('div', { class: 'cv-ab' },
    h('div', { class: 'cv-ch' }, h('h2', { text: 'Ordem de habilidades' }), h('small', { text: 'maximize nesta ordem' })),
    h('div', { class: 'cv-prio' }, ...prio.flatMap((k, i) => [i ? h('em', { text: '›' }) : null,
      h('span', { class: 'cv-k' }, ic[idx[k]] ? icon(ddVerImg(ic[idx[k]].icon), '', `${k} · ${ic[idx[k]].name}`, k) : h('span'), h('i', {}, document.createTextNode(k)))]).filter(Boolean),
    share ? h('span', { class: 'cv-share' }, h('b', { class: wrTone(share.wr) }, document.createTextNode(cvPct(share.wr))), document.createTextNode(` ${t('de vitória')}, ${cvGames(share.play)}`)) : null),
    drawSkills({ ...g, skills: order }));
}

function cvRight(cv, g, chosen) {
  const spells = h('div', {}, h('div', { class: 'cv-ch' }, h('h2', { text: 'Feitiços' })),
    ...chosen.spells.map((s, i) => h('div', { class: `cv-sp${i ? '' : ' first'}` },
      h('span', { class: 'cv-spi' }, ...(s.keys || []).filter(Boolean).map((k, j) => icon(ddVerImg(`spell/${k}.png`), '', (s.names && s.names[j]) || k))),
      s.wr != null ? h('b', { class: wrTone(s.wr) }, document.createTextNode(cvPct(s.wr))) : null,
      h('small', {}, document.createTextNode(s.play ? cvGames(s.play) : s.note || '')))));
  const pick = h('div', { class: 'flash-pick sm', role: 'group', 'aria-label': t('Tecla do Flash') });
  drawFlashPick(pick, settings && settings.flashKey === 'D' ? 'D' : 'F', (k) => setFlashKey(k));
  spells.append(pick);
  const row = (list, sep) => h('div', { class: 'cv-ir' }, ...list.flatMap((it, i) => [i && sep ? h('span', { class: 'cv-ar', text: '›' }) : null, h('span', { class: 'cv-o' }, cvItem(it), it.count > 1 ? h('i', {}, document.createTextNode(`x${it.count}`)) : null)]).filter(Boolean));
  const items = h('div', { class: 'cv-items' });
  if (chosen.starter && chosen.starter.length) items.append(h('h3', { text: 'Início' }), row(chosen.starter, false));
  items.append(h('h3', { text: 'Ordem de compra' }), row([...chosen.core.slice(0, 1), ...(chosen.boots || []).slice(0, 1), ...chosen.core.slice(1)].filter(Boolean), true));
  if (chosen.finals && chosen.finals.length) {
    items.append(h('h3', { text: 'Itens finais (4º ao 6º)' }), h('div', { class: 'cv-ir pct' }, ...chosen.finals.map((o) => h('span', { class: 'cv-o' }, cvItem(o.items[0]), h('i', {}, document.createTextNode(o.pick ? `${Math.round(o.pick * 100)}%` : o.play ? cvGames(o.play) : ''))))));
  }
  const sit = (g.situational || []).slice(0, 6);
  if (sit.length) {
    items.append(h('h3', { text: 'Se a partida pedir' }), h('div', { class: 'cv-ir' }, ...sit.map((it) => {
      const el = cvItem(it);
      tipOn(el, it.name, it.why);
      return el;
    })));
  }
  return h('div', { class: 'cv-col cv-right' }, spells, items);
}

const TIER_PT_UI = { AUTO: 'Automático', ALL: 'Todos os elos', GOLD: 'Ouro', PLATINUM_PLUS: 'Platina+', EMERALD_PLUS: 'Esmeralda+', DIAMOND_PLUS: 'Diamante+', MASTER_PLUS: 'Mestre+', CHALLENGER: 'Desafiante' };
const buildTierLabel = () => (settings && settings.buildTier && settings.buildTier !== 'AUTO' ? settings.buildTier : 'EMERALD_PLUS');

function drawChamp() {
  const box = $('tl-champ');
  const cv = champView;
  if (!cv) return;
  const d = cv.data;
  if (!cv.tab) cv.tab = 'best';
  const y = $('content').scrollTop;
  const back = h('button', { class: 'cv-back', type: 'button', text: '← Tier list' });
  back.addEventListener('click', closeChamp);
  const name = d ? d.champion.name : '';
  const fav = cv.role && inPool(cv.id, name, cv.role);
  const star = h('button', { class: `cv-star${fav ? ' on' : ''}`, type: 'button', text: fav ? '★' : '☆',
    title: fav ? 'Tirar do seu pool desta rota' : 'Adicionar ao seu pool desta rota (sobe na sugestão de picks)' });
  star.addEventListener('click', () => togglePool(cv.id, name, cv.role));
  star.hidden = !cv.role;

  const msg = h('span', { class: 'cv-msg', role: 'status' });
  const imp = h('button', { class: 'btn primary', type: 'button', text: 'Importar runas e feitiços' });
  const copy = h('button', { class: 'btn ghost', type: 'button', text: 'Copiar como texto' });
  const hero = h('section', { class: 'cv-hero' },
    h('img', { class: 'cv-splash', src: `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${cv.id}_0.jpg`, alt: '' }),
    back, version ? h('img', { class: 'cv-ico', src: champIcon(version, cv.id), alt: '' }) : null,
    h('div', { class: 'cv-name' }, h('p', {}, document.createTextNode(d && d.champion.title ? d.champion.title : '')), h('div', {}, h('h1', {}, document.createTextNode(name || cv.id)), star)),
    h('div', { class: 'cv-acts' }, msg, copy, imp));
  const splash = hero.querySelector('.cv-splash');
  splash.addEventListener('error', () => splash.remove());

  const roles = d && d.roles && d.roles.length ? d.roles : cv.role ? [cv.role] : [];
  const filters = h('div', { class: 'cv-filters' });
  if (roles.length) {
    filters.append(stSeg('cvrole', 'Rota', roles.map((r) => [r, ROLE_NAME[r] || r, r]), cv.role, (r) => { cv.role = r; cv.data = null; cv.runePage = 0; cv.sel = null; cv.listsAsk = ''; drawChamp(); loadChamp(); }));
  }
  const tierSel = h('select', { class: 'st-sel', 'aria-label': t('Elo das builds') }, ...Object.entries(TIER_PT_UI).map(([v, n]) => h('option', { value: v, text: n })));
  tierSel.value = (settings && settings.buildTier) || 'AUTO';
  tierSel.addEventListener('change', async () => { settings = await window.overlay.setSettings({ buildTier: tierSel.value }); cv.data = null; cv.listsAsk = ''; drawChamp(); loadChamp(); });
  const foes = d ? [...(d.losesTo || []), ...(d.beats || [])].filter((c) => c.id).slice(0, 10) : [];
  const vsSel = h('select', { class: 'st-sel', 'aria-label': t('Contra') }, h('option', { value: '', text: t('Contra: todos') }), ...foes.map((c) => h('option', { value: c.id, text: tr('Contra: {champ}', { champ: c.name }) })));
  vsSel.value = cv.vs || '';
  vsSel.addEventListener('change', () => { cv.vs = vsSel.value || null; cv.sel = null; cv.listsAsk = ''; drawChamp(); });
  filters.append(tierSel, vsSel, h('span', { class: 'spacer' }), h('span', { class: 'cv-src' }, document.createTextNode(`${t('Patch')} ${(d && d.patch && d.patch.patch) || version || ''}, OP.GG`)));

  if (!d || !d.guide) {
    const m = d && d.error ? tr('Sem dados do OP.GG: {err}', { err: d.error }) : tr('Carregando a build do OP.GG…');
    box.replaceChildren(hero, filters, h('section', { class: 'cv-panel cv-load' }, ...(d && d.error ? [] : [skel('build')]), h('p', { class: 'cv-hint', text: m })));
    return;
  }
  const g = d.guide;
  const pages = d.runePages || [];
  const page = pages[cv.runePage] || pages[0] || null;

  const stat = (label, val, cls = '') => h('div', {}, h('span', { text: label }), h('b', { class: cls }, document.createTextNode(val)));
  const stats = [];
  if (d.tier) stats.push(stat('Tier', ['', 'S', 'A', 'B', 'C', 'D'][d.tier] || String(d.tier), 'tier'));
  if (d.winRate) stats.push(stat('Win rate', cvPct(d.winRate), wrTone(d.winRate)));
  if (d.pickRate) stats.push(stat('Pick rate', cvPct(d.pickRate)));
  if (d.banRate) stats.push(stat('Ban rate', cvPct(d.banRate)));
  if (d.rank) {
    const moved = d.rankPrev && d.rankPrev !== d.rank ? `${d.rank < d.rankPrev ? ' ▲' : ' ▼'}${Math.abs(d.rank - d.rankPrev)}` : '';
    stats.push(stat('Na tier list', `${d.rank}º${moved}`, moved ? (d.rank < d.rankPrev ? 'up' : 'down') : ''));
  }
  if (d.patch && d.patch.verdict) stats.push(stat('Neste patch', t({ buff: 'Buffado', nerf: 'Nerfado' }[d.patch.verdict] || 'Ajustado'), { buff: 'up', nerf: 'down' }[d.patch.verdict] || ''));

  cvLoadLists(cv);
  const chosen = cvChosen(cv, g);
  const mid = cvRunes(cv, d);
  const sk = cvSkills(g, chosen);
  if (sk) mid.append(sk);

  imp.addEventListener('click', async () => {
    msg.textContent = t('Importando…');
    const edited = runeEdits.get(`c:${cv.id}:${cv.role}:${cv.runePage}`);
    const res = edited ? await importWithEditedRunes(cv.id, edited, 'both', (w) => window.overlay.importBuild(cv.id, w, 0, cv.runePage, cv.role))
      : await window.overlay.importBuild(cv.id, 'both', 0, cv.runePage, cv.role);
    msg.textContent = res.ok ? tr('Importado: {what}.', { what: res.done.join(', ') }) : tr('Não consegui importar: {err}', { err: res.error });
  });
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(buildText(d, page, cv.role)); msg.textContent = t('Copiado.'); } catch { msg.textContent = t('Não consegui copiar.'); }
  });

  const line = (title, rows, good, empty) => h('section', { class: 'cv-box' }, h('h2', { text: title }),
    rows && rows.length ? h('div', { class: 'cd-list' }, ...rows.map((c) => champLine(c, cv.role, good))) : h('p', { class: 'cv-hint', text: empty }));
  const synEmpty = d.synergyError ? tr('Não consegui carregar: {err}', { err: d.synergyError }) : d.synergies ? 'Sem amostra suficiente.' : 'Carregando…';
  const lab = h('details', { class: 'cv-lab' }, h('summary', { text: 'Laboratório de builds' }));
  lab.open = Boolean(cv.labOpen);
  const fillLab = () => {
    if (lab.dataset.on || !cv.role) return;
    lab.dataset.on = '1';
    lab.append(buildLab({ id: cv.id, role: cv.role, skillIcons: g.skillIcons, vsOptions: foes.slice(0, 8).map((c) => ({ id: c.id, name: c.name })),
      runeKey: `c:${cv.id}:${cv.role}:${cv.runePage}`, onRunes: (pg) => { runeEdits.set(`c:${cv.id}:${cv.role}:${cv.runePage}`, pg); drawChamp(); } }));
  };
  lab.addEventListener('toggle', () => { cv.labOpen = lab.open; if (lab.open) fillLab(); });
  if (lab.open) fillLab();

  box.replaceChildren(hero, stats.length ? h('section', { class: 'cv-stats' }, ...stats) : null, filters,
    h('section', { class: 'cv-panel' }, cvList(cv), mid, cvRight(cv, g, chosen)),
    h('div', { class: 'cv-more' },
      line('Perde para', d.losesTo, false, 'Sem dados de counters.'),
      line('Ganha de', d.beats, true, 'Sem dados de counters.'),
      line(`${tr('Melhores parceiros')}${d.partner ? ` · ${t(ROLE_NAME[d.partner])}` : ''}`, d.synergies, true, synEmpty),
      d.patch && d.patch.verdict ? patchCard(d.patch) : null,
      d.kit ? h('section', { class: 'cv-box' }, abilityBlock(d.kit, '')) : null),
    lab);
  $('content').scrollTop = y;
}
