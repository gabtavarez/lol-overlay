const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { createUpdater } = require('../src/updater');

function fake() {
  const au = new EventEmitter();
  au.checkForUpdates = async () => { au.emit('checking-for-update'); };
  au.quitAndInstall = () => { au.installed = true; };
  return au;
}

test('updater: fluxo disponível -> baixando -> pronto -> instala', async () => {
  const au = fake();
  const seen = [];
  const u = createUpdater({ autoUpdater: au, send: (s) => seen.push(s.state) });
  au.emit('update-available', { version: '0.8.0' });
  au.emit('download-progress', { percent: 42.4 });
  assert.equal(u.get().percent, 42);
  await u.install();
  assert.ok(!au.installed, 'não instala antes de baixar');
  au.emit('update-downloaded', { version: '0.8.0' });
  await u.install();
  assert.ok(au.installed);
  assert.deepEqual(seen, ['downloading', 'downloading', 'ready']);
});

test('updater: erro vira mensagem amigável e check automático respeita a configuração', async () => {
  const au = fake();
  const u = createUpdater({ autoUpdater: au, send() {}, isEnabled: () => false });
  await u.check();
  assert.equal(u.get().state, 'idle');
  au.emit('error', new Error('x'));
  assert.equal(u.get().state, 'error');
});

test('updater: para os hooks antes de instalar, e instala mesmo se isso falhar', async () => {
  const au = fake();
  const order = [];
  au.quitAndInstall = () => order.push('install');
  const u = createUpdater({ autoUpdater: au, send() {}, beforeInstall: () => { order.push('stop'); throw new Error('hook travado'); } });
  au.emit('update-downloaded', { version: '0.8.0' });
  assert.equal(await u.install(), true);
  assert.deepEqual(order, ['stop', 'install']);
});

test('updater: se saiu versão mais nova depois do download, instala direto a mais nova', async () => {
  const au = fake();
  const u = createUpdater({ autoUpdater: au, send() {} });
  au.emit('update-available', { version: '0.8.0' });
  au.emit('update-downloaded', { version: '0.8.0' });
  au.checkForUpdates = async () => {
    au.emit('update-available', { version: '0.9.0' });
    return { updateInfo: { version: '0.9.0' }, downloadPromise: Promise.resolve().then(() => au.emit('update-downloaded', { version: '0.9.0' })) };
  };
  await u.install();
  assert.ok(au.installed);
  assert.equal(u.get().version, '0.9.0');
});
