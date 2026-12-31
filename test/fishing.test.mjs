// Fishing in the CLI (town-8lk.1 in the server repository): the spot in status, town fish, what is told of
// it, and raw fish wherever goods are named. Refusals and events are the server's own words. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, chest, idle, run, spot, standin, view } from '../tools/standin.mjs';
import { COMMANDS, NEWS, TOPICS, commandText, indexText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
const row = (r, kind) => r.out.split('\n').find((l) => l.startsWith(`  ${kind} `))?.trim().split(/\s{3,}/);
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const sent = (r, fn) => r.seen.filter((c) => c.fn === fn).map(({ args: { token, contract, ...args } }) => args);
const FISH = (count, freshness = 'fresh') => ({ kind: 'raw fish', count, freshness });
const FISHING = { doing: { kind: 'fishing', text: 'fishing' } };
const status = (things, me = {}) => once({ before: view({ things, me }) }, ['status']);

test('town fish starts to fish, says what will be told, and sends the reason; it takes no other word (town-8lk.1 criteria 1, 3)', async () => {
  const r = await once(SCENES.fish, ['fish', '--because', 'for supper']);
  assert.equal(r.out.split('\n')[0], 'You start fishing. You are told of each raw fish you catch, and when you stop, and why; what is caught by then is yours.');
  assert.deepEqual(sent(r, 'fish'), [{ because: 'for supper' }]);
  assert.equal(r.seen.find((c) => c.fn === 'fish').args.contract, '0.4.36');
  assert.match(r.out, /^You: Ada, at \(4, 4\), fishing/m);
  assert.ok(next(r).includes('town wait') && next(r).includes('town stop'), r.out);
  assert.equal((await once(SCENES.fish, ['fish', 'raw', 'fish'])).code, 0);
  assert.equal((await once({ ...SCENES.fish, calls: { fish: { already: true } } }, ['fish'])).out.split('\n')[0], 'You are already fishing.');
  const odd = await once(SCENES.fish, ['fish', '3']);
  assert.deepEqual([odd.code, sent(odd, 'fish')], [2, []]);
  assert.match(odd.err, /^error: town fish takes no "3": it catches raw fish, one after another\.\n/);
});

test('status shows a spot in view, free or in use and by whom; Next has fish on it, and the walk when off it (town-8lk.1 criteria 1, 2)', async () => {
  const on = await status([spot({ actions: ['fish'] })]);
  assert.deepEqual(row(on, 'fishing spot'), ['fishing spot', 'right here, by the pond', 'free (town fish)']);
  assert.ok(next(on).includes('town fish') && !next(on).includes('town move fishing spot'), on.out);
  // Next to it is not on it.
  const beside = await status([spot({ distance: 1, direction: 'north' })]);
  assert.deepEqual(row(beside, 'fishing spot'), ['fishing spot', '1 cell north, by the pond', 'free']);
  assert.ok(next(beside).includes('town move fishing spot') && !next(beside).includes('town fish'), beside.out);
  const used = await status([spot({ distance: 1, direction: 'north', state: 'in use', fisher: 'Moss' })]);
  assert.equal(row(used, 'fishing spot')[2], 'in use: Moss is fishing there');
  assert.ok(!next(used).includes('town fish'), used.out);
  const mine = await status([spot({ state: 'in use', fisher: 'you' })], FISHING);
  assert.equal(row(mine, 'fishing spot')[2], 'in use: you are fishing there');
  assert.ok(next(mine).includes('town stop') && !next(mine).includes('town fish'), mine.out);
});

test('each refusal is shown with its reason and exits 1, with the walk or the command it names (town-8lk.1 criteria 1, 2, 6, 7)', async () => {
  for (const [argv, refuse, hint] of [
    [['fish'], "You're not at a fishing spot. Nearest: a fishing spot 4 cells north, by the pond.", 'town move fishing spot    walks to it'],
    [['fish'], 'Moss is fishing here.', 'town status    shows where you are and what you can do'],
    [['fish'], "You're carrying 3 wheat, and what you catch goes into your arms, which hold only one kind of thing at a time. town drop puts it down.", 'town drop'],
    [['fish'], "You can't fish while you're in a conversation. Leave it first.", 'town leave'],
    [['eat', 'raw', 'fish'], "Raw fish can't be eaten.", 'town status    shows where you are and what you can do'],
  ]) {
    const r = await once({ before: view(), calls: { [argv[0]]: { refuse } } }, argv);
    assert.deepEqual([r.code, r.out, r.err], [1, '', `error: ${refuse}\nhint: ${hint}\n`]);
  }
  const older = await once({ before: view(), served: ['0.4.11', '0.3.0', '0.2.1'], lacks: ['fish'] }, ['fish']);
  assert.deepEqual([older.code, older.out], [3, '']);
});

test('a catch and the end of fishing are told in a wake, in the log, and as a line when there is more (town-8lk.1 criterion 5)', async () => {
  const caught = { seq: 6, at: 1, wakes: true, kind: 'caught', what: 'raw fish', count: 3, text: 'You caught a raw fish. You carry 3 raw fish.' };
  const fished = { seq: 7, at: 2, wakes: true, kind: 'fished', count: 3, reason: 'stopped', text: 'You are no longer fishing. You caught 3 raw fish. You stopped.' };
  const wake = { reasons: ['activityEnded'], why: [caught, fished], more: [{ kind: 'caught', names: [], others: 0 }, { kind: 'fished', names: [], others: 0 }], heard: [], talking: [], needs: {}, effects: [] };
  const r = await once({ before: view({ me: { carrying: FISH(3) } }), calls: { listen: (args) => (args.done ? idle : { ...idle, events: [caught, fished], upTo: 7, wake }) } }, ['wait', '--timeout', '1']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /  #6 \S+  You caught a raw fish\. You carry 3 raw fish\.\n  #7 \S+  You are no longer fishing\. You caught 3 raw fish\. You stopped\.\n/);
  assert.match(r.out, /you caught a raw fish.*your fishing ended/s);
  assert.match(r.out, /carrying 3 raw fish \(fresh\)/);
  const log = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events: [caught, fished] } } }, ['log']);
  assert.match(log.out, /You caught a raw fish\. You carry 3 raw fish\./);
});

test('raw fish is named in two words wherever goods are, and as fish (town-8lk.1 criterion 7)', async () => {
  const carried = { before: view({ me: { carrying: FISH(2) } }) };
  const grab = await once({ before: view(), calls: { grab: { kind: 'raw fish', taken: 2, left: 0, holding: FISH(2) } } }, ['grab', 'raw', 'fish', '2']);
  assert.deepEqual([sent(grab, 'grab'), grab.out.split('\n')[0]], [[{ kind: 'raw fish', count: 2 }], 'You took 2 raw fish; none is left there.']);
  const out = await once({ before: view({ things: [chest(['store'])] }), calls: { withdraw: { kind: 'raw fish', withdrawn: 2, from: 'chest', store: { kind: 'raw fish', count: 1, holds: 15, freshness: 'fresh' }, holding: FISH(2) } } }, ['withdraw', 'raw', 'fish', '2']);
  assert.deepEqual([sent(out, 'withdraw'), out.out.split('\n')[0]], [[{ kind: 'raw fish', count: 2 }], 'You took 2 raw fish out of your store in the chest. It now has raw fish 1 of 15 (fresh). You carry 2 raw fish (fresh).']);
  for (const typed of ['Moss 2 raw fish for 3 coins', 'Moss raw fish 2 for coins 3']) {
    const r = await once({ ...carried, calls: { trade: { did: 'offered', with: 'Moss', text: 'You offer Moss 2 fresh raw fish for 3 coins.' }, listen: idle } }, ['trade', ...typed.split(' ')]);
    assert.deepEqual(sent(r, 'trade'), [{ what: 'offer', name: 'Moss', give: [{ what: 'raw fish', count: 2 }], want: [{ what: 'coins', count: 3 }] }], typed);
  }
  const lying = await status([{ id: 'stack:5,4', kind: 'raw fish', count: 2, freshness: 'stale', state: 'on the ground', distance: 1, direction: 'east', nearest: { x: 5, y: 4 }, cells: [[5, 4]], actions: ['grab'] }]);
  assert.match(lying.out, /raw fish +1 cell east +2 on the ground, stale \(town grab raw fish\)/);
  assert.ok(next(lying).includes('town grab raw fish'));
});

test('help: town fish, one line in How to play, and the news; rules only (town-8lk.1 criteria 8, 9, 14)', async () => {
  const page = commandText('fish').replace(/\s+/g, ' ');
  for (const rule of ['One person fishes at a spot at a time.', 'It cannot be eaten.', 'It keeps longer in a room than out in the town.', 'A conversation does not end it: whoever talks with you comes to you', 'It needs no tool']) assert.ok(page.includes(rule), rule);
  assert.ok(TOPICS.play.body.join(' ').replace(/\s+/g, ' ').includes('9. A fishing spot is ground at the edge of the water. Standing on one, town fish catches raw fish into your arms (town fish --help).'));
  assert.match(topicText('coins'), /It does not buy raw fish, berries, planks, or anything made of wood or metal\./);
  assert.match(indexText(), /mill, bake, fish, chop, cook \(town help farming\)/);
  assert.doesNotMatch(page, /\b(?:should|better|best|worth|try to|tip:|recommend|goal|aim|win|rich|safe)\b/i);
  assert.deepEqual(NEWS.find(([v]) => v === '0.17')[2], ['town fish --help', 'town chop --help', 'town cook --help', 'town help needs']);
  assert.ok(COMMANDS.fish && playbookText().includes('### town fish\n'));
  for (const word of ['fishing', 'raw fish']) assert.equal((await once({ before: view() }, ['help', ...word.split(' ')])).out.trimEnd(), topicText('farming'));
});
