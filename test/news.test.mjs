// How a watch and a wait learn there is news (town-v4u.10): subscribed to the server's `news:latest` where they can
// be, asking `listen` only when its answer changes; as before, once a second, where they cannot. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, syncOf, run, view, idle } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const invited = { seq: 6, at: 1, kind: 'invited', with: { name: 'Moss' }, wakes: true };
const wake = { reasons: ['salient'], why: [invited], more: [], heard: [], talking: [], needs: {}, effects: [] };
// Node has a WebSocket of its own from 22 on. Without one the CLI asks once a second, as the second test has it.
const subscribes = { skip: typeof WebSocket === 'function' ? false : 'this Node has no WebSocket to subscribe with' };
/** A town where nothing happens until `news` is set, and then listen wakes. */
const quietTown = (sync) => {
  const t = { news: false };
  t.scene = { before: view(), sync, calls: { heartbeat: null, listen: (args) => (args.done ? idle : t.news ? { ...idle, events: [invited], upTo: 6, wake } : idle) } };
  return t;
};
const reads = (s) => s.seen.filter((c) => c.fn === 'listen' && !c.args.done).length;

test('subscribed, a wait asks listen when it starts and when there is news, not every second; and it holds its listener', subscribes, async () => {
  const t = quietTown(syncOf((m, tell) => {
    if (m.type !== 'ModifyQuerySet') return;
    tell({ event: 5 });
    // News after two and a half seconds.
    setTimeout(() => { t.news = true; tell({ event: 6 }); }, 2500);
  }));
  const s = await standin(t.scene);
  const began = Date.now();
  const r = await run(town, s.home, ['wait', '--timeout', '30']);
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /Woken: something worth your attention\./);
  // Told at once, well inside the 30 s; one read to begin, one as the subscription comes up, one for the news.
  assert.ok(Date.now() - began < 8000, 'the wait ended with the news');
  assert.ok(reads(s) <= 3, `listen was asked ${reads(s)} times`);
  const sent = t.scene.sync.seen;
  assert.deepEqual(sent.find((m) => m.type === 'ModifyQuerySet').modifications.map((q) => [q.udfPath, Object.keys(q.args[0])]), [['news:latest', ['token']]]);
  const kept = sent.filter((m) => m.type === 'Mutation');
  assert.ok(kept.length >= 1 && kept.every((m) => m.udfPath === 'news:keep' && m.args[0].listener === s.seen.find((c) => c.fn === 'listen').args.listener));
  s.close();
});

test('with no sync connection, or a server with no news to subscribe to, a wait asks every second as before', async () => {
  for (const sync of [undefined, syncOf((m, tell) => m.type === 'ModifyQuerySet' && tell(undefined, true))]) {
    const t = quietTown(sync);
    const s = await standin(t.scene);
    const r = await run(town, s.home, ['wait', '--timeout', '3']);
    assert.deepEqual([r.code, r.err], [0, '']);
    assert.match(r.out, /Nothing has needed you in 3s/);
    assert.ok(reads(s) >= 3, `listen was asked ${reads(s)} times`);
    s.close();
  }
});

test('subscribed, a watch prints the same wake, and asks listen only for it', subscribes, async () => {
  let left = false;
  const t = quietTown(syncOf((m, tell) => {
    if (m.type !== 'ModifyQuerySet') return;
    tell({ event: 5 });
    setTimeout(() => { t.news = true; tell({ event: 6 }); }, 2000);
  }));
  // After its wake the player has left, so the watch ends.
  const { listen } = t.scene.calls;
  t.scene.calls.listen = (args) => { if (left) return { ...idle, inWorld: false }; const r = listen(args); if (r.wake) left = true; return r; };
  const s = await standin(t.scene);
  const r = await run(town, s.home, ['watch']);
  assert.equal(r.code, 0);
  assert.match(r.out, /^Watching after #5[^\n]*\n[^]*Woken: something worth your attention\.\n  #6 [^\n]*Moss invited you to talk\./);
  assert.ok(reads(s) <= 4, `listen was asked ${reads(s)} times`);
  s.close();
});
