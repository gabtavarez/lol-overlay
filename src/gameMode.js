/**
 * Modo de jogo da partida (Live Client API) -> 'aram' | 'arena' | null (Summoner's Rift, treino…).
 * O nome do modo muda entre variantes (ARAM: Desordem não se chama "ARAM"), então o mapa também conta:
 * 12 = Abismo Uivante (todo ARAM), 30 = Anel dos Desafiantes (Arena).
 */
const ARAM_MAP = 12;
const ARENA_MAP = 30;
const ARAM_NAMES = ['ARAM', 'KIWI']; // KIWI = ARAM: Desordem
const ARENA_NAMES = ['CHERRY'];

function detectMode(data) {
  if (!data) return null;
  const gm = String(data.gameMode || '').toUpperCase();
  const map = Number(data.mapNumber) || 0;
  if (ARAM_NAMES.includes(gm) || map === ARAM_MAP) return 'aram';
  if (ARENA_NAMES.includes(gm) || map === ARENA_MAP) return 'arena';
  return null;
}

module.exports = { detectMode, ARAM_MAP, ARENA_MAP };
