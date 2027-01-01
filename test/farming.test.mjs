// From soil to bread in the CLI (epic town-ryd in the server repository; story town-ryd.8): the nine
// commands and their other names, what status shows of stacks, fields, water, barrels, windmills and
// ovens, the sentence each new event gets, help, an older server, and the whole chain played from
// what is on the screen. Replies and refusals are the server's own (convex/town.test.ts there).
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, farm } from '../tools/standin.mjs';
import { COMMANDS, SECOND_NAMES, TOPICS, indexText, commandText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const MILL = { id: 'mill', name: 'the windmill' }, COPSE = { id: 'copse', name: 'the copse' }, POND = { id: 'pond', name: 'the pond' };
const stack = (kind, count, over = {}) => ({ id: `stack:${kind}`, kind, state: 'on the ground', count, distance: 3, direction: 'north', near: COPSE, actions: [], ...over });
const field = (states, over = {}) => ({ id: 'soil:6,4', kind: 'tilled soil', state: 'tilled', tiles: Object.values(states).reduce((a, b) => a + b, 0), states, distance: 1, direction: 'east', near: COPSE, actions: [], plots: [], ...over });
const thing = (kind, over = {}) => ({ id: `${kind}:1`, kind, distance: 1, direction: 'south', near: POND, actions: [], ...over });
const doing = (kind, over = {}) => view({ ...over, me: { doing: { kind, text: kind }, needs: { hunger: 'fine' }, ...over.me } });
const once = async (scene, argv) => {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  const seen = s.seen;
  s.close();
  return { ...r, seen };
};
const sent = (r, fn) => { const { token, contract, ...args } = r.seen.find((c) => c.fn === fn).args; return args; };
const refused = async (argv, refuse, before = view(), fn = argv[0]) => {
  const r = await once({ before, calls: { [fn]: { refuse } } }, argv);
  assert.equal(r.code, 1, `town ${argv.join(' ')}: ${r.out}${r.err}`);
  assert.equal(r.out, '');
  return r.err.trimEnd().split('\n');
};

test('grab, drop and put say what was taken, put and left, in the one layout', async () => {
  const grabbed = await once({ before: view(), after: view({ players: [], things: [stack('wheat', 8, { distance: 1, actions: ['grab'] })], me: { carrying: { kind: 'wheat', count: 12 } } }),
    calls: { grab: { kind: 'wheat', taken: 12, left: 8, holding: { kind: 'wheat', count: 12 } } } }, ['grab', 'wheat', '12']);
  assert.equal(grabbed.code, 0, grabbed.err);
  assert.deepEqual(sent(grabbed, 'grab'), { kind: 'wheat', count: 12 });
  assert.equal(grabbed.out, [
    'You took 12 wheat; 8 left there.',
    'You: Ada, at (4, 4), doing nothing, carrying 12 wheat; hungry.',
    'Next:',
    '  town grab wheat      take wheat into your arms',
    '  town move the pond   walk there, 11 cells south',
    '  town drop            put the wheat you carry on the ground, where you stand',
    '  town move <x> <y>    walk to any cell',
    '  town wait            block until something happens; this keeps you in the town',
    '',
  ].join('\n'));
  // A count alone, and nothing at all, are sent as typed: the server picks the stack.
  const reply = { grab: { kind: 'wheat', taken: 5, left: 0, holding: { kind: 'wheat', count: 5 } } };
  const five = await once({ before: view(), calls: reply }, ['grab', '5']);
  assert.deepEqual(sent(five, 'grab'), { count: 5 });
  assert.match(five.out, /^You took 5 wheat; none is left there\.\n/);
  assert.deepEqual(sent(await once({ before: view(), calls: reply }, ['grab']), 'grab'), {});

  const first = async (argv, value, fn = argv[0]) => { const r = await once({ before: view(), calls: { [fn]: value } }, argv); assert.equal(r.code, 0, r.err); return [r.out.split('\n')[0], sent(r, fn)]; };
  const water = (count) => ({ kind: 'water', count });
  assert.deepEqual(await first(['grab', 'water'], { kind: 'water', taken: 2, holding: water(2) }), ['You filled 2 buckets with water.', { kind: 'water' }]);
  assert.deepEqual(await first(['grab', 'water'], { kind: 'water', taken: 1, holding: water(2), from: 'barrel', state: 'nearly full' }), ['You filled 1 bucket with water from the barrel. The barrel is now nearly full.', { kind: 'water' }]);
  assert.deepEqual(await first(['drop', '5'], { kind: 'wheat', put: 5, onTile: 17, holding: { kind: 'wheat', count: 7 } }), ['You put down 5 wheat where you stand; 17 lie there now. You still carry 7 wheat.', { count: 5 }]);
  assert.deepEqual(await first(['drop'], { kind: 'wheat', put: 5, onTile: 5, holding: null }), ['You put down 5 wheat where you stand.', {}]);
  assert.deepEqual(await first(['drop'], { kind: 'water', put: 2, onTile: 0, holding: null, spilled: true, text: 'You tipped out 2 water: it is gone.' }), ['You tipped out 2 water: it is gone.', {}]);
  assert.deepEqual(await first(['put'], { kind: 'water', put: 1, into: 'barrel', state: 'full', holding: water(1) }), ['You put 1 water into the barrel. The barrel is now full. You still carry 1 water.', {}]);
  assert.deepEqual(await first(['put', 'barrel'], { kind: 'water', put: 2, into: 'barrel', state: 'some water', holding: null }), ['You put 2 water into the barrel. The barrel now has some water.', { kind: 'barrel' }]);
  assert.deepEqual(await first(['put', 'into', 'the', 'oven', '3'], { kind: 'flour', put: 3, into: 'oven', state: 'free', holds: ['flour'], holding: null }), ['You put 3 flour into the oven. The oven now has flour.', { kind: 'the oven', count: 3 }]);
  // As JSON, the server's reply beside the view.
  const json = JSON.parse((await once({ before: view(), calls: reply }, ['grab', '--json'])).out);
  assert.deepEqual([json.ok, json.taken, json.left, json.holding], [true, 5, 0, { kind: 'wheat', count: 5 }]);
  assert.ok(json.look.me && json.next.length);
});

test('till, plant, harvest, mill, bake and eat bread start an activity, as eating at a bush does', async () => {
  const start = async (argv, kind, value, me = {}) => {
    const r = await once({ before: view(), after: doing(kind, { me }), calls: { [argv[0]]: value } }, [...argv, '--because', 'for bread']);
    assert.equal(r.code, 0, r.err);
    const { because, ...args } = sent(r, argv[0]);
    assert.equal(because, 'for bread');
    assert.ok(r.out.endsWith(`\nYou: Ada, at (4, 4), ${kind}.\nNext:\n  town wait   block until you stop ${kind}\n  town stop   stop ${kind}\n`), r.out);
    return [r.out.split('\n')[0], args];
  };
  assert.deepEqual(await start(['till', 'north', 'west'], 'tilling', { x: 3, y: 3, direction: 'north-west', already: false }),
    ['You start tilling the cell to the north-west, (3, 3). You are told when it is done; if you move, talk or stop before that, no soil is made.', { direction: 'north-west' }]);
  assert.match((await start(['till'], 'tilling', { x: 4, y: 4, direction: null, already: false }))[0], /^You start tilling the cell you stand on, \(4, 4\)\./);
  assert.deepEqual(await start(['plant', 'wheat'], 'planting', { crop: 'wheat', tiles: 6, already: false }),
    ['You start sowing wheat in the bare soil of your field (6 cells), one cell after another. You are told when you stop, and why; what is sown by then stays sown.', { crop: 'wheat' }]);
  assert.deepEqual((await start(['plant'], 'planting', { crop: 'wheat', tiles: 1, already: true })), ['You are already planting.', {}]);
  assert.deepEqual(await start(['harvest'], 'harvesting', { tiles: 1, already: false }),
    ['You start reaping what is ripe in your field (1 cell) into your arms. You are told when you stop, and why; what is reaped by then is yours.', {}]);
  assert.deepEqual(await start(['mill'], 'milling', { count: 12, already: false }),
    ['You start milling 12 wheat. You are told when it is done; if you move, talk or stop before that, it is still wheat.', {}]);
  assert.deepEqual(await start(['bake', '2'], 'baking', { count: 2, already: false }),
    ['You start baking 2 bread, one after another, into your arms. You are told when you stop, and why; what is baked by then is yours.', { count: 2 }]);
  assert.match((await start(['bake'], 'baking', { count: null, already: false }))[0], /^You start baking bread, one after another/);

  const bread = await once({ before: view(), after: view({ me: { eating: { kind: 'bread' }, doing: { kind: 'eating', text: 'eating bread' }, carrying: { kind: 'bread', count: 2, freshness: 'stale' } } }), calls: { eat: { kind: 'bread', already: false } } }, ['eat', 'bread']);
  assert.deepEqual(sent(bread, 'eat'), { food: 'bread' });
  assert.match(bread.out, /^You start eating a bread\.[^\n]*untouched\.\nYou: Ada, at \(4, 4\), eating bread, carrying 2 bread \(stale\); hungry\.\nNext:\n  town wait   block until you stop eating\n  town stop   stop eating\n$/);

  // town stop ends work as it ends a meal.
  const stopped = await once({ before: doing('baking'), after: view(), calls: { stop: null } }, ['stop']);
  assert.match(stopped.out, /^Stopped at \(4, 4\)\.\n/);
});

test('a refusal is in the CLI\'s words, with a command that works for each way out', async () => {
  // Where the server points, the walk there; then the command it names.
  assert.deepEqual(await refused(['grab', 'wheat'], "There's no wheat within reach. Nearest: a stack of 12 wheat 3 cells north, by the mill."),
    ["error: There's no wheat in reach. Nearest: a stack of 12 wheat 3 cells north, by the mill.", 'hint: town move wheat    walks to it']);
  assert.deepEqual((await refused(['grab', 'water'], "There's no water within reach. Nearest: water 4 cells north, by the pond.")).slice(1), ['hint: town move water    walks to it']);
  assert.deepEqual((await refused(['mill'], "There's no windmill within reach. Nearest: the windmill 5 cells east.")).slice(1), ['hint: town move windmill    walks to it']);
  assert.deepEqual((await refused(['bake'], "There's no oven within reach. Nearest: an oven 6 cells north, by the copse.")).slice(1), ['hint: town move oven    walks to it']);
  assert.deepEqual((await refused(['put'], "There's nothing that takes water within reach. Nearest: a barrel 4 cells south, by the copse. town drop tips it out.")).slice(1),
    ['hint: town move barrel    walks to it', '      town drop']);
  // A cell of your own soil in one state is walked to by the name the server gives it.
  assert.deepEqual((await refused(['harvest'], "There's no ripe crop within reach. Nearest: a ripe crop 5 cells south, by the copse.")).slice(1), ['hint: town move ripe crop    walks to it']);
  assert.deepEqual((await refused(['plant'], "There's no bare soil within reach. Nearest: bare soil 2 cells east, by the copse.")).slice(1), ['hint: town move bare soil    walks to it']);
  // Nothing in view: no more than that is said.
  assert.match((await refused(['harvest'], "There's no ripe wheat within reach, and none in view.")).join('\n'), /^error: There's no ripe wheat in reach, and none in view\.\nhint: town status    shows where you are and what you can do$/);
  // Several commands work: each on a line of its own, as it runs.
  assert.deepEqual(await refused(['put'], 'More than one thing within reach takes water. Say which: town put barrel, town put oven.'),
    ['error: More than one thing in reach takes water. Say which: town put barrel, town put oven.', 'hint: town put barrel', '      town put oven']);
  assert.deepEqual((await refused(['put', '1'], 'More than one thing within reach takes water. Say which: town put barrel 1, town put oven 1.')).slice(1), ['hint: town put barrel 1', '      town put oven 1']);
  assert.deepEqual((await refused(['till'], "You need your hands free to till, and you're carrying 2 bread. town drop puts it down.")).slice(1), ['hint: town drop']);
  assert.deepEqual((await refused(['drop'], "There's a stack of 12 wheat where you stand, and a cell holds only one kind of thing."))[0], "error: There's a stack of 12 wheat where you stand, and a cell holds only one kind of thing.");
  assert.deepEqual((await refused(['till', 'north'], 'The cell to the north is tilled soil already.'))[0], 'error: The cell to the north is tilled soil already.');
  assert.deepEqual((await refused(['till', 'up'], '"up" is no direction. Directions: east, west; none for the cell you stand on.')).slice(1), ['hint: town till --help    names the directions']);
  assert.deepEqual((await refused(['bake'], "You can't bake while you're in a conversation. Leave it first.")).slice(1), ['hint: town leave']);

  // What is dropped may be named (contract 0.4.18), and the server refuses what they do not carry.
  assert.equal((await refused(['drop', 'wheat', '5'], "You're not carrying any wheat."))[0], "error: You're not carrying any wheat.");

  // Not understood: nothing is sent, and the hint is what was meant.
  const s = await standin({ before: view() });
  for (const [argv, hint] of [[['put', '2', 'flour', 'in', 'the', 'oven'], 'town put oven 2'], [['mill', '5'], 'town mill'], [['harvest', 'soil'], 'town harvest'],
    [['farm', 'help'], 'town help farming']]) {
    const r = await run(town, s.home, argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.equal(/\nhint: (.*?)(?: {4}.*)?\n$/.exec(r.err)[1], hint);
  }
  assert.deepEqual(s.seen, []);
  s.close();
});

test('eat names its food; without one the refusal prints each command that works', async () => {
  const none = await once({ before: view(), calls: { eat: { refuse: 'Say what to eat. What works here: town eat bread, town eat berries.' } } }, ['eat']);
  assert.deepEqual(sent(none, 'eat'), {});
  assert.equal(none.code, 1);
  assert.equal(none.err, 'error: Say what to eat. What works here: town eat bread, town eat berries.\nhint: town eat bread\n      town eat berries\n');
  assert.deepEqual((await refused(['eat'], "There's nothing to eat within reach. Nearest: a stack of 3 bread 4 cells south, by the copse.")).slice(1), ['hint: town move bread    walks to it']);
  const berries = await once({ before: view(), calls: { eat: { kind: 'berry bush', thingId: 'bush:1', already: false } } }, ['eat', 'berries']);
  assert.deepEqual(sent(berries, 'eat'), { food: 'berries' });
  assert.match(berries.out, /^You start eating at the berry bush\./);
});

test('other names work and are not taught', async () => {
  const names = { grab: [['take'], ['get'], ['pick', 'up']], drop: [['put', 'down']], put: [['pour'], ['fill'], ['load']], plant: [['sow']], harvest: [['reap']] };
  const reply = { grab: { kind: 'wheat', taken: 1, left: 0, holding: null }, drop: { kind: 'wheat', put: 1, onTile: 1, holding: null }, put: { kind: 'water', put: 1, into: 'barrel', state: 'full', holding: null }, plant: { crop: 'wheat', tiles: 1, already: true }, harvest: { tiles: 1, already: true } };
  const words = { grab: ['wheat', '3'], drop: ['3'], put: ['barrel', '1'], plant: ['wheat'], harvest: [] };
  // Taught: everything but the line on a command's own page that lists its other names.
  const taught = playbookText().split('\n').filter((l, i, all) => all[i - 1] !== 'ALSO WORKS AS').join('\n').replaceAll('town take down', '').replaceAll('town pour tea', '').replaceAll('town put down', '').replaceAll('### town pour', '');
  for (const [name, others] of Object.entries(names)) {
    const scene = { before: view(), calls: { [name]: reply[name] } };
    const now = await once(scene, [name, ...words[name]]);
    assert.equal(now.code, 0, now.err);
    for (const other of others) {
      const r = await once(scene, [...other, ...words[name]]);
      assert.equal(r.out, now.out, other.join(' '));
      assert.deepEqual(sent(r, name), sent(now, name));
      assert.ok(!taught.includes(`town ${other.join(' ')}`), `town ${other.join(' ')} is not taught`);
    }
  }
  assert.equal((await once({ before: view() }, ['put', 'down', '--help'])).out.trimEnd(), commandText('drop'));
});

test('status lists each thing on one line, with the commands that work on it now', async () => {
  const things = [
    field({ bare: 3, growing: 4, ripe: 2 }, { actions: ['plant', 'harvest'] }),
    thing('barrel', { state: 'some water', actions: ['grab', 'put barrel'] }),
    thing('water', { distance: 2 }),
    stack('wheat', 12), stack('bread', 3, { freshness: 'stale', distance: 1, actions: ['grab', 'eat bread'] }),
    thing('windmill', { distance: 5, direction: 'east', near: MILL }),
    thing('oven', { state: 'free', holds: ['flour', 'water'], actions: ['put', 'bake bread'] }),
    { id: 'bush:1', kind: 'berry bush', state: 'berries', distance: 1, direction: 'west', near: null, actions: ['eat berries'] },
  ];
  const moss = { playerId: 'p:2', name: 'Moss', distance: 2, direction: 'east', status: 'free', movement: { kind: 'standing' }, actions: [], activity: 'tilling' };
  const rosa = { ...moss, playerId: 'p:3', name: 'Rosa', activity: undefined, carrying: { kind: 'water', count: 2 } };
  const seen = view({ players: [moss, rosa], places: [], things, me: { carrying: { kind: 'bread', count: 1, freshness: 'fresh', actions: ['eat bread'] } } });
  const status = await once({ before: seen }, ['status']);
  const rows = status.out.split('\n').filter((l) => /^  \S/.test(l)).map((l) => l.trim().split(/\s{3,}/));
  assert.deepEqual(rows.slice(0, 10), [
    ['Moss', '2 cells east', 'free, tilling'],
    ['Rosa', '2 cells east', 'free, standing, carrying 2 water'],
    ['tilled soil', '1 cell east, by the copse', '9 cells: 3 bare, 4 growing, 2 ripe (town plant <crop>, town harvest)'],
    ['barrel', '1 cell south, by the pond', 'some water (town grab water, town put barrel)'],
    ['water', '2 cells south, by the pond', 'open water'],
    ['wheat', '3 cells north, by the copse', '12 on the ground'],
    ['bread', '1 cell north, by the copse', '3 on the ground, stale (town grab bread, town eat bread)'],
    ['windmill', '5 cells east, the windmill'],
    ['oven', '1 cell south, by the pond', 'free; holds flour, water (town put oven, town bake bread)'],
    ['berry bush', '1 cell west', 'has berries (town eat berries)'],
  ]);
  assert.match(status.out, /^You: Ada, at \(4, 4\), doing nothing, carrying 1 bread \(fresh\); hungry\.\n/);
  // Next: the same commands, nearest first, each once, then the player's own.
  assert.deepEqual(status.out.split('Next:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]), [
    'town plant <crop>', 'town harvest', 'town grab water', 'town put barrel', 'town grab bread', 'town eat bread', 'town put oven', 'town bake bread',
    'town move water', 'town eat berries', 'town drop', 'town move <x> <y>', 'town wait',
  ]);
  // Hungry with bread at hand: nobody is told there is nothing to eat.
  assert.doesNotMatch((await once({ before: view({ things: [stack('bread', 1)] }) }, ['status'])).out, /no berry bush/);
  // As JSON, the server's own fields.
  const json = JSON.parse((await once({ before: seen }, ['status', '--json'])).out);
  assert.deepEqual([json.things, json.me.carrying, json.players[1].carrying], [things, seen.me.carrying, rosa.carrying]);
  // Another kind of stack underfoot: dropping would be refused, so it is not offered.
  const over = await once({ before: view({ things: [stack('flour', 2, { distance: 0, direction: null })], me: { carrying: { kind: 'wheat', count: 3 } } }) }, ['status']);
  assert.doesNotMatch(over.out, /town drop/);

  // The character sheet says what is carried, with empty arms too; an older server says nothing of it.
  const sheet = async (extra) => (await once({ before: view(), calls: { character: { name: 'Ada', startedAt: 0, description: 'A baker.', timeInTown: 0, inWorld: true, hunger: { state: 'fine' }, ...extra } } }, ['character'])).out;
  assert.match(await sheet({ carrying: { kind: 'wheat', count: 12 } }), /\nCarrying: 12 wheat\n/);
  assert.match(await sheet({ carrying: null }), /\nCarrying: nothing\n/);
  assert.doesNotMatch(await sheet({}), /Carrying/);
});

test('each event of farming has its sentence, in a wake, a watch and the log', async () => {
  const carried = { dropped: { kind: 'wheat', count: 12 } };
  const told = [
    [{ kind: 'tilled', reason: 'done', text: 'You tilled the soil.' }, 'You tilled the soil.'],
    [{ kind: 'planted', tiles: 6, reason: 'done', text: 'You sowed 6 cells. No bare soil is left within reach.' }, 'You sowed 6 cells. No bare soil is left in reach.'],
    [{ kind: 'harvested', tiles: 4, gained: 7, reason: 'armsFull', text: 'You harvested 4 cells: 7 wheat. Your arms have no room for more.' }, 'You harvested 4 cells: 7 wheat. Your arms have no room for more.'],
    [{ kind: 'milled', count: 12, reason: 'moved', text: "You didn't finish milling, and no flour was made. You moved away." }, "You didn't finish milling, and no flour was made. You moved away."],
    [{ kind: 'baked', count: 3, reason: 'noWater', text: 'You baked 3 bread. The water ran out.' }, 'You baked 3 bread. The water ran out.'],
    [{ kind: 'ateBread', reason: 'full', state: 'fine', text: 'You ate a bread, and you are full.' }, 'You ate a bread, and you are full.'],
    [{ kind: 'spoiled', what: 'bread', text: 'Your bread has spoiled.' }, 'Your bread has spoiled.'],
    [{ kind: 'thingChanged', thing: 'the wheat by the copse', change: 'ripe', direction: 'south', cells: 3, text: 'The wheat by the copse is ripe.' }, 'The wheat by the copse (3 cells south) is ripe.'],
    [{ kind: 'activityChanged', with: { name: 'Moss' }, activity: 'tilling', was: 'standing', direction: 'east', cells: 2 }, 'Moss (2 cells east) started tilling.'],
    [{ kind: 'activityChanged', with: { name: 'Moss' }, activity: 'eating bread', was: 'standing', direction: 'east', cells: 2 }, 'Moss (2 cells east) started eating bread.'],
    [{ kind: 'activityChanged', with: { name: 'Moss' }, activity: 'standing', was: 'baking', direction: 'east', cells: 2 }, 'Moss (2 cells east) stopped baking.'],
    [{ kind: 'fainted', ...carried, droppedText: 'You dropped 12 wheat.' }, "You have fainted from hunger; you'll come round after a while. You dropped 12 wheat."],
    [{ kind: 'fellAsleep', on: 'ground', ...carried, text: 'You are exhausted and fall asleep where you stand. You dropped 12 wheat.' }, 'You are exhausted and fall asleep where you stand. You dropped 12 wheat.'],
    [{ kind: 'removed', dropped: { kind: 'water', count: 2 }, droppedText: 'You spilled 2 water.' }, 'You are no longer in the town (removed for being idle). You spilled 2 water.'],
  ];
  const events = told.map(([e], i) => ({ seq: i + 1, at: Date.UTC(2026, 11, 22, 14, 0, i), wakes: true, ...e }));
  const base = { status: 'ok', events: [], upTo: events.length, cursor: 0, worldId: 'w1', inWorld: true, more: false };
  const wake = { reasons: ['activityEnded'], why: events, more: [{ kind: 'spoiled', names: [], others: 0 }], heard: [], talking: [], needs: { hunger: 'fine' } };
  const lines = (out) => out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+  /, ''));
  const expected = told.map(([, text]) => text);
  const waited = await once({ before: view(), calls: { listen: (args) => (args.done ? base : { ...base, events, wake }) } }, ['wait', '--timeout', '1']);
  assert.deepEqual(lines(waited.out), expected);
  assert.match(waited.out, /\n  Also: what you carried spoiled\.\n/);
  // The watch prints the wake, then ends as the player is no longer in the town.
  let reads = 0;
  const watched = await once({ before: view(), calls: { listen: () => (reads++ ? { ...base, inWorld: false } : { ...base, events, wake }) } }, ['watch']);
  assert.deepEqual(lines(watched.out), expected);
  const log = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events } } }, ['log', '-n', '20']);
  assert.deepEqual(lines(log.out), expected);
  // Asked on this contract: on an older one the server leaves these events out.
  assert.equal(log.seen.find((c) => c.fn === 'log').args.contract, '0.4.38');
});

test('going to sleep and leaving the town say what was dropped or spilled', async () => {
  const asleep = view({ me: { asleep: true, sleepingOn: 'ground', canGetUp: true, doing: { kind: 'asleep', text: 'asleep on the ground' } } });
  const slept = await once({ before: view(), after: asleep, calls: { sleep: { on: 'ground', where: 'on the ground', already: false, dropped: { kind: 'wheat', count: 12 } } } }, ['sleep']);
  assert.match(slept.out, /^You go to sleep on the ground\.[^\n]*\nYou dropped 12 wheat\.\nYou: Ada/);
  const left = await once({ before: view(), after: view({ me: { inWorld: false } }), calls: { leaveWorld: { dropped: { kind: 'water', count: 2 }, spilled: true, droppedText: 'You spilled 2 water.' } } }, ['quit']);
  assert.match(left.out, /^You left the town\. You spilled 2 water\.\nNext:/);
});

test('town wait does not take wheat or another crop, as any unknown thing to wait for, and no help mentions it (town-3fb.12)', async () => {
  for (const words of ['until wheat', 'until the wheat', 'until ripe wheat', 'until wheat is ripe', 'until potato', 'until pumpkin']) {
    // The stand-in would take it, as the server does from an older CLI.
    const r = await once({ before: view(), calls: { wait: { waiting: 'until wheat is ripe' } } }, ['wait', ...words.split(' ')]);
    assert.equal(r.code, (await once({ before: view() }, ['wait', 'until', 'tomorrow'])).code);
    assert.match(r.err, new RegExp(`^error: town wait does not know how to wait "${words}"\\.\nusage: town wait`));
    assert.equal(r.seen.filter((c) => c.fn === 'wait').length, 0, 'nothing is sent');
  }
  const idle = { status: 'ok', cursor: 5, events: [], upTo: 5, more: false, held: 0, worldId: 'w1', inWorld: true };
  const berries = await once({ before: view(), calls: { wait: { waiting: 'until the bush has berries' }, listen: idle } }, ['wait', 'until', 'berries', '--timeout', '1']);
  assert.deepEqual([berries.code, sent(berries, 'wait')], [0, { until: 'berries' }]);
  const playbook = fs.readFileSync(new URL('../PLAYBOOK.md', import.meta.url), 'utf8');
  for (const text of [commandText('wait'), topicText('farming'), commandText('plant'), playbook]) {
    assert.doesNotMatch(text, /until (the )?(ripe )?(wheat|potato|pumpkin)|wait[^\n]*wheat/i);
  }
});

test('status shows how far along wheat is in the stage\'s word, and how many cells are at each (town-3fb.12)', async () => {
  const row = async (states) => (await once({ before: view({ things: [field(states)] }) }, ['status'])).out.split('\n').find((l) => l.startsWith('  tilled soil')).trim().split(/\s{3,}/)[2];
  for (const stage of ['sown', 'sprouting', 'growing', 'tall and green', 'turning gold', 'ripe']) assert.equal(await row({ [stage]: 1 }), `1 cell: 1 ${stage}`);
  assert.equal(await row({ bare: 1, sown: 2, sprouting: 1, 'tall and green': 3, 'turning gold': 1, ripe: 1 }), '9 cells: 1 bare, 2 sown, 1 sprouting, 3 tall and green, 1 turning gold, 1 ripe');
});

test('a town without farming says so in one line for each farming command, and nothing happened', async () => {
  // Such a server has no function of that name, or refuses the contract; either way exit 1.
  for (const [name, ...args] of [['grab'], ['drop'], ['put'], ['till'], ['plant', 'wheat'], ['harvest'], ['mill'], ['bake']]) {
    for (const calls of [{}, { [name]: { refuse: { code: 'CONTRACT_UNSUPPORTED', update: 'server', served: ['0.4.4'] } } }]) {
      const r = await once({ before: view(), calls }, [name, ...args]);
      assert.equal(r.code, 1, name);
      assert.equal(r.out, '');
      assert.equal(r.err, "error: This town has no farming yet.\nhint: town --version    this CLI's version and the server's\n");
    }
  }
  // One that has farming, but is older than this CLI: a mismatch, as for every command.
  const behind = await once({ before: view(), calls: { till: { refuse: { code: 'CONTRACT_UNSUPPORTED', update: 'server', served: ['0.4.7', '0.3.0'] } } } }, ['till']);
  assert.deepEqual([behind.code, /it serves 0\.4\.7, 0\.3\.0/.test(behind.err)], [3, true]);
  // Eating is older than farming: there the server is what needs updating, as for every command.
  assert.equal((await once({ before: view(), calls: { eat: { refuse: { code: 'CONTRACT_UNSUPPORTED', update: 'server', served: ['0.4.4'] } } } }, ['eat', 'berries'])).code, 3);
});

test('help teaches the way from soil to bread, as rules: no numbers that cannot be seen, no advice', async () => {
  const topic = topicText('farming');
  // Every command of the chain, in order.
  const chain = ['town till', 'town plant wheat', 'town grab water', 'town water', 'town harvest', 'town mill', 'town put oven', 'town bake', 'town eat bread'];
  const at = chain.map((c) => topic.indexOf(`\n  ${c} `));
  assert.ok(at.every((i) => i > 0), chain.filter((c, i) => at[i] < 0).join(', '));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.match(indexText(), /grab, drop, put, till, plant, water, harvest, pick, mill, bake, fish, chop, cook \(town help farming\)/);
  for (const word of ['farm', 'wheat', 'bread', 'oven']) assert.equal((await once({ before: view() }, ['help', word])).out.trimEnd(), topic);
  const pages = [topic, ...['grab', 'drop', 'put', 'till', 'plant', 'harvest', 'mill', 'bake', 'eat'].map(commandText)].join('\n');
  // No times, yields, meter points or what a barrel or an oven holds.
  assert.doesNotMatch(pages, /\d+ (?:s|sec|second|min|minute|hour|day|week|energy|point)s?\b|\b(?:week|twice|double)\b|\d%/i);
  assert.doesNotMatch(pages, /\b(?:should|better|best|worth|try to|tip:|recommend)\b/i);
  for (const rule of [/Dropping destroys nothing/, /keeps much longer indoors than out/, /A bread is a whole meal/]) assert.match(topic, rule);
  // A bush is half a meal, wherever food is explained (criterion 14).
  assert.match(commandText('eat'), /half a meal/);
  assert.match(topicText('needs'), /half a meal/);
  assert.doesNotMatch(playbookText(), /about one meal|full meal/);
  for (const name of ['grab', 'drop', 'put', 'till', 'plant', 'harvest', 'mill', 'bake', 'eat']) assert.ok(COMMANDS[name].see.includes('town help farming'), name);
  assert.ok(TOPICS.farming && !Object.keys(SECOND_NAMES).includes('farming'));
});

test('from a ripe field to eating bread, each next command is on the screen (cold start)', async () => {
  const s = await standin(farm());
  const help = (await run(town, s.home, ['help', 'farming'])).out;
  let screen = (await run(town, s.home, ['status'])).out;
  const played = [];
  // A command is known when the last screen prints it; a walk, when the screen lists the thing under
  // In view (the last screen that had one) and help says how to walk to it.
  let inView = screen;
  const play = async (command) => {
    const kind = /^town move (.*)$/.exec(command)?.[1];
    if (kind) assert.ok(screen.includes(`  ${command} `) || (new RegExp(`^  ${kind}  `, 'm').test(inView) && help.includes('town move tilled soil (or') && help.includes(kind)), `${command} is not known from:\n${screen}`);
    else assert.ok(new RegExp(`^  ${command}(  |$)`, 'm').test(screen), `${command} is not under Next:\n${screen}`);
    const r = await run(town, s.home, command.replace(/^town /, '').split(' '));
    assert.equal(r.code, 0, `${command}: ${r.err}`);
    screen = r.out;
    if (/\nIn view:\n/.test(screen)) inView = screen;
    played.push(command);
  };
  for (const command of ['town harvest', 'town wait', 'town move windmill', 'town mill', 'town wait', 'town move oven', 'town put oven',
    'town move barrel', 'town grab water', 'town move oven', 'town put oven', 'town bake bread', 'town wait', 'town eat bread', 'town wait']) await play(command);
  assert.match(screen, /You ate a bread, and you are full\. You ate a bread: it lifts your mood somewhat\.\n  #\d+ \S+  You feel content\.\nYou: Ada, at \(\d+, \d+\), doing nothing, carrying 1 bread \(fresh\); content\.\n/);
  // Refused on the way, the player is told what works.
  assert.match((await run(town, s.home, ['eat'])).err, /hint: town eat bread\n$/);
  assert.match((await run(town, s.home, ['mill'])).err, /hint: town move windmill /);
  s.close();
  assert.equal(played.length, 15);
});

test('town sleep is offered with what it does to what you carry', async () => {
  const tired = (carrying) => once({ before: view({ me: { needs: { hunger: 'fine', energy: 'tired' }, ...(carrying ? { carrying } : {}) } }) }, ['status']);
  assert.match((await tired({ kind: 'bread', count: 1 })).out, /town sleep +sleep on the ground, where you stand \(a poor rest\); you put down the bread you carry first\n/);
  assert.match((await tired({ kind: 'water', count: 2 })).out, /town sleep +sleep on the ground, where you stand \(a poor rest\); the water you carry spills first\n/);
  assert.match((await tired()).out, /town sleep +sleep on the ground, where you stand \(a poor rest\)\n/);
});
