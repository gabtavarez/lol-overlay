const os = require('os');
const { app, BrowserWindow, Menu, globalShortcut, ipcMain, screen, shell } = require('electron');
const path = require('path');
const { DataDragon } = require('./ddragon');
const { createEngine } = require('./engine');
const { createLcuEngine } = require('./lcuEngine');
const { discoverCredentials, lcuGetJson } = require('./lcu');
const { readWindowMode, setBorderless, blockOverlay, shownMode } = require('./windowMode');
const champFlags = require('../data/champion-flags.json');
const reactiveItems = require('../data/reactive-items.json');
const { createSettingsStore } = require('./settings');
const { loadMeta } = require('./meta');
const { pickState } = require('./router');
const { createRemoteData } = require('./providers/remote');
const { netFetch } = require('./netfetch');
const { buildGuide, indexRunes, runeTree, SHARDS } = require('./guide');
const { cleanPatch, applyPatch, mergeOpts, labView, rank: labRank } = require('./buildLab');
const { createUgg } = require('./providers/ugg');
const { createLolalytics } = require('./providers/lolalytics');
const SPELL_DATA = require('../data/spells.json');
const { importRunes, importSpells, importItemSet, clearItemSets } = require('./importer');
const { withMatchup } = require('./matchup');
const { createLogger } = require('./log');
const { createUpdater } = require('./updater');
const { laterItems } = require('./buildPath');
const { spawn } = require('child_process');
const { createRecorder } = require('./postgame');
const { phaseCompare } = require('./power');
const { laneCoach } = require('./coach');
const { damageComp } = require('./damageComp');
const { createPlan, createLicenseClient, PLANS: PRO_PLANS, SERVER: PRO_SERVER } = require('./plan');
const { createErrorReporter } = require('./errorReport');
const { createProStore } = require('./proStore');
// Coach de rota ao vivo: desligado por enquanto (código mantido; true reativa painel, atalho e configuração)
const COACH_ON = false;
// Pro: a cobrança é ligada pelo servidor; desligada, todo mundo tem tudo
let proStore = null;
const plan = createPlan({
  getLicense: () => (proStore ? proStore.get().token : ''),
  getPaywall: () => Boolean(proStore && proStore.get().paywall),
  getInstall: () => (proStore ? proStore.get().install : null),
});
const i18n = require('./i18n');
const { predictRoles, roleIndex } = require('./roles');
const { championFit, mainRoleOf } = require('./fit');
const { applyBlind } = require('./blind');
const { diffChampion, verdict } = require('./patchDiff');
const { createPatchNotes } = require('./patchNotes');
const profileView = require('./profileView');
const { tweakForMatchup, describeChanges } = require('./matchupTweaks');
const { reviewMatch } = require('./matchReview');
const { hoverChampion } = require('./hover');
const { situationalItems } = require('./situational');
const { isBoots: isBootsItem, classOf } = require('./buys');
const { liveGoals, targetsFor } = require('./goals');
const { createEloTracker, weekStats } = require('./elo');
const { createMeraki, ultRank } = require('./providers/meraki');

const USE_MOCK = process.argv.includes('--mock');
const LIVE_URL = USE_MOCK ? 'http://127.0.0.1:2998' : 'https://127.0.0.1:2999';
const MOCK_LCU_CREDS = { port: 2997, token: 'mock', protocol: 'http' };
const DD_RETRY_MS = 30_000;
const OPGG_PREFIX = 'https://op.gg/lol/multisearch/';
const TAB_KEYCODE = 15; // uiohook: Tab
const ROLES = ['top', 'jungle', 'middle', 'bottom', 'utility'];

let mainWin = null;
let overlayWin = null;
let liveEngine = null;
const spellMarks = { map: {}, at: 0 }; // feitiços inimigos marcados no overlay: 'riotId:Spell' -> pronto em (tempo de jogo)
let lcuEngine = null;
let remote = null;
let dd = null;
let runeIndex = {};
let runeStyles = [];
let settings = null;
let meta = { tiers: {}, counters: {} };
let overlayAlways = false;
let tabDown = false;
let lastFull = null;
let moveMode = false;
let previewTimer = null;
let logger = { log() {}, file: '' };
let keyPoller = null;
let hookTab = false;
let pollTab = false;
let lastLivePhase = '';
let updater = null;
const DEVTOOLS_ALLOWED = !app.isPackaged && process.env.LOL_DEVTOOLS === '1';
let quitting = false;
const hook = { loaded: false, error: '', lastKeyAt: 0, tabPresses: 0, poller: 'não iniciado' };
let lastRole = '';
// rota escolhida à mão no champ select (vale até o próximo champ select)
let roleOverride = null; // { session, role }
// build montada no laboratório: vale para o guia, o Importar e o overlay ao vivo
const chosenBuilds = new Map(); // `${champId}:${role}` -> { patch, source, label }

let liveState = { phase: 'waiting' };
let lcuState = { phase: 'idle', client: 'closed' };
// Modo de tela do jogo (tela cheia / janela / sem bordas): em tela cheia o overlay fica desligado na partida.
let windowMode = null;
let windowModeAt = 0;
let windowModePhase = null;
let fullscreenLogged = false;
let topAsserted = false;
// Estado real da tela pelo Windows (lido junto com o TAB): null = sem a informação.
let liveScreen = null;

/** Relê o modo de tela pelo cliente quando a fase muda (lobby, champ select, partida), no máximo a cada 15 s. */
function refreshWindowMode(force = false) {
  const creds = lcuEngine && lcuEngine.getCreds();
  if (!creds || (!force && Date.now() - windowModeAt < 15000)) return;
  windowModeAt = Date.now();
  readWindowMode(creds).then((m) => {
    if (m === windowMode) return;
    windowMode = m;
    fullscreenLogged = false;
    logger.log(`modo de tela do jogo: ${m || 'desconhecido'}`);
    publish();
  }).catch(() => { /* cliente sem essa rota agora: tenta na próxima fase */ });
}
let lastState = { phase: 'waiting', client: 'closed' };
let lastStateSig = '';
let lastStatus = { text: 'Carregando dados do jogo…', level: 'info' }; // traduzido no renderer

function send(channel, payload) {
  for (const w of [mainWin, overlayWin]) {
    if (!w || w.isDestroyed()) continue;
    // janela principal minimizada (ex.: durante a partida) não precisa redesenhar; recebe o estado ao voltar
    if (channel === 'state' && w === mainWin && w.isMinimized()) { mainStale = true; continue; }
    w.webContents.send(channel, payload);
  }
}
let mainStale = false;

function setStatus(text, level = 'info') {
  lastStatus = { text, level };
  send('status', lastStatus);
}

function publish() {
  if (liveState.phase !== lastLivePhase) {
    lastLivePhase = liveState.phase;
    gameMode(liveState.phase === 'ingame');
    logger.log(`Live API: ${liveState.phase}${liveState.reason ? ` (${liveState.reason})` : ''}`);
  }
  lastState = pickState(liveState, lcuState);
  if (lcuState.phase === 'champselect') {
    if (roleOverride && lcuState.sessionId && roleOverride.session !== lcuState.sessionId) roleOverride = null; // novo champ select
    lastRole = (!lcuState.mode && roleOverride && roleOverride.role) || lcuState.mode || lcuState.myPosition || (MODE_ROLES.includes(lastRole) ? '' : lastRole);
  }
  if (lastState) { lastState.myRole = lastRole || ''; lastState.roleOverride = roleOverride ? roleOverride.role : null; lastState.windowMode = shownMode({ inGame: liveState.phase === 'ingame', windowMode, liveState: liveScreen }); }
  const wmPhase = `${lcuState.phase}|${liveState.phase}`;
  if (wmPhase !== windowModePhase && lcuEngine && lcuEngine.getCreds()) { windowModePhase = wmPhase; refreshWindowMode(true); }
  // Só manda para as janelas quando o estado mudou de fato: evita reconstruir a tela inteira
  // a cada ciclo do cliente/Live API sem nada novo.
  let sig = '';
  try { sig = JSON.stringify(lastState); } catch { sig = String(Date.now()); }
  if (sig !== lastStateSig) {
    lastStateSig = sig;
    send('state', lastState);
  }
  updateOverlayVisibility();
  rememberRank();
}

/** Último elo visto no cliente: mantém o elo automático das builds quando o perfil não está carregado. */
let lastRank = null;
function rememberRank() {
  const sum = lcuState.home && lcuState.home.summoner;
  if (sum && sum.rank) lastRank = sum.rank;
}

/* ---------- janelas ---------- */

function webPrefs() {
  return {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    devTools: DEVTOOLS_ALLOWED,
    spellcheck: false,
  };
}

/** Faz a janela se comportar como app, não como navegador: sem DevTools, recarregar, zoom, menu ou navegação. */
function lockDownWindow(win) {
  const wc = win.webContents;
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || DEVTOOLS_ALLOWED) return;
    const key = String(input.key).toLowerCase();
    const ctrl = input.control || input.meta;
    const blocked =
      key === 'f12' || key === 'f5' || key === 'f11' ||
      (ctrl && input.shift && ['i', 'j', 'c', 'r'].includes(key)) ||
      (ctrl && input.alt && ['i', 'j', 'c'].includes(key)) ||
      (ctrl && ['r', 'u', 'p', 's', 'w', '+', '-', '=', '0'].includes(key));
    if (blocked) event.preventDefault();
  });
  wc.on('devtools-opened', () => { if (!DEVTOOLS_ALLOWED) wc.closeDevTools(); });
  wc.on('will-navigate', (event) => event.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  // antes da página carregar ainda não existe frame e a chamada é rejeitada
  wc.once('did-finish-load', () => { wc.setVisualZoomLevelLimits(1, 1).catch(() => {}); });
}

/** Iniciar com o Windows: abre minimizado na barra de tarefas (argumento --hidden). */
function applyLoginItem(on) {
  if (!app.isPackaged || process.platform !== 'win32') return;
  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(on), args: ['--hidden'] });
    logger.log(`iniciar com o Windows: ${on ? 'ligado' : 'desligado'}`);
  } catch (err) { logger.log(`iniciar com o Windows: ${err.message}`); }
}
const START_HIDDEN = process.argv.includes('--hidden');

function createMainWindow() {
  mainWin = new BrowserWindow({
    show: !START_HIDDEN,
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: 'Nexo',
    icon: app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(__dirname, '..', 'build', 'icon.ico'),
    backgroundColor: '#07070c',
    frame: false, // barra de título própria (renderer/index.html #bar)
    autoHideMenuBar: true,
    webPreferences: webPrefs(),
  });
  lockDownWindow(mainWin);
  mainWin.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query: { lang: appLang() } });
  if (START_HIDDEN) mainWin.once('ready-to-show', () => mainWin.minimize());
  mainWin.on('closed', () => app.quit());
  const sendMax = () => send('win:maximized', mainWin.isMaximized());
  mainWin.on('maximize', sendMax);
  mainWin.on('unmaximize', sendMax);
  mainWin.on('restore', () => { if (mainStale) { mainStale = false; mainWin.webContents.send('state', lastState); } });
}

function createOverlayWindow() {
  const { x, y, width, height } = screen.getPrimaryDisplay().bounds;
  overlayWin = new BrowserWindow({
    x, y, width, height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    hasShadow: false,
    show: false,
    webPreferences: webPrefs(),
  });
  lockDownWindow(overlayWin);
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setIgnoreMouseEvents(true);
  overlayWin.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'), { query: { lang: appLang() } });
}

function updateOverlayVisibility() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const inGame = lastState.phase === 'ingame';
  const always = overlayAlways || settings.get().overlay.mode === 'always';
  const previewing = Boolean(previewTimer);
  const ov = settings.get().overlay;
  // coach de rota fica sempre na tela em partida; os outros painéis só com TAB (ou modo sempre)
  const coachPinned = COACH_ON && inGame && (ov.enabled || {}).coach !== false && ov.coachPinned !== false;
  // tela cheia exclusiva: nada fica por cima do jogo e mostrar o overlay só minimiza o LoL
  const fullscreen = blockOverlay({ inGame, windowMode, liveState: liveScreen }) && !moveMode && !previewing;
  if (fullscreen && !fullscreenLogged) { fullscreenLogged = true; logger.log(`overlay: desligado na partida (jogo em tela cheia; cliente=${windowMode} windows=${liveScreen})`); }
  const full = !fullscreen && (moveMode || previewing || (inGame && (tabDown || always)));
  const show = full || (!fullscreen && coachPinned);
  if (full !== lastFull) { lastFull = full; send('overlay-full', full); }
  const visible = overlayWin.isVisible();
  if (show && !visible) {
    placeOverlayOnActiveDisplay();
    overlayWin.showInactive();
    logger.log(`overlay: mostrado (tab=${tabDown} jogo=${inGame} sempre=${always} editar=${moveMode} teste=${previewing})`);
  } else if (show && visible && tabDown && !topAsserted) {
    // o jogo ao ganhar foco pode empurrar janelas "sempre no topo" para trás: reafirma uma vez por TAB
    // (repetir a cada atualização mexe na ordem das janelas o tempo todo e dá travadinhas)
    overlayWin.setAlwaysOnTop(true, 'screen-saver');
    overlayWin.moveTop();
  } else if (!show && visible) {
    overlayWin.hide();
    logger.log('overlay: oculto');
  }
  topAsserted = tabDown && show;
  // clique só sobre os painéis, e só com o overlay aberto (TAB ou modo sempre visível)
  if (full && show && !moveMode) startHitPoll(); else stopHitPoll();
}

/**
 * Clique sobre os painéis sem hook global de mouse. O "forward" do Electron instala um hook de
 * baixo nível no Windows: todo movimento do mouse passa pelo app e, quando o app fica ocupado, o
 * cursor do sistema trava. Aqui o app só lê a posição do cursor (~30x/s) enquanto o overlay está aberto.
 */
const hit = { rects: [], dragLock: false, inside: false, timer: null };
function setOverlayMouse(on) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  hit.inside = on;
  overlayWin.setIgnoreMouseEvents(!on);
}
function hitTick() {
  if (!overlayWin || overlayWin.isDestroyed() || moveMode) return;
  let inside = hit.dragLock;
  if (!inside && hit.timer) {
    const b = overlayWin.getBounds();
    const p = screen.getCursorScreenPoint();
    const x = p.x - b.x;
    const y = p.y - b.y;
    inside = hit.rects.some(([rx, ry, rw, rh]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh);
  }
  if (inside !== hit.inside) setOverlayMouse(inside);
}
function startHitPoll() {
  if (hit.timer) return;
  hit.timer = setInterval(hitTick, 33);
  hitTick();
}
function stopHitPoll() {
  if (!hit.timer) return;
  clearInterval(hit.timer);
  hit.timer = null;
  hit.dragLock = false;
  if (!moveMode && hit.inside) setOverlayMouse(false);
}

/** O overlay cobre o monitor onde está o mouse (normalmente o do jogo), não só o principal. */
function placeOverlayOnActiveDisplay() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  overlayWin.setBounds(display.bounds);
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
}

/** Mostra o overlay com dados de exemplo por alguns segundos (teste de que a janela aparece). */
function previewOverlay(ms = 5000) {
  clearTimeout(previewTimer);
  send('preview', true);
  previewTimer = setTimeout(() => {
    previewTimer = null;
    send('preview', false);
    updateOverlayVisibility();
  }, ms);
  updateOverlayVisibility();
}

/**
 * Em partida o app cede a vez para o jogo: todos os processos do app em prioridade "abaixo do normal"
 * e o cliente (LCU) lido a cada 6 s em vez de 1,5 s. Fora da partida volta ao normal.
 */
function gameMode(on) {
  const prio = on ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL;
  for (const m of app.getAppMetrics()) {
    try { os.setPriority(m.pid, prio); } catch { /* processo já saiu */ }
  }
  if (lcuEngine) lcuEngine.setPace(on ? 6000 : 1500);
  logger.log(`modo partida: ${on ? 'ligado (prioridade baixa, cliente a cada 6 s)' : 'desligado'}`);
}

function setTab(source, down) {
  if (source === 'hook') hookTab = down;
  else pollTab = down;
  const next = hookTab || pollTab;
  if (next === tabDown) return;
  tabDown = next;
  if (next) hook.tabPresses += 1;
  logger.log(`TAB ${next ? 'pressionado' : 'solto'} (via ${source})`);
  updateOverlayVisibility();
}

/**
 * Detecta TAB de duas formas independentes: hook global (uiohook) e leitura direta do estado da
 * tecla (GetAsyncKeyState via PowerShell). Se uma falhar ou for bloqueada, a outra segura.
 */
function startTabHook() {
  // Leitura da tecla (GetAsyncKeyState) primeiro. O hook global (uiohook) recebe TODO movimento do mouse
  // e tecla do sistema e pode atrasar a entrada no jogo: só entra se a leitura falhar.
  startKeyPoller();
  setTimeout(() => { if (hook.poller !== 'ok') startUiohook(); }, 8000);
}

function startUiohook() {
  if (hook.loaded) return true;
  try {
    const { uIOhook } = require('uiohook-napi');
    uIOhook.on('keydown', (e) => {
      hook.lastKeyAt = Date.now();
      if (e.keycode === TAB_KEYCODE) setTab('hook', true);
    });
    uIOhook.on('keyup', (e) => {
      if (e.keycode === TAB_KEYCODE) setTab('hook', false);
    });
    uIOhook.start();
    hook.loaded = true;
    logger.log('hook de teclado: ok');
    return true;
  } catch (err) {
    hook.error = err.message;
    logger.log(`hook de teclado falhou: ${err.message}`);
    return false;
  }
}

function startKeyPoller() {
  if (process.platform !== 'win32') return;
  const script = [
    "Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class K { [DllImport(\"user32.dll\")] public static extern short GetAsyncKeyState(int k); [DllImport(\"shell32.dll\")] public static extern int SHQueryUserNotificationState(out int s); }'",
    '$p = $null; $q = $null; $i = 0',
    'while ($true) {',
    '  $d = ([K]::GetAsyncKeyState(9) -band 0x8000) -ne 0',
    '  if ($d -ne $p) { $p = $d; Write-Output ([int]$d); [Console]::Out.Flush() }',
    // a cada ~1 s: tela cheia exclusiva de verdade (3) ou não, pelo Windows
    '  if ($i % 40 -eq 0) { $s = 0; try { [void][K]::SHQueryUserNotificationState([ref]$s) } catch { $s = -1 }; if ($s -ne $q) { $q = $s; Write-Output (\'F\' + $s); [Console]::Out.Flush() } }',
    '  $i++',
    '  Start-Sleep -Milliseconds 25',
    '}',
  ].join('\n');
  try {
    keyPoller = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true });
    hook.poller = 'iniciando';
    keyPoller.stdout.on('data', (buf) => {
      hook.poller = 'ok';
      for (const tok of String(buf).trim().split(/\s+/)) {
        if (tok === '1') setTab('poll', true);
        else if (tok === '0') setTab('poll', false);
        else if (/^F-?\d+$/.test(tok)) setLiveScreen(Number(tok.slice(1)));
      }
    });
    keyPoller.stderr.on('data', (buf) => {
      const msg = String(buf).replace(/#< CLIXML/g, '').replace(/<[^>]+>/g, ' ').trim(); // ruído de progresso do PowerShell
      if (msg) logger.log(`leitor de teclas: ${msg.slice(0, 200)}`);
    });
    keyPoller.on('exit', (code) => {
      hook.poller = `encerrado (${code})`;
      logger.log(`leitor de teclas encerrou (${code})`);
      if (!quitting) startUiohook(); // reserva
    });
    keyPoller.on('error', (err) => {
      hook.poller = `falhou: ${err.message}`;
      logger.log(`leitor de teclas falhou: ${err.message}`);
      startUiohook();
    });
  } catch (err) {
    hook.poller = `falhou: ${err.message}`;
  }
}

function setLiveScreen(v) {
  const next = v > 0 ? v : null;
  if (next === liveScreen) return;
  liveScreen = next;
  fullscreenLogged = false;
  logger.log(`tela pelo Windows: ${next === 3 ? 'tela cheia exclusiva' : next === null ? 'sem informação' : `normal (${next})`}`);
  publish();
  updateOverlayVisibility();
}

/** Modo mover: o overlay fica visível e aceita o mouse para ser arrastado. */
function toggleMoveMode() {
  moveMode = !moveMode;
  setOverlayMouse(moveMode);
  send('move-mode', moveMode);
  updateOverlayVisibility();
  return moveMode;
}

function registerShortcuts() {
  globalShortcut.register('CommandOrControl+Shift+M', toggleMoveMode);
  // Alterna "overlay sempre visível" (útil para posicionar ou se o hook de TAB falhar).
  globalShortcut.register('CommandOrControl+Shift+O', () => {
    overlayAlways = !overlayAlways;
    updateOverlayVisibility();
  });
  globalShortcut.register('CommandOrControl+Shift+Q', () => app.quit());
  // Ctrl+Shift+1..5: marca o Flash do inimigo n (na ordem do placar) no painel de timers.
  for (let n = 1; n <= 5; n++) globalShortcut.register(`CommandOrControl+Shift+${n}`, () => send('spell-mark', { index: n - 1, spell: 'SummonerFlash' }));
  // Ctrl+Shift+C: liga/desliga o coach de rota.
  if (COACH_ON) globalShortcut.register('CommandOrControl+Shift+C', () => {
    const cur = settings.get().overlay.enabled || {};
    send('settings-changed', settings.update({ overlay: { enabled: { coach: cur.coach === false } } }));
    updateOverlayVisibility();
  });
}

/* ---------- dados ---------- */

async function loadDataDragon() {
  const instance = new DataDragon({
    cacheDir: path.join(app.getPath('userData'), 'ddragon'),
    lang: DD_LANG[appLang()] || 'pt_BR',
  });
  try {
    await instance.init();
    dd = instance;
    setStatus(`Data Dragon ${dd.version}${USE_MOCK ? ' · MOCK' : ''}`, 'ok');
    loadRuneIndex(dd.version);
    loadSpellNames(dd.version);
  } catch (err) {
    setStatus(`Sem dados do Data Dragon (${err.message}). Tentando de novo…`, 'warn');
    setTimeout(loadDataDragon, DD_RETRY_MS);
  }
}

/** Com o app aberto por horas: se saiu patch novo no Data Dragon, recarrega campeões, itens, runas e skins sem reiniciar. */
async function refreshDataDragon() {
  if (!dd || USE_MOCK) return;
  try {
    const res = await fetch('https://ddragon.leagueoflegends.com/api/versions.json');
    if (!res.ok) return;
    const latest = (await res.json())[0];
    if (!latest || latest === dd.version) return;
    const instance = new DataDragon({ cacheDir: path.join(app.getPath('userData'), 'ddragon'), lang: DD_LANG[appLang()] || 'pt_BR' });
    await instance.init();
    dd = instance;
    logger.log(`Data Dragon atualizado para ${dd.version}`);
    setStatus(`Data Dragon ${dd.version}`, 'ok');
    loadRuneIndex(dd.version);
    loadSpellNames(dd.version);
  } catch (err) { logger.log(`refresh do Data Dragon falhou: ${err.message}`); }
}

/** Nomes oficiais dos feitiços no idioma do app (Data Dragon summoner.json). */
async function loadSpellNames(version) {
  try {
    const res = await fetch(`https://ddragon.leagueoflegends.com/cdn/${version}/data/${DD_LANG[appLang()] || 'pt_BR'}/summoner.json`);
    if (!res.ok) return;
    const spells = {};
    for (const sp of Object.values((await res.json()).data || {})) spells[Number(sp.key)] = sp.name;
    i18n.setGameNames({ spells });
  } catch { /* sem nomes: usa os em português */ }
}

async function loadRuneIndex(version) {
  try {
    const res = await fetch(`https://ddragon.leagueoflegends.com/cdn/${version}/data/${DD_LANG[appLang()] || 'pt_BR'}/runesReforged.json`);
    if (res.ok) {
      runeStyles = await res.json();
      runeIndex = indexRunes(runeStyles);
      const runes = {};
      for (const st of runeStyles) { runes[st.id] = st.name; for (const sl of st.slots || []) for (const r of sl.runes || []) runes[r.id] = r.name; }
      i18n.setGameNames({ runes });
    }
  } catch {
    // sem ícones de runa: a UI mostra só os nomes
  }
}

function champById(id) {
  return dd && dd.champions[String(id)] ? dd.champions[String(id)] : null;
}

/** Oponente de rota já revelado no champ select (ou null). */
let lastRegion = null;
let recorder = null;
let meraki = null;
let elo = null;
let matchupPick = null; // { session, id } oponente escolhido à mão no guia (quando a rota inimiga não aparece)
function laneEnemy() {
  const enemies = (lcuState.enemies || []).filter((x) => x.champion);
  if (matchupPick && matchupPick.session === lcuState.sessionId) {
    if (matchupPick.id === 'none') return null;
    const picked = enemies.find((x) => x.champion.id === matchupPick.id);
    if (picked) return picked.champion;
  }
  const role = lastRole || lcuState.myPosition;
  if (MODE_ROLES.includes(role)) return null; // ARAM/Arena não têm oponente de rota
  const e = enemies.find((x) => x.position === role) || enemies.find((x) => !x.position && x.predicted === role && x.confidence >= 50);
  return e ? e.champion : null;
}

/** Build do laboratório (se você escolheu uma) por cima da build do OP.GG. */
function chosenFor(champ, role) { return champ && plan.can('lab') ? chosenBuilds.get(`${champ.id}:${role}`) || null : null; }
function applyChoice(champ, role, build) {
  const c = chosenFor(champ, role);
  return c && build ? applyPatch(build, c.patch, { source: c.source, label: c.label }) : build;
}

function buildFor(champ, role) {
  if (chosenFor(champ, role)) return applyChoice(champ, role, remote.getBuild(champ, role));
  const opp = laneEnemy();
  return withMatchup(remote.getBuild(champ, role), opp && remote.getMatchup(champ, opp, role), opp && opp.name);
}

const ROLE_PT = { top: 'Topo', jungle: 'Selva', middle: 'Meio', bottom: 'Atirador', utility: 'Suporte', aram: 'ARAM', arena: 'Arena' };
const MODE_ROLES = ['aram', 'arena'];
/** Idioma do app -> locale dos dados da Riot (nomes de campeões, itens, runas e habilidades oficiais da região). */
const DD_LANG = { pt: 'pt_BR', en: 'en_US', es: 'es_MX' };
const appLang = () => (settings && settings.get().language) || 'pt';
const MAYHEM_QUEUES = [2400, 3100]; // ARAM: Desordem (com augments)
const pctTxt = (x) => (typeof x === 'number' && x > 0 ? `${Math.round(x * (x <= 1 ? 100 : 1))}%` : null);

/** Até 2 builds para escolher: a mais jogada e, se houver, a do matchup; senão uma rota de itens alternativa. */
function buildVariants(champ, role) {
  const base = remote.getBuild(champ, role);
  if (!base) return [];
  if (chosenFor(champ, role)) {
    const c = chosenFor(champ, role);
    return [{ label: i18n.t('Sua build'), sub: c.label || i18n.t('Montada no laboratório'), build: applyChoice(champ, role, base), changes: [] }];
  }
  const opp = laneEnemy();
  const mu = opp && remote.getMatchup(champ, opp, role);
  const wr = pctTxt(base.winRate);
  if (role === 'arena') return [{ label: i18n.t('Mais jogada'), sub: pctTxt(base.winRate) ? `WR ${pctTxt(base.winRate)}` : 'OP.GG', build: base, changes: [] }];
  const out = [{ label: i18n.t('Mais jogada'), sub: [pctTxt(base.corePick) && i18n.t('{p} dos jogadores', { p: pctTxt(base.corePick) }), wr && `WR ${wr}`].filter(Boolean).join(' · ') || 'OP.GG', build: base, changes: [] }];
  // Contra o oponente de rota (ou a comp inimiga): OP.GG do matchup + regras próprias (feitiço, fragmento, 2ª árvore).
  const enemies = (lcuState.enemies || []).filter((x) => x.champion).map((x) => dd.champions[x.champion.id] || x.champion);
  const oppFull = opp ? dd.champions[opp.id] || opp : null;
  const vsMu = mu ? withMatchup(base, mu, opp.name) : opp ? { ...base, matchup: { vs: opp.name, tip: '', used: [] } } : base;
  const counter = opp && (base.weakCounters || []).find((c) => c.name && dd.championByRaw(null, c.name) && dd.championByRaw(null, c.name).id === opp.id);
  const oppWinRate = counter ? (counter.myWinRate != null ? counter.myWinRate : counter.oppWinRate != null ? 1 - counter.oppWinRate : null) : null;
  const cls = classOf({ ...champ, championId: champ.id }, base, undefined, role);
  const t = (opp || enemies.length >= 3) ? tweakForMatchup({ base, build: vsMu, opp: oppFull, enemies, role, cls, mu, oppWinRate }) : null;
  const changes = t ? describeChanges(base, t.build, t.rules, {
    item: (id) => ((dd.item(id) || {}).name) || String(id),
    rune: (id) => (runeIndex && runeIndex[id] && runeIndex[id].name) || String(id),
  }) : [];
  if (t && changes.length) {
    const label = opp ? i18n.t('Contra {champ}', { champ: opp.name }) : i18n.t('Contra a comp');
    out.push({ label, vsId: opp ? opp.id : null, sub: i18n.t(changes.length === 1 ? '1 ajuste para o matchup' : '{n} ajustes para o matchup', { n: changes.length }), build: t.build, changes });
  } else {
    const later = laterItems(base);
    if (base.core.length >= 2 && later.length >= 2) {
      const alt = { ...base, core: [base.core[0], ...later.slice(0, 2)], later: [base.core.slice(1).map((id) => ({ ids: [id], pick: 1 })), ...base.later] };
      out.push({ label: i18n.t('Itens alternativos'), sub: i18n.t('mesmas runas, outro caminho de itens'), build: alt, changes: [] });
    }
  }
  return out;
}

const TIER_PT_MAIN = { ALL: 'Todos os elos', GOLD: 'Ouro', PLATINUM_PLUS: 'Platina+', EMERALD_PLUS: 'Esmeralda+', DIAMOND_PLUS: 'Diamante+', MASTER_PLUS: 'Mestre+', CHALLENGER: 'Desafiante' };

/** Até 2 páginas de runas (OP.GG, com jogos/pick %/win %); sem elas, a da build. */
const styleName = (id, fallback) => { const st = (runeStyles || []).find((x) => x.id === id); return (st && st.name) || fallback; };
function runePagesFor(champ, role, build) {
  const pages = remote.getRunePages(champ, role) || (build && build.runes ? [{ ...build.runes, tier: null }] : []);
  return pages.map((r, i) => ({
    label: i18n.t(i === 0 ? 'Página 1' : 'Página 2'),
    runes: r,
    stats: { pickRate: r.pickRate || 0, winRate: r.winRate || 0, games: r.games || 0, tier: r.tier ? TIER_PT_MAIN[r.tier] || r.tier : null },
    view: {
      // nome da árvore no idioma do app (o OP.GG manda em inglês)
      primaryStyleName: styleName(r.primaryStyleId, r.primaryStyleName), subStyleName: styleName(r.subStyleId, r.subStyleName),
      perks: r.perks.map((id) => ({ id, name: (runeIndex && runeIndex[id] && runeIndex[id].name) || String(id), icon: (runeIndex && runeIndex[id] && runeIndex[id].icon) || null })),
    },
    runeTree: runeStyles ? runeTree(runeStyles, r) : null,
  }));
}

/**
 * Importa runas/feitiços/itens do OP.GG para o cliente. `what`: runes | spells | items | both.
 * `forRole`: rota explícita (página do campeão na tier list); sem ela, a rota do champ select.
 */
async function importBuild(championId, what, variant = 0, runePage = 0, forRole = null) {
  const champ = champById(championId);
  const role = forRole || lastRole || lcuState.myPosition;
  const variants = champ ? (forRole ? [{ build: applyChoice(champ, role, remote.getBuild(champ, role)) }] : buildVariants(champ, role)) : [];
  const build = (variants[variant] || variants[0] || {}).build;
  const creds = lcuEngine.getCreds();
  if (!build) return { ok: false, error: i18n.t('Ainda não há dados do OP.GG para este campeão.') };
  if (!creds) return { ok: false, error: i18n.t('Cliente do LoL não conectado.') };
  const done = [];
  try {
    if (role === 'arena' && what !== 'items') what = 'items'; // Arena: sem runas e feitiços para importar
    if (what !== 'spells' && what !== 'items') {
      const pages = remote.getRunePages(champ, role);
      const v = variants[variant] || {};
      const matchupRunes = (v.changes || []).some((c) => c.kind === 'runes' || c.kind === 'shards');
      const runes = matchupRunes || build.chosen ? build.runes : (pages && pages[runePage]) || build.runes;
      if (!runes) throw new Error('sem runas nos dados do OP.GG');
      await importRunes(creds, runes, champ.name);
      done.push(i18n.t('runas'));
    }
    if (what !== 'runes' && what !== 'items') {
      await importSpells(creds, build.spells, { flashOnF: settings.get().flashKey !== 'D' });
      done.push(i18n.t('feitiços'));
    }
    if (what === 'items' || what === 'both') {
      const enemyChamps = (lcuState.enemies || []).filter((x) => x.champion).map((x) => dd.champions[x.champion.id] || x.champion);
      await importItemSet(creds, { ...build, situational: situationalItems({ champ, build, enemies: enemyChamps, dd, role }).map((x) => x.id) }, champ);
      done.push(i18n.t('itens da loja'));
    }
    return { ok: true, done };
  } catch (err) {
    return { ok: false, error: err.message, done };
  }
}

/* Importação automática: ao travar o campeão, importa tudo assim que a build do OP.GG chegar. */
let autoImported = '';
function maybeAutoImport(state) {
  if (!settings.get().autoImport || state.phase !== 'champselect' || !state.me || !state.me.locked || !state.me.champion) return;
  const champ = state.me.champion;
  const key = `${state.sessionId || ''}:${champ.id}`;
  if (autoImported === key) return;
  const role = state.myPosition || lastRole; // já vem com a rota escolhida à mão
  const run = async () => {
    if (autoImported === key || !buildFor(champ, role)) return;
    autoImported = key;
    // com ajustes para o matchup já disponíveis, importa a versão "Contra X"
    const vi = chosenFor(champ, role) ? 0 : buildVariants(champ, role).findIndex((v) => v.changes && v.changes.length);
    const res = await importBuild(champ.id, 'both', vi > 0 ? vi : 0);
    logger.log(`importação automática de ${champ.id}: ${res.ok ? res.done.join(', ') : res.error}`);
    send('auto-import', { championId: String(champ.id), name: champ.name, ...res });
  };
  if (buildFor(champ, role)) run();
  else remote.ensureBuild(champ, role, run, 30);
}

async function guideFor(championId) {
  const champ = champById(championId);
  if (!champ) return null;
  const role = lastRole || (lcuState.myPosition || '');
  const build = buildFor(champ, role);
  if (!build) {
    const error = remote.buildError(champ, role);
    return error ? { error: `Sem dados do OP.GG: ${error}`, champion: { id: champ.id, name: champ.name } } : null;
  }
  const skills = await dd.championSkills(champ.id).catch(() => null);
  const enemyChamps = (lcuState.enemies || []).filter((x) => x.champion).map((x) => dd.champions[x.champion.id] || x.champion);
  const variants = buildVariants(champ, role).map((v) => ({
    label: v.label, sub: v.sub, vsId: v.vsId || null,
    guide: { ...buildGuide({ champ, role, build: v.build, dd, runeIndex, runeStyles, skills }), situational: situationalItems({ champ, build: v.build, enemies: enemyChamps, dd, role }),
      changes: v.changes || [], runesForMatchup: (v.changes || []).some((c) => c.kind === 'runes' || c.kind === 'shards') },
  }));
  const fromRole = remote.getBuild(champ, role) && remote.getBuild(champ, role).fromRole;
  const b0 = remote.getBuild(champ, role);
  const R = (r) => i18n.t(ROLE_PT[r] || r);
  const roleNote = b0 && b0.modeFallback ? i18n.t('O OP.GG não tem dados de {mode} para {champ}: usando a build ranqueada de {role}.', { mode: R(b0.modeFallback), champ: champ.name, role: R(fromRole) })
    : MODE_ROLES.includes(role) ? (role === 'arena' ? i18n.t('Build de {mode} (OP.GG): itens do modo; runas e feitiços não se aplicam.', { mode: R(role) }) : i18n.t('Build de {mode} (OP.GG).', { mode: R(role) }))
      : fromRole ? (role ? i18n.t('Sem dados nesta rota: usando a build de {role}.', { role: R(fromRole) }) : i18n.t('Sem rota definida (modo treino/personalizada): usando a build de {role}.', { role: R(fromRole) })) : null;
  const opp = laneEnemy();
  const opponents = (lcuState.enemies || []).filter((x) => x.champion).map((x) => ({ id: x.champion.id, name: x.champion.name }));
  const mode = matchupPick && matchupPick.session === lcuState.sessionId ? matchupPick.id : 'auto';
  const pending = opp && !remote.getMatchup(champ, opp, role) ? i18n.t('Buscando o matchup contra {champ}…', { champ: opp.name }) : null;
  const oppKit = opp ? abilityCard(dd.champions[opp.id] || opp, 1) : null;
  const runePages = build.chosen && chosenFor(champ, role).patch.runes ? [] : runePagesFor(champ, role, build);
  const augments = null; // win rate de augments removido (regras de desenvolvedor da Riot)
  return { ...variants[0].guide, variants, runePages, roleNote, role, roleOverride: roleOverride ? roleOverride.role : null, chosen: build.chosen || null, opponents, augments, matchupMode: mode, opponent: opp ? opp.name : null, opponentId: opp ? opp.id : null, pending, oppKit };
}

let skinCatalog = async () => null;

/* ---------- notas de atualização (site oficial) ---------- */
let patchNotes = null;
let itemByName = null;
/** Nome do campeão/item nas notas (pt-BR) -> id e ícone atuais do Data Dragon. */
function resolveEntity(name, kind) {
  if (!dd || !name) return null;
  if (kind === 'champion') {
    const c = dd.championByRaw(null, name);
    return c ? { kind: 'champion', id: c.id, icon: `https://ddragon.leagueoflegends.com/cdn/${dd.version}/img/champion/${c.id}.png` } : null;
  }
  if (!itemByName) {
    itemByName = new Map();
    for (const [id, it] of Object.entries(dd.items)) {
      const key = String(it.name || '').toLowerCase();
      if (key && (!itemByName.has(key) || (it.maps && it.maps['11']))) itemByName.set(key, id);
    }
  }
  const id = itemByName.get(String(name).toLowerCase());
  return id ? { kind: 'item', id: Number(id), icon: `https://ddragon.leagueoflegends.com/cdn/${dd.version}/img/item/${id}.png` } : null;
}

/** Seus campeões: maestria relevante (nível 5+ ou top 30), mais jogados no OP.GG e no histórico do cliente. */
function myChampionIds() {
  const ids = new Set(((lcuState.home || {}).top || []).map((c) => c.id));
  const profile = lcuEngine && lcuEngine.getProfile();
  if (profile && dd) {
    const rows = [...profile.mastery].sort((a, b) => b[1].points - a[1].points);
    rows.forEach(([key, m], i) => { if (i < 30 || m.level >= 5) { const c = dd.championByKey(key); if (c) ids.add(c.id); } });
    for (const g of (profile.games || []).slice(0, 50)) { const c = dd.championByKey(g.championId); if (c) ids.add(c.id); }
  }
  const mRiot = settings.get().myRiotId;
  const recent = mRiot && remote.getMatches(mRiot, currentRegion());
  for (const g of (recent && recent.list) || []) {
    const c = g.me && dd && dd.championByRaw(null, g.me.champion);
    if (c) ids.add(c.id);
  }
  return [...ids];
}

const patchCache = new Map(); // `${versão}:${id}` -> mudanças
const shortVer = (v) => String(v || '').split('.').slice(0, 2).join('.');

/**
 * Seus campeões que mudaram no patch atual. Fonte principal: notas oficiais da Riot (todas as mudanças,
 * inclusive de dano); sem elas, compara os números do Data Dragon com o patch anterior.
 */
async function patchForMine() {
  if (!dd) return { champs: [] };
  const mine = myChampionIds();
  const mineSet = new Set(mine);
  // 1) notas oficiais
  try {
    const versions = await patchNotes.list();
    const minor = shortVer(dd.version).split('.')[1];
    const v = versions.find((x) => x.split('.')[1] === minor) || versions[0];
    const note = v && await patchNotes.note(v);
    if (note) {
      const ents = note.sections.filter((x) => x.kind === 'champions').flatMap((x) => x.entities).filter((e) => e.id && mineSet.has(e.id));
      const champs = ents.map((e) => ({
        id: e.id, name: e.name, verdict: e.verdict, touched: true,
        changes: e.groups.flatMap((g) => g.changes.map((c) => ({
          what: [g.title, c.label].filter(Boolean).join(' · '),
          from: c.from != null ? c.from : null, to: c.to != null ? c.to : null, text: c.text || null,
          buff: c.dir === 'buff' ? true : c.dir === 'nerf' ? false : null,
        }))),
      }));
      const order = { buff: 0, nerf: 1, ajuste: 2 };
      champs.sort((a, b) => order[a.verdict] - order[b.verdict] || a.name.localeCompare(b.name));
      const changedIds = new Set(champs.map((c) => c.id));
      const quiet = mine.filter((id) => !changedIds.has(id)).slice(0, 12).map((id) => ({ id, name: (dd.champions[id] || {}).name || id, changes: [] }));
      return { patch: note.version, source: 'notes', champs: [...champs, ...quiet], mineCount: mine.length };
    }
  } catch (err) {
    logger.log(`patch dos seus campeões: notas indisponíveis (${err.message})`);
  }
  // 2) reserva: números do Data Dragon
  if (!dd.prevVersion) return { patch: dd.version, champs: [], error: i18n.t('sem o patch anterior para comparar') };
  const champs = [];
  for (const id of mine.slice(0, 30)) {
    const key = `${dd.version}:${id}`;
    if (!patchCache.has(key)) {
      try {
        const [prev, cur] = await Promise.all([dd.championData(id, dd.prevVersion), dd.championData(id)]);
        patchCache.set(key, diffChampion(prev, cur));
      } catch { patchCache.set(key, null); }
    }
    const changes = patchCache.get(key);
    if (!changes) continue;
    const mk = meraki && meraki.cached(id);
    const touched = mk && mk.patchLastChanged && shortVer(mk.patchLastChanged) === shortVer(dd.version);
    champs.push({ id, name: (dd.champions[id] || {}).name || id, changes, verdict: verdict(changes), touched: Boolean(touched) });
  }
  return { patch: dd.version, prev: dd.prevVersion, source: 'ddragon', champs, mineCount: mine.length };
}

const PARTNER = { top: 'jungle', jungle: 'middle', middle: 'jungle', bottom: 'utility', utility: 'bottom' };

/** Rotas em que o campeão aparece na tier list (mais jogada primeiro). */
function rolesOf(champ) {
  const tl = remote.getTierList();
  if (!tl || !dd) return [];
  const out = [];
  for (const [role, rows] of Object.entries(tl.data)) {
    const r = rows.find((x) => { const c = dd.championByRaw(null, x.champion); return c && c.id === champ.id; });
    if (r) out.push({ role, roleRate: r.roleRate || 0, tier: r.tier, pickRate: r.pickRate || 0, banRate: r.banRate || 0, rank: r.rank || null, rankPrev: r.rankPrev || null });
  }
  return out.sort((a, b) => b.roleRate - a.roleRate);
}

/** Buff/nerf de cada campeão no patch atual (notas oficiais): { patch, map: { id: 'buff'|'nerf'|'ajuste' } }. */
let patchVerdictCache = null; // { ver, value, loading }
function patchVerdicts(notify) {
  if (!dd) return null;
  if (patchVerdictCache && patchVerdictCache.ver === dd.version) return patchVerdictCache.value;
  patchVerdictCache = { ver: dd.version, value: null };
  (async () => {
    const versions = await patchNotes.list();
    const minor = shortVer(dd.version).split('.')[1];
    const v = versions.find((x) => x.split('.')[1] === minor) || versions[0];
    const note = v && await patchNotes.note(v);
    if (!note) return null;
    const map = {};
    for (const e of note.sections.filter((x) => x.kind === 'champions').flatMap((x) => x.entities)) if (e.id) map[e.id] = e.verdict;
    return { patch: note.version, map };
  })().catch(() => null).then((value) => {
    if (patchVerdictCache && patchVerdictCache.ver === dd.version) patchVerdictCache.value = value;
    if (value) notify();
  });
  return null;
}

/** Mudanças do campeão no patch atual (notas oficiais), em cache por sessão. undefined = ainda buscando. */
const champPatchCache = new Map();
async function champPatch(id) {
  const versions = await patchNotes.list();
  const minor = shortVer(dd.version).split('.')[1];
  const v = versions.find((x) => x.split('.')[1] === minor) || versions[0];
  const note = v && await patchNotes.note(v);
  if (!note) return null;
  const e = note.sections.filter((x) => x.kind === 'champions').flatMap((x) => x.entities).find((x) => x.id === id);
  if (!e) return { patch: note.version, verdict: null, changes: [] };
  const changes = e.groups.flatMap((g) => g.changes.map((c) => ({
    what: [g.title, c.label].filter(Boolean).join(' · '),
    from: c.from != null ? c.from : null, to: c.to != null ? c.to : null, text: c.text || null,
    buff: c.dir === 'buff' ? true : c.dir === 'nerf' ? false : null,
  })));
  return { patch: note.version, verdict: e.verdict, changes: changes.slice(0, 4), more: Math.max(0, changes.length - 4) };
}
function champPatchFor(id, notify) {
  if (champPatchCache.has(id)) return champPatchCache.get(id);
  champPatchCache.set(id, undefined);
  champPatch(id).catch(() => null).then((r) => { champPatchCache.set(id, r || null); notify(); });
  return undefined;
}

/**
 * Laboratório de builds (v0.43): várias builds com win rate, por "mais jogada" ou "maior win rate",
 * na visão geral (soma dos confrontos mais comuns) ou contra um campeão específico.
 */
const LAB_RAWPOS = { top: ['TOP'], jungle: ['JUNGLE'], middle: ['MID', 'MIDDLE'], bottom: ['ADC', 'BOTTOM'], utility: ['SUPPORT', 'UTILITY'] };
const LAB_SAMPLE = 6; // confrontos mais comuns somados na visão geral
let ugg = null;
let lola = null;
/**
 * U.GG e Lolalytics ficam atrás do Cloudflare: o fetch do Node falha em algumas redes ("fetch failed").
 * A rede do Chromium (net.fetch) usa o proxy do sistema e se apresenta como navegador; o Node fica de reserva.
 */
const browserFetch = (url, opts = {}) => netFetch(url, { headers: opts.headers || {} });
function labFor({ id, role: wanted, vs, mode = 'play', source = 'opgg' } = {}) {
  const champ = champById(id);
  if (!champ || !dd) return null;
  const roles = rolesOf(champ);
  const role = ROLE_PT[wanted] ? wanted : lastRole && ROLE_PT[lastRole] ? lastRole : (roles[0] && roles[0].role) || 'middle';
  const notify = () => send('lab-updated', { id: champ.id, role });
  const named = (ids) => ids.map((x) => ({ id: x, name: ((dd.item(x) || {}).name) || String(x) }));
  let opts = null;
  let tip = '';
  let vsName = null;
  let sample = 0;
  let pending = false;
  let note = '';
  let slots = [];
  let src = 'opgg';
  if (source === 'ugg' && vs) note = i18n.t('O U.GG não separa a build por confronto: mostrando o OP.GG.');
  if (source === 'lola') {
    if (!lola) lola = createLolalytics({ log: (m) => logger.log(m), fetchImpl: browserFetch, getTier: () => buildTier(), getStyles: () => (runeStyles || []).map((st) => ({ id: st.id, slots: (st.slots || []).map((sl) => sl.runes || []) })) });
    const enemyL = vs ? champById(vs) : null;
    if (enemyL) vsName = enemyL.name;
    lola.ensure(champ.id, role, notify, enemyL ? enemyL.id : null);
    const l = lola.get(champ.id, role, enemyL ? enemyL.id : null);
    src = 'lola';
    if (!l) pending = true;
    else if (l.error || !l.cores || !l.cores.length) {
      // plano B: mostra o OP.GG e avisa
      note = i18n.t('Lolalytics indisponível agora ({err}): mostrando o OP.GG.', { err: l.error || i18n.t('sem dados suficientes') });
      src = 'opgg';
    }
    else {
      opts = l;
      sample = 1;
      const names = ['1º item', '2º item', '3º item', '4º item', '5º item'];
      slots = (l.slots || []).map((list, i) => ({ pos: i + 1, label: i18n.t(names[i]), options: labRank(list, mode === 'wr' ? 'wr' : 'play', 4) }));
    }
  }
  if (source === 'ugg' && !vs) {
    if (!ugg) ugg = createUgg({ log: (m) => logger.log(m), fetchImpl: browserFetch });
    ugg.ensure(champ.key, role, notify);
    const u = ugg.get(champ.key, role);
    src = 'ugg';
    if (!u) pending = true;
    else if (u.error || !u.cores) note = i18n.t('U.GG indisponível agora ({err}).', { err: u.error || i18n.t('sem dados da rota') });
    else {
      opts = u;
      sample = 1;
      const names = ['4º item', '5º item', '6º item'];
      slots = (u.slots || []).map((list, i) => ({ label: i18n.t(names[i]), options: labRank(list, mode === 'wr' ? 'wr' : 'play', 4) }));
    }
  }
  const build = remote.getBuild(champ, role);
  if (!build) { remote.ensureBuild(champ, role, notify, 20); pending = true; }
  const opponents = build && build.rawCounters
    ? ((LAB_RAWPOS[role] || []).map((k) => build.rawCounters[k]).find(Boolean) || [])
      .map((c) => ({ c, ch: dd.championByRaw(null, c.name) })).filter((x) => x.ch).sort((a, b) => b.c.games - a.c.games)
    : [];
  if (src === 'lola' && pending) {
    // aguardando o Lolalytics
  } else if (src === 'ugg' || src === 'lola') {
    // dados já carregados acima
  } else if (vs) {
    const enemy = champById(vs);
    if (enemy) {
      vsName = enemy.name;
      remote.ensureMatchup(champ, enemy, role, notify);
      const m = remote.getMatchup(champ, enemy, role);
      if (m && m.opts) { opts = m.opts; tip = m.tip || ''; sample = 1; } else pending = true;
    }
  } else {
    const top = opponents.slice(0, LAB_SAMPLE);
    const got = [];
    for (const o of top) {
      remote.ensureMatchup(champ, o.ch, role, notify);
      const m = remote.getMatchup(champ, o.ch, role);
      if (m && m.opts) got.push(m.opts);
    }
    sample = got.length;
    if (got.length) opts = mergeOpts(got);
    if (got.length < top.length) pending = true;
  }
  const view = opts ? labView(opts, mode === 'wr' ? 'wr' : 'play') : null;
  // 4º/5º/6º item do OP.GG (só taxa de escolha; o OP.GG não manda win rate desses)
  if (src === 'opgg' && build && Array.isArray(build.later)) {
    const names = ['4º item', '5º item', '6º item'];
    slots = build.later.map((list, i) => ({ pos: i + 4, label: i18n.t(names[i]), options: (list || []).filter((o) => o.ids && o.ids.length).sort((a, b) => b.pick - a.pick).slice(0, 4).map((o) => ({ ids: o.ids, pick: o.pick })) }))
      .filter((sl) => sl.options.length);
  }
  // comparação com a outra fonte (núcleo e runa principal)
  let other = null;
  if (view && view.cores[0]) {
    let ref = null;
    if (src === 'lola' && build) ref = { source: 'OP.GG', core: build.core || [], keystone: build.runes && build.runes.perks ? build.runes.perks[0] : null, boots: (build.boots || [])[0] || null };
    else if (src === 'opgg' && !vs && source !== 'lola') {
      if (!lola) lola = createLolalytics({ log: (m) => logger.log(m), fetchImpl: browserFetch, getTier: () => buildTier(), getStyles: () => (runeStyles || []).map((st) => ({ id: st.id, slots: (st.slots || []).map((sl) => sl.runes || []) })) });
      lola.ensure(champ.id, role, notify);
      const l = lola.get(champ.id, role);
      if (l && l.cores && l.cores[0]) ref = { source: 'Lolalytics', core: l.cores[0].ids, keystone: l.runes[0] ? l.runes[0].perks[0] : null, boots: l.boots[0] ? l.boots[0].ids[0] : null };
    }
    if (ref) {
      const mine = view.cores[0].ids;
      const ks = view.runes[0] ? view.runes[0].perks[0] : null;
      other = { source: ref.source, core: ref.core, same: mine.filter((x) => ref.core.includes(x)).length, of: mine.length,
        keystoneSame: ks && ref.keystone ? ks === ref.keystone : null, keystone: ref.keystone ? { id: ref.keystone, name: (runeIndex[ref.keystone] || {}).name || '', icon: (runeIndex[ref.keystone] || {}).icon || null } : null,
        bootsSame: view.boots[0] && ref.boots ? view.boots[0].ids[0] === ref.boots : null };
    }
  }
  const totalGames = opts ? (opts.games || (opts.cores || []).reduce((n, o) => n + (o.play || 0), 0)) : 0;
  const runeName = (x) => (runeIndex[x] && runeIndex[x].name) || String(x);
  return {
    champion: { id: champ.id, name: champ.name }, role, vs: src === 'ugg' ? null : vs || null, vsName: src === 'ugg' ? null : vsName, tip, mode, pending, source: src, note,
    tier: buildTier(), patch: (opts && opts.patch) || null, chosen: chosenFor(champ, role) ? { source: chosenFor(champ, role).source, label: chosenFor(champ, role).label } : null,
    slots: slots.map((sl) => ({ pos: sl.pos, label: sl.label, options: sl.options.map((o) => ({ items: named(o.ids), play: o.play, wr: o.wr, pick: o.pick })) })),
    other, totalGames,
    sample, sampleOf: vs ? 1 : Math.min(LAB_SAMPLE, opponents.length),
    opponents: opponents.slice(0, 8).map((o) => ({ id: o.ch.id, name: o.ch.name, games: o.c.games })),
    minGames: view ? view.minGames : 0,
    cores: view ? view.cores.map((o) => ({ items: named(o.ids), play: o.play, wr: o.wr })) : [],
    boots: view ? view.boots.map((o) => ({ items: named(o.ids), play: o.play, wr: o.wr })) : [],
    starters: view ? view.starters.map((o) => ({ items: named(o.ids), play: o.play, wr: o.wr })) : [],
    spells: view ? view.spells.map((o) => ({ ids: o.ids, keys: o.ids.map((x) => (SPELL_DATA[x] || {}).key || null), names: o.ids.map((x) => i18n.spellName ? i18n.spellName(x) : String(x)), play: o.play, wr: o.wr })) : [],
    skills: view ? view.skills.map((o) => ({ order: o.order, play: o.play, wr: o.wr })) : [],
    runes: view ? view.runes.map((o) => ({
      primaryStyleId: o.primaryStyleId, subStyleId: o.subStyleId, perks: o.perks, keystone: runeName(o.perks[0]), primaryName: runeName(o.primaryStyleId), subName: runeName(o.subStyleId),
      icons: o.perks.slice(0, 6).map((x) => ({ icon: (runeIndex[x] || {}).icon || null, name: runeName(x) })), subIcon: (runeIndex[o.subStyleId] || {}).icon || null,
      play: o.play, wr: o.wr })) : [],
  };
}

/** Aba Itens (v0.44): todos os itens à venda em Summoner's Rift, no idioma do app. */
const ITEM_CLASS = (it) => {
  const t = it.tags || [];
  if (t.includes('Boots')) return 'boots';
  if (t.includes('Consumable') || t.includes('Trinket') || t.includes('Vision') && it.gold.total <= 100) return 'other';
  if (t.includes('SpellDamage')) return 'ap';
  if (t.includes('Damage') || t.includes('CriticalStrike') || t.includes('AttackSpeed') || t.includes('ArmorPenetration')) return 'ad';
  if (t.includes('GoldPer') || t.includes('ManaRegen') && t.includes('Aura')) return 'support';
  if (t.includes('Health') || t.includes('Armor') || t.includes('SpellBlock')) return 'tank';
  return 'other';
};
/** Detalhes para a dica ao passar o mouse: item (por id) ou runa (pelo caminho do ícone). */
const tipPlain = (x) => String(x || '').replace(/<br\s*\/?>/gi, '\n').replace(/<(li|p)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
function tipFor(kind, key) {
  if (kind === 'item') {
    const it = dd && dd.item(Number(key));
    if (!it) return null;
    const lines = tipPlain(it.description).split('\n').map((l) => l.trim()).filter(Boolean);
    return { kind, name: it.name, gold: (it.gold && it.gold.total) || 0, lines: lines.slice(0, 10) };
  }
  if (kind === 'rune') {
    const want = String(key || '').toLowerCase();
    for (const st of runeStyles || []) {
      for (const slot of st.slots || []) {
        for (const r of slot.runes || []) {
          if (r.icon && want.endsWith(String(r.icon).toLowerCase())) return { kind, name: r.name, lines: [tipPlain(r.shortDesc || r.longDesc)].filter(Boolean) };
        }
      }
    }
  }
  return null;
}

function itemList() {
  if (!dd) return { items: [], version: null };
  const plain = (x) => String(x || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  const users = new Map();
  for (const b of remote.allBuilds()) {
    const c = dd.championByRaw(null, b.champ);
    if (!c) continue;
    for (const iid of new Set(b.ids)) {
      const k = String(iid);
      if (!users.has(k)) users.set(k, new Map());
      users.get(k).set(c.id, c.name);
    }
  }
  const items = [];
  for (const [id, it] of Object.entries(dd.items || {})) {
    if (!it.gold || !it.gold.purchasable || !(it.maps && it.maps['11']) || it.inStore === false || it.requiredChampion || it.requiredAlly) continue;
    if ((it.tags || []).includes('Trinket') && it.gold.total === 0) continue;
    items.push({
      id: Number(id), name: it.name, plaintext: it.plaintext || '', desc: plain(it.description), tags: it.tags || [], cls: ITEM_CLASS(it),
      gold: it.gold.total, base: it.gold.base, sell: it.gold.sell,
      from: (it.from || []).map(Number), into: (it.into || []).map(Number).filter((x) => dd.items[x] && dd.items[x].maps && dd.items[x].maps['11']),
      legendary: it.gold.total >= 2200 && !(it.into && it.into.length),
      users: [...((users.get(id) || new Map()).entries())].map(([cid, name]) => ({ id: cid, name })).slice(0, 24),
    });
  }
  // nomes repetidos (versões de modo/variações): fica a mais cara
  const byName = new Map();
  for (const x of items) { const o = byName.get(x.name); if (!o || x.gold > o.gold) byName.set(x.name, x); }
  return { version: dd.version, items: [...byName.values()].sort((a, b) => b.gold - a.gold) };
}

/** Catálogo de runas para o editor (árvores no idioma do app + fragmentos). */
function runeCatalog() {
  const plain = (x) => String(x || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return {
    styles: (runeStyles || []).map((st) => ({ id: st.id, name: st.name, icon: st.icon,
      slots: (st.slots || []).map((sl) => (sl.runes || []).map((r) => ({ id: r.id, name: r.name, icon: r.icon, desc: plain(r.shortDesc) }))) })),
    shards: SHARDS.map((row) => row.map(([sid, name, file]) => ({ id: sid, name: i18n.t(name), icon: `perk-images/StatMods/${file}.png` }))),
  };
}

/** Página de runas montada/editada pelo usuário -> cliente. */
async function importCustomRunes(championId, page) {
  const champ = champById(championId);
  const creds = lcuEngine.getCreds();
  if (!creds) return { ok: false, error: i18n.t('Cliente do LoL não conectado.') };
  try {
    const p = { primaryStyleId: Number(page.primaryStyleId), subStyleId: Number(page.subStyleId), perks: (page.perks || []).map(Number) };
    await importRunes(creds, p, champ ? champ.name : '');
    return { ok: true, done: [i18n.t('runas')] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** Página do campeão: tudo que o OP.GG tem dele numa rota, sem depender do champ select. */
async function champDetail(id, wanted) {
  const champ = champById(id);
  if (!champ) return null;
  const roles = rolesOf(champ);
  const role = ROLE_PT[wanted] ? wanted : (roles[0] && roles[0].role) || null;
  const partner = role && PARTNER[role];
  const notify = () => send('champ-detail-updated', { id: champ.id });
  remote.ensureBuild(champ, role, notify, 22);
  remote.ensureRunePages(champ, role, notify);
  if (partner) remote.ensureSynergyList(champ, role, partner, notify);
  const build = remote.getBuild(champ, role);
  const skills = await dd.championSkills(champ.id).catch(() => null);
  const named = (name) => { const c = dd.championByRaw(null, name); return c ? { id: c.id, name: c.name } : { id: null, name }; };
  // WR deste campeão contra cada um. O OP.GG manda my_win_rate; cache antigo sem ele:
  // weak_counters.win_rate = WR do counter, strong_counters.win_rate = WR deste campeão.
  const myWr = (c, sign) => {
    if (c.myWinRate != null) return c.myWinRate;
    const raw = c.oppWinRate != null ? c.oppWinRate : 0.5 + (sign * (c.value || 0) * 0.08);
    return sign > 0 ? 1 - raw : raw;
  };
  const counters = (list, sign) => (list || []).map((c) => ({ ...named(c.name), winRate: myWr(c, sign), games: c.games }));
  // + matchups crus da rota (amostra menor) para completar até 7
  const RAWPOS = { top: ['TOP'], jungle: ['JUNGLE'], middle: ['MID', 'MIDDLE'], bottom: ['ADC', 'BOTTOM'], utility: ['SUPPORT', 'UTILITY'] };
  const rawList = build && build.rawCounters ? (RAWPOS[role] || []).map((k) => build.rawCounters[k]).find(Boolean) || [] : [];
  const merged = (base, keep) => {
    const out = [...base];
    for (const c of rawList) {
      if (!keep(c.myWinRate) || out.some((x) => x.name === named(c.name).name)) continue;
      out.push({ ...named(c.name), winRate: c.myWinRate, games: c.games, small: c.games < 100 });
    }
    return out;
  };
  const syn = partner ? remote.getSynergyList(champ, role, partner) : null;
  const tlRow = roles.find((r) => r.role === role);
  return {
    champion: { id: champ.id, name: champ.name, title: champ.title || '' },
    role, roles: roles.map((r) => r.role), partner, tier: tlRow ? tlRow.tier : null,
    pickRate: tlRow ? tlRow.pickRate : null, banRate: tlRow ? tlRow.banRate : null,
    rank: tlRow ? tlRow.rank : null, rankPrev: tlRow ? tlRow.rankPrev : null,
    patch: champPatchFor(champ.id, notify),
    winRate: build ? build.winRate : null,
    error: build ? null : remote.buildError(champ, role),
    guide: build ? { ...buildGuide({ champ, role, build: applyChoice(champ, role, build), dd, runeIndex, runeStyles, skills }), situational: [] } : null,
    runePages: build && !(chosenFor(champ, role) && chosenFor(champ, role).patch.runes) ? runePagesFor(champ, role, build) : [],
    chosen: chosenFor(champ, role) ? { source: chosenFor(champ, role).source, label: chosenFor(champ, role).label } : null,
    kit: abilityCard(champ, 1),
    // weak = quem counteria este campeão (ele perde); strong = quem ele counteria (ele ganha)
    losesTo: build ? merged(counters(build.weakCounters, 1), (wr) => wr < 0.5).sort((a, b) => a.winRate - b.winRate).slice(0, 7) : [],
    beats: build ? merged(counters(build.strongCounters, -1), (wr) => wr > 0.5).sort((a, b) => b.winRate - a.winRate).slice(0, 7) : [],
    synergies: syn ? syn.slice().sort((a, b) => b.winRate - a.winRate).slice(0, 6).map((s) => ({ ...named(s.name), winRate: s.winRate, games: s.games })) : null,
    synergyError: partner && !syn ? remote.synergyError(champ, role, partner) : null,
  };
}

/** Busca (se preciso) tier list, builds dos inimigos e dos candidatos de pick. */
function prefetchChampSelect(state, done) {
  if (state.phase !== 'champselect' || !dd) return;
  if (state.mode) { // ARAM/Arena: só a build do modo do seu campeão (e do banco, no ARAM)
    const mine = state.me && state.me.champion;
    if (mine) remote.ensureBuild(mine, state.mode, done, 25);
    return;
  }
  const role = roleOverride && roleOverride.role ? roleOverride.role : state.myPosition;
  if (!role) return;
  remote.ensureTiers(role, done);
  const mine = state.me && state.me.champion;
  if (mine) { remote.ensureBuild(mine, role, done, 25); remote.ensureRunePages(mine, role, done); }
  for (const e of state.enemies) {
    if (e.champion) remote.ensureBuild(e.champion, e.position || role, done);
  }
  const picks = (state.advice && state.advice.picks && state.advice.picks.candidates) || [];
  picks.slice(0, 6).forEach((c, i) => remote.ensureBuild({ id: c.id }, role, done, 10 - i));
  const opp = state.enemies.find((e) => e.champion && e.position === role);
  if (opp) for (const c of picks.slice(0, 4)) remote.ensureMatchup({ id: c.id }, opp.champion, role, done);
  for (const a of state.allies) if (a.champion && a.position) remote.ensureSynergy(a.champion, a.position, role, done);
}

/**
 * Faixa de elo das estatísticas de build. "AUTO" segue o seu elo solo:
 * Ferro a Prata usam todos os elos, Mestre+ usa Diamante+ (a amostra de Mestre+ é pequena demais),
 * sem elo (ou cliente fechado) fica em Esmeralda+.
 */
const AUTO_TIER = { IRON: 'ALL', BRONZE: 'ALL', SILVER: 'ALL', GOLD: 'GOLD', PLATINUM: 'PLATINUM_PLUS', EMERALD: 'EMERALD_PLUS', DIAMOND: 'DIAMOND_PLUS', MASTER: 'DIAMOND_PLUS', GRANDMASTER: 'DIAMOND_PLUS', CHALLENGER: 'DIAMOND_PLUS' };
function buildTier() {
  const chosen = (settings && settings.get().buildTier) || 'AUTO';
  if (chosen !== 'AUTO') return chosen;
  const p = lcuEngine && lcuEngine.getProfile();
  const rk = (p && p.summoner && p.summoner.rank) || lastRank;
  return (rk && AUTO_TIER[rk.tier]) || 'EMERALD_PLUS';
}

/** Seu elo solo (lido do cliente; sem ele, Ouro como referência). */
function myTier() {
  const p = lcuEngine && lcuEngine.getProfile();
  return (p && p.summoner && p.summoner.rank && p.summoner.rank.tier) || 'GOLD';
}

function currentRegion() {
  const s = settings.get().region;
  if (s && s !== 'auto') return s;
  const r = (lcuState.opgg && lcuState.opgg.region) || (lcuEngine && lcuEngine.getRegion());
  if (r) lastRegion = r;
  return lastRegion || 'br';
}

/** Jogadores para o lane scouting: oponente de rota e o caçador inimigo (quem tem Golpear). */
// A Live API pode esconder o Riot ID dos inimigos ("#"). Nesse caso pegamos pelo cliente (gameflow -> puuid -> Riot ID).
const validRiotId = (id) => /^[^#]+#[^#]+$/.test(String(id || ''));
const enemyIds = new Map(); // championId do DDragon -> 'Nome#TAG'
let enemyIdsGame = null;
let enemyIdsBusy = false;
async function resolveEnemyIds(state) {
  const creds = lcuEngine && lcuEngine.getCreds();
  if (!creds || enemyIdsBusy || !dd) return;
  const gameKey = state.enemies.map((e) => e.championId).join(',');
  if (enemyIdsGame === gameKey) return;
  enemyIdsBusy = true;
  try {
    const session = await lcuGetJson(creds, '/lol-gameflow/v1/session');
    const gd = (session && session.gameData) || {};
    for (const p of [...(gd.teamOne || []), ...(gd.teamTwo || [])]) {
      const champ = dd.championByKey(p.championId);
      if (!champ || !p.puuid) continue;
      let id = p.gameName && p.tagLine ? `${p.gameName}#${p.tagLine}` : null;
      if (!id) {
        const s = await lcuGetJson(creds, `/lol-summoner/v2/summoners/puuid/${encodeURIComponent(p.puuid)}`).catch(() => null);
        if (s && s.gameName && s.tagLine) id = `${s.gameName}#${s.tagLine}`;
      }
      if (id) enemyIds.set(champ.id, id);
    }
    enemyIdsGame = gameKey;
    logger.log(`scouting: ${enemyIds.size} Riot IDs resolvidos pelo cliente`);
  } catch (err) {
    logger.log(`scouting: não consegui ler a sessão do cliente (${err.message})`);
    enemyIdsGame = gameKey; // não fica tentando a cada tick
  } finally {
    enemyIdsBusy = false;
  }
}
const riotIdOf = (p) => (validRiotId(p.riotId) ? p.riotId : enemyIds.get(p.championId) || null);

function scoutTargets(state) {
  const out = [];
  if (state.laneOpponent) out.push({ who: 'Rota', p: state.laneOpponent });
  const jg = (state.enemies || []).find((e) => (e.spells || []).includes('SummonerSmite') && e !== state.laneOpponent);
  if (jg) out.push({ who: 'Selva', p: jg });
  // Bots não têm perfil no OP.GG: nada a buscar.
  return out.filter((x) => !x.p.isBot).map((x) => ({ ...x, riotId: riotIdOf(x.p) }));
}
/** Erro do OP.GG no scouting em linguagem de gente (o servidor responde em inglês). */
function scoutErrorText(msg) {
  if (!msg) return null;
  if (/summoner not found|not found|404/i.test(msg)) return i18n.t('Perfil não encontrado no OP.GG (conta nova ou nome alterado)');
  if (/resposta vazia/i.test(msg)) return i18n.t('Sem partidas recentes no OP.GG');
  return i18n.t('Não consegui buscar o perfil agora');
}

/** Habilidades do campeão (nome + recarga por nível): Meraki, ou Data Dragon se o Meraki ainda não tiver o campeão. */
const kits = new Map();
function kitOf(champId) {
  if (!champId) return null;
  if (kits.has(champId)) return kits.get(champId);
  kits.set(champId, null);
  (async () => {
    let k = await meraki.champion(champId);
    let source = 'Meraki';
    if (!k || !k.abilities.some((a) => a.cooldowns.length)) {
      const s = dd && (await dd.championSkills(champId).catch(() => null));
      if (s) { k = { abilities: s.spells.map((a) => ({ key: a.key, name: a.name, cooldowns: a.cooldowns })) }; source = 'Data Dragon'; }
    }
    if (k) kits.set(champId, { ...k, source });
    if (liveEngine) liveEngine.tick();
    send('guide-updated', { championId: '*' });
  })();
  return null;
}
const cdText = (cds) => (!cds || !cds.length ? '—' : cds[0] === cds[cds.length - 1] ? `${cds[0]} s` : `${cds[0]}→${cds[cds.length - 1]} s`);
/** Resumo para a UI: recarga de cada habilidade e a da ult no nível atual do oponente. */
function abilityCard(champ, level) {
  const kit = kitOf(champ && champ.id);
  if (!kit) return null;
  const r = ultRank(level || 1);
  return {
    champion: champ.name, id: champ.id, source: kit.source,
    abilities: kit.abilities.map((a) => ({ key: a.key, name: a.name, cd: cdText(a.cooldowns) })),
    ult: r ? { rank: r, cd: kit.abilities[3] && kit.abilities[3].cooldowns[r - 1] } : null,
  };
}

/** Acrescenta ao estado da partida: lane scouting e fases (early/mid/late) do matchup. */
function decorateLive(state) {
  if (state.phase !== 'ingame' || !state.advice) return state;
  const region = currentRegion();
  state.advice.scout = scoutTargets(state).map(({ who, p, riotId }) => {
    const prof = riotId ? remote.getScout(riotId, region) : null;
    const onChamp = prof && prof.champs.find((c) => c.name.toLowerCase() === String(p.champion).toLowerCase());
    const error = !riotId ? (enemyIdsGame ? i18n.t('Nome oculto pela Riot nesta partida') : i18n.t('Buscando o nome no cliente…')) : !prof ? scoutErrorText(remote.scoutError(riotId, region)) : null;
    return { who, champion: p.champion, championId: p.championId, riotId: riotId || 'nome oculto', profile: prof, onChamp: onChamp || null, error };
  });
  const meC = dd && dd.champions[state.me.championId];
  const opC = dd && state.laneOpponent && dd.champions[state.laneOpponent.championId];
  state.advice.phases = meC && opC ? phaseCompare(meC, opC) : null;
  state.advice.oppKit = opC ? abilityCard(opC, state.laneOpponent.level) : null;
  state.advice.goals = liveGoals(state, myTier(), state.myRole);
  state.spellNames = i18n.spellNamesByKey();
  if (state.gameTime + 30 < spellMarks.at) spellMarks.map = {}; // nova partida
  spellMarks.at = state.gameTime;
  try {
    state.advice.coach = COACH_ON && plan.can('laneCoach') ? laneCoach(state, { dd, marks: spellMarks.map, tier: myTier(), role: state.myRole }) : null;
  } catch (err) {
    logger.log(`coach falhou: ${err.message}`);
  }
  return state;
}

let lastModeLog = '';
function prefetchInGame(state, me, opp) {
  // diagnóstico: modo e mapa que a Live API informou, e o que o app entendeu (uma linha por partida/mudança)
  const modeSig = `modo=${state.gameMode || '?'} mapa=${state.mapNumber || '?'} detectado=${state.modeKind || 'rift'} rota=${state.myRole || '-'}`;
  if (modeSig !== lastModeLog) { lastModeLog = modeSig; logger.log(`partida: ${modeSig}`); }
  const region = currentRegion();
  const targets = scoutTargets(state);
  if (targets.some((t) => !t.riotId)) resolveEnemyIds(state).then(() => liveEngine.tick());
  for (const t of targets) if (t.riotId) remote.ensureScout(t.riotId, region, () => liveEngine.tick());
  // a Live API muitas vezes não informa a rota: sem rota, o OP.GG escolhe a mais comum do campeão
  remote.ensureBuild(me, state.myRole, () => liveEngine.tick());
  if (opp) remote.ensureMatchup(me, opp, state.myRole, () => liveEngine.tick());
}

/** Champ select: rotas previstas do time inimigo; tela inicial: champion fit. */
/* ---------- Pro: licença ---------- */
let licenseClient = null;
function planInfo() {
  const st = proStore ? proStore.get() : {};
  return { ...plan.current(), key: st.key || '', expiresAt: st.expiresAt || null, account: st.account || null, asked: Boolean(st.asked), plans: PRO_PLANS, proFeatures: Object.entries(require('./plan').FEATURES).filter(([, v]) => v === 'pro').map(([k]) => k) };
}
/** Busca/renova a licença desta instalação (ou ativa uma chave). Sem internet, mantém a que já tem. */
async function refreshLicense(key = null) {
  if (!proStore || !licenseClient) return null;
  const before = JSON.stringify(plan.current());
  const res = await licenseClient.license(proStore.get().install, key || proStore.get().key || null);
  if (!res || res.offline) return res;
  const patch = {};
  if (typeof res.paywall === 'boolean') patch.paywall = res.paywall;
  if ('account' in res) patch.account = res.account || null;
  if (res.token) Object.assign(patch, { token: res.token, key: res.key || proStore.get().key, expiresAt: res.expires_at || null, kind: res.kind || null });
  else if (!key && !res.error) Object.assign(patch, { token: '' }); // vencida, cancelada ou sem licença
  const accChanged = 'account' in patch && patch.account !== (proStore.get().account || null);
  proStore.set(patch);
  if (accChanged) send('plan-updated', planInfo());
  if (JSON.stringify(plan.current()) !== before) {
    lastStateSig = '';
    send('plan-updated', planInfo());
    send('guide-updated', { championId: '*' });
    if (lcuEngine && lcuEngine.tick) lcuEngine.tick();
  }
  return res;
}
/** Depois de abrir o pagamento: confere a cada 5 s (até 20 min) se a licença chegou. */
let payWatch = null;
function watchPayment() {
  if (payWatch) clearInterval(payWatch);
  const had = proStore.get().expiresAt;
  const hadToken = Boolean(proStore.get().token);
  let n = 0;
  payWatch = setInterval(async () => {
    n += 1;
    const res = await refreshLicense();
    const got = res && res.token && (!hadToken || (res.expires_at || null) !== had);
    if (got) send('plan-updated', { ...planInfo(), justPaid: true });
    if (got || n >= 240) { clearInterval(payWatch); payWatch = null; }
  }, 5000);
}

function decorateLcu(state) {
  // plano grátis: sugestões de pick e ban são do Pro
  if (state.advice && !plan.can('picks')) { state.advice.picks = { candidates: [], notes: [], locked: true }; state.advice.bans = []; state.proLocked = true; }
  const tl = remote.getTierList();
  if (state.phase === 'champselect') {
    state.damageComp = damageComp(state);
    remote.ensureTierList(() => lcuEngine.tick());
    if (tl) state.enemies = predictRoles(state.enemies || [], roleIndex(tl.data, dd));
    // Pick às cegas: ninguém revelado na sua rota ainda -> destaca quem aguenta qualquer matchup.
    const role = state.myPosition;
    const picks = state.advice && state.advice.picks;
    const oppShown = (state.enemies || []).some((e) => e.champion && (e.position === role || (!e.position && e.predicted === role && e.confidence >= 50)));
    if (role && picks && picks.candidates && picks.candidates.length && !oppShown) {
      picks.candidates = applyBlind(picks.candidates, (c) => remote.getBuild({ id: c.id }, role));
      picks.blind = true;
      picks.notes = [i18n.t('Oponente de rota ainda não escolheu: picks seguros às cegas sobem na lista.'), ...(picks.notes || [])];
    }
  }
  if (state.home && !state.home.loading) {
    if (!tl) remote.ensureTierList(() => lcuEngine.tick());
    const profile = lcuEngine && lcuEngine.getProfile();
    const mRiot = settings.get().myRiotId;
    const recent = mRiot && remote.getMatches(mRiot, currentRegion());
    // rota principal: a que você escolheu (tour ou Configurações), senão a que mais aparece no seu histórico
    const mainRole = settings.get().mainRole || mainRoleOf({ matches: recent && recent.list, roles: state.home.roles });
    state.home.fit = profile && tl ? championFit({ mastery: profile.mastery, dd, tierList: tl.data, mainRole, roleStats: profile.roleStats }) : [];
    const s = profile && profile.summoner;
    if (s && s.gameName && s.tagLine && settings.get().myRiotId !== `${s.gameName}#${s.tagLine}`) settings.update({ myRiotId: `${s.gameName}#${s.tagLine}` });
    if (s && s.rank) elo.record(s.rank);
    const riotId = settings.get().myRiotId;
    if (riotId) remote.ensureMatches(riotId, currentRegion(), () => lcuEngine.tick());
    const m = riotId && remote.getMatches(riotId, currentRegion());
    state.home.elo = { lp: elo.summary(), week: m ? weekStats(m.list) : null };
    state.home.mainRole = mainRole || null;
  }
  return state;
}

/* ---------- IPC ---------- */

function registerIpc() {
  ipcMain.on('renderer-ready', () => {
    send('status', lastStatus);
    send('state', lastState);
  });

  ipcMain.handle('open-multisearch', async (_e, side) => {
    const opgg = lcuState.opgg || {};
    const url = side === 'enemies' ? opgg.enemies : opgg.allies;
    if (typeof url !== 'string' || !url.startsWith(OPGG_PREFIX)) return { ok: false };
    await shell.openExternal(url);
    return { ok: true };
  });

  // um aviso fixo por campeão: pedidos repetidos durante a mesma busca não viram vários avisos
  const guideNotify = new Map();
  ipcMain.handle('guide:get', (_e, championId) => {
    const champ = champById(championId);
    if (champ) {
      const role = lastRole || lcuState.myPosition;
      const id = String(championId);
      if (!guideNotify.has(id)) guideNotify.set(id, () => send('guide-updated', { championId: id }));
      const notify = guideNotify.get(id);
      remote.ensureBuild(champ, role, notify, 20);
      remote.ensureRunePages(champ, role, notify);
      const opp = laneEnemy();
      if (opp) remote.ensureMatchup(champ, opp, role, notify);
    }
    return guideFor(championId);
  });

  // Perfil: maestria, estilo de jogo, coleção e sugestões de skins (cliente do LoL + CommunityDragon).
  ipcMain.handle('profile:get', async (_e, force) => {
    const creds = lcuEngine && lcuEngine.getCreds();
    const profile = lcuEngine && (force ? await lcuEngine.reloadProfile() : lcuEngine.getProfile());
    if (!dd || !profile) return { error: creds ? 'Carregando seu perfil do cliente…' : 'Abra o cliente do LoL para ver o perfil.' };
    const out = { summoner: profile.summoner, version: dd.version };
    try {
      const pace = await profileView.masteryPace(path.join(app.getPath('userData'), 'mastery-history.json'), profile.mastery);
      const inv = creds ? await profileView.loadInventory(creds, profile.summonerId || (profile.summoner && profile.summoner.summonerId)) : { skins: new Set(), champions: new Set(), score: null };
      out.mastery = profileView.buildMastery({ mastery: profile.mastery, dd, score: inv.score, pace });
      out.style = profileView.buildStyle({ games: profile.games || [], dd });
      const catalog = await skinCatalog();
      out.collection = catalog ? profileView.buildCollection({ inv, catalog, dd }) : null;
      const prices = creds ? await profileView.loadPrices(creds).catch(() => new Map()) : new Map();
      const sugArgs = { inv, catalog, dd, mastery: profile.mastery, games: profile.games || [], prices };
      out.suggestions = catalog ? {
        mine: profileView.suggestSkins({ ...sugArgs, mode: 'mine' }),
        recent: profileView.suggestSkins({ ...sugArgs, mode: 'recent' }),
        sale: profileView.suggestSkins({ ...sugArgs, mode: 'sale' }),
        hasCatalog: prices.size > 0,
      } : { mine: [], recent: [], sale: [], hasCatalog: false };
      out.skins = catalog ? profileView.buildSkinList({ inv, catalog, dd, prices }) : [];
      if (!catalog) out.collectionError = i18n.t('não consegui baixar a lista de skins (CommunityDragon)');
    } catch (err) {
      out.error = err.message;
    }
    return out;
  });

  // Notas de atualização oficiais (lista e uma versão).
  ipcMain.handle('patches:list', async (_e, force) => {
    try { return { versions: await patchNotes.list(Boolean(force)) }; } catch (err) { return { versions: [], error: err.message }; }
  });
  ipcMain.handle('patches:open', async (_e, version) => {
    if (!/^\d{2}\.\d{1,2}$/.test(String(version))) return { ok: false };
    await shell.openExternal(require('./patchNotes').noteUrl(String(version), { pt: 'pt-br', en: 'en-us', es: 'es-mx' }[appLang()] || 'pt-br'));
    return { ok: true };
  });
  ipcMain.handle('patches:note', async (_e, version) => {
    try { return { note: await patchNotes.note(String(version)), mine: myChampionIds() }; } catch (err) { return { error: err.message }; }
  });

  // Novidades da versão: aparece uma vez depois de cada atualização.
  ipcMain.handle('whatsnew:get', () => {
    const version = app.getVersion();
    const log = require('../data/changelog.json');
    const seen = settings.get().lastSeenVersion || '';
    const L = appLang();
    const loc = (e) => (e && e[L] ? { version: e.version, title: e[L].title, items: e[L].items } : e); // novidades no idioma do app
    return { version, unseen: seen !== version, current: loc(log.find((e) => e.version === version)) || null, history: log.slice(0, 6).map(loc) };
  });
  ipcMain.handle('plan:get', () => planInfo());
  ipcMain.handle('pro:refresh', async () => { await refreshLicense(); return planInfo(); });
  ipcMain.handle('pro:activate', async (_e, key) => {
    const k = String(key || '').trim().toUpperCase();
    if (!/^LOP-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(k)) return { ok: false, error: i18n.t('Chave inválida. O formato é LOP-XXXXX-XXXXX-XXXXX.') };
    const res = await refreshLicense(k);
    return res && res.token ? { ok: true, plan: planInfo() } : { ok: false, error: (res && (res.reason || res.error)) || i18n.t('não consegui falar com o servidor') };
  });
  ipcMain.handle('pro:checkout', async (_e, planId) => {
    if (!PRO_PLANS.some((p) => p.id === planId)) return { ok: false, error: 'plano inválido' };
    const res = await licenseClient.checkout(proStore.get().install, planId);
    if (!res.url) return { ok: false, error: res.error || i18n.t('não consegui abrir o pagamento') };
    let host = '';
    try { host = new URL(res.url).hostname; } catch { /* inválida */ }
    if (!/(^|\.)mercadopago\.com(\.br)?$/.test(host)) return { ok: false, error: i18n.t('endereço de pagamento inesperado') };
    await shell.openExternal(res.url);
    watchPayment();
    return { ok: true };
  });
  let linkWatch = null;
  ipcMain.handle('account:login', async () => {
    const install = proStore.get().install;
    const res = await licenseClient.linkStart(install);
    if (!res.url || !res.code) return { ok: false, error: res.error || i18n.t('não consegui falar com o servidor') };
    let host = '';
    try { host = new URL(res.url).hostname; } catch { /* inválida */ }
    if (!/(^|\.)vercel\.app$|lol-?overlay/i.test(host)) return { ok: false, error: i18n.t('endereço inesperado') };
    await shell.openExternal(res.url);
    if (linkWatch) clearInterval(linkWatch);
    let n = 0;
    linkWatch = setInterval(async () => {
      n += 1;
      const p = await licenseClient.linkPoll(install, res.code);
      if (p.done || p.expired || n >= 300) {
        clearInterval(linkWatch); linkWatch = null;
        if (p.done) { proStore.set({ account: p.account || '', asked: true }); await refreshLicense(); send('plan-updated', { ...planInfo(), justLogged: true }); }
      }
    }, 3000);
    return { ok: true };
  });
  ipcMain.handle('account:logout', async () => {
    await licenseClient.logout(proStore.get().install);
    proStore.set({ account: null, key: '', token: '', expiresAt: null, kind: null });
    await refreshLicense();
    send('plan-updated', planInfo());
    return planInfo();
  });
  ipcMain.handle('account:asked', () => { proStore.set({ asked: true }); return true; });
  ipcMain.handle('whatsnew:seen', () => { settings.update({ lastSeenVersion: app.getVersion() }); return true; });

  // Mudanças do patch nos seus campeões (maestria + mais jogados no OP.GG).
  ipcMain.handle('patch:mine', () => patchForMine());

  // Página do campeão (aberta pela tier list): build, runas, skills, counters e sinergias numa rota.
  ipcMain.handle('champ:detail', (_e, { id, role } = {}) => champDetail(id, role));
  ipcMain.handle('lab:get', (_e, q = {}) => (plan.can('lab') ? labFor(q) : { locked: true }));
  ipcMain.handle('runes:catalog', () => runeCatalog());
  ipcMain.handle('items:list', () => (plan.can('items') ? itemList() : { locked: true }));
  ipcMain.handle('itemsets:clear', async (_e, { onlyApp } = {}) => {
    const creds = lcuEngine.getCreds();
    if (!creds) return { ok: false, error: i18n.t('Cliente do LoL não conectado.') };
    try { return { ok: true, ...(await clearItemSets(creds, { onlyApp: Boolean(onlyApp) })) }; } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('import:runes', (_e, { championId, page } = {}) => importCustomRunes(championId, page || {}));

  // Tier list ranqueada (OP.GG): todas as rotas, com a fonte e o patch.
  ipcMain.handle('tierlist:get', (_e, opts = {}) => {
    const force = Boolean(opts && opts.force);
    const tier = opts && TIER_PT_MAIN[opts.tier] ? opts.tier : 'EMERALD_PLUS';
    const done = () => send('tierlist-updated', true);
    remote.ensureTierList(done, force && tier === 'EMERALD_PLUS');
    const e = remote.getTierList();
    const withIds = (rows) => rows.map((r) => {
      const c = dd && dd.championByRaw(null, r.champion);
      return { ...r, id: c ? c.id : null, name: c ? c.name : r.champion };
    });
    const base = { at: e ? e.at : null, patch: dd ? dd.version : null, tier, error: e ? null : remote.tierListError(), changes: patchVerdicts(done) };
    if (!e) return { ...base, data: null };
    if (tier === 'EMERALD_PLUS') {
      const data = {};
      for (const [role, rows] of Object.entries(e.data)) data[role] = withIds(rows);
      return { ...base, data };
    }
    // Outro elo: uma rota por vez (cada campeão é uma consulta ao OP.GG).
    const role = opts && e.data[opts.role] ? opts.role : null;
    if (!role) return { ...base, data: {}, needRole: true };
    const champs = withIds(e.data[role]).filter((r) => r.id && (r.roleRate || 0) >= 0.05).map((r) => ({ id: r.id, champion: r.champion, roleRate: r.roleRate }));
    remote.ensureTierListElo(role, tier, champs, done, force);
    const got = remote.getTierListElo(role, tier);
    return {
      ...base, at: got ? got.at : null, data: got ? { [role]: withIds(got.data) } : null,
      loading: remote.tierListEloLoading(role, tier) ? champs.slice(0, 40).length : 0,
    };
  });

  // One-tricks do campeão (OP.GG): ranking + última build de cada um.
  ipcMain.handle('otp:get', (_e, championId) => {
    const champ = champById(championId);
    if (!champ) return { list: [] };
    const region = currentRegion();
    remote.ensureOtp(champ, region, () => send('otp-updated', { championId: champ.id }));
    const spellsData = require('../data/spells.json');
    const list = (remote.getOtp(champ, region) || []).map((p) => ({
      ...p,
      build: p.build && {
        ...p.build,
        keystoneIcon: runeIndex[p.build.keystone] ? runeIndex[p.build.keystone].icon : null,
        keystoneName: runeIndex[p.build.keystone] ? runeIndex[p.build.keystone].name : '',
        secondaryIcon: runeIndex[p.build.secondary] ? runeIndex[p.build.secondary].icon : null,
        spellKeys: (p.build.spells || []).map((id) => (spellsData[id] || {}).key).filter(Boolean),
      },
    }));
    return { list, region, error: list.length ? null : remote.otpError(champ, region) };
  });

  // Importa a build de um one-trick: itens e feitiços dele; runas do meta se a runa principal for a mesma.
  ipcMain.handle('otp:import', async (_e, { championId, index }) => {
    const champ = champById(championId);
    const creds = lcuEngine.getCreds();
    const p = champ && (remote.getOtp(champ, currentRegion()) || [])[Number(index)];
    if (!p || !p.build) return { ok: false, error: 'sem build desse jogador' };
    if (!creds) return { ok: false, error: i18n.t('Cliente do LoL não conectado.') };
    const done = [];
    const notes = [];
    try {
      const isBoots = (id) => isBootsItem(dd, id);
      const big = (id) => (((dd.item(id) || {}).gold || {}).total || 0) >= 900;
      const meta = buildFor(champ, lastRole || lcuState.myPosition) || { starter: [], runes: null };
      const set = { starter: meta.starter || [], boots: p.build.items.filter(isBoots), core: p.build.items.filter((id) => !isBoots(id) && big(id)), later: [], matchup: null };
      await importItemSet(creds, set, { ...champ, name: `${champ.name} (${p.riotId.split('#')[0]})` });
      done.push(i18n.t('itens'));
      if (p.build.spells && p.build.spells.length === 2) {
        await importSpells(creds, p.build.spells, { flashOnF: settings.get().flashKey !== 'D' });
        done.push(i18n.t('feitiços'));
      }
      if (meta.runes && meta.runes.perks[0] === p.build.keystone) {
        await importRunes(creds, meta.runes, champ.name);
        done.push(i18n.t('runas'));
      } else {
        notes.push(i18n.t('runas não importadas: o OP.GG só mostra a runa principal dele, diferente da página do meta'));
      }
      return { ok: true, done, notes };
    } catch (err) {
      return { ok: false, error: err.message, done };
    }
  });

  // Clique num campeão do app -> marca (hover) no cliente. Ban só na sua vez de banir.
  ipcMain.handle('champselect:hover', async (_e, { championId, kind }) => {
    const champ = champById(championId);
    const creds = lcuEngine.getCreds();
    if (!champ || !creds) return { ok: false, error: i18n.t('Cliente do LoL não conectado.') };
    try {
      await hoverChampion(creds, champ.key, kind === 'ban' ? 'ban' : 'pick');
      lcuEngine.tick();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Pós-partida pelo OP.GG: lista de partidas recentes e revisão detalhada de uma partida.
  ipcMain.handle('opgg:matches', (_e, force) => {
    const riotId = settings.get().myRiotId;
    const region = currentRegion();
    if (!riotId) return { riotId: null, list: [], error: i18n.t('Abra o cliente do LoL uma vez (ou informe seu Riot ID em Configurações).') };
    remote.ensureMatches(riotId, region, () => send('matches-updated', true), Boolean(force));
    const m = remote.getMatches(riotId, region);
    const ddId = (name) => { const c = dd && dd.championByRaw(null, name); return c ? c.id : null; };
    const list = m ? m.list.map((g) => ({ ...g, me: g.me && { ...g.me, id: ddId(g.me.champion) } })) : [];
    return { riotId, region, list, at: m ? m.at : null, error: m ? null : remote.matchesError(riotId, region) };
  });
  ipcMain.handle('opgg:review', async (_e, { id, createdAt }) => {
    const riotId = settings.get().myRiotId;
    try {
      const detail = await remote.gameDetail(String(id), String(createdAt), riotId, currentRegion());
      const ddId = (name) => { const c = dd && dd.championByRaw(null, name); return c ? c.id : null; };
      for (const t of detail.teams) for (const p of t.players) p.id = ddId(p.champion);
      const review = reviewMatch(detail, {
        coreOf: (name, role) => { const id = ddId(name); const b = id && remote.getBuild({ id }, role); return b ? b.core : []; },
        itemName: (itemId) => ((dd && dd.item(itemId)) || {}).name || String(itemId),
        tier: myTier(),
        checks: {
          isHealer: (id) => (champFlags.healers || []).includes(id),
          apShare: (id) => (champFlags.apShare || {})[id],
          antiHeal: new Set(Object.values(reactiveItems.antiheal || {}).flat()),
          stat: (itemId) => ((dd && dd.item(itemId)) || {}).stats,
          isBoots: (itemId) => (((dd && dd.item(itemId)) || {}).tags || []).includes('Boots'),
        },
      });
      return { ok: true, detail, review };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('history:list', () => recorder.list().map((r) => ({ id: r.id, at: r.at, champion: r.champion, result: r.result, duration: r.duration, final: r.final, role: r.role, opponent: r.opponent, mode: r.mode, good: r.analysis.good.length, bad: r.analysis.bad.length })));
  ipcMain.handle('history:get', (_e, id) => {
    const rec = recorder.get(String(id));
    if (!rec) return null;
    const f = rec.final || {};
    const grades = require('./grades').gradeMatch({ kills: f.kills || 0, deaths: f.deaths || 0, assists: f.assists || 0, cs: f.cs || 0, vision: f.wards || 0, damage: null },
      { minutes: rec.duration / 60, role: rec.role, tier: (rec.goals && rec.goals.tier) || myTier(), teamKills: rec.teamKills || 0 });
    return { ...rec, grades };
  });

  // Escolha manual do oponente do matchup ('auto' volta à detecção pela rota, 'none' = só a build geral).
  ipcMain.handle('matchup:set', (_e, id) => {
    matchupPick = id && id !== 'auto' ? { session: lcuState.sessionId, id: String(id) } : null;
    return true;
  });

  // Testar conexões: cada fonte de dados, com o motivo real do erro
  ipcMain.handle('net:test', async () => {
    const { netFetch, describe } = require('./netfetch');
    const checks = [
      ['OP.GG', 'https://mcp-api.op.gg/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'lol-overlay', version: app.getVersion() } } }) }],
      ['Lolalytics', 'https://lolalytics.com/lol/ahri/build/', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' } }],
      ['Data Dragon', 'https://ddragon.leagueoflegends.com/api/versions.json', {}],
      ['CommunityDragon', 'https://raw.communitydragon.org/latest/content-metadata.json', {}],
      ['GitHub', 'https://api.github.com/repos/gabtavarez/lol-overlay/releases/latest', { headers: { 'User-Agent': 'lol-overlay' } }],
    ];
    return Promise.all(checks.map(async ([name, url, opts]) => {
      const t0 = Date.now();
      try {
        const r = await Promise.race([netFetch(url, { ...opts, signal: AbortSignal.timeout(15000) }), new Promise((_, rej) => setTimeout(() => rej(new Error(i18n.t('tempo esgotado'))), 16000))]);
        return { name, ok: r.ok, status: r.status, ms: Date.now() - t0, error: r.ok ? null : `HTTP ${r.status}` };
      } catch (err) {
        return { name, ok: false, ms: Date.now() - t0, error: describe(err) };
      }
    }));
  });

  // Rota manual: troca a build do guia, do laboratório, do Importar e do overlay.
  ipcMain.handle('role:set', (_e, role) => {
    if (!plan.can('roleSwitch')) return lastRole;
    roleOverride = ROLE_PT[role] && !MODE_ROLES.includes(role) ? { session: lcuState.sessionId || null, role } : null;
    lastRole = (roleOverride && roleOverride.role) || lcuState.mode || lcuState.myPosition || lastRole;
    lastStateSig = '';
    if (lcuEngine && lcuEngine.tick) lcuEngine.tick();
    publish();
    send('guide-updated', { championId: '*' });
    return lastRole;
  });

  // Build escolhida no laboratório (patch = core, boots, starter, spells, skills, runes, later); null volta ao padrão.
  ipcMain.handle('lab:choose', async (_e, { id, role, patch, source, label, importNow } = {}) => {
    const champ = champById(id);
    if (!champ || !ROLE_PT[role] || !plan.can('lab')) return { ok: false };
    const key = `${champ.id}:${role}`;
    if (!patch) chosenBuilds.delete(key);
    else chosenBuilds.set(key, { patch: cleanPatch(patch), source: source || 'opgg', label: label || '' });
    send('guide-updated', { championId: String(champ.id) });
    send('lab-updated', { id: champ.id, role });
    if (patch && importNow && lcuEngine.getCreds() && lcuState.phase === 'champselect') {
      const res = await importBuild(champ.id, 'both', 0, 0, role);
      return { ok: true, imported: res };
    }
    return { ok: true };
  });

  ipcMain.handle('import:build', (_e, { championId, what, variant, runePage, role }) =>
    importBuild(championId, what, Number(variant) || 0, Number(runePage) || 0, ROLE_PT[role] ? role : null));

  ipcMain.handle('overlay:toggle-move', () => toggleMoveMode());
  ipcMain.handle('win:minimize', () => mainWin && mainWin.minimize());
  ipcMain.handle('win:toggle-max', () => { if (mainWin) (mainWin.isMaximized() ? mainWin.unmaximize() : mainWin.maximize()); });
  ipcMain.handle('win:close', () => mainWin && mainWin.close());
  ipcMain.handle('update:get', () => (updater ? updater.get() : { state: 'idle' }));
  ipcMain.handle('update:check', () => (updater ? updater.check({ manual: true }) : { state: 'error', message: i18n.t('Atualização só funciona no app instalado.') }));
  ipcMain.handle('update:install', async () => (updater ? updater.install() : false));
  ipcMain.handle('overlay:preview', () => { previewOverlay(5000); return true; });

  // O painel só captura o mouse enquanto o cursor está sobre ele; no resto da tela o clique vai para o jogo.
  ipcMain.on('overlay:spell-marks', (_e, map) => {
    if (map && typeof map === 'object') {
      spellMarks.map = Object.fromEntries(Object.entries(map).filter(([k, v]) => typeof k === 'string' && k.length < 80 && Number.isFinite(v)).slice(0, 20));
      if (liveEngine) liveEngine.tick();
    }
  });
  // arrastando um painel: mantém o clique no overlay até soltar, mesmo se o cursor sair do painel
  ipcMain.on('overlay:interactive', (_e, on) => { hit.dragLock = Boolean(on); hitTick(); });
  ipcMain.on('overlay:hit-rects', (_e, rects) => {
    if (!Array.isArray(rects)) return;
    hit.rects = rects.slice(0, 20).filter((r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite));
  });

  ipcMain.handle('diag:get', () => ({
    version: app.getVersion(),
    ddVersion: dd ? dd.version : null,
    hook: { ...hook, lastKeyAgoMs: hook.lastKeyAt ? Date.now() - hook.lastKeyAt : null },
    logFile: logger.file,
    tabDown,
    live: { phase: liveState.phase, reason: liveState.reason || '' },
    client: lcuState.client || lcuState.phase,
    overlay: {
      visible: Boolean(overlayWin && overlayWin.isVisible()),
      mode: settings.get().overlay.mode,
      bounds: overlayWin ? overlayWin.getBounds() : null,
    },
  }));

  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => {
    const before = appLang();
    const next = settings.update(patch);
    if (patch && 'startWithWindows' in patch) applyLoginItem(next.startWithWindows);
    // idioma novo: reinicia para recarregar telas e os dados da Riot no idioma escolhido
    if (next.language !== before) { setTimeout(() => { app.relaunch(); app.exit(0); }, 300); return next; }
    send('settings-changed', next);
    updateOverlayVisibility();
    if (lcuEngine) lcuEngine.tick();
    return next;
  });
  ipcMain.handle('champions:list', () => (dd ? Object.values(dd.champions).map((c) => ({ id: c.id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name, 'pt')) : []));
  ipcMain.handle('tip:get', (_e, kind, key) => { try { return tipFor(String(kind), key); } catch { return null; } });
  ipcMain.handle('game:borderless', async () => {
    try {
      await setBorderless(lcuEngine && lcuEngine.getCreds());
      windowMode = 'borderless';
      fullscreenLogged = false;
      logger.log('modo de tela do jogo trocado para sem bordas');
      publish();
      return { ok: true };
    } catch (err) {
      logger.log(`não consegui trocar o modo de tela: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('open-data-folder', async () => {
    await shell.openPath(app.getPath('userData'));
    return { ok: true };
  });
}

// O app se chamava "LoL Overlay": mantém a mesma pasta de dados (configurações, Pro, histórico) depois da troca de nome.
try {
  const legacy = path.join(app.getPath('appData'), 'LoL Overlay');
  app.setPath('userData', legacy);
} catch { /* fica na pasta padrão */ }

let errorReporter = { report: () => false };
const RELEASES_OWNER = 'gabtavarez';
const RELEASES_REPO = 'nexo-releases';

app.whenReady().then(() => {
  const userData = app.getPath('userData');
  logger = createLogger(path.join(userData, 'overlay.log'));
  logger.log(`Nexo ${app.getVersion()} iniciou (${process.platform})`);
  settings = createSettingsStore(path.join(userData, 'settings.json'));
  proStore = createProStore(path.join(userData, 'pro.json'));
  errorReporter = createErrorReporter({
    fetchImpl: netFetch, server: PRO_SERVER, version: app.getVersion(), platform: `${process.platform} ${require('os').release()}`,
    isEnabled: () => Boolean(settings.get().errorReports) && app.isPackaged, log: (m) => logger.log(m),
  });
  process.on('uncaughtException', (err) => { logger.log(`erro: ${err && err.stack ? err.stack : err}`); errorReporter.report('main', err); });
  process.on('unhandledRejection', (err) => { logger.log(`promessa rejeitada: ${err && err.stack ? err.stack : err}`); errorReporter.report('promise', err instanceof Error ? err : new Error(String(err))); });
  ipcMain.on('error:report', (e, x) => { if (x && typeof x === 'object') errorReporter.report(x.kind === 'overlay' ? 'overlay' : 'renderer', { message: String(x.message || ''), stack: String(x.stack || '') }); });
  licenseClient = createLicenseClient({ fetchImpl: netFetch, log: (m) => logger.log(m) });
  refreshLicense(); // em segundo plano: descobre se a cobrança está ligada e renova a licença
  i18n.setLang(appLang()); // textos gerados no main (coach, compras, notas) no idioma do app
  meta = loadMeta([path.join(__dirname, '..', 'data', 'meta.json'), path.join(userData, 'meta.json')]);

  elo = createEloTracker({ dir: userData });
  meraki = createMeraki({ cacheDir: path.join(userData, 'meraki') });
  skinCatalog = profileView.createSkinCatalog({ fetchImpl: netFetch, version: () => (dd && dd.version) || '', cacheDir: path.join(userData, 'cdragon'), log: (m) => logger.log(m), lang: (DD_LANG[appLang()] || 'pt_BR').toLowerCase() });
  patchNotes = createPatchNotes({ cacheDir: path.join(userData, 'patchnotes'), resolve: (n, k) => resolveEntity(n, k), log: (m) => logger.log(m), locale: { pt: 'pt-br', en: 'en-us', es: 'es-mx' }[appLang()] || 'pt-br' });
  recorder = createRecorder({ dir: userData, dd: () => dd, log: (m) => logger.log(m) });
  remote = createRemoteData({
    cacheDir: path.join(userData, 'remote'),
    isEnabled: () => !USE_MOCK && settings.get().remoteData.enabled,
    onStatus: (text, level) => setStatus(text, level),
    getTier: () => buildTier(),
  });

  if (!DEVTOOLS_ALLOWED) Menu.setApplicationMenu(null); // sem menu padrão do Electron (View > Toggle DevTools etc.)
  createMainWindow();
  createOverlayWindow();
  registerShortcuts();
  registerIpc();
  if (!USE_MOCK) startTabHook();
  else overlayAlways = true;
  // teste visual só na primeira abertura: se você vê este painel, a janela do overlay funciona (depois, pelo botão Testar overlay)
  if (!settings.get().overlayTested) {
    const firstRun = !settings.get().lastSeenVersion && !settings.get().onboarded;
    if (!firstRun) settings.update({ overlayTested: true }); // já usava o app
    else if (!START_HIDDEN) {
      overlayWin.webContents.once('did-finish-load', () => setTimeout(() => { previewOverlay(4000); settings.update({ overlayTested: true }); }, 600));
    }
  }

  liveEngine = createEngine({
    baseUrl: LIVE_URL,
    getDd: () => dd,
    getBuild: (champ, role) => applyChoice(champ, role, remote.getBuild(champ, role)),
    getRoleOverride: () => (roleOverride && plan.can('roleSwitch') ? roleOverride.role : null),
    getMatchup: (me, opp, role) => remote.getMatchup(me, opp, role),
    getRoleHint: () => lastRole,
    onError: (err) => logger.log(`erro nas sugestões: ${err.stack || err.message}`),
    prefetch: prefetchInGame,
    onState: (state) => {
      const was = liveState.phase;
      liveState = decorateLive(state);
      if (state.phase === 'ingame') recorder.sample(state, state.myRole);
      else if (was === 'ingame') {
        const rec = recorder.finish({ tier: myTier() });
        if (rec) send('postgame', rec);
      }
      publish();
    },
  });
  lcuEngine = createLcuEngine({
    credsProvider: async () => (USE_MOCK ? MOCK_LCU_CREDS : discoverCredentials()),
    getDd: () => dd,
    getSettings: () => settings.get(),
    getMeta: () => remote.merge(meta),
    getBuild: (champ, role) => remote.getBuild(champ, role),
    prefetch: (state, done) => prefetchChampSelect(state, done),
    getTierRows: (role) => { const tl = remote.getTierList(); return (tl && role && tl.data[role]) || []; },
    getRoleOverride: () => (roleOverride && plan.can('roleSwitch') ? roleOverride.role : null),
    onState: (state) => {
      lcuState = decorateLcu(state);
      publish();
      maybeAutoImport(state);
    },
  });

  liveEngine.start();
  lcuEngine.start();
  if (settings.get().startWithWindows) applyLoginItem(true);
  // elo automático: quem nunca trocou a faixa (ficou no padrão antigo Esmeralda+) passa a seguir o próprio elo
  if (!settings.get().tierMigrated) settings.update({ tierMigrated: true, ...(settings.get().buildTier === 'EMERALD_PLUS' ? { buildTier: 'AUTO' } : {}) });
  loadDataDragon();

  if (app.isPackaged && !USE_MOCK) {
    try {
      const { autoUpdater } = require('electron-updater');
      // Instaladores públicos em gabtavarez/nexo-releases (o código pode ficar privado). Enquanto esse repositório
      // não tiver versões, continua no lol-overlay.
      netFetch(`https://api.github.com/repos/${RELEASES_OWNER}/${RELEASES_REPO}/releases/latest`, { headers: { 'User-Agent': 'nexo' } })
        .then((r) => {
          if (!r.ok) return;
          autoUpdater.setFeedURL({ provider: 'github', owner: RELEASES_OWNER, repo: RELEASES_REPO });
          logger.log(`atualizações via ${RELEASES_OWNER}/${RELEASES_REPO}`);
        })
        .catch(() => {});
      updater = createUpdater({
        autoUpdater,
        send: (s) => send('update', s),
        log: (m) => logger.log(m),
        isEnabled: () => settings.get().autoUpdate,
        beforeInstall: stopBackground,
      });
      setTimeout(() => updater.check(), 8000);
      // confere a cada 30 min: com o app aberto por horas, a atualização baixada já é a mais recente
      setInterval(() => updater.check(), 30 * 60 * 1000);
      setInterval(() => refreshLicense(), 6 * 3600 * 1000);
      setInterval(() => refreshDataDragon(), 30 * 60 * 1000);
    } catch (err) {
      logger.log(`atualizador indisponível: ${err.message}`);
    }
  }
});

/** Para atalhos, hooks e motores (ao sair e antes de instalar uma atualização). Pode rodar duas vezes. */
function stopBackground() {
  quitting = true;
  globalShortcut.unregisterAll();
  if (remote && remote.flushSync) remote.flushSync();
  try { require('uiohook-napi').uIOhook.stop(); } catch { /* hook não iniciado */ }
  if (keyPoller) { keyPoller.kill(); keyPoller = null; }
  if (liveEngine) liveEngine.stop();
  if (lcuEngine) lcuEngine.stop();
}

app.on('will-quit', stopBackground);

app.on('window-all-closed', () => app.quit());
