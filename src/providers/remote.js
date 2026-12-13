const { t: tr } = require('../i18n');
const fs = require('fs');
const path = require('path');
const { norm } = require('../util');
const { createMcpClient } = require('./opggMcp');
const { netFetch } = require('../netfetch');
const { withoutStarter } = require('../buildPath');

const RUNE_TIERS = ['EMERALD_PLUS', 'ALL', 'MASTER_PLUS', 'DIAMOND_PLUS', 'GOLD', 'PLATINUM_PLUS'];
const TTL_MS = 12 * 3600 * 1000;
const RETRY_MS = 5 * 60 * 1000;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Dados do OP.GG (servidor MCP oficial): tier list por rota, e por campeão+rota
 * runas, feitiços, itens e counters. Cache em disco de 12 h; em falha usa o cache antigo.
 */
const PRUNE_MS = 7 * 24 * 3600 * 1000;
const SAVE_DELAY_MS = 1500;

const RETRY_EMPTY_MS = 1500;

function createRemoteData({ cacheDir, isEnabled, onStatus = () => {}, client = createMcpClient({ fetchImpl: netFetch }), getTier = () => null }) {
  const file = path.join(cacheDir, 'opgg-cache.json');
  const cache = readJson(file) || {};
  for (const k of ['tiers', 'builds', 'matchups', 'synergies', 'tierlist', 'scout', 'matches', 'details', 'otp', 'runes', 'tierlistElo', 'synlist', 'augments']) if (!cache[k]) cache[k] = {};
  const inflight = new Map();
  const waiting = new Map(); // id -> quem quer saber quando a busca em andamento acabar
  const retryAfter = new Map();
  const failures = new Map(); // id -> mensagem do último erro (para a UI não ficar "carregando" pra sempre)

  // Gravação em disco agrupada e assíncrona: várias atualizações seguidas viram uma escrita só,
  // fora da thread principal (antes era writeFileSync do cache inteiro a cada resposta).
  // Entradas com mais de 7 dias são descartadas para o arquivo não crescer sem limite.
  let saveTimer = null;
  let writing = false;
  function prune() {
    const old = Date.now() - PRUNE_MS;
    for (const k of Object.keys(cache)) {
      if (k === 'details' || !cache[k] || typeof cache[k] !== 'object') continue;
      for (const [key, e] of Object.entries(cache[k])) if (e && e.at && e.at < old) delete cache[k][key];
    }
  }
  async function flush() {
    saveTimer = null;
    if (writing) { save(); return; }
    writing = true;
    try {
      prune();
      await fs.promises.mkdir(cacheDir, { recursive: true });
      await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(cache));
      await fs.promises.rename(`${file}.tmp`, file);
    } catch {
      // sem escrita em disco: fica só em memória
    } finally {
      writing = false;
    }
  }
  /** Ao fechar o app: grava o que estiver pendente (síncrono, uma vez). */
  function flushSync() {
    if (!saveTimer) return;
    clearTimeout(saveTimer); saveTimer = null;
    try { prune(); fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(cache)); fs.renameSync(`${file}.tmp`, file); } catch { /* ignora */ }
  }
  function save() {
    if (!saveTimer) { saveTimer = setTimeout(flush, SAVE_DELAY_MS); if (saveTimer.unref) saveTimer.unref(); }
  }

  function refresh(bucket, key, fetcher, onDone, ttl = TTL_MS) {
    if (!isEnabled()) return Promise.resolve();
    const id = `${bucket}:${key}`;
    // busca já em andamento (ex.: pré-carregamento do champ select): entra na fila do aviso. Sem isso, a tela
    // que pediu depois nunca sabia que a build chegou e ficava em "Carregando a build…".
    if (inflight.has(id)) { if (onDone) waiting.get(id).add(onDone); return inflight.get(id); }
    const entry = cache[bucket][key];
    if (entry && Date.now() - entry.at < ttl) return Promise.resolve();
    if ((retryAfter.get(id) || 0) > Date.now()) return Promise.resolve();

    waiting.set(id, new Set(onDone ? [onDone] : []));
    const job = (async () => {
      try {
        const isEmpty = (d) => !d || (typeof d === 'object' && !Object.keys(d).length);
        let data;
        // Uma resposta vazia costuma ser instabilidade momentânea do OP.GG: tenta mais uma vez antes de desistir.
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            data = await fetcher();
            if (!isEmpty(data)) break;
          } catch (e) {
            if (attempt === 1 || /invalid position|champion specified/i.test(e.message)) throw e;
          }
          if (attempt === 0) await new Promise((r) => setTimeout(r, RETRY_EMPTY_MS));
        }
        if (isEmpty(data)) throw Object.assign(new Error('resposta vazia'), { quiet: true });
        cache[bucket][key] = { at: Date.now(), data };
        failures.delete(id);
        save();
        onStatus(tr('OP.GG: dados atualizados'), 'ok');
      } catch (err) {
        retryAfter.set(id, Date.now() + RETRY_MS);
        failures.set(id, err.message);
        // "Invalid position or champion" = o OP.GG não tem dados desse campeão nessa rota: não é erro do app.
        // Vazio de novo = sem dados desse campeão/rota agora; o app já usa o cache ou outra fonte, sem alarme na barra.
        if (!err.quiet && !/invalid position|champion specified/i.test(err.message)) {
          onStatus(`OP.GG: ${err.message}${cache[bucket][key] ? tr(' (usando cache antigo)') : ''}`, 'warn');
        }
      } finally {
        inflight.delete(id);
        const callbacks = waiting.get(id);
        waiting.delete(id);
        for (const cb of callbacks) cb();
      }
    })();
    inflight.set(id, job);
    return job;
  }

  // Campeão sem dados na rota pedida (ex.: off-meta ou recém-lançado): tenta as outras rotas.
  const ROLES = ['middle', 'top', 'jungle', 'bottom', 'utility'];
  const MODES = ['aram', 'arena']; // "rotas" que na verdade são modos de jogo
  // Sem rota (modo treino, ARAM, personalizada): começa pela rota mais provável pelas tags do campeão.
  function guessRoles(champ) {
    const t = (champ && champ.tags) || [];
    const first = t.includes('Marksman') ? 'bottom' : t.includes('Support') ? 'utility'
      : t.includes('Mage') || t.includes('Assassin') ? 'middle' : t.includes('Tank') || t.includes('Fighter') ? 'top' : 'middle';
    return [first, ...ROLES.filter((r) => r !== first)];
  }
  async function analysisWithFallback(champ, role, priority) {
    if (MODES.includes(role)) {
      try {
        if (role === 'arena') throw new Error('o OP.GG não tem builds de Arena'); // só ranqueada/ARAM/URF
        return await client.analysis(champ, role, priority, null);
      } catch (err) {
        // OP.GG sem dados do modo para esse campeão: usa a build ranqueada da rota mais provável
        for (const r of guessRoles(champ)) {
          try { return { ...(await client.analysis(champ, r, priority, tierArg())), fromRole: r, modeFallback: role }; } catch { /* próxima */ }
        }
        throw err;
      }
    }
    if (!role) {
      for (const r of guessRoles(champ)) {
        try {
          return { ...(await client.analysis(champ, r, priority, tierArg())), fromRole: r };
        } catch (err) {
          if (!/invalid|position|champion|vazia/i.test(err.message)) throw err;
        }
      }
      throw new Error(`o OP.GG ainda não tem dados de ${champ.name || champ.id}`);
    }
    try {
      return await client.analysis(champ, role, priority, tierArg());
    } catch (err) {
      if (!/invalid|position|champion|vazia/i.test(err.message)) throw err;
      for (const r of ROLES.filter((x) => x !== role)) {
        try {
          const data = await client.analysis(champ, r, priority, tierArg());
          return { ...data, fromRole: r };
        } catch { /* tenta a próxima */ }
      }
      throw new Error(`o OP.GG ainda não tem dados de ${champ.name || champ.id}`);
    }
  }

  // Elo das builds: o padrão do OP.GG (Esmeralda+) mantém a chave antiga do cache.
  const tierArg = () => { const t = getTier(); return t && t !== 'EMERALD_PLUS' ? t : null; };
  const buildKey = (champ, role) => `${norm(champ.id)}:${role || 'none'}${tierArg() && !MODES.includes(role) ? `:${tierArg()}` : ''}`;

  return {
    flushSync,
    /** Builds em cache (para "quem compra este item"): [{ champ (norm id), role, ids }] */
    allBuilds: () => Object.entries(cache.builds).map(([k, e]) => {
      const [champ, role] = k.split(':');
      const d = e.data || {};
      const later = (d.later || []).flat().map((o) => (o && o.ids) || []).flat();
      return { champ, role, ids: [...(d.core || []), ...(d.boots || []), ...later] };
    }),
    /** Tier list ranqueada de todas as rotas, atualizada a cada 3 h (segue o patch atual do OP.GG). */
    ensureTierList: (onDone, force = false) => refresh('tierlist', 'all', () => client.tierList(), onDone, force ? 60 * 1000 : 3 * 3600 * 1000),
    getTierList: () => cache.tierlist.all || null,
    /** Lane scouting: perfil OP.GG de um Riot ID (cache de 1 h). */
    ensureScout: (riotId, region, onDone) => {
      const [name, tag] = String(riotId || '').split('#');
      if (!name || !tag) return Promise.resolve();
      return refresh('scout', `${region}:${riotId.toLowerCase()}`, () => client.summoner(name, tag, region), onDone, 3600 * 1000);
    },
    /**
     * One-tricks: os 3 melhores do ranking do campeão na região e a build da última partida de cada um com ele
     * (itens finais, runa principal e feitiços). Cache de 12 h.
     */
    ensureOtp: (champ, region, onDone) => refresh('otp', `${region}:${norm(champ.id)}`, async () => {
      const top = (await client.leaderboard(champ, region)).slice(0, 3);
      const out = [];
      for (const p of top) {
        const [name, tag] = p.riotId.split('#');
        let game = null;
        try {
          const games = await client.matches(name, tag, region, 10, 2);
          game = games.find((g) => g.me && g.me.champion.replace(/\W/g, '').toLowerCase() === String(champ.id).toLowerCase() || (g.me && g.me.champion.toLowerCase() === String(champ.name || '').toLowerCase()));
        } catch { /* jogador sem partidas visíveis */ }
        out.push({ ...p, build: game ? { items: game.me.items, keystone: game.me.keystone, secondary: game.me.secondary, spells: game.me.spells, win: game.me.stats.result === 'WIN', kda: `${game.me.stats.kills}/${game.me.stats.deaths}/${game.me.stats.assists}`, at: game.createdAt } : null });
      }
      return out;
    }, onDone, 12 * 3600 * 1000),
    /**
     * Até 2 páginas de runas com %: o OP.GG só devolve a mais jogada por consulta, então pergunta em
     * outros elos e fica com as 2 primeiras diferentes (a do seu elo sempre primeiro). Cache de 12 h.
     */
    ensureRunePages: (champ, role, onDone) => (champ && !MODES.includes(role) ? refresh('runes', buildKey(champ, role), async () => {
      const r = role || (cache.builds[buildKey(champ, role)] && cache.builds[buildKey(champ, role)].data.fromRole) || guessRoles(champ)[0];
      const mine = tierArg() || 'EMERALD_PLUS';
      const tiers = [mine, ...RUNE_TIERS.filter((t) => t !== mine)];
      const pages = [];
      for (const t of tiers) {
        let page = null;
        try { page = await client.runes(champ, r, t === 'EMERALD_PLUS' ? null : t); } catch { /* elo sem dados */ }
        if (!page || pages.some((p) => p.perks.join() === page.perks.join())) continue;
        pages.push({ ...page, tier: t });
        if (pages.length >= 2) break;
      }
      return pages.length ? pages : null;
    }, onDone) : Promise.resolve()),
    /** Sinergias de um campeão com a rota parceira (WR bruto), cache de 12 h. */
    ensureSynergyList: (champ, role, partner, onDone) => (champ && role && partner
      ? refresh('synlist', `${norm(champ.id)}:${role}:${partner}`, () => client.synergyList(champ, role, partner), onDone) : Promise.resolve()),
    getSynergyList: (champ, role, partner) => { const e = champ && cache.synlist[`${norm(champ.id)}:${role}:${partner}`]; return e ? e.data : null; },
    synergyError: (champ, role, partner) => (champ ? failures.get(`synlist:${norm(champ.id)}:${role}:${partner}`) || null : null),
    getRunePages: (champ, role) => { const e = champ && cache.runes[buildKey(champ, role)]; return e ? e.data : null; },
    /**
     * Tier list de uma rota num elo: o OP.GG só publica a lista de Esmeralda+, então consulta a
     * análise de cada campeão da rota naquele elo (até 40, em baixa prioridade). Cache de 12 h.
     */
    ensureTierListElo: (role, tier, champs, onDone, force = false) => refresh('tierlistElo', `${role}:${tier}`, async () => {
      const rows = await Promise.all(champs.slice(0, 40).map(async (c) => {
        try {
          const st = await client.champStats(c, role, tier === 'ALL' ? 'ALL' : tier);
          return st ? { champion: c.champion, ...st, roleRate: c.roleRate || 0 } : null;
        } catch { return null; }
      }));
      const out = rows.filter(Boolean).sort((a, b) => a.tier - b.tier || a.rank - b.rank);
      return out.length ? out : null;
    }, onDone, force ? 60 * 1000 : 12 * 3600 * 1000),
    getTierListElo: (role, tier) => cache.tierlistElo[`${role}:${tier}`] || null,
    tierListEloLoading: (role, tier) => inflight.has(`tierlistElo:${role}:${tier}`),
    getOtp: (champ, region) => { const e = cache.otp[`${region}:${norm(champ.id)}`]; return e ? e.data : null; },
    otpError: (champ, region) => failures.get(`otp:${region}:${norm(champ.id)}`) || null,
    /** Partidas recentes no OP.GG (cache de 3 min). */
    ensureMatches: (riotId, region, onDone, force = false) => {
      const [name, tag] = String(riotId || '').split('#');
      if (!name || !tag) return Promise.resolve();
      return refresh('matches', `${region}:${riotId.toLowerCase()}`, () => client.matches(name, tag, region), onDone, force ? 0 : 3 * 60 * 1000);
    },
    getMatches: (riotId, region) => { const e = cache.matches[`${region}:${String(riotId).toLowerCase()}`]; return e ? { list: e.data, at: e.at } : null; },
    matchesError: (riotId, region) => failures.get(`matches:${region}:${String(riotId).toLowerCase()}`) || null,
    /** Detalhe de uma partida (não muda depois que acaba: cache permanente, até 60 partidas). */
    async gameDetail(id, createdAt, riotId, region) {
      if (cache.details[id]) return cache.details[id].data;
      const data = await client.gameDetail(id, createdAt, riotId, region);
      cache.details[id] = { at: Date.now(), data };
      const keys = Object.keys(cache.details).sort((a, b) => cache.details[a].at - cache.details[b].at);
      while (keys.length > 60) delete cache.details[keys.shift()];
      save();
      return data;
    },
    scoutError: (riotId, region) => failures.get(`scout:${region}:${String(riotId).toLowerCase()}`) || null,
    getScout: (riotId, region) => { const e = cache.scout[`${region}:${String(riotId).toLowerCase()}`]; return e ? e.data : null; },
    tierListError: () => failures.get('tierlist:all') || null,
    ensureTiers: (role, onDone) => (role ? refresh('tiers', role, () => client.laneMeta(role), onDone) : Promise.resolve()),
    ensureBuild: (champ, role, onDone, priority = 0) => {
      if (!champ) return Promise.resolve();
      const key = buildKey(champ, role);
      // cache de antes da v0.25.1 (sem os matchups crus): busca de novo uma vez
      const old = cache.builds[key] && !cache.builds[key].data.rawCounters;
      return refresh('builds', key, () => analysisWithFallback(champ, role, priority), onDone, old ? 0 : TTL_MS);
    },
    /** Erro da última tentativa de buscar a build (null se ok ou ainda não tentou). */
    buildError: (champ, role) => (champ ? failures.get(`builds:${buildKey(champ, role)}`) || null : null),

    ensureAugments: (champ, onDone, lang = 'pt_BR') => (champ && champ.key ? refresh('augments', `${champ.key}:${lang}`, () => client.aramAugments(champ.key, lang), onDone, 12 * 3600 * 1000) : Promise.resolve()),
    getAugments: (champ, lang = 'pt_BR') => { const e = champ && champ.key && cache.augments && cache.augments[`${champ.key}:${lang}`]; return e ? e.data : null; },
    ensureMatchup: (me, enemy, role, onDone) => {
      if (!me || !enemy || MODES.includes(role)) return Promise.resolve();
      const key = `${norm(me.id)}:${norm(enemy.id)}:${role || 'none'}`;
      const old = cache.matchups[key];
      // cache de antes da v0.43 (sem as listas de builds com win rate): busca de novo
      return refresh('matchups', key, () => client.matchup(me, enemy, role), onDone, old && !old.data.opts ? 0 : TTL_MS);
    },
    ensureSynergy: (ally, allyRole, myRole, onDone) =>
      ally && allyRole && myRole ? refresh('synergies', `${norm(ally.id)}:${allyRole}:${myRole}`, () => client.synergies(ally, allyRole, myRole), onDone) : Promise.resolve(),

    getMatchup(me, enemy, role) {
      const e = me && enemy && cache.matchups[`${norm(me.id)}:${norm(enemy.id)}:${role || 'none'}`];
      return e ? e.data : null;
    },

    /** Build em cache (mesmo antiga) de um campeão numa rota, ou null. */
    getBuild(champ, role) {
      const e = champ && cache.builds[buildKey(champ, role)];
      return e ? withoutStarter(e.data) : null;
    },

    /**
     * Mescla o cache sobre `local` (o meta.json do usuário sempre ganha).
     * Counters: do build de cada inimigo, "quem o counteria" (+) e "quem ele counteria" (-).
     */
    merge(local) {
      if (!isEnabled()) return local;
      const out = { patch: local.patch, tiers: {}, counters: {}, synergies: {} };
      for (const [role, e] of Object.entries(cache.tiers)) out.tiers[role] = { ...e.data };
      for (const [key, e] of Object.entries(cache.builds)) {
        const enemy = key.split(':')[0];
        const row = out.counters[enemy] || (out.counters[enemy] = {});
        for (const c of e.data.strongCounters || []) row[norm(c.name)] = c.value;
        for (const c of e.data.weakCounters || []) row[norm(c.name)] = c.value;
      }
      for (const [key, e] of Object.entries(cache.synergies)) {
        const ally = key.split(':')[0];
        out.synergies[ally] = { ...(out.synergies[ally] || {}), ...e.data };
      }
      for (const [role, entries] of Object.entries(local.tiers)) out.tiers[role] = { ...(out.tiers[role] || {}), ...entries };
      for (const [enemy, row] of Object.entries(local.counters)) out.counters[enemy] = { ...(out.counters[enemy] || {}), ...row };
      // % de jogos de cada campeão em cada rota (tier list): separa quem é da rota de quem só aparece nela às vezes
      const tl = cache.tierlist.all && cache.tierlist.all.data;
      if (tl) {
        out.roleRates = {};
        for (const [role, rows] of Object.entries(tl)) {
          const m = out.roleRates[role] = {};
          for (const r of rows || []) m[norm(r.champion)] = r.roleRate || 0;
        }
      }
      return out;
    },
  };
}

module.exports = { createRemoteData };
