// The chest and a store of one's own in it, in the CLI (town-3fb.4 in the server repository).
// Refusals are the server's own. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, farm, SCENES } from '../tools/standin.mjs';
import { TOPICS, NEWS, commandText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
// The stand-in's farm with Ada at (4, 4), and a way to play on it.
const play = async (over = {}) => {
  const f = farm({ at: { x: 4, y: 4 }, ...over });
  const s = await standin(f);
  return { ...f, s, close: () => s.close(), go: (...argv) => run(town, s.home, argv.length > 1 ? argv : argv[0].split(' ')) };
};
const first = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n')[0]; };
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const row = (r, kind) => r.out.split('\n').find((l) => l.startsWith(`  ${kind} `))?.trim().split(/\s{3,}/);
const refusal = (r) => { assert.deepEqual([r.code, r.out], [1, ''], r.err); return r.err.trimEnd().split('\n'); };
const told = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+ +/, '')); };
const status = 'hint: town status    shows where you are and what you can do';
const wait = ['wait', '--timeout', '1'];

const wheat = (count) => ({ kind: 'wheat', count });
const fresh = (count) => ({ kind: 'bread', count, freshness: 'fresh' });
const CHEST = [4, 5];
const sent = (p, fn) => p.s.seen.filter((c) => c.fn === fn).map(({ args: { token, contract, ...args } }) => args);

test('put and grab move things between the arms and the store, all or a count, and say what is there after', async () => {
  const p = await play({ chest: CHEST, carrying: wheat(12) });
  assert.equal(first(await p.go('put 5')), 'You put 5 wheat into the chest. Your store there now has 5 wheat. You still carry 7 wheat.');
  assert.equal(first(await p.go('put chest')), 'You put 7 wheat into the chest. Your store there now has 12 wheat.');
  assert.equal(first(await p.go('grab wheat 2')), 'You took 2 wheat out of your store in the chest; 10 left in it.');
  assert.equal(first(await p.go('grab wheat from the chest')), 'You took 10 wheat out of your store in the chest; none is left in it.');
  assert.deepEqual(sent(p, 'put'), [{ count: 5 }, { kind: 'chest' }]);
  assert.deepEqual(sent(p, 'grab'), [{ kind: 'wheat', count: 2 }, { kind: 'wheat', from: 'chest' }]);
  p.close();
  // What does not fit stays in the arms; bread is told with its freshness, several kinds together.
  const q = await play({ chest: CHEST, carrying: fresh(5), store: { bread: 12, wheat: 40 } });
  assert.equal(first(await q.go('put')), 'You put 3 bread into the chest. Your store there now has 40 wheat and 15 bread (fresh). You still carry 2 bread (fresh).');
  assert.equal(first(await q.go('grab bread')), 'You took 3 bread out of your store in the chest; 12 left in it.');
  const json = JSON.parse((await q.go('put', '1', '--json')).out);
  assert.deepEqual([json.ok, json.kind, json.put, json.into, json.store], [true, 'bread', 1, 'chest', [wheat(40), fresh(13)]]);
  q.close();
});

test('what is in the store is in status next to the chest, and nowhere else', async () => {
  const p = await play({ chest: [4, 9], carrying: wheat(12), store: { wheat: 40, bread: 3 } });
  assert.deepEqual(row(await p.go('status'), 'chest'), ['chest', '5 cells south, by the bakery']);
  assert.ok(!next(await p.go('status')).some((c) => /chest/.test(c) && c !== 'town move chest'));
  const walked = await p.go('move chest');
  assert.equal(first(walked), 'You are at (4, 8).');
  assert.doesNotMatch(walked.out, /40 wheat|your store:/);
  const near = await p.go('status');
  assert.deepEqual(row(near, 'chest'), ['chest', '1 cell south, by the bakery', 'your store: 40 wheat, 3 bread (fresh) (town put chest, town grab wheat)']);
  // A wake next to it, a conversation's screens and the character sheet do not tell it.
  p.town.startChapter();
  assert.doesNotMatch((await p.go(...wait)).out, /40 wheat|your store:/);
  p.close();
  const none = await once(farm({ at: { x: 4, y: 4 }, chest: CHEST }), ['status']);
  assert.deepEqual(row(none, 'chest'), ['chest', '1 cell south, by the bakery', 'your store: empty']);
});

test('Next offers put and grab only when the server does, naming the ground or the chest when both have it', async () => {
  const both = await once(farm({ at: { x: 4, y: 4 }, chest: CHEST, store: { wheat: 5 }, stacks: [{ kind: 'wheat', count: 3, x: 4, y: 4 }] }), ['status']);
  assert.ok(next(both).includes('town grab wheat from chest') && next(both).includes('town grab wheat from ground'));
  assert.ok(!next(both).includes('town grab wheat') && !next(both).some((c) => c.startsWith('town put')));
  const thing = (actions, store) => ({ id: 'chest:1', kind: 'chest', distance: 1, direction: 'south', near: { id: 'copse', name: 'the copse' }, cells: [[4, 5]], store, actions });
  const offered = async (actions, store = [wheat(5)]) => next(await once({ before: view({ players: [], things: [thing(actions, store)], me: { carrying: wheat(2) } }) }, ['status']));
  assert.deepEqual((await offered([])).filter((c) => /put|grab/.test(c)), []);
  assert.deepEqual((await offered(['put', 'grab wheat'])).filter((c) => /put|grab/.test(c)), ['town put chest', 'town grab wheat']);
});

test('each refusal is shown with its reason, exits 1, and hints only at what is named', async () => {
  const cases = [
    [{ chest: [4, 9], carrying: wheat(1) }, 'put', "There's nothing that takes wheat in reach. Nearest: a chest 5 cells south, by the bakery. town drop puts it down.", 'hint: town move chest    walks to it', '      town drop'],
    [{ chest: [4, 9], carrying: wheat(1) }, 'put chest', "There's no chest in reach. Nearest: a chest 5 cells south, by the bakery. town drop puts it down.", 'hint: town move chest    walks to it', '      town drop'],
    [{ chest: [4, 9] }, 'grab wheat from chest', "There's no chest in reach. Nearest: a chest 5 cells south, by the bakery.", 'hint: town move chest    walks to it'],
    [{}, 'grab wheat from chest', "There's no chest in reach, and none in view.", status],
    [{ chest: CHEST }, 'put', "You're not carrying anything.", status],
    [{ chest: CHEST, carrying: { kind: 'water', count: 2 } }, 'put chest', "A chest takes only wheat, flour and bread, and you're carrying 2 water. town drop tips it out.", 'hint: town drop'],
    [{ chest: CHEST, carrying: wheat(5), store: { wheat: 75 } }, 'put', 'Your store is full of wheat: 75 is as much as it holds.', status],
    [{ chest: CHEST, carrying: wheat(5) }, 'put 6', "You're carrying only 5 wheat.", status],
    [{ chest: CHEST }, 'grab wheat from chest', "There's no wheat in your store.", status],
    [{ chest: CHEST }, 'grab flour', "There's no flour in your store or on the ground in reach, and none in view.", status],
    [{ chest: CHEST, store: { wheat: 40 } }, 'grab wheat 41', 'Your store has only 40 wheat.', status],
    [{ chest: CHEST, store: { wheat: 40 }, carrying: { kind: 'flour', count: 1 } }, 'grab wheat', "You're carrying 1 flour, and you can carry only one kind of thing at a time. town drop puts it down.", 'hint: town drop'],
    [{ chest: CHEST, store: { wheat: 40 }, carrying: wheat(25) }, 'grab wheat', 'Your arms are full: 25 wheat is as much as you can carry.', status],
    [{ chest: CHEST, store: { wheat: 40 } }, 'grab from chest', 'Say what to grab: town grab wheat from chest.', 'hint: town grab wheat from chest'],
    [{ chest: CHEST }, 'grab from chest', "There's nothing to grab from a chest in reach.", status],
    [{ chest: CHEST, store: { wheat: 40 }, stacks: [{ kind: 'wheat', count: 9, x: 4, y: 4 }] }, 'grab wheat 6', "There's wheat in your store and on the ground in reach. Say which: town grab wheat 6 from chest, town grab wheat 6 from ground.", 'hint: town grab wheat 6 from chest', '      town grab wheat 6 from ground'],
    [{ chest: CHEST }, 'grab wheat from oven', '"oven" is nothing you can grab from. What you can grab from: chest, ground.', status],
  ];
  for (const [over, argv, error, ...hints] of cases) {
    const p = await play(over);
    const before = JSON.stringify([p.state.carrying, p.state.store]);
    assert.deepEqual(refusal(await p.go(argv)), [`error: ${error}`, ...hints], argv);
    assert.equal(JSON.stringify([p.state.carrying, p.state.store]), before);
    p.close();
  }
  for (const [argv, fn, text] of [[['put'], 'put', "You are asleep and can't put anything down. town stop wakes you."], [['grab', 'wheat'], 'grab', "You are asleep and can't grab anything. town stop wakes you."]]) {
    assert.deepEqual(refusal(await once({ before: view(), calls: { [fn]: { refuse: text } } }, argv)), [`error: ${text}`, 'hint: town stop']);
  }
  // Nothing after "from", and two numbers, are not understood: nothing is sent.
  for (const argv of [['grab', 'wheat', 'from'], ['grab', 'wheat', '2', 'from', 'chest', '3']]) {
    const r = await once({ before: view() }, argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.err, /\nusage: town grab /);
    assert.ok(!r.seen.some((c) => c.fn === 'grab'));
  }
});

test('bread that spoiled in the store is told at the chest; what a chest is, once', async () => {
  const p = await play({ chest: [4, 9], store: { bread: 3 } });
  p.town.spoil();
  assert.deepEqual(told(await p.go(...wait)), []);
  // The walk ends next to the chest: it is told there, once.
  const walked = await p.go('move chest');
  const wakes = [walked, await p.go(...wait), await p.go(...wait)].map((r) => r.out).join('\n');
  assert.equal(wakes.split('3 bread in your store has spoiled.').length - 1, 1, wakes);
  p.close();
  const q = await play({ chest: CHEST, store: { bread: 3 } });
  q.town.spoil();
  const r = await q.go(...wait);
  assert.deepEqual(told(r), ['3 bread in your store has spoiled.']);
  assert.match(r.out, /\nGood to know:\n  A chest: you have a store of your own in it, for up to 75 wheat, 75 flour and 15 bread\./);
  q.close();
});

test('town move chest walks to it, and is refused when none is in view', async () => {
  const p = await play({ chest: [4, 9] });
  assert.equal((await p.go('move chest')).code, 0);
  assert.equal(p.s.seen.find((c) => c.fn === 'moveTo').args.target, 'chest');
  p.close();
  assert.equal(refusal(await once(farm({}), ['move', 'chest']))[0], "error: You can't see a chest from here.");
});

test("help: the chest's rules are the chest's; put and grab say only that they work on a store in reach", async () => {
  const flat = topicText('chest').replace(/\s+/g, ' ');
  for (const rule of ['Your store in the chest holds up to 75 wheat, 75 flour and 15 bread. It holds no water.', 'Bread keeps in it as it does in a room', 'Nobody else can see into it, put into it or take from it']) assert.ok(flat.includes(rule), rule);
  assert.equal((await once({ before: view() }, ['help', 'chest'])).out.trimEnd(), topicText('chest'));
  for (const name of ['put', 'grab']) {
    const page = commandText(name);
    assert.match(page, /\bstore in reach\b/);
    assert.doesNotMatch(page.replace('town help chest', ''), /\bchest\b|75|\b15\b/);
  }
  assert.doesNotMatch(flat, /\b(?:should|better|best|worth|try to|tip:|recommend|most|goal|aim|win|rich|safe)\b/i);
  assert.ok(playbookText().includes(TOPICS.chest.body.join('\n')));
});
