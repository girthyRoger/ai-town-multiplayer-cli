// `town move` while a walk is already under way reports the new destination (town-0da.9); the
// forms a cell can be typed in; and what status lists in view. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { said } from '../tools/standin.mjs';
import { fileURLToPath } from 'node:url';

test('a move during a walk reports the new destination; status then shows the places and things around', async () => {
  // A stand-in server: the player is walking to (27, 12); like the real server, it shows a new
  // destination only a moment (two looks) after the move.
  const me = { name: 'Tess', inWorld: true, position: { x: 20, y: 10 }, moving: true, destination: { x: 27, y: 12 } };
  let pending = null, looks = 0;
  const server = http.createServer(async (req, res) => {
    // No sync connection here (town-v4u.10): the CLI asks as it did before.
    if (req.headers.upgrade) return res.writeHead(404).end();
    let body = '';
    for await (const c of req) body += c;
    const { args } = JSON.parse(body);
    const fn = `town:${req.url.split('/api/run/town/')[1]}`;
    if (fn === 'town:move') { pending = { x: args.x, y: args.y }; looks = 2; }
    if (fn === 'town:look' && pending && looks-- <= 0) { me.destination = pending; pending = null; }
    const value = fn === 'town:move' ? { reachable: true, destination: { x: args.x, y: args.y } }
      : { me, map: { width: 64, height: 48 }, players: [], conversation: null, places: [
        { name: 'the south road', kind: 'dirt path', distance: 0 },
        { name: 'the oak grove', kind: 'grove', distance: 1.41, direction: 'north-east' },
        { name: 'the pond', kind: 'open water', distance: 2, direction: 'west' },
        { name: 'the north road', kind: 'dirt path', distance: 3, direction: 'east', route: { onRoad: false, from: { x: 35, y: 12 }, ways: [
          { direction: 'south', length: 13, past: ['the copse', 'the meadow', 'the windmill'].map((name) => ({ id: name, name })), to: { id: 'x', name: 'the crossroads' } },
          { direction: 'north', length: 15, past: [{ id: 'c', name: 'the copse' }], to: null, edge: 'north' }] } }],
        things: [
          { id: 'bush:2', kind: 'berry bush', state: 'berries', eatenBy: 'you', distance: 0, direction: null, near: null, actions: ['eat berries'] },
          { id: 'bush:3', kind: 'berry bush', state: 'berries', distance: 4.12, direction: 'north-west', near: { id: 'copse', name: 'the copse' }, actions: ['eat berries'] },
          { id: 'bush:4', kind: 'berry bush', state: 'berries', eatenBy: 'Moss', distance: 1, direction: 'east', near: null, actions: [] },
          { id: 'bush:5', kind: 'berry bush', state: 'bare', distance: 6, direction: 'south', near: { id: 'lake', name: 'the lake' }, actions: [] }] };
    res.end(JSON.stringify({ status: 'success', value }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-move-'));
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url: `http://127.0.0.1:${server.address().port}`, accessToken: `tat_${'a'.repeat(64)}`,
    refreshToken: `trt_${'b'.repeat(64)}`, accessExpires: Date.now() + 3600_000,
  }));

  const town = fileURLToPath(new URL('../town.mjs', import.meta.url));
  const run = (...args) => new Promise((resolve) => execFile(process.execPath, [town, ...args],
    { env: { ...process.env, CLAUDECODE: '', TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '' } }, (e, out, err) => resolve({ out: said(out), err, code: e?.code ?? 0 })));
  const { out: stdout } = await run('move', '30', '16');
  // "to" before a cell is still allowed, and so is a cell typed with a comma.
  const { out: withTo } = await run('move', 'to', '31', '17');
  const { out: withComma } = await run('go', '32,18');
  const { out: looked } = await run('status');
  const offMap = await run('move', '99', '5');
  const nowhere = await run('move');
  server.close();
  assert.equal(stdout, [
    'Walking to (30, 16). You are told when you arrive.',
    'You: Tess, at (20, 10), walking to (30, 16).',
    'Next:',
    '  town wait   block until you arrive',
    '  town stop   stop walking',
    '',
  ].join('\n'));
  assert.match(withTo, /^Walking to \(31, 17\)\./);
  assert.match(withComma, /^Walking to \(32, 18\)\./);
  // Off the map: the town refuses (exit 1) and says how big it is. No cell at all: not understood (exit 2).
  assert.equal(offMap.code, 1);
  assert.match(offMap.err, /^error: \(99, 5\) is off the map: it is 64 by 48 cells \(x 0 to 63, y 0 to 47\)\.\nhint: town status/);
  assert.equal(nowhere.code, 2);
  assert.match(nowhere.err, /^error: Where to\? Name someone or something in view, or give a cell\.\nusage: town move <name> \[--because "<why>"\]\n       town move <x> <y> \[--because "<why>"\]\nexample: town move the pond\n/);
  // A place on one of the 8 neighbouring cells is next to you, as move to counts it (town-0da.10);
  // a road says where it leads each way (town-db9); berry bushes are things (town-3xm.2).
  // In view, one table: things then places, each with where it is from you, in cells.
  const row = (...cols) => new RegExp(`^  ${cols.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' {3,}')}$`, 'm');
  for (const cols of [
    ['berry bush', 'right here', 'has berries, you are eating'],
    ['berry bush', '4 cells north-west, by the copse', 'has berries'],
    ['berry bush', '1 cell east', 'has berries, Moss is eating'],
    ['berry bush', '6 cells south, by the lake', 'bare, still growing'],
    ['the south road', 'you are here', 'dirt path'],
    ['the oak grove', 'you are next to it', 'grove'],
    ['the pond', '2 cells west', 'open water'],
    ['the north road', '3 cells east', 'dirt path: runs south past the copse, the meadow and the windmill to the crossroads (13 cells); north past the copse to the north edge of the map (15 cells)'],
  ]) assert.match(looked, row(...cols), `${cols.join(' | ')}\n${looked}`);
  assert.match(looked, /^You: Tess, at \(20, 10\), walking to \(3\d, 1\d\)\.\nConversation: none\.\nIn view:\n  \(no people\)\n  berry bush /);
  assert.ok(looked.indexOf('  berry bush') < looked.indexOf('  the south road'), 'things come before places');
  assert.match(looked, /^  \(the map is 64 by 48 cells: x grows east, y grows south\)\nNext:\n  town wait +block until you arrive$/m);
  assert.doesNotMatch(looked, /tiles?\b|town observe|Things in view/);
});
