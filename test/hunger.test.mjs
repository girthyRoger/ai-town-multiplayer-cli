// Hunger in the CLI (town-3xm.1, berry bushes town-3xm.2): town character, eat, and what a wake says
// (town wait, typed here by its first name, listen). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { said } from '../tools/standin.mjs';
import { fileURLToPath } from 'node:url';
import { COMMANDS, TOPICS, commandText, indexText, playbookText, topicText } from '../help.mjs';

test('town character shows the character; eat starts eating; listen tells hunger, fainting, waking and eating', async () => {
  // A stand-in server for a fainted player, noting the contract each call needs.
  const contracts = {};
  const events = [
    { kind: 'hunger', state: 'hungry', hunger: 50 },
    { kind: 'hunger', state: 'starving', hunger: 25 },
    { kind: 'ended', with: { name: 'Rosa' }, reached: 'talking', reason: 'fainted', by: 'them' },
    { kind: 'fainted', wakesIn: 120 },
    { kind: 'woke', hunger: 30, state: 'hungry' },
    { kind: 'stoppedEating', thingId: 'bush:3', reason: 'bare', hunger: 70, state: 'fine' },
    { kind: 'stoppedEating', thingId: 'bush:4', reason: 'full', hunger: 100, state: 'fine' },
  ].map((e, i) => ({ seq: i + 1, at: Date.UTC(2026, 11, 15, 14, 0, i), wakes: true, ...e }));
  const server = http.createServer(async (req, res) => {
    // No sync connection here (town-v4u.10): the CLI asks as it did before.
    if (req.headers.upgrade) return res.writeHead(404).end();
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
      // Observing on contract 0.4, events come in a wake (town-a4x.9).
      'town:listen': { status: 'ok', events, inWorld: false, worldId: 'w', upTo: events.length, wake: { reasons: ['breakThrough'], why: events, more: [], heard: [], talking: [] } },
      'town:eat': { thingId: 'bush:3', kind: 'berry bush', already: false },
      // What look shows once the eat has been taken (only `town eat` looks here: the wake above
      // is for a player who has since left the town).
      'town:look': {
        me: { name: 'Tess', inWorld: true, playerId: 'p:1', position: { x: 30, y: 18 }, moving: false, eating: { thingId: 'bush:3', kind: 'berry bush' },
          doing: { kind: 'eating', text: 'eating at the berry bush by the copse' }, needs: { hunger: 'starving', social: 'fine' } },
        map: { width: 64, height: 48 }, players: [], places: [], conversation: null,
        things: [{ id: 'bush:3', kind: 'berry bush', state: 'berries', eatenBy: 'you', distance: 1, direction: 'north', near: { id: 'copse', name: 'the copse' }, actions: ['eat berries'] }],
      },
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
    { env: { ...process.env, CLAUDECODE: '', TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '', TZ: 'UTC' } }, (e, out, err) => resolve(said(out + err))));

  const character = await town('character');
  const ate = await town('eat', 'berries');
  const listened = await town('listen', '--timeout', '1');
  server.close();

  assert.equal(character, [
    'Tess', 'Started: 14 December 2026 (first entered the town)', 'Description: A tester', 'Time in town: 2 h 15 min',
    'Hunger: 0/100, fainted; you come round in about 95 s', '',
  ].join('\n'));
  // Every command needs contract 0.3.0 (memory importance as words, town-w80.6), town eat included.
  assert.deepEqual([contracts['town:character'], contracts['town:listen'], contracts['town:eat']], ['0.4.35', '0.4.35', '0.4.35']);
  // An action's outcome: what it did, You (with the need the server sends: only what is not
  // fine), and what is possible now. Eating again is not offered while you eat.
  assert.equal(ate, [
    'You start eating at the berry bush. You stop when you are full, the bush is bare, or you move; you are told when. You are starving.',
    'You: Tess, at (30, 18), eating at the berry bush by the copse; starving.',
    'Next:',
    '  town wait   block until you stop eating',
    '  town stop   stop eating',
    '',
  ].join('\n'));
  assert.match(listened, /^\[\d\d:\d\d:\d\d\] Woken: something you can't ignore\.\n  #1 14:00:00  You are hungry\.$/m);
  // The player is no longer in the town: the one thing to do is come back.
  assert.match(listened, /\nNext:\n  town enter +walk into the town\n$/);
  assert.deepEqual(listened.split('\n').filter((l) => /^\s+#\d+ /.test(l)).map((l) => l.trim().replace(/^#\d+ [\d:]+  /, '')), [
    'You are hungry.', 'You are starving.', 'Rosa fainted from hunger; the conversation ended.',
    'You have fainted from hunger; you wake in about 120 s.', 'You woke up.',
    'The bush is bare; you stop eating (hunger: fine).', "You're full and stop eating.",
  ]);
});

// Hunger no longer makes anyone faint (town-eno.2). The CLI still renders the fainted events and
// statuses of old logs, as the test above shows, but the help must not say that it happens.
test('no help says a player faints: hunger that runs out leaves you starving', () => {
  const KEPT = []; // lines of help that may name fainting, whole and trimmed: none
  const pages = {
    'town help': indexText(),
    ...Object.fromEntries(Object.keys(TOPICS).map((t) => [`town help ${t}`, topicText(t)])),
    ...Object.fromEntries(Object.keys(COMMANDS).map((c) => [`town ${c} --help`, commandText(c)])),
    'PLAYBOOK.md': playbookText(),
  };
  for (const [page, text] of Object.entries(pages)) {
    assert.deepEqual(text.split('\n').map((l) => l.trim()).filter((l) => /faint/i.test(l) && !KEPT.includes(l)), [], page);
  }
  assert.match(topicText('needs').replace(/\s+/g, ' '), /If your hunger runs out you stay starving until you eat\. You can still move, talk and work\./);
});
