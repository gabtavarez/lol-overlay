const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sanitize, DEFAULTS } = require('../src/settings');

test('Discord removido: configurações antigas perdem as chaves e mantêm o resto', () => {
  const out = sanitize({ discordRpc: true, discordClientId: '123456789012345678', mainRole: 'middle' }, DEFAULTS);
  assert.equal('discordRpc' in out, false);
  assert.equal('discordClientId' in out, false);
  assert.equal(out.mainRole, 'middle');
});

test('Discord removido: nenhum resto na tela nem no processo principal', () => {
  const root = path.join(__dirname, '..');
  assert.equal(fs.existsSync(path.join(root, 'src', 'discord.js')), false);
  for (const f of ['renderer/index.html', 'src/main.js', 'src/settings.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), /discord/i, f);
  }
});
