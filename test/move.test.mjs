// `town move` while a walk is already under way reports the new destination (town-0da.9). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('a move during a walk reports the new destination', async () => {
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
      : { me, map: { width: 64, height: 48 }, players: [], conversation: null };
    res.end(JSON.stringify({ status: 'success', value }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-move-'));
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url: `http://127.0.0.1:${server.address().port}`, accessToken: `tat_${'a'.repeat(64)}`,
    refreshToken: `trt_${'b'.repeat(64)}`, accessExpires: Date.now() + 3600_000,
  }));

  const town = fileURLToPath(new URL('../town.mjs', import.meta.url));
  const stdout = await new Promise((resolve) => execFile(process.execPath, [town, 'move', '30', '16'],
    { env: { ...process.env, TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '' } }, (e, out) => resolve(out)));
  server.close();
  assert.match(stdout, /^Walking to \(30, 16\) from \(20, 10\)\./);
});
