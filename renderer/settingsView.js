/* Tela de Configurações: seções, uma por vez. Cada ajuste salva na hora e pode ser desfeito. */

const ST_ROLES = ['top', 'jungle', 'middle', 'bottom', 'utility'];
const ST_PANELS = [
  ['buys', 'Compras', 'Próximos 3 itens e por quê.'],
  ['gold', 'Ouro cara a cara', 'Quem está na frente em cada rota.'],
  ['kit', 'Habilidades do oponente', 'Recargas de Q, W, E e da ult.'],
  ['goals', 'Metas da partida', 'Farm e visão contra a meta.'],
  ['info', 'Rota', 'Confronto, scouting e alertas de itens.'],
  ['timers', 'Timers', 'Dragão, barão e Flash inimigo.'],
];
const ST_MIX = [['Conforto', 'm0'], ['Meta', 'm1'], ['Counters', 'm2'], ['Sinergia', 'm3'], ['Dano do time', 'm4']];
const ST_TIERS = [['AUTO', 'Automático (o seu elo)'], ['ALL', 'Todos os elos'], ['GOLD', 'Ouro'], ['PLATINUM_PLUS', 'Platina+'],
  ['EMERALD_PLUS', 'Esmeralda+'], ['DIAMOND_PLUS', 'Diamante+'], ['MASTER_PLUS', 'Mestre+'], ['CHALLENGER', 'Desafiante']];

let stSection = 'me';
let stPoolRole = null;
let stScreen = { width: 1920, height: 1080 };
let stUndo = null; // ajuste que desfaz a última mudança
let stQueue = Promise.resolve();
let stToastTimer = null;
let stDragging = false;
let stPaintStage = null;

/* ---------- salvar, desfazer e aviso ---------- */

function stToast(text, undo = false) {
  $('st-toast-text').textContent = text;
  $('st-undo').hidden = !undo;
  $('st-toast').classList.add('on');
  clearTimeout(stToastTimer);
  stToastTimer = setTimeout(() => $('st-toast').classList.remove('on'), 6000);
}

/** Um ajuste por vez, em ordem: o "antes" de cada um é sempre o estado já salvo. */
function stSave(patch, { undo = true, after } = {}) {
  stQueue = stQueue.then(async () => {
    const before = settings;
    const next = await window.overlay.setSettings(patch);
    stUndo = undo ? SettingsLogic.inversePatch(before, patch) : null;
    settings = next;
    if ('flashKey' in patch) { imported.spells = false; showFlashKey(); }
    if (after) after();
    stToast(undo ? t('Salvo') : t('Alteração desfeita'), undo);
  }).catch(() => stToast(t('Não consegui salvar. Tente de novo.')));
  return stQueue;
}

function stRunUndo() {
  if (!stUndo) return;
  const patch = stUndo;
  stUndo = null;
  stSave(patch, { undo: false, after: drawSettings });
}

/* ---------- peças ---------- */

function stRow(label, hint, control, tall = false) {
  const row = h('div', { class: `st-row${tall ? ' tall' : ''}` },
    h('div', { class: 'st-text' }, h('div', { class: 'st-lab', text: label }), hint ? h('div', { class: 'st-hint', text: hint }) : null), control);
  row.dataset.find = `${t(label)} ${hint ? t(hint) : ''}`;
  return row;
}

function stSwitch(key, label, on, patchOf) {
  const b = h('button', { class: 'st-sw', type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': t(label) }, h('i'));
  b.dataset.k = key;
  b.addEventListener('click', () => {
    const next = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(next));
    stSave(patchOf(next));
  });
  return b;
}
const stToggle = (key, label, hint, on, patchOf) => stRow(label, hint, stSwitch(key, label, on, patchOf));

/** Escolha única em botões. options: [valor, texto, ícone?, contagem?] */
function stSeg(key, label, options, value, onPick) {
  return h('div', { class: 'st-seg', role: 'group', 'aria-label': t(label) }, ...options.map(([v, text, ico, count]) => {
    // rotas usam o ícone oficial do LoL (o mesmo da tier list); o resto, os ícones do app
    const art = !ico ? null : ST_ROLES.includes(ico) ? roleImg(ico, 'st-role') : svgIcon(ico);
    const b = h('button', { type: 'button', 'aria-pressed': String(v === value) }, art, h('span', { text }));
    if (count !== undefined) {
      const n = h('small', { text: count ? String(count) : '' });
      n.dataset.count = v;
      b.append(n);
    }
    b.dataset.k = `${key}:${v}`;
    b.addEventListener('click', () => { if (v !== value) onPick(v); });
    return b;
  }));
}

function stSelect(key, label, options, value, onPick) {
  const s = h('select', { class: 'st-sel', 'aria-label': t(label) }, ...options.map(([v, text]) => h('option', { value: v, text })));
  s.value = value;
  s.dataset.k = key;
  s.addEventListener('change', () => onPick(s.value));
  return s;
}

function stButton(text, onClick, cls = '') {
  const b = h('button', { class: `btn ghost ${cls}`, type: 'button', text });
  b.addEventListener('click', () => onClick(b));
  return b;
}
const stButtons = (...list) => h('div', { class: 'st-btns' }, ...list);

/** Arrastar com o ponteiro: onMove(dx, dy) em px; onEnd(moveu). */
function stDrag(el, onStart, onMove, onEnd) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const [x0, y0] = [e.clientX, e.clientY];
    let moved = false;
    stDragging = true;
    onStart();
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      onMove(ev.clientX - x0, ev.clientY - y0);
    };
    const up = () => {
      stDragging = false;
      for (const n of ['pointerup', 'pointercancel']) el.removeEventListener(n, up);
      el.removeEventListener('pointermove', move);
      onEnd(moved);
    };
    el.addEventListener('pointermove', move);
    for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, up);
  });
}

/* ---------- peso das sugestões ---------- */

function stMix() {
  let mix = SettingsLogic.mixFromWeights(settings.picker.weights);
  let from = mix;
  const bar = h('div', { class: 'st-mix' });
  const parts = ST_MIX.map(([, cls]) => h('div', { class: cls }, h('b')));
  const grabs = [0, 1, 2, 3].map((i) => {
    const g = h('button', { class: 'st-grab', type: 'button', role: 'slider', 'aria-valuemin': '0', 'aria-valuemax': '100',
      'aria-label': tr('Divisão entre {a} e {b}', { a: t(ST_MIX[i][0]), b: t(ST_MIX[i + 1][0]) }) });
    g.dataset.k = `mix:${i}`;
    return g;
  });
  const presets = h('div');
  const commit = () => stSave({ picker: { weights: SettingsLogic.weightsFromMix(mix) } });
  const paint = () => {
    let at = 0;
    mix.forEach((v, i) => {
      parts[i].style.width = `${v}%`;
      parts[i].firstChild.textContent = v >= 6 ? `${v}%` : '';
      if (i > 3) return;
      at += v;
      grabs[i].style.left = `${at}%`;
      grabs[i].setAttribute('aria-valuenow', String(at));
      grabs[i].setAttribute('aria-valuetext', `${t(ST_MIX[i][0])} ${v}%, ${t(ST_MIX[i + 1][0])} ${mix[i + 1]}%`);
    });
    presets.replaceChildren(stSeg('preset', 'Perfil de sugestão', SettingsLogic.PRESETS.map((p) => [p.name, p.name]), SettingsLogic.presetOf(mix), (name) => {
      mix = [...SettingsLogic.PRESETS.find((p) => p.name === name).mix];
      paint();
      commit();
      const b = presets.querySelector(`[data-k="preset:${name}"]`);
      if (b) b.focus();
    }));
  };
  grabs.forEach((g, i) => {
    stDrag(g, () => { from = [...mix]; }, (dx) => { mix = SettingsLogic.moveMix(from, i, Math.round((dx / bar.clientWidth) * 100)); paint(); },
      () => { if (mix.join() !== from.join()) commit(); });
    g.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const next = SettingsLogic.moveMix(mix, i, d);
      if (next.join() === mix.join()) return;
      mix = next;
      paint();
      commit();
    });
  });
  bar.append(...parts, ...grabs);
  paint();
  return h('div', {}, presets, bar, h('div', { class: 'st-legend' }, ...ST_MIX.map(([name, cls]) => h('span', {}, h('i', { class: cls }), h('span', { text: name })))));
}

/* ---------- campeões por rota ---------- */

function stPools() {
  const role = stPoolRole;
  const pool = settings.picker.pool;
  const tabs = stSeg('pool', 'Rota', ST_ROLES.map((r) => [r, ROLE_LABEL[r], r, (pool[r] || []).length]), role, (r) => { stPoolRole = r; drawSettings(); });
  const picker = champPicker({ value: pool[role] || [], placeholder: 'Adicionar campeão', onChange: (v) => {
    tabs.querySelector(`[data-count="${role}"]`).textContent = v.length ? String(v.length) : '';
    stSave({ picker: { pool: { [role]: v } } });
  } });
  return h('div', {}, tabs, picker);
}

/* ---------- miniatura da tela do jogo ---------- */

function stStage() {
  const stage = h('div', { class: 'st-stage' });
  stage.style.aspectRatio = `${stScreen.width} / ${stScreen.height}`;
  const screenOf = () => ({ w: stScreen.width, h: stScreen.height, size: SettingsLogic.overlayScale(settings.overlay.size, window.screen.height || stScreen.height) }); // como no overlay: altura do monitor
  const posOf = (key) => (settings.overlay.panels && settings.overlay.panels[key]) || SettingsLogic.panelDefaults(stScreen.width, stScreen.height, screenOf().size)[key];
  const place = (el, key, p) => {
    const r = SettingsLogic.stageRect(p, key, screenOf());
    for (const k of ['left', 'top', 'width', 'height']) el.style[k] = `${r[k]}%`;
  };
  const panel = (key, name) => {
    const el = h('div', { class: 'st-pan', tabindex: '0', role: 'button', 'aria-label': tr('{name}: mova com as setas', { name: t(name) }) }, h('b', { text: name }), h('i'), h('i'), h('i'));
    el.dataset.k = `pan:${key}`;
    const save = (p) => stSave({ overlay: { panels: { [key]: p } } });
    let from = null;
    let p = null;
    place(el, key, posOf(key));
    stDrag(el, () => { from = SettingsLogic.fitPanel(posOf(key), key, screenOf()); p = null; }, (dx, dy) => {
      const r = stage.getBoundingClientRect();
      p = SettingsLogic.stageMove(from, key, dx / r.width, dy / r.height, screenOf());
      place(el, key, p);
    }, () => { if (p) save(p); });
    el.addEventListener('dblclick', () => save(null));
    el.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key];
      if (!d) return;
      e.preventDefault();
      stQueue.then(() => save(SettingsLogic.stageMove(posOf(key), key, d[0], d[1], screenOf())));
    });
    return el;
  };
  stPaintStage = () => {
    const focus = stage.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    const on = settings.overlay.enabled || {};
    stage.replaceChildren(...ST_PANELS.filter(([key]) => on[key] !== false).map(([key, name]) => panel(key, name)));
    const el = focus && stage.querySelector(`[data-k="${focus}"]`);
    if (el) el.focus();
  };
  stPaintStage();
  const list = h('div', { class: 'st-pans' }, ...ST_PANELS.map(([key, name, desc]) => h('div', { class: 'st-pan-row' },
    h('div', {}, h('div', { class: 'st-lab', text: name }), h('div', { class: 'st-hint', text: desc })),
    stSwitch(`panel:${key}`, name, (settings.overlay.enabled || {})[key] !== false, (v) => ({ overlay: { enabled: { [key]: v } } })))));
  return h('div', {}, stage, list);
}

/* ---------- ferramentas ---------- */

async function stDiagnostics(box) {
  const d = await window.overlay.getDiagnostics();
  const key = d.hook.loaded
    ? `ok${d.hook.lastKeyAgoMs === null ? ' (ainda não detectei nenhuma tecla: aperte uma)' : `, última tecla há ${Math.round(d.hook.lastKeyAgoMs / 1000)} s`} · TAB pressionado ${d.hook.tabPresses}×`
    : d.hook.poller === 'ok' ? 'desligado (o leitor direto já funciona; o hook só entra como reserva)' : `FALHOU (${d.hook.error || 'não iniciado'}): overlay fica sempre visível`;
  box.className = 'st-out diag';
  box.replaceChildren(
    h('div', { text: `Versão ${d.version}` }),
    h('div', { text: `Monitoramento da tecla TAB (hook): ${key}` }),
    h('div', { text: `Leitor direto da tecla TAB: ${d.hook.poller} · TAB agora: ${d.tabDown ? 'pressionado' : 'solto'}` }),
    h('div', { text: `Live Client API do jogo: ${d.live.phase}${d.live.reason ? ` (${d.live.reason})` : ''}` }),
    h('div', { text: `Cliente do LoL: ${d.client}` }),
    h('div', { class: 'muted', text: `Log: ${d.logFile}` }),
    h('div', { text: `Overlay: ${d.overlay.visible ? 'visível' : 'oculto'} · modo ${d.overlay.mode}${d.overlay.bounds ? ` · tela ${d.overlay.bounds.width}×${d.overlay.bounds.height}` : ''}` }),
  );
  box.hidden = false;
}

async function stTestNet(box) {
  box.className = 'st-out net-test';
  box.hidden = false;
  box.replaceChildren(h('p', { class: 'muted small', text: 'Testando…' }));
  const res = await window.overlay.testNet().catch((e) => [{ name: 'App', ok: false, error: e.message }]);
  box.replaceChildren(...res.map((r) => h('div', { class: `net-row ${r.ok ? 'ok' : 'bad'}` },
    h('b', { text: r.name }), h('span', { text: r.ok ? tr('ok · {ms} ms', { ms: r.ms }) : tr('falhou: {err}', { err: r.error || '?' }) }))),
  res.some((r) => !r.ok) ? h('p', { class: 'muted small', text: 'Se uma fonte falha e as outras não: firewall, antivírus, VPN ou DNS bloqueando aquele site. Se todas falham: sem internet para o app.' }) : null);
}

/** Botão que apaga: o 1º clique pede confirmação, o 2º (em até 5 s) apaga. */
function stDanger(label, confirmText, onlyApp) {
  let timer = null;
  const reset = (b) => { clearTimeout(timer); timer = null; b.textContent = t(label); b.classList.remove('sure'); };
  return stButton(label, async (b) => {
    if (!timer) {
      b.textContent = t(confirmText);
      b.classList.add('sure');
      timer = setTimeout(() => reset(b), 5000);
      return;
    }
    reset(b);
    stToast(t('Apagando…'));
    const r = await window.overlay.clearItemSets(onlyApp).catch((e) => ({ ok: false, error: e.message }));
    stToast(r.ok ? (r.removed ? tr('{n} conjuntos de itens apagados.', { n: r.removed }) : t('Não havia conjuntos para apagar.')) : tr('Não consegui apagar: {err}', { err: r.error }));
  }, 'danger');
}

async function stCheckUpdate() {
  stToast(t('Verificando…'));
  const u = await window.overlay.checkUpdate();
  stToast(u.message || (u.state === 'downloading' ? tr('Baixando {v}…', { v: u.version }) : u.state === 'ready' ? t('Atualização pronta.') : t('Verificação concluída.')));
}

function stRiotId() {
  const err = h('div', { class: 'st-err', role: 'alert', hidden: '' });
  const input = h('input', { type: 'text', class: 'st-txt', placeholder: 'Nome#TAG', maxlength: '42', 'aria-label': 'Riot ID', spellcheck: 'false' });
  input.value = settings.myRiotId || '';
  input.dataset.k = 'riotid';
  input.addEventListener('change', () => {
    const v = input.value.trim();
    const bad = v && !/^[^#]{1,32}#[^#]{1,8}$/.test(v);
    err.hidden = !bad;
    if (bad) err.textContent = t('Use o formato Nome#TAG.');
    else if (v !== (settings.myRiotId || '')) stSave({ myRiotId: v });
  });
  return h('div', {}, input, err);
}

/* ---------- seções ---------- */

const stRedraw = { after: () => drawSettings() };
const ST_SECTIONS = [
  ['me', 'Você', () => [
    stRow('Rota principal', 'Usada na tier list e nas sugestões quando o jogo não define a sua rota.',
      stSeg('mainrole', 'Rota principal', [['', 'Automática'], ...ST_ROLES.map((r) => [r, ROLE_LABEL[r], r])], settings.mainRole || '', (v) => stSave({ mainRole: v }, stRedraw)), true),
    stRow('Riot ID', 'Mostra seu histórico do OP.GG mesmo com o cliente fechado.', stRiotId()),
    stRow('Idioma', 'O app reinicia para trocar.', stSelect('lang', 'Idioma', Object.entries(LANGS), settings.language || 'pt', (v) => {
      stToast(t('Reiniciando no idioma escolhido…'));
      window.overlay.setSettings({ language: v });
    })),
  ]],
  ['select', 'Champ select', () => [
    stRow('O que pesa na sugestão', 'Escolha um perfil ou arraste as divisões da barra.', stMix(), true),
    stRow('Seus campeões', 'Ganham preferência quando você joga nessa rota.', stPools(), true),
    stRow('Nunca sugerir', '', champPicker({ value: settings.picker.blacklist, placeholder: 'Adicionar campeão', onChange: (v) => stSave({ picker: { blacklist: v } }) }), true),
    stToggle('accept', 'Aceitar a partida automaticamente', '', settings.autoAccept === true, (v) => ({ autoAccept: v })),
  ]],
  ['builds', 'Builds', () => [
    stToggle('import', 'Importar ao travar o campeão', 'Runas, feitiços e itens vão direto para o cliente.', settings.autoImport !== false, (v) => ({ autoImport: v })),
    stRow('Tecla do Flash', '', stSeg('flash', 'Tecla do Flash', [['D', 'D'], ['F', 'F']], settings.flashKey || 'F', (v) => stSave({ flashKey: v }, stRedraw))),
    stRow('Elo das builds', 'Automático segue o seu elo.', stSelect('tier', 'Elo das builds', ST_TIERS, settings.buildTier || 'AUTO', (v) => stSave({ buildTier: v }))),
    stToggle('remote', 'Buscar dados no OP.GG', 'Tier list, builds e counters.', settings.remoteData.enabled, (v) => ({ remoteData: { enabled: v } })),
  ]],
  ['overlay', 'Overlay', () => [
    stRow('Painéis na partida', 'Arraste para mudar de lugar. Dois cliques voltam o painel ao lugar original.', stStage(), true),
    stRow('Quando aparece', '', stSeg('mode', 'Quando aparece', [['tab', 'Segurando TAB'], ['always', 'Sempre visível']], settings.overlay.mode || 'tab', (v) => stSave({ overlay: { mode: v } }, stRedraw))),
    stRow('Tamanho', 'Automático segue a resolução da tela.',
      stSeg('size', 'Tamanho', [['auto', 'Automático'], ...[0.9, 1, 1.15, 1.3, 1.5].map((n) => [n, `${Math.round(n * 100)}%`])], settings.overlay.size || 'auto', (v) => stSave({ overlay: { size: v } }, stRedraw))),
    stRow('Conferir na tela', 'Ajustar na tela também muda o tamanho de cada painel.', stButtons(
      stButton('Testar overlay', () => window.overlay.previewOverlay()),
      stButton('Ajustar na tela', () => window.overlay.toggleMoveMode()),
      stButton('Voltar ao padrão', () => stSave({ overlay: { panels: Object.fromEntries(ST_PANELS.map(([key]) => [key, null])) } })))),
  ]],
  ['app', 'Aplicativo', () => [
    stToggle('startup', 'Iniciar com o Windows', 'Abre minimizado.', settings.startWithWindows === true, (v) => ({ startWithWindows: v })),
    stToggle('update', 'Atualizar o app automaticamente', '', settings.autoUpdate !== false, (v) => ({ autoUpdate: v })),
    stRow('Versão', appVersion, stButtons(stButton('Verificar atualização', stCheckUpdate), stButton('Novidades', () => showWhatsNew(true)))),
    stToggle('errors', 'Enviar relatório de erro anônimo', 'Só a mensagem do erro, sem nome, Riot ID ou arquivos.', settings.errorReports === true, (v) => ({ errorReports: v })),
    stRow('Tutorial', 'Refaz a configuração inicial.', stButton('Abrir tutorial', () => maybeOnboard(true))),
  ]],
  ['data', 'Dados e reparo', () => {
    const out = h('div', { class: 'st-out', hidden: '' });
    const check = stRow('Algo não funciona?', 'Confere as conexões e o estado do overlay.',
      stButtons(stButton('Testar conexões', () => stTestNet(out)), stButton('Diagnóstico', () => stDiagnostics(out))));
    check.append(out);
    return [
      check,
      stRow('Pasta de dados', 'Configurações, histórico e log. O seu meta.json sempre vence os dados da internet.', stButton('Abrir pasta', () => window.overlay.openDataFolder())),
      stRow('Conjuntos de itens do Nexo', 'Apaga da loja do jogo só os que o app criou.', stDanger('Apagar os do app', 'Confirmar: apagar os do app', true)),
      stRow('Todos os conjuntos de itens', 'Inclui os que você montou no cliente. Não dá para desfazer.', stDanger('Apagar todos', 'Confirmar: apagar TODOS', false)),
    ];
  }],
];

/* ---------- desenho ---------- */

function drawSettings() {
  if (!settings) return;
  const query = $('st-find').value.trim();
  const body = $('st-body');
  const focus = body.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  stPaintStage = null;
  for (const b of $('st-nav').children) b.setAttribute('aria-current', String(!query && b.dataset.id === stSection));
  if (query) {
    const found = [];
    for (const [, name, build] of ST_SECTIONS) {
      const rows = build().filter((r) => SettingsLogic.matches(`${r.dataset.find} ${t(name)}`, query));
      if (rows.length) found.push(h('h2', { text: name }), ...rows);
    }
    body.replaceChildren(...(found.length ? found : [h('p', { class: 'st-hint', text: 'Nenhum ajuste com esse nome. Tente "overlay", "rota" ou "flash".' })]));
  } else {
    const [, name, build] = ST_SECTIONS.find(([id]) => id === stSection);
    body.replaceChildren(h('h2', { text: name }), ...build());
  }
  const el = focus && body.querySelector(`[data-k="${focus}"]`);
  if (el) el.focus();
}

async function openSettings() {
  settings = await window.overlay.getSettings();
  settingsOpen = true;
  stPoolRole = currentRole || settings.mainRole || (lastState && lastState.home && lastState.home.mainRole) || stPoolRole || 'middle';
  $('st-find').value = '';
  const d = await window.overlay.getDiagnostics().catch(() => null);
  if (d && d.overlay && d.overlay.bounds) stScreen = d.overlay.bounds;
  if (!version && d) version = d.ddVersion; // retratos dos campeões mesmo com o cliente fechado
  drawSettings();
  showView(null);
}

function closeSettings() {
  settingsOpen = false;
  showView(null);
  if (lastState) render(lastState);
}

$('st-nav').append(...ST_SECTIONS.map(([id, name]) => {
  const b = h('button', { class: 'st-sec', type: 'button' }, h('span', { text: name }));
  b.dataset.id = id;
  b.addEventListener('click', () => { stSection = id; $('st-find').value = ''; drawSettings(); $('content').scrollTop = 0; });
  return b;
}));
$('st-find').addEventListener('input', drawSettings);
$('st-find').addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('st-find').value) { $('st-find').value = ''; drawSettings(); } });
$('st-undo').addEventListener('click', stRunUndo);
els.gear.addEventListener('click', () => (settingsOpen ? closeSettings() : openSettings()));
document.addEventListener('keydown', (e) => {
  if (settingsOpen && e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); $('st-find').focus(); $('st-find').select(); }
});
// painel ligado ou movido (aqui ou direto na tela do jogo): a miniatura acompanha
window.overlay.onSettings((s) => {
  settings = s;
  if (settingsOpen && stPaintStage && !stDragging) stPaintStage();
});
