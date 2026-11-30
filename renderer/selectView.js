/* Champ select: mesa por rota, lista única (bans ou picks) e build. Carrega antes do renderer.js: aqui só há funções. */

let lastBans = { session: null, list: [] };
let csManual = null; // { key, mode } bans/picks escolhido à mão; volta ao automático quando a vez muda
let csBan = null; // ban marcado por você
let csSession = null;
let csBoardKey = '';
let csListKey = '';
let csGuideKey = '';
let importedKey = null; // build que já foi para o cliente (o botão fica "Importado" até mudar algo)

const guideKey = () => [shownId, bsel, bsel.startsWith('v') ? runePage : ''].join('|');
const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);
/** Motivos numa frase só. Nomes próprios e siglas no começo ficam como estão. */
const joinReasons = (list) => list.map((r, i) => (i && !/^[A-Z]{2}|^\S+ [A-Z]/.test(r) ? lowerFirst(r) : r)).join(', ');

/* ---------- mesa ---------- */

function csCell(cell, side, mine) {
  const p = cell.player;
  const cls = `cs-cell${mine ? ` mine ${side}` : ''}`;
  if (!p || !p.champion) {
    const me = p && p.isMe;
    return h('div', { class: `${cls} wait`, title: me ? t('você') : t('Ainda não escolheu') }, h('span', { class: 'cs-por cs-ph', text: me ? '?' : '' }), me ? h('span', { class: 'cs-nm', text: 'Você' }) : null);
  }
  const name = p.champion.name;
  const who = p.isMe ? t(p.locked ? 'travado' : 'você') : cell.predicted ? t('prevista') : p.nameHidden ? '' : p.gameName || '';
  const flex = p.flex && p.flex.length ? `flex: ${p.flex.map((r) => t(ROLE_LABEL[r])).join('/')}` : '';
  const el = h('button', { class: cls, type: 'button' },
    version ? h('img', { class: 'cs-por', src: champIcon(version, p.champion.id), alt: '' }) : h('span', { class: 'cs-por cs-ph' }),
    h('span', { class: 'cs-nm' }, document.createTextNode(name), who ? h('small', {}, document.createTextNode(who)) : null));
  el.title = [name, p.isMe ? t('você') : playerLabel(p), cell.predicted ? tr('rota prevista ({p}%)', { p: p.confidence }) : '', flex].filter(Boolean).join(' · ');
  el.addEventListener('click', () => goChamp(p.champion.id, p.position || p.predicted));
  return el;
}

function csDamage(c) {
  if (!c) return h('div', { class: 'cs-note', text: 'O dano aparece com os picks.' });
  return h('div', { class: 'cs-dmg', title: `${tr('Campeões escolhidos: {n}', { n: c.n })} · ${tr('Verdadeiro')} ${c.true}%` },
    h('div', { class: 'cs-dbar' }, ...['ad', 'ap', 'true'].map((k) => h('i', { class: `d-${k}`, style: `width:${c[k]}%` }))),
    h('div', { class: 'cs-dtx' }, h('span', {}, document.createTextNode(`${t('Físico')} `), h('b', {}, document.createTextNode(`${c.ad}%`))),
      h('span', {}, document.createTextNode(`${t('Mágico')} `), h('b', {}, document.createTextNode(`${c.ap}%`)))));
}

function drawBoard(state) {
  const key = JSON.stringify([state.me, state.allies, state.enemies, state.damageComp, state.mode, state.myPosition, version]);
  if (key === csBoardKey) return;
  csBoardKey = key;
  // ARAM e Arena não têm rota: cada time na ordem em que aparece, sem previsão
  const place = (list) => SelectLogic.boardLanes(state.mode ? list.map((p) => ({ ...p, position: '', predicted: '', flex: [] })) : list);
  const ally = place([state.me, ...state.allies].filter(Boolean));
  const foe = place(state.enemies);
  const lanes = ally.known || foe.known;
  const mine = ally.cells.findIndex((c) => c.player && c.player.isMe);
  const flexes = (state.mode ? [] : state.enemies).filter((p) => p.flex && p.flex.length && p.champion)
    .map((p) => tr('{champ} também joga em {roles}.', { champ: p.champion.name, roles: p.flex.map((r) => t(ROLE_LABEL[r])).join('/') }));
  const dc = state.damageComp;
  const notes = [...((dc && dc.notes) || []), ...flexes];
  const board = $('cs-board');
  board.classList.toggle('nolanes', !lanes);
  const focusTitle = board.contains(document.activeElement) ? document.activeElement.title : null;
  board.replaceChildren(
    h('span', { class: 'cs-tl', text: 'Seu time' }), ...ally.cells.map((c, i) => csCell(c, 'a', lanes && i === mine)), dc ? csDamage(dc.allies) : h('span'),
    h('span', { class: 'cs-tl' }),
    ...SelectLogic.LANES.map((r, i) => (lanes ? h('div', { class: `cs-lane${i === mine ? ' mine' : ''}` }, svgIcon(r), h('span', { text: ROLE_LABEL[r] })) : h('span'))),
    h('div', { class: 'cs-note' }, ...notes.map((n) => h('p', {}, document.createTextNode(n)))),
    h('span', { class: 'cs-tl', text: 'Inimigos' }), ...foe.cells.map((c, i) => csCell(c, 'e', lanes && i === mine)), dc ? csDamage(dc.enemies) : h('span'));
  if (focusTitle) { const el = [...board.querySelectorAll('button')].find((b) => b.title === focusTitle); if (el) el.focus(); }
}

/* ---------- lista de bans ou picks ---------- */

function csRow(c, { selected, why, onPick, onOpen, safe }) {
  const ic = version ? h('img', { class: 'cs-ric', src: champIcon(version, c.id), alt: '' }) : h('span', { class: 'cs-ric' });
  ic.title = t('Ver build, counters e sinergias');
  ic.addEventListener('click', (e) => { e.stopPropagation(); onOpen(); });
  const row = h('div', { class: 'cs-row', role: 'option', tabindex: selected ? '0' : '-1', 'aria-selected': String(selected) }, ic,
    h('div', { class: 'cs-rtx' }, h('b', {}, document.createTextNode(c.name)), safe ? h('span', { class: 'cs-tag', text: 'Seguro às cegas' }) : null, h('p', {}, document.createTextNode(why))),
    h('span', { class: 'cs-sc', text: String(c.score) }));
  row.dataset.id = c.id;
  row.title = `${c.blind ? `${c.blind.text}\n` : ''}${c.reasons.join(' · ')}\n${t('Clique para marcar no cliente')}`;
  row.addEventListener('click', onPick);
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); return; }
    const to = e.key === 'ArrowDown' ? row.nextElementSibling : e.key === 'ArrowUp' ? row.previousElementSibling : null;
    if (to) { e.preventDefault(); to.focus(); }
  });
  return row;
}

function drawList(state, picks, bans, mode, both, turnKey) {
  const bansMode = mode === 'bans';
  const rows = bansMode ? bans : picks.candidates;
  const selected = bansMode ? csBan : chosenId || (state.me && state.me.champion && state.me.champion.id) || (rows[0] && rows[0].id);
  const locked = !bansMode && picks.locked;
  const key = JSON.stringify([mode, both, rows, selected, locked, picks.notes, state.myPosition, version, state.action]);
  if (key === csListKey) return;
  csListKey = key;
  const box = $('cs-list');
  const focusId = box.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  $('cs-list-title').textContent = t(bansMode ? 'Vale banir' : 'Melhores para você');
  $('cs-list-h').querySelectorAll('.st-seg').forEach((x) => x.remove());
  if (both) {
    $('cs-list-h').append(stSeg('cslist', 'Lista', [['bans', 'Bans'], ['picks', 'Picks']], mode, (m) => { csManual = { key: turnKey, mode: m }; renderSelect(lastState); }));
  } else if (rows.length) $('cs-list-h').append(h('span', { class: 'st-seg cs-scale', text: 'nota de 0 a 100' }));
  box.setAttribute('aria-label', t(bansMode ? 'Sugestões de ban' : 'Sugestões para você'));
  box.replaceChildren(...(locked ? [proLock('picks')] : rows.map((c) => csRow(c, {
    selected: c.id === selected,
    why: joinReasons(c.reasons.slice(0, 2)) || t('Pelos seus dados'),
    safe: Boolean(!bansMode && c.blind && c.blind.level === 'safe'),
    onOpen: () => goChamp(c.id, state.myPosition),
    onPick: () => {
      if (bansMode) { csBan = c.id; hoverInClient(c.id, c.name, 'ban'); } else { chosenId = c.id; hoverInClient(c.id, c.name, 'pick'); }
      renderSelect(lastState);
    },
  }))));
  if (!locked && box.firstElementChild && !box.querySelector('[tabindex="0"]')) box.firstElementChild.setAttribute('tabindex', '0');
  if (focusId) { const el = [...box.children].find((x) => x.dataset.id === focusId); if (el) el.focus(); }
  els.pickNotes.replaceChildren(...(bansMode ? [] : picks.notes).map((n) => h('p', { text: n })),
    ...(rows.length && !locked ? [h('p', { text: 'Clique para marcar no cliente. Travar continua com você.' })] : []));
}

/* ---------- tela ---------- */

function csTitle(state) {
  const champ = state.me && state.me.champion;
  if (state.action === 'ban') return t('Sua vez de banir');
  if (champ && state.me.locked) return tr('{champ}, pick travado', { champ: champ.name });
  if (state.action === 'pick' && !state.mode) return t('Sua vez de escolher');
  return champ ? champ.name : t('Champ select');
}

function csSubtitle(state) {
  const role = state.mode ? t(ROLE_LABEL[state.mode]) : state.myPosition ? t(ROLE_LABEL[state.myPosition]) : t('rota não definida');
  const opp = !state.mode && state.myPosition && state.enemies.find((e) => e.champion && (e.position || e.predicted) === state.myPosition);
  return opp ? tr('{role}, contra {champ}', { role, champ: opp.champion.name }) : role;
}

function renderSelect(state) {
  version = state.assets.version;
  currentRole = state.myPosition || '';
  els.dot.className = 'dot ok';
  els.clock.textContent = '';
  if (state.sessionId !== csSession) { csSession = state.sessionId; csManual = null; csBan = null; importedKey = null; $('cs-msg').textContent = ''; }

  const picks = (state.advice && state.advice.picks) || { candidates: [], notes: [] };
  renderSelTilt(state.tilt, state.assets && state.assets.version);
  $('sel-title').textContent = csTitle(state);
  els.selRole.textContent = csSubtitle(state);
  const opgg = state.opgg || {};
  els.opggAllies.disabled = !opgg.allies;
  els.opggEnemies.hidden = !opgg.enemies;
  drawBoard(state);

  let bans = (state.advice && state.advice.bans) || [];
  // Nunca some no meio da fase de bans: se o cálculo voltar vazio por um instante (alguém acabou de banir),
  // mantém a última lista, tirando os campeões que já foram banidos.
  const banned = new Set(state.bannedKeys || []);
  if (!bans.length && state.hasBanPhase && !state.myBanDone && lastBans.session === state.sessionId) bans = lastBans.list.filter((b) => !banned.has(b.key));
  else if (bans.length) lastBans = { session: state.sessionId, list: bans };
  const locked = Boolean(state.me && state.me.locked);
  const hasBans = bans.length > 0 && !(state.myBanDone && state.action !== 'ban'); // até você banir
  const hasPicks = Boolean(picks.locked || picks.candidates.length || picks.notes.length);
  const turnKey = `${state.sessionId}|${state.action}|${hasBans}|${locked}`;
  if (csManual && csManual.key !== turnKey) csManual = null;
  const mode = SelectLogic.listMode({ hasBans, hasPicks, action: state.action, locked, manual: csManual && csManual.mode });
  $('select-left').hidden = !mode;
  $('select-grid').classList.toggle('solo', !mode); // travado: a build ocupa a tela
  if (mode) drawList(state, picks, bans, mode, hasBans && hasPicks && !locked, turnKey);
  renderGuide(state, picks);
  showView('select');
}
