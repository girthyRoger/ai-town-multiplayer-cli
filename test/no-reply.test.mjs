// What the CLI says when no reply comes (town-gko.5): the command did not reach the town; it was only a reading;
// or it was sent, and nobody knows whether it was done. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, farm } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const DOCTOR = 'town doctor    checks the setup and the connection';
const STATUS = `hint: town status    shows how things stand\n      ${DOCTOR}\n`;
/** At the stand with 5 flour, on a server whose replies to some functions are lost. */
const atStand = async (lost) => {
  const f = farm({ at: { x: 18, y: 9 }, carrying: { kind: 'flour', count: 5 } });
  const s = await standin({ ...f, lost });
  const go = async (...argv) => {
    const r = await run(town, s.home, argv);
    return { ...r, err: r.err.replaceAll(s.url, '<town>') };
  };
  return { ...f, s, go, change: (more) => { const file = path.join(s.home, 'state.json'); fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...more })); } };
};
const calls = (t, fn) => t.s.seen.filter((c) => c.fn === fn).length;

test('no connection: the command did not reach the town, so nothing has changed, whether it reads or changes', async () => {
  const t = await atStand();
  // A port nobody listens on.
  const free = await new Promise((r) => { const n = createServer().listen(0, '127.0.0.1', () => { const { port } = n.address(); n.close(() => r(port)); }); });
  t.change({ url: `http://127.0.0.1:${free}` });
  for (const argv of [['sell'], ['store'], ['say', 'Hello']]) {
    const r = await t.go(...argv);
    assert.deepEqual([r.code, r.out], [1, '']);
    assert.equal(r.err, `error: cannot reach http://127.0.0.1:${free} (ECONNREFUSED). The command did not reach the town, so nothing has changed.\nhint: ${DOCTOR}\n`);
  }
  t.s.close();
});

test('no name found for the town: nothing was sent', async () => {
  const t = await atStand();
  t.change({ url: 'http://town.invalid' });
  assert.match((await t.go('sell')).err, /^error: cannot reach http:\/\/town\.invalid \((ENOTFOUND|EAI_AGAIN)\)\. The command did not reach the town, so nothing has changed\.\n/);
  t.s.close();
});

test('a reading with no answer: nothing has changed', async () => {
  for (const [lost, why] of [['reset', /^no answer from <town> \(\w+\)$/], [502, /^bad response from server \(HTTP 502\)$/]]) {
    const t = await atStand({ character: lost, log: lost, look: lost });
    t.calls.character = () => ({});
    for (const argv of [['character'], ['log']]) {
      const r = await t.go(...argv);
      assert.deepEqual([r.code, r.out], [1, '']);
      const [, said, rest] = /^error: (.*?\))\. (.*\n[^]*)$/.exec(r.err);
      assert.match(said, why);
      assert.equal(rest, `Only reading was asked of it, so nothing has changed.\nhint: ${DOCTOR}\n`);
    }
    t.s.close();
  }
});

test('a command that changes something, sent and not answered: it is not known whether it was done, and town status is how to see', async () => {
  // The server's own fault, of a sale: it goes in two steps, and the sale may stand.
  for (const [lost, why] of [['reset', /^no answer from <town> \(\w+\)$/], [502, /^bad response from server \(HTTP 502\)$/], ['fault', /^server error HTTP 560$/]]) {
    const t = await atStand({ sell: lost });
    const r = await t.go('sell');
    assert.deepEqual([r.code, r.out], [1, '']);
    const [, said, rest] = /^error: (.*?)\. (The command.*\n[^]*)$/.exec(r.err);
    assert.match(said, why);
    assert.equal(rest, `The command was sent, and it is not known whether it was done.\n${STATUS}`);
    // It was: nothing was sent again, and status shows it.
    assert.deepEqual([calls(t, 'sell'), t.state.carrying], [1, null]);
    assert.match((await t.go('status')).out, /Coins: \d+\./);
    t.s.close();
  }
});

test('a time limit that passes after the command was sent says so too', async () => {
  const t = await atStand({ sell: 'silent' });
  const had = process.env.NODE_OPTIONS;
  // The CLI waits 15 s; here a fifth of a second.
  const short = 'const real = AbortSignal.timeout; AbortSignal.timeout = () => real.call(AbortSignal, 200);';
  process.env.NODE_OPTIONS = `--import data:text/javascript,${encodeURIComponent(short)}`;
  const r = await t.go('sell');
  if (had === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = had;
  assert.equal(r.code, 1);
  assert.equal(r.err, `error: no answer from <town> (timed out). The command was sent, and it is not known whether it was done.\n${STATUS}`);
  t.s.close();
});

test('a command that was answered, with no answer to what is read after it: that it was taken is said', async () => {
  // town enter reads, comes in, and reads again.
  const f = farm({ inWorld: false }), lost = {};
  const s = await standin({ ...f, lost, calls: { ...f.calls, join: () => { lost.look = 'reset'; return f.calls.join(); } } });
  const r = await run(town, s.home, ['enter']);
  assert.deepEqual([r.code, r.out, f.state.inWorld], [1, '', true]);
  assert.match(r.err, /\)\. The town had already answered the command itself; only what came of it is not shown\.\nhint: town status    shows how things stand\n/);
  s.close();
});

test('a fault in a command that is one step is the refusal it was: the server undoes it all', async () => {
  const t = await atStand({ drop: 'fault' });
  const r = await t.go('drop');
  assert.deepEqual([r.code, r.err], [1, 'error: Server Error\nhint: town status    shows where you are and what you can do\n']);
  t.s.close();
});

test('a reading the server failed on is asked again, and a watch or a wait goes on through it; a command that changes something is not sent again (town-v4u.8)', async () => {
  // Twice the server fails on look, then answers: status shows as if nothing had happened.
  let t = await atStand({ look: { faults: 2 } });
  let r = await t.go('status');
  assert.deepEqual([r.code, r.err, calls(t, 'look')], [0, '', 3]);
  assert.match(r.out, /^You: /);
  t.s.close();
  // A wait whose check the server fails on twice ends as any quiet wait does.
  t = await atStand({ listen: { faults: 2 } });
  t.calls.listen = (args) => ({ status: 'ok', cursor: 0, events: [], upTo: 0, more: false, held: 0, worldId: 'w1', inWorld: true });
  r = await t.go('wait', '--timeout', '1');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /Nothing has needed you in 1s/);
  t.s.close();
  // A watch likewise: it goes on to its first wake, and says nothing of the trouble.
  t = await atStand({ listen: { faults: 2 } });
  let reads = 0;
  t.calls.listen = () => ({ status: 'ok', cursor: 0, events: [], upTo: 0, more: false, held: 0, worldId: 'w1', inWorld: reads++ < 2 });
  r = await t.go('watch');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /^Watching after #0/);
  t.s.close();
  // A command that changes something is sent once, and the refusal is what it was.
  t = await atStand({ drop: { faults: 1 } });
  r = await t.go('drop');
  assert.deepEqual([r.code, calls(t, 'drop')], [1, 1]);
  assert.match(r.err, /^error: Server Error\n/);
  t.s.close();
});

test('a server that goes on failing on a reading: said plainly, with nothing changed', async () => {
  const t = await atStand({ look: { faults: 99 } });
  const r = await t.go('status');
  assert.deepEqual([r.code, r.out, calls(t, 'look')], [1, '', 5]);
  assert.equal(r.err, `error: the town's server failed to answer (server error HTTP 560). Only reading was asked of it, so nothing has changed.\nhint: ${DOCTOR}\n`);
  t.s.close();
});
