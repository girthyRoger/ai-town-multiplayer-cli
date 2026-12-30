// What the server came to say after the end-to-end run (the server's pull request 127): the cell that was meant, the book that
// has the answer, crops that withered, and what is seen in a room. Its sentences here are those of the server's own tests.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandText, topicText } from '../help.mjs';
import { groundView, idle, run, standin } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, sent: s.seen }; };
const refused = (text, argv = ['repair'], fn = argv[0]) => once({ before: groundView(), calls: { [fn]: { refuse: text } } }, argv);
/** What `town wait` prints of these events; `more`: those it only counts. */
const woken = async (events, more = []) => {
  const all = events.map((e, i) => ({ seq: 6 + i, at: 1797728700000, wakes: true, ...e }));
  const listen = (args) => (args.done ? idle : { ...idle, events: all, upTo: 5 + all.length, wake: { reasons: ['salient'], why: all, more, heard: [], talking: [], needs: {}, effects: [] } });
  const r = await once({ before: groundView(), calls: { listen } }, ['wait', '--timeout', '1']);
  assert.equal(r.code, 0, r.err);
  return r.out;
};

const MEANT = "Did you mean (20, 31)? Cells are written (x, y); a shape's rows are y.";
const walking = groundView({ me: { moving: true, destination: { x: 30, y: 20 }, doing: { kind: 'walking', text: 'walking to (30, 20)' } } });

test('a cell typed with its row first is walked to as near as can be, and the one that was meant is asked about and offered', async () => {
  const calls = { move: { reachable: false, destination: { x: 30, y: 20 }, hint: MEANT } };
  const { out, sent } = await once({ before: groundView(), after: walking, calls }, ['move', '31', '20']);
  assert.ok(out.startsWith(`You can't reach (31, 20); walking to the nearest spot you can, (30, 20).\nYou: `) && out.includes(`\n${MEANT}\n`), out);
  assert.match(out, /\nNext:\n  town move 20 31 +walk there instead\n/);
  assert.deepEqual(sent.filter((c) => c.fn === 'move').map(({ args }) => [args.x, args.y]), [[31, 20]]);
  const json = JSON.parse((await once({ before: groundView(), after: walking, calls }, ['move', '31', '20', '--json'])).out);
  assert.deepEqual([json.hint, json.next[0].command], [MEANT, 'town move 20 31']);
  // Already as near as can be, no walk begins.
  const near = await once({ before: groundView(), calls: { move: { reachable: false, destination: groundView().me.position, hint: MEANT } } }, ['move', '31', '20']);
  assert.match(near.out, /^You can't reach \(31, 20\); you are already at the nearest spot you can, \(4, 4\)\.\nYou: [^\n]*\nDid you mean \(20, 31\)\?[^\n]*\nNext:\n  town move 20 31 /);
  // Without a hint nothing is asked.
  const plain = await once({ before: groundView(), after: walking, calls: { move: { reachable: false, destination: { x: 30, y: 20 } } } }, ['move', '31', '20']);
  assert.doesNotMatch(plain.out, /Did you mean|walk there instead|undefined/);
});

test('a cell off the map is the town\'s to answer if it is on the map the other way round, and else is refused here', async () => {
  const { map } = groundView();
  const y = map.height + 2, text = `(20, ${y}) is outside the map (${map.width}x${map.height}). Did you mean (${y}, 20)? Cells are written (x, y); a shape's rows are y.`;
  const r = await refused(text, ['move', '20', String(y)]);
  assert.deepEqual([r.code, r.err], [1, `error: ${text}\nhint: town move ${y} 20    walk there instead\n`]);
  // It asks about no cell that cannot be meant: then it is told as any cell off the map is, with how far the map goes.
  const unmeant = await refused(`(20, ${y}) is outside the map (${map.width}x${map.height})`, ['move', '20', String(y)]);
  assert.equal(unmeant.err, `error: (20, ${y}) is off the map: it is ${map.width} by ${map.height} cells (x 0 to ${map.width - 1}, y 0 to ${map.height - 1}).\nhint: town status    lists what is in view\n`);
  const off = await refused('never asked', ['move', '99', '5']);
  assert.match(off.err, /^error: \(99, 5\) is off the map: /);
  assert.ok(!off.sent.some((c) => c.fn === 'move'));
});

const TITLES = { fishing: "Still Waters: An Angler's Notes", farming: "The Tiller's Almanac", woodcutting: 'From Stump to Plank', cooking: 'The Hearth Cookbook', baking: 'Daily Bread', tools: "A Toolmaker's Primer", building: 'From Logs to Lodgings', mining: "Veins and Seams: A Prospector's Guide", smithing: 'Hammer and Tongs' };
const PLACE = 'the bookshelf in the public house';
const toBuy = (book, what) => `The book "${TITLES[book]}" (${book}), at ${PLACE}, tells ${what}.`;
const toRead = (book, what) => `Your copy of "${TITLES[book]}" (${book}) says ${what}: it is read at ${PLACE}.`;

test('a refusal that names a book is printed as sent, and offers to read the copy one has, or else to buy one', async () => {
  for (const book of Object.keys(TITLES)) {
    for (const [told, verb] of [[toBuy, 'buy'], [toRead, 'read']]) {
      const text = `This furnace has no wood in it to burn, and what is in it does not make copper. ${told(book, 'what to make copper of')}`;
      const r = await refused(text);
      assert.deepEqual([r.code, r.err], [1, `error: ${text}\nhint: town ${verb} ${book}    at ${PLACE}\n`]);
    }
  }
  // After where to walk, or what else the town names.
  const far = await refused(`There's no furnace within reach. Nearest: a furnace at 4: 9-10 (rows y: columns x). ${toBuy('smithing', 'what goes into a furnace')}`, ['smelt']);
  assert.match(far.err, /\nhint: town move furnace    walks to it\n      town buy smithing    at the bookshelf in the public house\n$/);
  // Its price is told at the shelf, in other words, and sends nobody there.
  assert.doesNotMatch((await refused('The book "The Tiller\'s Almanac" costs 10 coins now.')).err, /hint: town (buy|read)/);
});

test('an answer or an event that names a book offers it under Next, and what a player says never does', async () => {
  const brought = `Bram's building site (a smithy): 24 wood brought, none worked in. It wants more. ${toBuy('building', 'what a smithy is built of')}`;
  const put = await once({ before: groundView(), calls: { put: { kind: 'wood', put: 15, into: 'building site', state: 'marked', holding: null, text: brought } } }, ['put', 'building', 'site']);
  assert.ok(put.out.includes(brought), put.out);
  assert.match(put.out, /\n  town buy building +at the bookshelf in the public house\n/);
  const ended = `You smelted 2 copper. There is not enough left for another. ${toRead('smithing', 'what to make copper of')}`;
  const out = await woken([{ kind: 'worked', text: ended }]);
  assert.ok(out.includes(`  ${ended}\n`), out);
  assert.match(out, /\nNext:\n[^]*\n  town read smithing +at the bookshelf in the public house\n/);
  const said = await woken([{ kind: 'message', with: { name: 'Moss' }, text: toBuy('smithing', 'all'), afterLeave: false }]);
  assert.doesNotMatch(said, /\n  town buy smithing/);
});

test('crops that withered are told in the town\'s sentence, its key to the shape said once; and where a wake only counts them', async () => {
  const text = 'Crops of yours have withered for want of water: 2 wheat, 1 potato, at 5: 40-42 (rows y: columns x).';
  const out = await woken([{ kind: 'withered', crops: [{ kind: 'wheat', count: 2 }, { kind: 'potato', count: 1 }], shape: '5: 40-42', text }]);
  assert.ok(out.includes(`  ${text}\n`), out);
  assert.equal(out.split('In view:')[0].match(/rows y|a shape is told/g).length, 1);
  assert.match(await woken([], [{ kind: 'withered', names: [], others: 0 }]), /\n  Also: crops of yours withered\.\n/);
});

test('what is seen in a room is told by its building, with no cell', async () => {
  const out = await woken([{ kind: 'seen', thingId: 'millstone:1', thing: 'the millstone', room: "Odile's mill", text: "You see the millstone in Odile's mill." }]);
  assert.match(out, /  #6 \S+  You see the millstone in Odile's mill\.\n/);
  assert.doesNotMatch(out, /undefined/);
});

test('town look <thing> has its name and cells, the key once, and then first of all that it is from memory', async () => {
  const about = { name: 'your field', where: '20: 38, 41-42; 21: 38-42 (rows y: columns x)', text: 'This is from memory, as it is out of your view. Soil to plant in. Crops of yours have withered for want of water: 2 wheat, at 20: 41-42.' };
  const { out } = await once({ before: groundView(), about }, ['look', 'my', 'field']);
  assert.ok(out.startsWith(`Your field, y 20: x 38, 41-42; 21: 38-42. ${about.text}\n  (a shape is told as y: x; town move takes x, then y)\nYou: `), out);
  const cell = { name: 'your workbench', where: '(4, 5)', text: 'This is from memory, as it is out of your view. A workbench.' };
  assert.ok((await once({ before: groundView(), about: cell }, ['look', 'workbench'])).out.startsWith(`Your workbench, (4, 5). ${cell.text}\nYou: `));
  // A refusal with the town's own key to its shape needs no other.
  const err = (await refused("A smithy can't stand there: 5-6: 5-6 (rows y: columns x) is a tree.", ['build', 'smithy', '4', '4'])).err;
  assert.ok(err.startsWith("error: A smithy can't stand there: 5-6: 5-6 (rows y: columns x) is a tree.\nhint: "), err);
});

test('help tells of the cell that was meant, of crops that withered and of the book that has the answer', () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  assert.match(flat(topicText('cells')), /\(rows y: columns x\)".* you are asked whether you meant that/);
  assert.match(flat(commandText('move')), /the refusal gives the map size, or the cell you may have meant/);
  assert.match(flat(topicText('farming')), /withers: the cell is bare again, and you are told so once/);
  assert.match(flat(topicText('bookshelf')), /Stopped for want of materials, you are told which book has the answer/);
});
