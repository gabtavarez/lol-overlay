/* Tela Partida. Carrega antes do renderer.js: aqui só há funções. */

function gmCell(p, side, mine) {
  const cls = `gm-cell ${side}${mine ? ' mine' : ''}`;
  if (!p) return h('div', { class: cls });
  const back = GameLogic.respawn(p);
  const s = p.scores || {};
  const el = h('button', { class: `${cls}${back ? ' dead' : ''}`, type: 'button' },
    h('span', { class: 'gm-por' }, gpChamp(version, p.championId), h('i', {}, gpText(String(p.level || '')))),
    h('span', { class: 'gm-nm' }, gpText(`${s.kills || 0}/${s.deaths || 0}/${s.assists || 0}`), h('small', {}, gpText(back ? tr('volta em {s} s', { s: back }) : `${s.cs || 0} CS`))));
  el.title = `${p.champion}${back ? ` · ${tr('volta em {s} s', { s: back })}` : ''}`;
  el.addEventListener('click', () => goChamp(p.championId, String(p.position || '').toLowerCase()));
  return el;
}

function drawGameBoard(state) {
  const b = GameLogic.gameLanes(state);
  const brief = (p) => p && [p.championId, p.level, p.scores, GameLogic.respawn(p)];
  const box = $('gm-board');
  gpOnce(box, [version, b.known, b.team, b.cols.map((c) => [c.role, brief(c.ally), brief(c.enemy), c.diff, c.mine])], () => {
    const focus = box.contains(document.activeElement) ? document.activeElement.title.split(' · ')[0] : null;
    const cols = [...b.cols, ...Array.from({ length: Math.max(0, 5 - b.cols.length) }, () => ({ role: '', ally: null, enemy: null, diff: null, mine: false }))];
    const max = gpMax(cols);
    const mine = (c) => b.known && c.mine;
    box.replaceChildren(
      h('span', { class: 'gm-tl', text: 'Seu time' }), ...cols.map((c) => gmCell(c.ally, 'a', mine(c))), h('span'),
      h('span', { class: 'gm-tl', text: b.known ? 'Ouro' : '' }),
      ...cols.map((c) => {
        if (!b.known || c.diff === null) return h('div', { class: 'gm-diff' }); // ARAM: sem rota, só o ouro do time
        const el = h('div', { class: `gm-diff${mine(c) ? ' mine' : ''}` }, c.role ? svgIcon(c.role) : h('span'), gpTrack(c.diff, max), h('b', { class: gpTone(c.diff) }, gpText(gpDiff(c.diff))));
        el.title = t(ROLE_LABEL[c.role] || '');
        return el;
      }),
      b.team === null ? h('span') : h('div', { class: 'gm-team' }, h('b', { class: gpTone(b.team) }, gpText(gpDiff(b.team))), h('span', { text: 'ouro do time' })),
      h('span', { class: 'gm-tl', text: 'Inimigos' }), ...cols.map((c) => gmCell(c.enemy, 'e', mine(c))), h('span'));
    if (focus) { const el = [...box.querySelectorAll('button')].find((x) => x.title.startsWith(focus)); if (el) el.focus(); }
  });
}

function gmScout(x) {
  const p = x.profile;
  const games = p ? p.wins + p.losses : 0;
  const on = x.onChamp ? `${tr('{n} jogos de {champ}', { n: x.onChamp.games, champ: x.champion })} (${Math.round((x.onChamp.wins / x.onChamp.games) * 100)}%)` : p ? tr('primeira vez de {champ}?', { champ: x.champion }) : '';
  const line = p ? [on, games ? tr('{p} de vitória em {n} jogos', { p: `${Math.round((p.wins / games) * 100)}%`, n: games }) : '', p.hot ? t('em sequência') : '']
    : [x.error ? tr('Sem dados: {err}', { err: x.error }) : tr('Carregando…')];
  const mains = p ? p.champs.slice(0, 3).map((c) => c.name).join(', ') : '';
  const el = h('div', { class: 'gm-sc' }, gpChamp(version, x.championId), h('div', { class: 'gp-tx' }, h('b', {}, gpText(`${t(x.who)}, ${x.riotId}`)), h('p', {}, gpText(line.filter(Boolean).join(', ')))),
    h('em', {}, gpText(p && p.tier ? `${tierName(p.tier)} ${p.division || ''}` : p ? t('Sem elo solo') : '')));
  if (mains) el.title = tr('mais joga: {list}', { list: mains });
  return el;
}

function renderGame(state) {
  version = state.assets.version;
  els.dot.className = 'dot ok';
  els.clock.textContent = mmss(state.gameTime);
  const adv = state.advice || {};
  const opp = state.laneOpponent;
  const mode = state.modeKind || null;
  $('gm-title').textContent = tr('{champ}, nível {n}', { champ: state.me.champion, n: state.me.level });
  $('gm-sub').textContent = opp && !mode ? tr('{g} de ouro, contra {champ}', { g: gpNum(state.me.gold), champ: opp.champion }) : tr('{g} de ouro', { g: gpNum(state.me.gold) });

  const timers = adv.timers || [];
  gpOnce($('gm-obj'), timers.map((x) => [x.label, x.in]), () => $('gm-obj').replaceChildren(...timers.map((x) => h('div', { class: x.in === 0 ? 'live' : '' },
    h('b', { text: x.in === 0 ? t('vivo') : mmss(x.in) }), h('span', { text: x.label })))));

  drawGameBoard(state);
  gpBuys($('gm-buys'), adv.buys, version, { mode, practice: String(state.gameMode || '').toUpperCase() === 'PRACTICETOOL' });

  const alerts = adv.alerts || [];
  const tip = gpTip(adv.buys);
  $('gm-notes').hidden = !alerts.length && !tip;
  gpOnce($('gm-notes'), [alerts.map((a) => a.text), tip], () => $('gm-notes').replaceChildren(
    ...alerts.map((a) => h('div', { class: 'gp-alert' }, svgIcon('alert'), h('span', {}, gpText(a.text)))), tip ? h('p', { class: 'gp-tip' }, gpText(tip)) : null));

  const ph = !mode && adv.phases;
  $('gm-vs').hidden = !ph;
  if (ph) {
    $('gm-vs-title').textContent = opp ? tr('Contra {champ}', { champ: opp.champion }) : t('Fases do matchup');
    gpOnce($('gm-ph'), ph, () => $('gm-ph').replaceChildren(gpPhases(ph, '')));
  }

  const kit = !mode && adv.oppKit;
  $('gm-kit-sec').hidden = !kit;
  if (kit) gpOnce($('gm-kit'), kit, () => {
    $('gm-kit').replaceChildren(gpKit(kit, true));
    $('gm-kit').title = tr('Fonte: {src}', { src: kit.source });
  });

  const gl = adv.goals;
  $('gm-goals-sec').hidden = !gl;
  if (gl) {
    $('gm-goals-aim').textContent = tr('ritmo de {tier}', { tier: tr(TIER_PT[gl.aimTier] || gl.aimTier) });
    gpOnce($('gm-goals'), gl, () => $('gm-goals').replaceChildren(gpGoals(gl, false)));
  }

  const sc = (!mode && adv.scout) || [];
  $('gm-scout-sec').hidden = !sc.length;
  gpOnce($('gm-scout'), [version, sc], () => $('gm-scout').replaceChildren(...sc.map(gmScout)));

  gameBuild(state);
  showView('game');
}
