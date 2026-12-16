// Hunger in the CLI (town-3xm.1): town character, and what listen says. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('town character shows the character; listen tells hunger, fainting and waking', async () => {
  // A stand-in server for a fainted player, noting the contract each call needs.
  const contracts = {};
  const events = [
    { kind: 'hunger', state: 'hungry', hunger: 50 },
    { kind: 'hunger', state: 'starving', hunger: 25 },
    { kind: 'ended', with: { name: 'Rosa' }, reached: 'talking', reason: 'fainted', by: 'them' },
    { kind: 'fainted', wakesIn: 120 },
    { kind: 'woke', hunger: 30, state: 'hungry' },
  ].map((e, i) => ({ seq: i + 1, at: Date.UTC(2026, 11, 15, 14, 0, i), wakes: true, ...e }));
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { args } = JSON.parse(body);
    const fn = `town:${req.url.split('/api/run/town/')[1]}`;
    contracts[fn] = args.contract;
    const value = {
      'town:character': {
        name: 'Tess', startedAt: Date.UTC(2026, 11, 14, 9), description: 'A tester', timeInTown: 135 * 60000, inWorld: true,
        hunger: { value: 0, state: 'fainted', wakesIn: 95 },
      },
      'town:listen': { status: 'ok', events, inWorld: false, worldId: 'w', upTo: events.length },
    }[fn] ?? null;
    res.end(JSON.stringify({ status: 'success', value }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-hunger-'));
  const url = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url, signIn: url, accessToken: 'tat_test', refreshToken: `trt_${'0'.repeat(64)}`, accessExpires: Date.now() + 3600_000,
    character: 'Tess', owner: 'tess@example.com',
  }));
  const town = (...args) => new Promise((resolve) => execFile(process.execPath, [fileURLToPath(new URL('../town.mjs', import.meta.url)), ...args],
    { env: { ...process.env, TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '', TZ: 'UTC' } }, (e, out) => resolve(out)));

  const character = await town('character');
  const listened = await town('listen', '--timeout', '1');
  server.close();

  assert.equal(character, [
    'Tess', 'Started: 14 December 2026 (first joined the town)', 'Description: A tester', 'Time in town: 2 h 15 min',
    'Hunger: 0/100, fainted; wakes in about 95 s', '',
  ].join('\n'));
  // Every command needs the same contract since sign-in (0.2.0, town-3e9).
  assert.deepEqual([contracts['town:character'], contracts['town:listen']], ['0.2.0', '0.2.0']);
  assert.deepEqual(listened.split('\n').slice(0, 5).map((l) => l.replace(/^#\d+ \[[\d:]+\] /, '')), [
    'You are hungry.', 'You are starving.', 'Rosa fainted from hunger; the conversation ended.',
    'You have fainted from hunger; you wake in about 120 s.', 'You woke up.',
  ]);
});
