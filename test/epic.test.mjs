// Epic town-a4x in the CLI: needs as bands, the social need, what you are doing and why, waiting,
// observe, and perception (contract 0.4.0). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('needs are words, never numbers; you are told what you are doing and why; wait sends its condition; a quiet observe says what you are still doing', async () => {
  const calls = {};
  const events = [
    { kind: 'social', state: 'lonely' },
    { kind: 'social', state: 'very lonely' },
    { kind: 'fainted' },
    { kind: 'woke', state: 'starving' },
    { kind: 'waitEnded', reason: 'condition', condition: 'free', waited: 'until Rosa is free', text: 'Rosa is free now: you stop waiting.' },
    // Perception (town-a4x.7).
    { kind: 'overheard', speaker: { name: 'Rowan' }, members: [{ name: 'Sorrel' }], text: 'Bye then', direction: 'east', cells: 3 },
    { kind: 'talkingNearby', members: [{ name: 'Rowan' }, { name: 'Sorrel' }], direction: 'north', cells: 8 },
    { kind: 'activityChanged', with: { name: 'Una' }, activity: 'walking', was: 'standing', heading: 'north', towards: 'you', direction: 'south', cells: 5 },
    { kind: 'activityChanged', with: { name: 'Una' }, activity: 'standing', was: 'walking', direction: 'south', cells: 2 },
    { kind: 'thingChanged', thing: 'the berry bush by the copse', change: 'berries', direction: 'south', cells: 3 },
    // Groups (town-a4x.8).
    { kind: 'invited', with: { name: 'Ada' }, group: [{ name: 'Ben' }, { name: 'Cy' }] },
    { kind: 'joining', with: { name: 'Cy' } },
    { kind: 'joined', with: { name: 'Cy' }, members: [{ name: 'Ben' }], by: 'you' },
    { kind: 'admitted', with: { name: 'Tess' }, members: [{ name: 'Ada' }, { name: 'Ben' }], by: 'Ben' },
    { kind: 'joinEnded', with: { name: 'Tess' }, you: true, via: 'joinIn', reason: 'notWelcomed', members: [{ name: 'Ada' }, { name: 'Ben' }] },
    { kind: 'joinEnded', with: { name: 'Dee' }, you: false, via: 'invite', reason: 'declined', members: [{ name: 'Ada' }] },
    { kind: 'memberLeft', with: { name: 'Dee' }, reason: 'left', members: [{ name: 'Ada' }, { name: 'Ben' }] },
    { kind: 'ended', with: { name: 'Ben' }, reason: 'left', by: 'them', reached: 'talking', group: true },
  ].map((e, i) => ({ seq: i + 1, at: Date.UTC(2026, 11, 17, 14, 0, i), wakes: true, ...e }));
  const doing = { kind: 'waiting', text: 'waiting until Rosa is free', because: 'I owe her an apology' };
  const look = {
    serverTime: Date.UTC(2026, 11, 17, 14),
    me: { name: 'Tess', inWorld: true, playerId: 'p:1', position: { x: 4, y: 4 }, moving: false, doing },
    map: { width: 20, height: 20 },
    vision: {},
    players: [
      { playerId: 'p:2', name: 'Moss', kind: 'player', controlledBy: 'player', description: '', position: { x: 6, y: 4 }, distance: 2, direction: 'east', status: 'free', movement: { kind: 'standing' }, actions: ['invite'],
        hereSince: Date.UTC(2026, 11, 17, 13, 58), talkedAt: Date.UTC(2026, 11, 17, 13, 40) },
      { playerId: 'p:3', name: 'Rowan', kind: 'player', controlledBy: 'player', description: '', position: { x: 4, y: 8 }, distance: 4, direction: 'south', status: 'talking', withName: 'Sorrel', movement: { kind: 'standing' }, actions: ['join-in'],
        group: { names: ['Sorrel'], others: 1 } },
    ],
    places: [],
    things: [{ id: 'bush:1', kind: 'berry bush', state: 'bare', distance: 3, direction: 'north', nearest: { x: 4, y: 1 }, near: null, actions: [], cells: [[4, 1]] }],
    conversation: null, invites: [], myInvite: null, left: [], endings: [], lastConversation: null,
    eventLog: { last: 0, delivered: 0, following: false },
  };
  let quiet = false;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { args } = JSON.parse(body);
    const fn = `town:${req.url.split('/api/run/town/')[1]}`;
    calls[fn] = args;
    const value = {
      'town:character': {
        name: 'Tess', startedAt: Date.UTC(2026, 11, 14, 9), description: 'A tester', timeInTown: 60000, inWorld: true,
        hunger: { state: 'hungry' }, social: { state: 'lonely' }, doing,
      },
      // Observing on contract 0.4: a wake (town-a4x.9), or nothing, with what is held.
      'town:listen': quiet
        ? { status: 'ok', events: [], inWorld: true, worldId: 'w', upTo: events.length, more: false, held: 2 }
        : {
            status: 'ok', events, inWorld: true, worldId: 'w', upTo: events.length, more: false,
            wake: {
              reasons: ['activityEnded', 'salient'],
              why: events.filter((e) => !['overheard', 'talkingNearby'].includes(e.kind)),
              more: [{ kind: 'inView', names: ['Clover'], others: 2 }],
              heard: [...events.filter((e) => e.kind === 'overheard'), { speaker: 'Rowan', moreLines: 3 }],
              talking: events.filter((e) => e.kind === 'talkingNearby'),
              last: events.find((e) => e.kind === 'waitEnded'),
              needs: { hunger: 'hungry' },
              effects: ['A berry bush with berries feeds you.'],
            },
          },
      'town:look': look,
      'town:wait': { waiting: 'until Rosa is free', because: 'I owe her an apology' },
    }[fn] ?? null;
    res.end(JSON.stringify({ status: 'success', value }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-epic-'));
  const url = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url, signIn: url, accessToken: 'tat_test', refreshToken: `trt_${'0'.repeat(64)}`, accessExpires: Date.now() + 3600_000,
    character: 'Tess', owner: 'tess@example.com',
  }));
  const town = (...args) => new Promise((resolve) => execFile(process.execPath, [fileURLToPath(new URL('../town.mjs', import.meta.url)), ...args],
    { env: { ...process.env, TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '', TZ: 'UTC' } }, (e, out, err) => resolve(out + err)));

  const character = await town('character');
  const waited = await town('wait', 'until', 'Rosa', 'is', 'free', '--because', 'I owe her an apology');
  const waitArgs = calls['town:wait'];
  const observed = await town('observe', '--timeout', '1');
  quiet = true;
  const still = await town('observe', '--timeout', '1');
  const looked = await town('look');
  const badWait = await town('wait', 'until', 'dinner');
  server.close();

  assert.equal(character, [
    'Tess', 'Started: 14 December 2026 (first joined the town)', 'Description: A tester', 'Time in town: 1 min',
    'Hunger: hungry', 'Social: lonely', 'You are: waiting until Rosa is free (because: I owe her an apology).', '',
  ].join('\n'));
  assert.equal(waitArgs.until, 'free');
  assert.equal(waitArgs.name, 'Rosa');
  assert.equal(waitArgs.because, 'I owe her an apology');
  assert.equal(waitArgs.contract, '0.4.1');
  assert.match(waited, /^You wait until Rosa is free\. \(because: I owe her an apology\)/);
  for (const line of [
    "You feel lonely: you haven't talked with anyone for a while.",
    "You feel very lonely: you haven't talked with anyone for a long while.",
    "You have fainted from hunger; you'll come round after a while.",
    'You came round, still starving: eat soon.',
    'Rosa is free now: you stop waiting.',
    'You overhear Rowan (talking with Sorrel), 3 cells east: "Bye then"',
    'Rowan and Sorrel are talking, 8 cells north; too far to make out the words.',
    'Una (5 cells south) started walking north, towards you.',
    'Una (2 cells south) stopped walking.',
    'The berry bush by the copse (3 cells south) has berries again.',
    'Ada invited you to join the conversation with Ben and Cy (pending invite). town accept / town decline',
    'Cy is joining your conversation. town welcome Cy',
    'Cy joined the conversation (welcomed by you).',
    'You joined the conversation with Ada and Ben (welcomed by Ben). Everyone in it hears what you say.',
    "Nobody made room for you in Ada and Ben's conversation; you stop joining.",
    'Dee declined your invite to join the conversation.',
    'Dee left the conversation; still talking: Ada and Ben.',
    'Everyone else has left the conversation, so it has ended.',
  ]) assert.ok(observed.includes(line), `observe says: ${line}\n${observed}`);
  assert.doesNotMatch(observed, /\d+ ?s\b|\/100/);
  assert.match(still, /Nothing woke you in 1s\.\nStill waiting until Rosa is free\.\n\(2 smaller things held for your next wake\.\)/);
  // The wake: why, the rest by kind, what was heard, you, nearby with what you know, effects.
  for (const line of [
    'Woken: what you were doing has ended and something worth your attention.',
    '  Also: Clover and 2 others came into view.',
    'Heard:',
    '  (and 3 more lines from Rowan)',
    'You: at (4, 4), waiting until Rosa is free (because: I owe her an apology); hunger hungry.',
    '  - Moss — 2 tiles east, free, standing (invite); here since 13:58; you talked at 13:40',
    '  - Rowan — 4 tiles south, talking with Sorrel and 1 other, standing (join-in)',
    '  - berry bush, 3 cells north: bare, still growing',
    'Good to know:',
  ]) assert.ok(observed.includes(line), `the wake says: ${line}\n${observed}`);
  assert.match(looked, /You are: waiting until Rosa is free \(because: I owe her an apology\)\./);
  assert.match(looked, /- Moss \[human player\] — .*\(invite\)/);
  assert.match(looked, /- berry bush, 3 cells north: bare, still growing/);
  assert.match(badWait, /^Usage: town wait until someone comes/);
});
