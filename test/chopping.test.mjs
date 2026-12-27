// Cutting trees, and wood, in the CLI (town-8lk.2 in the server repository): the tree and the stump in status, town
// chop, what is told of it, and wood wherever goods are named. Refusals and events are the server's own words. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, chest, idle, run, standin, stump, tree, view } from '../tools/standin.mjs';
import { COMMANDS, NEWS, TOPICS, commandText, indexText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
const row = (r, kind) => r.out.split('\n').find((l) => l.startsWith(`  ${kind} `))?.trim().split(/\s{3,}/);
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const sent = (r, fn) => r.seen.filter((c) => c.fn === fn).map(({ args: { token, contract, ...args } }) => args);
const WOOD = (count) => ({ kind: 'wood', count });
const CHOPPING = { doing: { kind: 'chopping', text: 'chopping' } };
const status = (things, me = {}) => once({ before: view({ things, me }) }, ['status']);

test('town chop starts to cut, says what will be told, and sends the reason; it takes no other word (town-8lk.2 criterion 1)', async () => {
  const r = await once(SCENES.chop, ['chop', '--because', 'for a house']);
  assert.equal(r.out.split('\n')[0], 'You start cutting the tree down. You are told when it is down; if you move, talk or stop before that, it still stands.');
  assert.deepEqual(sent(r, 'chop'), [{ because: 'for a house' }]);
  assert.equal(r.seen.find((c) => c.fn === 'chop').args.contract, '0.4.18');
  assert.match(r.out, /^You: Ada, at \(4, 4\), chopping/m);
  assert.ok(next(r).includes('town wait') && next(r).includes('town stop'), r.out);
  for (const words of [['tree'], ['down', 'the', 'tree'], ['the', 'tree']]) assert.equal((await once(SCENES.chop, ['chop', ...words])).code, 0, words.join(' '));
  assert.equal((await once({ ...SCENES.chop, calls: { chop: { already: true } } }, ['chop'])).out.split('\n')[0], 'You are already cutting a tree down.');
  const odd = await once(SCENES.chop, ['chop', '3']);
  assert.deepEqual([odd.code, sent(odd, 'chop')], [2, []]);
  assert.match(odd.err, /^error: town chop takes no "3": it cuts down the tree next to you\.\n/);
});

test('status shows a tree in reach, with chop, or who cuts it; and a stump as one, with nothing to do at it (town-8lk.2 criteria 1, 3)', async () => {
  const by = await status([tree({ actions: ['chop'] })]);
  assert.deepEqual(row(by, 'tree'), ['tree', '1 cell north, by the copse', 'standing (town chop)']);
  assert.ok(next(by).includes('town chop'), by.out);
  const taken = await status([tree({ state: 'being cut down', chopper: 'Moss' })]);
  assert.equal(row(taken, 'tree')[2], 'Moss is cutting it down');
  assert.ok(!next(taken).includes('town chop'), taken.out);
  const mine = await status([tree({ state: 'being cut down', chopper: 'you' })], CHOPPING);
  assert.equal(row(mine, 'tree')[2], 'you are cutting it down');
  assert.ok(next(mine).includes('town stop') && !next(mine).includes('town chop'), mine.out);
  const felled = await status([stump({ distance: 4 })]);
  assert.deepEqual(row(felled, 'stump'), ['stump', '4 cells north, by the copse']);
  assert.ok(!next(felled).some((c) => /chop|stump/.test(c)), felled.out);
});

test('each refusal is shown with its reason and exits 1, with the walk or the command it names (town-8lk.2 criteria 1, 3)', async () => {
  for (const [refuse, hint] of [
    ["There's no tree within reach. Nearest: a tree 4 cells north, by the copse.", 'town move tree    walks to it'],
    ["There's no tree within reach, and none in view.", 'town status    shows where you are and what you can do'],
    ['Moss is cutting this tree down.', 'town status    shows where you are and what you can do'],
    ["You can't chop while you're in a conversation. Leave it first.", 'town leave'],
  ]) {
    const r = await once({ before: view(), calls: { chop: { refuse } } }, ['chop']);
    assert.deepEqual([r.code, r.out, r.err], [1, '', `error: ${refuse.replace('within reach', 'in reach')}\nhint: ${hint}\n`]);
  }
  const older = await once({ before: view(), served: ['0.4.12', '0.3.0', '0.2.1'], lacks: ['chop'] }, ['chop']);
  assert.deepEqual([older.code, older.out], [3, '']);
});

test('the end of cutting, and a tree growing back, are told in a wake, in the log, and as a line when there is more (town-8lk.2 criteria 2, 6)', async () => {
  const chopped = { seq: 6, at: 1, wakes: true, kind: 'chopped', count: 9, reason: 'done', text: 'You cut the tree down. 9 wood lies where it stood.' };
  const grew = { seq: 7, at: 2, wakes: true, kind: 'treeGrew', text: 'A tree grew back where you were, and you were moved to the nearest free ground.' };
  const wake = { reasons: ['activityEnded'], why: [chopped, grew], more: [{ kind: 'chopped', names: [], others: 0 }, { kind: 'treeGrew', names: [], others: 0 }], heard: [], talking: [], needs: {}, effects: [] };
  const lying = { id: 'stack:4,3', kind: 'wood', count: 9, state: 'on the ground', distance: 1, direction: 'north', nearest: { x: 4, y: 3 }, cells: [[4, 3]], actions: ['grab'] };
  const r = await once({ before: view({ things: [lying, stump()] }), calls: { listen: (args) => (args.done ? idle : { ...idle, events: [chopped, grew], upTo: 7, wake }) } }, ['wait', '--timeout', '1']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /  #6 \S+  You cut the tree down\. 9 wood lies where it stood\.\n  #7 \S+  A tree grew back where you were, and you were moved to the nearest free ground\.\n/);
  assert.match(r.out, /your tree cutting ended.*a tree grew back where you were/s);
  assert.match(r.out, /wood +1 cell north +9 on the ground \(town grab wood\)/);
  assert.ok(next(r).includes('town grab wood'), r.out);
  const log = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events: [chopped, grew] } } }, ['log']);
  assert.match(log.out, /You cut the tree down\. 9 wood lies where it stood\./);
});

test('wood is named wherever goods are (town-8lk.2 criterion 4)', async () => {
  const grab = await once({ before: view(), calls: { grab: { kind: 'wood', taken: 9, left: 0, holding: WOOD(9) } } }, ['grab', 'wood']);
  assert.deepEqual([sent(grab, 'grab'), grab.out.split('\n')[0]], [[{ kind: 'wood' }], 'You took 9 wood; none is left there.']);
  const out = await once({ before: view({ things: [chest(['store'])] }), calls: { withdraw: { kind: 'wood', withdrawn: 2, from: 'chest', store: { kind: 'wood', count: 43, holds: 45 }, holding: WOOD(2) } } }, ['withdraw', 'wood', '2']);
  assert.equal(out.out.split('\n')[0], 'You took 2 wood out of your store in the chest. It now has wood 43 of 45. You carry 2 wood.');
  const offer = await once({ before: view({ me: { carrying: WOOD(5) } }), calls: { trade: { did: 'offered', with: 'Moss', text: 'You offer Moss 5 wood for 3 coins.' }, listen: idle } }, ['trade', 'Moss', '5', 'wood', 'for', '3', 'coins']);
  assert.deepEqual(sent(offer, 'trade'), [{ what: 'offer', name: 'Moss', give: [{ what: 'wood', count: 5 }], want: [{ what: 'coins', count: 3 }] }]);
});

test('help: town chop, one line in How to play, and the news; rules only (town-8lk.2)', async () => {
  const page = commandText('chop').replace(/\s+/g, ' ');
  for (const rule of ['needs no tool', 'One person cuts a tree at a time.', 'It never spoils.', 'you can walk across it', 'In time it is a tree again', 'An invite does not end it, and accepting one does.']) assert.ok(page.includes(rule), rule);
  // How long, how much and how soon are for a player to see.
  assert.doesNotMatch(page, /\d/);
  assert.doesNotMatch(page, /\b(?:should|better|best|worth|try to|tip:|recommend|goal|aim|win|rich|safe)\b/i);
  assert.ok(TOPICS.play.body.join(' ').replace(/\s+/g, ' ').includes('10. Next to a tree, town chop cuts it down, and wood lies where it stood (town chop --help).'));
  assert.match(indexText(), /fish, chop, cook, make, equip, unequip \(town help farming\|tools\)/);
  assert.ok(NEWS.find(([v]) => v === '0.17')[1].some(([name]) => name === 'Wood'));
  assert.ok(COMMANDS.chop && playbookText().includes('### town chop\n'));
  for (const word of ['wood', 'tree', 'stump']) assert.equal((await once({ before: view() }, ['help', word])).out.trimEnd(), topicText('farming'));
});
