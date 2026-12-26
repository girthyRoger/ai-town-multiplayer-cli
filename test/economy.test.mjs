// The chapter economy in the CLI (town-8lk.9 to .13, town-0jt.2, town-0jt.3 and town-eno.8 in the server repository): what
// till with a count, plant, water, harvest, rent, buy and read print, the lines of look, and mood where work begins.
// The replies are the server's own. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, idle, chest } from '../tools/standin.mjs';
import { GROUPS, commandText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
/** What a command that worked says before the You line, and what it sent. */
async function says(argv, reply, scene = {}) {
  const fn = scene.fn ?? argv[0];
  const r = await once({ before: view(), ...scene, calls: { [fn]: reply, listen: idle, ...scene.calls } }, argv);
  assert.equal(r.code, 0, r.err);
  const { token, contract, ...sent } = r.seen.find((c) => c.fn === fn).args;
  return [r.out.split('\nYou: ')[0].split('\n'), sent];
}
/** The error and hints of a command the town refused. */
async function refused(argv, refuse, before = view()) {
  const r = await once({ before, calls: { [argv[0]]: { refuse } } }, argv);
  assert.deepEqual([r.code, r.out], [1, ''], r.err);
  return r.err.trimEnd().split('\n').map((l) => l.replace(/^(?:error|hint)?:? +/, ''));
}
const row = (r, kind) => r.out.split('\n').find((l) => l.startsWith(`  ${kind} `))?.trim().split(/\s{3,}/).slice(1);
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const near = { id: 'mill', name: 'the mill' };
const thing = (kind, own) => ({ ...chest(), id: `${kind}:1`, kind, near, ...own });
const FLIES = "You're in high spirits and the work flies.";

test('work on a field: till with a count, plant, water and harvest, and how mood changes its speed', async () => {
  assert.deepEqual(await says(['till', '6'], { x: 5, y: 4, direction: null, count: 6, already: false, spiritsText: FLIES }),
    [['You start tilling 6 cells, one after another, from (5, 4). You are told when you stop, and why; what is tilled by then stays tilled.', FLIES], { count: 6 }]);
  assert.deepEqual(await says(['till'], { x: 4, y: 4, direction: null, count: 1, already: false }),
    [['You start tilling 1 cell at (4, 4). You are told when you stop, and why; what is tilled by then stays tilled.'], {}]);
  assert.deepEqual((await says(['till', 'north', 'west'], { x: 3, y: 3, direction: 'north-west', already: false }))[1], { direction: 'north-west' });
  assert.deepEqual(await says(['plant', 'potato'], { crop: 'potato', tiles: 6, already: false }),
    [['You start sowing potato in the bare soil of your field (6 cells), one cell after another. You are told when you stop, and why; what is sown by then stays sown.'], { crop: 'potato' }]);
  assert.deepEqual(await says(['water'], { field: "Rowan's field", tiles: 4, already: false, spiritsText: 'Your spirits are low and the work goes slowly.' }),
    [["You start watering Rowan's field (4 cells), one cell after another. You are told when you stop, and why; what is watered by then stays watered.", 'Your spirits are low and the work goes slowly.'], {}]);
  assert.deepEqual(await says(['water'], { field: null, tiles: 0, already: true }), [['You are already watering.'], {}]);
});

test('what a field, a windmill, an oven and the bookshelf show, and the commands that work on them', async () => {
  const field = thing('tilled soil', { distance: 1, direction: 'north', owner: 'Rowan', mine: false, tiles: 12, states: { growing: 12 }, waiting: 4, actions: ['water'], plots: [],
    text: "Rowan's field, 12 cells: 8 growing, watered by Clover; 4 waiting for water." });
  const books = [{ book: 'farming', title: 'Farming', price: 10, bought: true }, { book: 'cooking', title: 'Cooking', price: 10, bought: false }];
  const things = [field,
    thing('oven', { state: 'empty', fire: 'out', rent: { price: 4, paid: false, text: '4 coins a day to bake here. You have not paid for today.' }, actions: ['rent'] }),
    thing('windmill', { rent: { price: 2, paid: true, text: '2 coins a day to mill here. You have paid for today.' }, actions: ['mill'] }),
    thing('bookshelf', { books, actions: ['read farming', 'buy cooking'] })];
  const r = await once({ before: view({ things }) }, ['status']);
  assert.deepEqual(row(r, 'tilled soil'), ['1 cell north, by the mill', "Rowan's field, 12 cells: 8 growing, watered by Clover; 4 waiting for water (town water)"]);
  assert.deepEqual(row(r, 'oven'), ['1 cell south, by the mill', 'empty; not lit; 4 coins a day, not paid for today (town rent)']);
  assert.deepEqual(row(r, 'windmill'), ['1 cell south, the mill', 'paid for today (town mill)']);
  assert.deepEqual(row(r, 'bookshelf'), ['1 cell south, by the mill', 'books: Farming, bought; Cooking, 10 coins (town read farming, town buy cooking)']);
  for (const command of ['town water', 'town rent', 'town mill', 'town read farming', 'town buy cooking']) assert.ok(next(r).includes(command), command);
});

test('rent, buy and read a book', async () => {
  assert.deepEqual(await says(['rent'], { did: 'rented', kind: 'oven', paid: 4, coins: 8, text: 'You paid 4 coins. You can bake here until morning.' }),
    [['You paid 4 coins. You can bake here until morning. You have 8 coins now.'], {}]);
  const text = 'You bought the book "Farming" for 10 coins. Next to the bookshelf, town read farming reads it.';
  assert.deepEqual(await says(['buy', 'farming'], { did: 'bought', book: 'farming', title: 'Farming', paid: 10, coins: 1, text }), [[`${text} You have 1 coin now.`], { book: 'farming' }]);
  const sections = [{ kind: 'book', text: 'Crops', lines: ['A crop grows only while it is watered.'] }, { kind: 'book', text: 'Soil', lines: ['A bucket waters some.'] }];
  assert.deepEqual(await says(['read', 'farming'], { kind: 'bookshelf', book: 'farming', title: 'Farming', sections }),
    [['You read the book "Farming":', '  Crops', '    A crop grows only while it is watered.', '  Soil', '    A bucket waters some.'], { book: 'farming' }]);
  assert.equal((await once({ before: view() }, ['buy'])).code, 2);
});

test('a refusal names the command that gets on from there', async () => {
  assert.deepEqual(await refused(['plant'], 'Say what to plant. What can be planted: wheat, potato, pumpkin.'),
    ['Say what to plant. What can be planted: wheat, potato, pumpkin.', 'town plant wheat', 'town plant potato', 'town plant pumpkin']);
  assert.deepEqual((await refused(['mill'], 'The windmill is rented by the day: town rent, 2 coins.')).slice(1), ['town rent']);
  assert.deepEqual((await refused(['read'], 'Say which book: town read farming, town read cooking.')).slice(1), ['town read farming', 'town read cooking']);
  assert.deepEqual((await refused(['read', 'farming'], 'You haven\'t bought the book "Farming": town buy farming, 10 coins.')).slice(1), ['town buy farming']);
  assert.deepEqual(await refused(['water'], "There's no field within reach. Nearest: a field 5 cells south, by the mill."),
    ["There's no field in reach. Nearest: a field 5 cells south, by the mill.", 'town move field    walks to it']);
  // The nearest ripe cell of your own, not of the field that is nearer.
  const plots = (x, mine) => thing('tilled soil', { mine, tiles: 1, states: { ripe: 1 }, plots: [{ x, y: 4, state: 'ripe' }], actions: [] });
  assert.deepEqual((await refused(['harvest'], "There's no ripe crop within reach. Nearest: a ripe crop 5 cells east.", view({ things: [plots(6, false), plots(9, true)] }))).slice(1), ['town move 9 4    walks to it']);
});

test('watering ending is told in the server\'s sentence, and getting up says how your mood changes the work', async () => {
  const text = 'You watered 10 cells. Your buckets are empty. 6 cells of this field still wait.';
  const e = { seq: 6, at: 1797728700000, kind: 'watered', tiles: 10, waiting: 6, reason: 'empty', text };
  const r = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events: [e, { seq: 7, at: e.at, kind: 'watered' }] } } }, ['log']);
  assert.deepEqual(r.out.split('\n').filter((l) => l.startsWith('  #')).map((l) => l.replace(/^  #\d+ \S+ +/, '')), [text, 'You stop watering.']);
  assert.deepEqual((await says(['stop'], { spiritsText: FLIES }, { before: view({ me: { asleep: true } }), after: view() }))[0], ['You get up.', FLIES]);
});

test('a server at this contract from before the addition is a mismatch that says so', async () => {
  const r = await once({ before: view() }, ['water']);
  assert.equal(r.code, 3);
  assert.match(r.err, /^error: This town's server does not have this yet, though it serves the player contract this CLI needs \(0\.4\.16\)\. The host needs to update the server/);
});

test('help: the new commands and the bookshelf, and nothing the books are bought for', async () => {
  const taught = GROUPS.flatMap(([, names]) => names);
  for (const name of ['water', 'rent', 'buy']) assert.ok(taught.includes(name) && playbookText().includes(`### town ${name}\n`), name);
  for (const word of ['book', 'books', 'bookshelf']) assert.equal((await once({ before: view() }, ['help', word])).out.trimEnd(), topicText('bookshelf'));
  const pages = [...['farming', 'coins', 'chest', 'bookshelf'].map(topicText), ...['plant', 'water', 'harvest', 'mill', 'bake', 'cook', 'fish', 'rent', 'buy', 'read', 'put'].map(commandText)].join('\n');
  // No recipe, price, or time that a crop or a food takes.
  assert.doesNotMatch(pages, /\bone (?:wheat|flour|water)\b|\d+ (?:coins?|town days?|minutes?)|a minute each/i);
});
