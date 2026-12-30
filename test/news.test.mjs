// How a watch and a wait learn there is news (town-v4u.10): subscribed to the server's `news:latest` where they can
// be, asking `listen` only when its answer changes; as before, once a second, where they cannot. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { standin, syncOf, run, view, idle, SCENES } from '../tools/standin.mjs';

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

// ---- a server that lets the CLI ask far less often (contract 0.4.33, town-v4u.13) ----
const heavy = (s) => s.seen.filter((c) => c.fn !== 'heartbeat').map((c) => (c.fn === 'listen' && c.args.done ? 'listen done' : c.fn));
const marker = (more = {}) => ({ world: 'w1', event: 5, wake: 5, activity: 0, listener: null, ...more });

test('a quiet wait reads once and looks once: lesser events cost no check, and it lets go in a small call', subscribes, async () => {
  const sync = syncOf((m, tell) => {
    if (m.type !== 'ModifyQuerySet') return;
    tell(marker());
  });
  const t = quietTown(sync);
  const s = await standin(t.scene);
  const r = await run(town, s.home, ['wait', '--timeout', '2']);
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /Nothing has needed you in 2s/);
  assert.deepEqual(heavy(s), ['listen', 'look']);
  const said = sync.seen.filter((m) => m.type === 'Mutation' && m.args[0].done);
  assert.deepEqual(said.map((m) => [m.udfPath, m.args[0].timedOut, m.args[0].listener === s.seen.find((c) => c.fn === 'listen').args.listener]), [['news:keep', true, true]]);
  s.close();
});

test('a wait reads once more at its end when lesser events came meanwhile, to count them; and an older server is asked as before', subscribes, async () => {
  // An event that could not wake: the marker's count moves, `wake` does not.
  let sync = syncOf((m, tell) => {
    if (m.type !== 'ModifyQuerySet') return;
    tell(marker());
    setTimeout(() => tell(marker({ event: 6 })), 700);
  });
  let s = await standin(quietTown(sync).scene);
  let r = await run(town, s.home, ['wait', '--timeout', '2']);
  assert.deepEqual([r.code, heavy(s)], [0, ['listen', 'listen', 'look']]);
  s.close();
  // The server refuses the small call (the hold is not this listener's): listen is told, as before.
  sync = syncOf((m, tell) => m.type === 'ModifyQuerySet' && tell(marker()), { keep: () => false });
  s = await standin(quietTown(sync).scene);
  r = await run(town, s.home, ['wait', '--timeout', '2']);
  assert.deepEqual([r.code, heavy(s)], [0, ['listen', 'look', 'listen done']]);
  s.close();
});

test('woken, a watch reads, looks, and says in a small call what it showed: no read follows until there is news again', subscribes, async () => {
  let left = false, readsAtAck = -1, s;
  const t = quietTown(syncOf((m, tell) => {
    if (m.type === 'ModifyQuerySet') {
      tell(marker());
      setTimeout(() => { t.news = true; tell(marker({ event: 6, wake: 6 })); }, 800);
    }
    // It says that 6 was shown; a while later the player does something else, which is news, and has left.
    if (m.type === 'Mutation' && m.args[0].after === 6 && !m.args[0].done && readsAtAck < 0) {
      readsAtAck = reads(s);
      setTimeout(() => { left = true; tell(marker({ event: 6, wake: 6, activity: 9 })); }, 1200);
    }
  }));
  const { listen } = t.scene.calls;
  t.scene.calls.listen = (args) => (left ? { ...idle, cursor: 6, upTo: 6, inWorld: false } : t.news && args.after === 6 ? { ...idle, cursor: 6, upTo: 6 } : listen(args));
  s = await standin(t.scene);
  const r = await run(town, s.home, ['watch']);
  assert.equal(r.code, 0);
  assert.match(r.out, /Woken: something worth your attention\.\n  #6 [^\n]*Moss invited you to talk\./);
  // One read to begin, one for the wake; then nothing until the news that they left, and a look at whether they can come back.
  assert.deepEqual([readsAtAck, reads(s), s.seen.filter((c) => c.fn === 'look').length], [2, 3, 2]);
  s.close();
});

test('a walk looks once before and once when the server says the engine has taken it in, not every 0.4 s until it shows', subscribes, async () => {
  const walk = SCENES['move to a cell'];
  const taken = (processed) => ({ last: 7, processed, running: true, world: 'w1', event: 5 });
  // When each request came, from the walk itself on.
  const timed = (s) => { const at = []; const push = s.seen.push.bind(s.seen); s.seen.push = (c) => (at.push([c.fn, Date.now()]), push(c)); return () => at.filter(([fn]) => fn === 'look').map(([, t]) => t - at.find(([fn]) => fn === 'move')[1]); };
  let s = await standin({ ...walk, sync: syncOf((m, tell) => {
    if (m.type !== 'ModifyQuerySet' || !m.modifications.some((q) => q.udfPath === 'news:taken')) return;
    tell(taken(6), false, 1);
    setTimeout(() => tell(taken(7), false, 1), 700);
  }) });
  let looks = timed(s);
  let r = await run(town, s.home, walk.argv);
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /^Walking to \(10, 12\)/);
  assert.deepEqual(heavy(s), ['look', 'move', 'look']);
  // The second look waited for the engine: some 700 ms on, where it used to be asked at once and again every 0.4 s.
  assert.ok(looks()[1] >= 600, `the look after came ${looks()[1]} ms after the walk`);
  s.close();
  // A server that cannot say when a command is taken in: the CLI looks for itself at once, as before.
  s = await standin({ ...walk, sync: syncOf((m, tell) => m.type === 'ModifyQuerySet' && tell(undefined, true, 1)) });
  looks = timed(s);
  r = await run(town, s.home, walk.argv);
  assert.deepEqual([r.code, heavy(s)], [0, ['look', 'move', 'look']]);
  assert.ok(looks()[1] < 500, `the look after came ${looks()[1]} ms after the walk`);
  s.close();
});

test('what waits after a command is read and let go in one call; an older server is told so in a second', async () => {
  const leave = SCENES.leave;
  let s = await standin(leave);
  let r = await run(town, s.home, leave.argv);
  assert.equal(r.code, 0);
  assert.deepEqual(s.seen.filter((c) => c.fn === 'listen').map((c) => [c.args.once, c.args.done]), [[true, undefined]]);
  s.close();
  // A server of contract 0.4.32: no `once`, and the second call as before.
  s = await standin({ ...leave, served: ['0.4.32'] });
  r = await run(town, s.home, leave.argv);
  assert.equal(r.code, 0);
  assert.deepEqual(s.seen.filter((c) => c.fn === 'listen' && c.args.contract === '0.4.32').map((c) => [c.args.once, c.args.done]), [[undefined, undefined], [undefined, true]]);
  s.close();
});
