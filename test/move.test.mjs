// `town move` while a walk is already under way reports the new destination (town-0da.9). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('a move during a walk reports the new destination; look then shows the places around', async () => {
  // A stand-in server: the player is walking to (27, 12); like the real server, it shows a new
  // destination only a moment (two looks) after the move.
  const me = { inWorld: true, position: { x: 20, y: 10 }, moving: true, destination: { x: 27, y: 12 } };
  let pending = null, looks = 0;
  const server = http.createServer(async (req, res) => {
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
          { direction: 'south', length: 13, past: ['the copse', 'the meadow', 'the west windmill'].map((name) => ({ id: name, name })), to: { id: 'x', name: 'the crossroads' } },
          { direction: 'north', length: 15, past: [{ id: 'c', name: 'the copse' }], to: null, edge: 'north' }] } }],
        things: [
          { id: 'bush:2', kind: 'berry bush', state: 'berries', eatenBy: 'you', distance: 0, direction: null, near: null, actions: ['eat'] },
          { id: 'bush:3', kind: 'berry bush', state: 'berries', distance: 4.12, direction: 'north-west', near: { id: 'copse', name: 'the copse' }, actions: ['eat'] },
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
    { env: { ...process.env, TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '' } }, (e, out) => resolve(out)));
  const stdout = await run('move', '30', '16');
  const looked = await run('look');
  server.close();
  assert.match(stdout, /^Walking to \(30, 16\) from \(20, 10\)\./);
  // A place on one of the 8 neighbouring cells is next to you, as move to counts it (town-0da.10);
  // a road says where it leads each way (town-db9); berry bushes are things (town-3xm.2).
  assert.ok(looked.includes([
    '- the south road (dirt path) — you are here', '- the oak grove (grove) — you are next to it', '- the pond (open water) — 2 tiles west',
    '- the north road (dirt path) — 3 tiles east (35, 12): runs south past the copse, the meadow and the west windmill to the crossroads (13 tiles); north past the copse to the north edge of the map (15 tiles)',
    'Things in view:', '- berry bush, right here: has berries, you are eating', '- berry bush, 4 cells north-west, by the copse: has berries (eat)', '- berry bush, 1 cell east: has berries, Moss is eating',
    '- berry bush, 6 cells south, by the lake: bare',
  ].join('\n')), looked);
});
