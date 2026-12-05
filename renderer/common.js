/* Helpers compartilhados pela janela principal e pelo overlay do TAB. */
const DD = 'https://ddragon.leagueoflegends.com';
const ROLE_LABEL = { top: 'Topo', jungle: 'Selva', middle: 'Meio', bottom: 'Atirador', utility: 'Suporte', aram: 'ARAM', arena: 'Arena' };

// Nomes de jogadores, itens e motivos vêm de fora: sempre textContent, nunca innerHTML.
// replaceChildren/append/prepend com null/undefined/false escreviam "null" na tela: ignora esses valores.
for (const m of ['replaceChildren', 'append', 'prepend']) {
  const orig = Element.prototype[m];
  Element.prototype[m] = function guarded(...nodes) { return orig.apply(this, nodes.filter((n) => n !== null && n !== undefined && n !== false)); };
}

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = typeof t === 'function' ? t(v) : v;
    else if ((k === 'title' || k === 'placeholder') && typeof t === 'function') el.setAttribute(k, t(v));
    else if (k === 'style') el.style.cssText = v; // via CSSOM: permitido pelo CSP
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

// CommunityDragon: ícones oficiais de rota e de elo (mesmos do cliente).
const CD = 'https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default';
const roleIconUrl = (role) => `${CD}/svg/position-${role}.svg`;
const rankIconUrl = (tier) => `${CD}/images/ranked-mini-crests/${String(tier || 'unranked').toLowerCase()}.svg`;
function roleImg(role, cls = 'role-img') { return h('img', { class: cls, src: roleIconUrl(role), alt: '' }); }
function rankImg(tier, cls = 'rank-img') { return h('img', { class: cls, src: rankIconUrl(tier), alt: tier || '' }); }
const TIER_ORDER = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const rankEmblemUrl = (tier) => `${CD}/images/ranked-emblem/emblem-${String(tier || '').toLowerCase()}.png`;
/** Emblema grande de elo. A imagem oficial é 16:9 com muito vazio em volta: o .emb corta o centro. */
function rankEmblem(tier, cls = '') { return h('span', { class: `emb ${cls}`.trim(), 'aria-hidden': 'true' }, h('img', { src: rankEmblemUrl(tier), alt: '' })); }

// Gemas de raridade de skin, as mesmas do cliente. As chaves são os nomes que o app mostra.
const RAR_GEM = { Épica: 'kepic', Lendária: 'klegendary', Suprema: 'kultimate', Mítica: 'kmythic', Transcendente: 'ktranscendent', Exaltada: 'kexalted' };
const RAR_CLS = { Suprema: 'ult', Mítica: 'myth', Exaltada: 'exa', Transcendente: 'tra', Lendária: 'leg', Épica: 'epic', Comum: 'com' };
const rarityGemUrl = (label) => (RAR_GEM[label] ? `${CD}/images/rarity/gem-borders/${RAR_GEM[label]}.svg` : null);
function rarGem(label) { const src = rarityGemUrl(label); return src ? h('img', { class: 'rar-gem', src, alt: '' }) : null; }
function rarTag(label) { return h('span', { class: `rar ${RAR_CLS[label] || ''}` }, rarGem(label), h('span', { text: label })); }

const itemIcon = (version, id) => `${DD}/cdn/${version}/img/item/${id}.png`;
const champIcon = (version, id) => `${DD}/cdn/${version}/img/champion/${id}.png`;
const champSplash = (id) => `${DD}/cdn/img/champion/splash/${id}_0.jpg`;

/** Selo "Bom contra: Dano mágico" + os inimigos que motivaram o item (estilo LoLTheory). */
function goodTag(good, vs, version) {
  if (!good) return null;
  return h('div', { class: `good-tag g-${good.key}` },
    h('span', { class: 'good-dot' }),
    h('span', { class: 'good-lbl', text: 'Bom contra' }),
    h('b', { text: good.label }),
    ...((vs || []).slice(0, 4).map((id) => (version ? h('img', { class: 'good-vs', src: champIcon(version, id), alt: id, title: id }) : null))));
}

// Comportamento de app: sem menu de contexto do navegador nem arrastar imagens.
window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('dragstart', (e) => e.preventDefault());
