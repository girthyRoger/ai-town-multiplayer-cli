// The conversation pass (town-hld.38) in the CLI: endings name everyone who was in it and who
// ended it, welcome is offered as soon as someone is joining, and someone in your own
// conversation is never "passing by". A server that doesn't send the new fields (contract 0.4.1)
// is told as before. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('endings name everyone and who ended it; welcome is offered while someone is on the way in; a partner moving into place is not passing by', async () => {
  const named = (...n) => n.map((name) => ({ name }));
  const events = [
    // A group that grew: the last other member left, and the time to reply ran out.
    { kind: 'ended', with: { name: 'Cy' }, reason: 'left', by: 'them', byName: 'Cy', reached: 'talking', group: true, members: named('Cy'), afterLeave: { messages: 0, closed: 'timedOut' } },
    { kind: 'ended', with: { name: 'Ben' }, reason: 'fainted', by: 'them', byName: 'Ben', reached: 'talking', group: true, members: named('Ben') },
    { kind: 'ended', with: { name: 'Ada' }, reason: 'timedOut', by: null, reached: 'talking', group: true, members: named('Ada', 'Ben', 'Cy') },
    // An older server: no members, no byName.
    { kind: 'ended', with: { name: 'Ben' }, reason: 'left', by: 'them', reached: 'talking', group: true },
  ].map((e, i) => ({ seq: i + 1, at: Date.UTC(2026, 11, 18, 14, 0, i), wakes: true, ...e }));
  const person = (name, x, extra) => ({ playerId: `p:${x}`, name, kind: 'player', controlledBy: 'player', description: '', position: { x, y: 4 }, distance: 1, direction: 'east', actions: [], ...extra });
  const talking = {
    serverTime: Date.UTC(2026, 11, 18, 14),
    me: { name: 'Tess', inWorld: true, playerId: 'p:1', position: { x: 4, y: 4 }, moving: false, doing: { kind: 'talking', text: 'talking with Ada' } },
    map: { width: 20, height: 20 }, vision: {},
    players: [
      person('Ada', 5, { status: 'talking', withName: 'you', movement: { kind: 'walking', heading: 'east', relative: 'past' } }),
      person('Moss', 9, { status: 'free', movement: { kind: 'walking', heading: 'east', relative: 'past' } }),
    ],
    places: [], things: [],
    conversation: {
      id: 'c:1', state: 'talking', role: 'inviter', with: { name: 'Ada' }, members: named('Ada'), open: true, messages: [],
      joining: [{ name: 'Sorrel', waiting: false, invited: false }, { name: 'Rowan', waiting: false, invited: false, welcomed: true, welcomedBy: 'Ada' }],
    },
    invites: [], myInvite: null, left: [], endings: [], lastConversation: null,
    eventLog: { last: 0, delivered: 0, following: false },
  };
  const after = {
    ...talking,
    me: { ...talking.me, doing: { kind: 'nothing', text: 'doing nothing' } },
    conversation: null,
    lastConversation: { id: 'c:1', with: { name: 'Ben' }, byName: 'Ben', members: named('Ben', 'Cy'), role: 'inviter', reached: 'talking', reason: 'left', by: 'them', numMessages: 11 },
  };
  let look = talking;
  const server = http.createServer(async (req, res) => {
    // No sync connection here (town-v4u.10): the CLI asks as it did before.
    if (req.headers.upgrade) return res.writeHead(404).end();
    let body = '';
    for await (const c of req) body += c;
    const fn = `town:${req.url.split('/api/run/town/')[1]}`;
    const value = {
      'town:listen': { status: 'ok', events, inWorld: true, worldId: 'w', upTo: events.length, more: false, wake: { reasons: ['activityEnded'], why: events, more: [], heard: [], talking: [], needs: {}, effects: [] } },
      'town:look': look,
      'town:welcome': { name: 'Rowan', arrived: false, welcomedBy: 'Ada' },
    }[fn] ?? null;
    res.end(JSON.stringify({ status: 'success', value }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-conversations-'));
  const url = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url, signIn: url, accessToken: 'tat_test', refreshToken: `trt_${'0'.repeat(64)}`, accessExpires: Date.now() + 3600_000,
    character: 'Tess', owner: 'tess@example.com',
  }));
  const town = (...args) => new Promise((resolve) => execFile(process.execPath, [fileURLToPath(new URL('../town.mjs', import.meta.url)), ...args],
    { env: { ...process.env, CLAUDECODE: '', TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '', TZ: 'UTC' } }, (e, out, err) => resolve(out + err)));

  const looked = await town('status');
  const welcomed = await town('welcome', 'Rowan');
  const observed = await town('observe', '--timeout', '1');
  look = after;
  const later = await town('status');
  server.close();

  // Sorrel is joining in and nobody has welcomed her; Rowan is welcomed already, by Ada.
  // Status shows who is joining under Conversation, and offers
  // the welcome that is still owed as a command that runs as printed.
  assert.match(looked, /^You: Tess, at \(4, 4\), talking with Ada\.$/m);
  assert.match(looked, /^Conversation: with Ada\. Nobody has spoken yet; you speak first\.\n  Sorrel +walking over to join +not yet welcomed\n  Rowan +walking over to join +welcomed by Ada$/m, looked);
  assert.match(looked, /^Next:\n  town say "…" +speak to Ada\n  town welcome Sorrel +let Sorrel in on arriving\n  town wait +block until someone speaks\n  town leave +leave the conversation$/m, looked);
  assert.ok(!looked.includes('town welcome Rowan'), 'no welcome is owed to someone already welcomed');
  assert.match(looked, /^In view:\n  Ada +1 cell east +talking with you, moving into place\n  Moss +1 cell east +free, walking east, passing by$/m);
  assert.ok(!looked.includes('human player'), 'status does not say who plays a character');
  assert.match(welcomed, /^Ada has already welcomed Rowan: Rowan joins on arriving\.\nYou: [^\n]*\nCan do: [^\n]*\nSince your last command:\n  #1 14:00:00  The conversation is over/);
  for (const line of [
    'The conversation is over: Cy was the last to leave.',
    'Ben fainted from hunger, so the conversation has ended.',
    'The conversation with Ada, Ben and Cy went quiet and ended.',
    'Everyone else has left the conversation, so it has ended.',
  ]) assert.ok(observed.includes(line), `observe says: ${line}\n${observed}`);
  assert.match(observed, /^\[\d\d:\d\d:\d\d\] Woken: what you were doing has ended\.\n  #1 14:00:00  The conversation is over/);
  // How the last conversation ended stays on status, under Conversation (town-ol3.7).
  assert.ok(later.includes('Conversation: none. Your last: a conversation with Ben and Cy, 11 messages, Ben left.'), later);
});
