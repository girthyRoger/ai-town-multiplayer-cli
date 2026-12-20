// A stand-in town server for tests, and a set of scenes to run commands in (test/design.test.mjs).
// Each scene says what `look` shows before and after the command's own call, and what that call
// returns, so one command can run to its end without a real town. `node tools/standin.mjs record
// <town.mjs>` runs every scene's command with --json through the CLI given and prints the keys of
// what it printed: that is how test/fixtures/json-keys-0.9.2.json was recorded from CLI 0.9.2.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MOSS = { playerId: 'p:2', name: 'Moss', description: 'A quiet gardener.', position: { x: 9, y: 4 }, distance: 5, direction: 'east', status: 'free', movement: { kind: 'standing' }, actions: ['invite'], hereSince: 1797728580000 };
const ROSA = { playerId: 'p:3', name: 'Rosa', description: 'Keeps the mill.', position: { x: 4, y: 10 }, distance: 6, direction: 'south', status: 'talking', withName: 'Rowan', movement: { kind: 'standing' }, actions: ['join-in'] };
const BUSH = { id: 'bush:1', kind: 'berry bush', state: 'berries', distance: 8, direction: 'east', near: { id: 'mill', name: 'the east windmill' }, actions: ['eat'] };
const POND = { name: 'the pond', kind: 'open water', description: 'A pond at the foot of the waterfall.', distance: 11, direction: 'south', nearest: { x: 4, y: 15 } };
const withMoss = { playerId: 'p:2', name: 'Moss' };
const line = (author, authorName, text, time) => ({ author, authorName, text, time });

/** What `look` returns: someone doing nothing at (4, 4), Moss, Rosa, a berry bush and the pond in view. */
export function view(over = {}) {
  return {
    serverTime: Date.now(),
    map: { width: 64, height: 48 },
    vision: { players: 12 },
    players: [MOSS, ROSA], places: [POND], things: [BUSH],
    conversation: null, invites: [], myInvite: null, left: [], endings: [], lastConversation: null,
    eventLog: { last: 9, delivered: 5, following: false },
    ...over,
    me: { name: 'Ada', inWorld: true, playerId: 'p:1', position: { x: 4, y: 4 }, moving: false, doing: { kind: 'nothing', text: 'doing nothing' }, needs: { hunger: 'hungry', social: 'fine' }, ...over.me },
  };
}
const talking = (over = {}) => ({
  conversation: { id: 'c:1', state: 'talking', role: 'inviter', with: withMoss, messages: [line('p:1', 'Ada', 'Morning, Moss.', 10), line('p:2', 'Moss', 'Morning, Ada.', 20)], startedAt: Date.now() - 60000, ...over },
  players: [{ ...MOSS, distance: 1, status: 'talking', withName: 'you', actions: [] }, { ...ROSA, actions: [] }], // the server offers no joining while you are in a conversation
  me: { doing: { kind: 'talking', text: 'talking with Moss' }, needs: {} },
});
const idle = { status: 'ok', cursor: 5, events: [], upTo: 5, more: false, held: 0, worldId: 'w1', inWorld: true };
const invited = { seq: 6, at: 1797728700000, kind: 'invited', conversationId: 'c:2', with: withMoss };

// Scenes: `argv` as typed today, `old` as typed with CLI 0.9.2 (when the name changed), `before`
// and `after` for look, `calls` for what each function returns, `stdin` when the command reads it.
export const SCENES = {
  status: { argv: ['status'], old: ['look'], before: view({ lastConversation: { id: 'c:0', with: withMoss, members: [withMoss], reached: 'talking', role: 'inviter', reason: 'left', by: 'them', byName: 'Moss', numMessages: 4 } }) },
  who: { argv: ['who'], before: view() },
  character: { argv: ['character'], before: view(), calls: { character: { name: 'Ada', startedAt: 1797000000000, description: 'A baker.', timeInTown: 720000, inWorld: true, hunger: { state: 'hungry' }, social: { state: 'fine' }, doing: { kind: 'nothing', text: 'doing nothing' } } } },
  doctor: { argv: ['doctor'], old: ['status'], before: view() },
  enter: { argv: ['enter'], old: ['join'], before: view({ me: { inWorld: false } }), after: view(), calls: { join: null } },
  quit: { argv: ['quit'], before: view(), after: view({ me: { inWorld: false } }), calls: { leaveWorld: null } },
  'move to a name': { argv: ['move', 'the', 'pond'], old: ['move', 'to', 'the', 'pond'], before: view(), after: view({ me: { moving: true, destination: { x: 4, y: 14 }, doing: { kind: 'walking', text: 'walking to the pond' } } }),
    calls: { moveTo: { destination: { x: 4, y: 14 }, name: 'the pond', kind: 'place', gap: 0 } } },
  'move to a cell': { argv: ['move', '10', '12'], before: view(), after: view({ me: { moving: true, destination: { x: 10, y: 12 }, doing: { kind: 'walking', text: 'walking to (10, 12)' } } }),
    calls: { move: { reachable: true, destination: { x: 10, y: 12 } } } },
  stop: { argv: ['stop'], before: view({ me: { moving: true, destination: { x: 10, y: 12 }, doing: { kind: 'walking', text: 'walking to (10, 12)' } } }), after: view(), calls: { stop: null } },
  eat: { argv: ['eat'], before: view({ things: [{ ...BUSH, distance: 1 }] }), after: view({ things: [{ ...BUSH, distance: 1, eatenBy: 'you' }], me: { eating: { thingId: 'bush:1', kind: 'berry bush' }, doing: { kind: 'eating', text: 'eating at a berry bush' } } }),
    calls: { eat: { kind: 'berry bush', thingId: 'bush:1' } } },
  invite: { argv: ['invite', 'Moss'], before: view(), after: view({ myInvite: { id: 'c:1', with: withMoss, at: 1 }, me: { moving: true, doing: { kind: 'inviting', text: "waiting for Moss's answer" } } }),
    calls: { invite: { name: 'Moss', playerId: 'p:2' }, listen: idle } },
  accept: { argv: ['accept'], before: view({ invites: [{ id: 'c:2', with: withMoss, at: 1 }] }),
    after: view({ conversation: { id: 'c:2', state: 'accepted', role: 'invitee', with: withMoss, messages: [] }, me: { doing: { kind: 'meeting', text: 'walking over to talk with Moss' }, needs: {} } }),
    calls: { accept: { id: 'c:2', name: 'Moss' }, listen: idle } },
  decline: { argv: ['decline'], before: view({ invites: [{ id: 'c:2', with: withMoss, at: 1 }] }), after: view(), calls: { decline: { id: 'c:2', name: 'Moss' }, listen: idle } },
  say: { argv: ['say', 'How', 'is', 'the', 'garden?'], before: view(talking()),
    after: () => view(talking({ messages: [line('p:1', 'Ada', 'Morning, Moss.', 10), line('p:2', 'Moss', 'Morning, Ada.', 20), line('p:1', 'Ada', 'How is the garden?', 30)] })),
    calls: { say: null, listen: idle } },
  leave: { argv: ['leave'], before: view(talking()), after: view(), calls: { leaveConversation: null, listen: idle } },
  welcome: { argv: ['welcome'], before: view(talking({ joining: [{ name: 'Sorrel', waiting: true }] })), after: view(talking()), calls: { welcome: { name: 'Sorrel', arrived: true }, listen: idle } },
  join: { argv: ['join', 'Rosa'], old: ['join-in', 'Rosa'], before: view(), after: view({ me: { doing: { kind: 'joining', text: 'walking over to join Rosa and Rowan' } } }),
    calls: { joinIn: { members: ['Rosa', 'Rowan'] }, listen: idle } },
  'a quiet wait': { argv: ['wait', '--timeout', '1'], old: ['observe', '--timeout', '1'], before: view({ me: { moving: true, destination: { x: 4, y: 14 }, doing: { kind: 'walking', text: 'walking to the pond', because: 'looking for Sorrel' } } }), calls: { listen: { ...idle, held: 2 } } },
  'a wake': { argv: ['wait', '--timeout', '1'], old: ['observe', '--timeout', '1'], before: view({ invites: [{ id: 'c:2', with: withMoss, at: 1 }], players: [{ ...MOSS, status: 'invited', role: 'inviter', withName: 'you', actions: ['invite'] }] }),
    calls: { listen: (args) => (args.done ? idle : { ...idle, events: [{ ...invited, wakes: true }], upTo: 6,
      wake: { reasons: ['salient'], why: [invited], more: [{ kind: 'outOfView', names: ['Sorrel'], others: 0 }], heard: [], talking: [], needs: { hunger: 'hungry', social: 'fine' }, effects: ['Talking with someone keeps loneliness away: town invite <name> asks a person in view to talk; town join-in <name> joins a conversation already going.'] } }) } },
  remember: { argv: ['remember', 'Moss', 'grows', 'beans'], before: view(), calls: { remember: { text: 'Moss grows beans', importance: 'notable', place: null, people: ['Moss'] } } },
  recall: { argv: ['recall'], before: view(), calls: { recall: { by: 'all', memories: [{ text: 'Moss grows beans', importance: 'notable', inTownAgoMs: 60000, keptAt: 1797728700000, place: null, people: ['Moss'] }] } } },
};

/** A stand-in server playing `scene`: look is `before` until the command's own call, then `after`. */
export async function standin(scene) {
  let acted = false;
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { args } = JSON.parse(body || '{}');
    const fn = req.url.split('/api/run/town/')[1];
    seen.push({ fn, args });
    const reply = (value) => res.end(JSON.stringify({ status: 'success', value }));
    if (fn === 'look') {
      const v = acted && scene.after ? scene.after : scene.before;
      return reply(typeof v === 'function' ? v() : v);
    }
    if (fn === 'heartbeat') return reply(null);
    if (fn === 'version') return reply({ compatible: true, contracts: ['0.4.3'], server: { version: '0.9.0', build: 'test' }, signIn: null });
    const calls = scene.calls || {};
    if (!(fn in calls)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ status: 'error', errorMessage: `Could not find public function for 'town:${fn}'` }));
    }
    const value = typeof calls[fn] === 'function' ? calls[fn](args) : calls[fn];
    // { refuse: '<text>' }: the town says no, as a ConvexError does.
    if (value?.refuse) { res.statusCode = 400; return res.end(JSON.stringify({ status: 'error', errorMessage: 'Uncaught ConvexError', errorData: value.refuse })); }
    if (fn !== 'listen' && fn !== 'log') acted = true;
    reply(value);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // A test that fails before it closes its town must not keep the test run from ending.
  server.unref();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-standin-'));
  const url = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url, signIn: url, character: 'Ada', owner: 'ada@local.invalid', taught: true, accessToken: `tat_${'a'.repeat(64)}`,
    refreshToken: `trt_${'b'.repeat(64)}`, accessExpires: Date.now() + 3600_000, renewedAt: Date.now(),
  }));
  return { url, home, seen, reset: () => { acted = false; }, close: () => { server.close(); fs.rmSync(home, { recursive: true, force: true }); } };
}

/** Run a CLI in a folder: { code, out, err }. */
export function run(town, home, argv, { stdin } = {}) {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [town, ...argv],
      { env: { ...process.env, TOWN_HOME: home, TOWN_CONFIG_DIR: path.join(home, 'cfg'), TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '', TOWN_RELEASES_URL: 'http://127.0.0.1:1/releases' } },
      (e, out, err) => resolve({ code: e ? e.code ?? 1 : 0, out, err }));
    child.stdin.end(stdin ?? '');
  });
}

// The keys of a JSON value, as paths ("look.me.position.x"); array items share one path ("events[]").
export function keysOf(value, prefix = '', found = new Set()) {
  if (Array.isArray(value)) { for (const v of value) keysOf(v, `${prefix}[]`, found); return found; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { const p = prefix ? `${prefix}.${k}` : k; found.add(p); keysOf(v, p, found); }
  }
  return found;
}

// node tools/standin.mjs record <path to a town.mjs>: the keys each scene's command prints with --json.
if (process.argv[2] === 'record' && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const town = path.resolve(process.argv[3]);
  const recorded = {};
  for (const [name, scene] of Object.entries(SCENES)) {
    const s = await standin(scene);
    const r = await run(town, s.home, [...(scene.old ?? scene.argv), '--json']);
    s.close();
    try { recorded[name] = [...keysOf(JSON.parse(r.out))].sort(); } catch { recorded[name] = { failed: (r.err || r.out).trim().split('\n')[0] }; }
  }
  console.log(JSON.stringify(recorded, null, 1));
}
