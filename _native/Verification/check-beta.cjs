const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const publicDir = path.join(__dirname, '../ios/App/App/public');
const asset = file => fs.readFileSync(path.join(publicDir, file), 'utf8');

function checkSafety() {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {hidden: true});
    return elements.get(id);
  };
  const now = {value: 1000};
  const ctx = {
    now, currentScreen: 'workoutPlayer', state: {running: false},
    workoutState: {running: true, paused: false, elapsedMs: 250, startedAt: 900, timer: 1},
    generatorState: {remaining: 17, phaseTimer: 2},
    document: {visibilityState: 'visible', getElementById: element, addEventListener() {}},
    Capacitor: {isNativePlatform: () => true},
    workoutNow: () => now.value,
    addEventListener() {}, clearInterval() {}, cancelSpeech() {}, discardAudioNodes() {},
    updateWorkoutPauseUI() {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(asset('js/picksetgo-native-safety.js'), ctx);
  const safety = ctx.pickSetGoNativeSafety;
  assert.equal(safety.check(), true);
  now.value = 6000;
  assert.equal(safety.check(), false);
  assert.equal(ctx.workoutState.elapsedMs, 350, 'elapsed time includes the unobserved gap');
  assert.equal(ctx.generatorState.remaining, 17);
  assert.equal(ctx.generatorState.phaseTimer, null);
  assert.equal(ctx.workoutState.paused, true);
  assert.equal(element('nativeWorkoutStatus').hidden, false);
  assert.equal(safety.check(), false, 'interrupted workout could re-enter a progression callback');
  safety.navigation('workoutPlayer', 'generator');
  assert.equal(element('nativeWorkoutStatus').hidden, true);

  ctx.workoutState.paused = false;
  ctx.document.visibilityState = 'hidden';
  assert.equal(safety.check(), false);
  assert.equal(ctx.workoutState.paused, true);
  safety.navigation('workoutPlayer', 'generator');
  ctx.document.visibilityState = 'visible';
  ctx.workoutState.paused = false;
  assert.equal(safety.check(), true);
  safety.interrupt('audio-interruption');
  assert.equal(safety.blocked(), true);
  assert.equal(ctx.workoutState.paused, true);

  const browser = {Capacitor: {isNativePlatform: () => false}};
  browser.window = browser;
  vm.runInNewContext(asset('js/picksetgo-native-safety.js'), browser);
  assert.equal(browser.pickSetGoNativeSafety, undefined);
}

class Storage {
  constructor(entries = []) { this.entries = new Map(entries); }
  get length() { return this.entries.size; }
  key(index) { return [...this.entries.keys()][index] ?? null; }
  getItem(key) { return this.entries.get(key) ?? null; }
  setItem(key, value) { this.entries.set(key, String(value)); }
  removeItem(key) { this.entries.delete(key); }
}

async function checkArchive() {
  const context = vm.createContext({TextEncoder, crypto: webcrypto});
  context.window = context;
  for (const file of [
    'data/equipment.js', 'data/programmes.js', 'js/coach-model.js', 'js/coach-store.js',
    'js/challenge300.js', 'js/backup-registry.js', 'js/backup.js'
  ]) vm.runInContext(asset(file), context, {filename: file});
  const api = storage => context.GarageFitBackup.create({
    storage, coach: context.GarageFitCoachStore.createBackupAccess(storage),
    withExclusive: action => action()
  });
  const fixture = fs.readFileSync(path.join(__dirname, 'Synthetic Test Backup.json'), 'utf8');
  const source = api(new Storage());
  const inspected = await source.validate(fixture);
  assert.equal(inspected.summary.completed, 2);
  assert.equal(inspected.summary.partial, 1);
  assert.equal(inspected.summary.programmes, 1);

  const storage = new Storage();
  const restored = await api(storage).restore(fixture, {confirmed: true});
  assert.equal(restored.status, 'restored');
  const store = context.GarageFitCoachStore.createStore(storage);
  const first = await store.listSessionResults();
  assert.equal(first.results.length, 3);
  const reloaded = new Storage(storage.entries);
  const backup = api(reloaded);
  assert.equal((await backup.recover()).status, 'none');
  const exported = await backup.prepare();
  assert.equal((await backup.verify(exported.text)).status, 'verified');
  const sections = JSON.parse(exported.text).sections;
  const original = JSON.parse(fixture).sections;
  assert.deepEqual(sections, original, 'result and credit ledger changed across archive round-trip');
  const preservation = await backup.prepare({preserve: true});
  await backup.verify(preservation.text, {preserve: true});
  await backup.restore(fixture, {confirmed: true});
  assert.equal((await context.GarageFitCoachStore.createStore(reloaded).listSessionResults()).results.length, 3);
}

(async () => {
  checkSafety();
  await checkArchive();
  console.log('Passed native interruption guard and packaged synthetic backup integrity, restore and deduplication checks.');
})().catch(error => { console.error(error); process.exitCode = 1; });
