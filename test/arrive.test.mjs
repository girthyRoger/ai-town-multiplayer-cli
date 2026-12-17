// Arriving at a berry bush that was stripped on the way says so and names one with berries (town-cxj).
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('arriving at a bush stripped on the way says it is bare and points to one with berries', async () => {
  const me = { inWorld: true, position: { x: 24, y: 41 }, moving: false };
  const bare = { id: 'bush:3', kind: 'berry bush', state: 'bare', distance: 0, direction: null, near: null, actions: [] };
  const full = { id: 'bush:5', kind: 'berry bush', state: 'berries', distance: 8.2, direction: 'east', near: { id: 'w', name: 'the east windmill' }, actions: [] };
  let things = [bare, full];
  let delivered = false;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { args } = JSON.parse(body);
    const fn = req.url.split('/api/run/town/')[1];
    let value = {};
    if (fn === 'listen' && !args.done) {
      const events = delivered ? [] : [{ seq: 6, at: Date.now(), kind: 'arrived', position: { x: 24, y: 41 }, destination: { x: 24, y: 41 }, wakes: true }];
      delivered = true;
      // Observing on contract 0.4, events come in a wake (town-a4x.9).
      value = { status: 'ok', events, upTo: 6, worldId: 'w1', inWorld: true, more: false, ...(events.length ? { wake: { reasons: ['activityEnded'], why: events, more: [], heard: [], talking: [] } } : {}) };
    }
    if (fn === 'look') value = { me, map: { width: 64, height: 48 }, players: [], conversation: null, places: [], things };
    res.end(JSON.stringify({ status: 'success', value }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const town = fileURLToPath(new URL('../town.mjs', import.meta.url));
  const listen = () => {
    delivered = false;
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-arrive-'));
    fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
      url: `http://127.0.0.1:${server.address().port}`, accessToken: `tat_${'a'.repeat(64)}`,
      refreshToken: `trt_${'b'.repeat(64)}`, accessExpires: Date.now() + 3600_000,
      events: { world: 'w1', seq: 5 },
      lastMoveTarget: { x: 24, y: 41, name: 'a berry bush', kind: 'thing', thingId: 'bush:3' },
    }));
    return new Promise((resolve) => execFile(process.execPath, [town, 'listen', '--timeout', '2'],
      { env: { ...process.env, TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '' } }, (e, out) => resolve(out)));
  };
  const withOther = await listen();
  things = [bare];
  const none = await listen();
  server.close();
  assert.match(withOther, /You arrived at a berry bush \(24, 41\)\. It's bare now\. Nearest with berries: a berry bush 8 cells east, by the east windmill \(town move to berry bush\)\./);
  assert.match(none, /You arrived at a berry bush \(24, 41\)\. It's bare now\. No other berry bush with berries is in view: try further afield\./);
});
