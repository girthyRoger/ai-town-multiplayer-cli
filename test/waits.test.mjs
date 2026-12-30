// A wait sent together with another, and a state file that Windows has busy (town-7bu, town-v48). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { standin, run, view, idle } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const invited = { seq: 6, at: 1, kind: 'invited', with: { name: 'Moss' }, wakes: true };
const wake = { reasons: ['salient'], why: [invited], more: [], heard: [], talking: [], needs: {}, effects: [] };
/** A town where the first listener is woken, and nothing happens after that. */
const wokenOnce = async (first = { ...idle, events: [invited], upTo: 6, wake }) => {
  const t = { told: false };
  t.s = await standin({ before: view(), calls: { heartbeat: null, stop: null, listen: (args) => { if (args.done || t.told) return { ...idle, upTo: 6 }; t.told = true; return first; } } });
  t.wait = async (...argv) => { const began = Date.now(); const r = await run(town, t.s.home, ['wait', '--timeout', '3', ...argv]); return { ...r, took: Date.now() - began }; };
  t.age = (ms) => { const file = path.join(t.s.home, 'state.json'), state = JSON.parse(fs.readFileSync(file, 'utf8')); state.waited.ended -= ms; fs.writeFileSync(file, JSON.stringify(state)); };
  return t;
};
const RAN = /Nothing has needed you in 3s/, BEHIND = /Another town wait ended at \d\d:\d\d:\d\d \(up to #6\), just before this one began: read what it says first/;

test('waits sent together: the first is woken, and those behind it return at once, each saying so', async () => {
  const t = await wokenOnce();
  assert.match((await t.wait()).out, /Woken: something worth your attention/);
  for (let i = 0; i < 2; i++) {
    const r = await t.wait();
    assert.deepEqual([r.code, r.err], [0, '']);
    assert.match(r.out, BEHIND);
    assert.ok(r.took < 2500, `it took ${r.took} ms`);
  }
  const json = JSON.parse((await t.wait('--json')).out);
  assert.equal(json.waitWoke.upTo, 6);
  t.s.close();
});

test('the same where the first was told that the watch had just woken you', async () => {
  const t = await wokenOnce({ ...idle, upTo: 6, tookOver: { since: 1, delivered: 6, paused: true, woke: { upTo: 6, at: 1 } } });
  assert.match((await t.wait()).out, /Your watch woke you at/);
  assert.match((await t.wait()).out, BEHIND);
  t.s.close();
});

test('a wait blocks as ever: alone, after one that was read, after one that ran out, and after you did something', async () => {
  const t = await wokenOnce();
  assert.match((await t.wait()).out, /Woken/);
  t.age(1500); // read, and then the next was sent
  let r = await t.wait();
  assert.match(r.out, RAN);
  assert.ok(r.took >= 3000, `it took ${r.took} ms`);
  assert.match((await t.wait()).out, RAN); // right behind one that ran out
  t.s.close();
  const u = await wokenOnce();
  assert.match((await u.wait()).out, /Woken/);
  await run(town, u.s.home, ['stop']);
  assert.match((await u.wait()).out, RAN);
  u.s.close();
});

test('a new wake is still told by the wait behind', async () => {
  const t = await wokenOnce();
  await t.wait();
  t.told = false;
  assert.match((await t.wait()).out, /Woken/);
  t.s.close();
});

// The refusals of Windows, on any system: the first `times` tries of `what` on the state file fail.
const busy = (dir, what, times) => {
  const file = path.join(dir, 'busy.mjs');
  fs.writeFileSync(file, `import fs from 'node:fs';
const real = fs.${what};
let left = ${times};
fs.${what} = (...args) => {
  if (args.some((a) => String(a).endsWith('state.json')) && left-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, ${what}'), { code: 'EPERM' });
  return real(...args);
};
`);
  return pathToFileURL(file).href;
};
const runBusy = (home, preload, argv) => new Promise((resolve) => {
  execFile(process.execPath, ['--import', preload, town, ...argv], { env: { ...process.env, CLAUDECODE: '', TOWN_HOME: home, TOWN_CONFIG_DIR: path.join(home, 'cfg') } }, (e, out, err) => resolve({ code: e ? e.code ?? 1 : 0, out, err }));
});

test('a save or a reading of the state that is refused for a moment is tried again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-busy-'));
  for (const what of ['renameSync', 'readFileSync']) {
    const t = await wokenOnce();
    const r = await runBusy(t.s.home, busy(dir, what, 3), ['wait', '--timeout', '3']);
    assert.deepEqual([r.code, r.err], [0, ''], what);
    assert.match(r.out, /Woken/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.s.home, 'state.json'), 'utf8')).events.seq, 6);
    t.s.close();
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a save that stays refused is told, and leaves the state as it was and nothing beside it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-busy-'));
  const t = await wokenOnce();
  const file = path.join(t.s.home, 'state.json'), was = fs.readFileSync(file, 'utf8');
  const r = await runBusy(t.s.home, busy(dir, 'renameSync', Infinity), ['wait', '--timeout', '3']);
  assert.equal(r.code, 1);
  assert.match(r.err, /EPERM/);
  assert.equal(fs.readFileSync(file, 'utf8'), was);
  assert.deepEqual(fs.readdirSync(t.s.home).filter((f) => f.endsWith('.tmp')), []);
  t.s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
