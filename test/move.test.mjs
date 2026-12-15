// `town move` while a walk is already under way (town-0da.9), tested through the CLI itself against
// a stand-in town server that, like the real one, shows a new destination only a moment later.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOWN = fileURLToPath(new URL('../town.mjs', import.meta.url));
const servers = [];
after(() => servers.forEach((s) => s.close()));

// A player walking from (20, 10) to (27, 12). A move or moveTo is applied after two more looks.
async function walkingTown({ moveResult = (t) => t, moveTo = null } = {}) {
  const me = { inWorld: true, name: 'Tess', playerId: 'p:1', position: { x: 20, y: 10 }, moving: true, destination: { x: 27, y: 12 } };
  let pending = null, looksBefore = 0;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { path: fn, args } = JSON.parse(body);
    let value = null;
    if (fn === 'town:look') {
      if (pending && looksBefore-- <= 0) { me.destination = pending; pending = null; }
      value = { me: structuredClone(me), map: { width: 64, height: 48 }, players: [], conversation: null };
    }
    if (fn === 'town:move') {
      const requested = { x: args.x, y: args.y };
      const destination = moveResult(requested);
      value = samePlace(destination, requested) ? { reachable: true, destination } : { reachable: false, destination };
      pending = destination; looksBefore = 2;
    }
    if (fn === 'town:moveTo') { value = moveTo; pending = moveTo.destination; looksBefore = 2; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'success', value }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
const samePlace = (a, b) => a.x === b.x && a.y === b.y;

// A character already set up for `url`, and `town <args>` run for it.
function character(url) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-move-'));
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({ url, token: 'tok_test', name: 'Tess' }));
  return (args) => new Promise((resolve) => {
    const env = { ...process.env, TOWN_HOME: home, TOWN_CONFIG_DIR: path.join(home, 'config') };
    delete env.TOWN_ACCESS_CLIENT_ID; delete env.TOWN_ACCESS_CLIENT_SECRET;
    const p = spawn(process.execPath, [TOWN, ...args], { env });
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test('a move during a walk reports the new destination, in text and --json', async () => {
  const town = character(await walkingTown());
  const text = await town(['move', '30', '16']);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /^Walking to \(30, 16\) from \(20, 10\)\./);

  const json = JSON.parse((await town(['move', '31', '17', '--json'])).stdout);
  assert.deepEqual(json.target, { x: 31, y: 17 });
  assert.deepEqual(json.look.me.destination, { x: 31, y: 17 });
});

test('move to <place> during a walk reports the place and its spot, in text and --json', async () => {
  const pond = { destination: { x: 40, y: 20 }, kind: 'place', name: 'the pond', gap: 0 };
  const town = character(await walkingTown({ moveTo: pond }));
  const text = await town(['move', 'to', 'the', 'pond']);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /^Walking to the pond \(40, 20\) from \(20, 10\)\./);
  const json = JSON.parse((await town(['move', 'to', 'the', 'pond', '--json'])).stdout);
  assert.deepEqual(json.look.me.destination, { x: 40, y: 20 });
});

test('an unreachable spot during a walk still reports the nearest reachable one', async () => {
  const town = character(await walkingTown({ moveResult: (t) => ({ x: t.x - 1, y: t.y }) }));
  const text = await town(['move', '30', '16']);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /^You can't reach \(30, 16\); walking to the nearest spot you can, \(29, 16\)\./);
  const json = JSON.parse((await town(['move', '30', '16', '--json'])).stdout);
  assert.deepEqual(json.target, { x: 29, y: 16 });
  assert.deepEqual(json.look.me.destination, { x: 29, y: 16 });
});
