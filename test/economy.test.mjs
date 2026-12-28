// The chapter economy in the CLI (town-8lk.9 to .13, town-0jt.2, town-0jt.3 and town-eno.8 in the server repository): what
// till with a count, plant, water, harvest, rent, buy and read print, the lines of look, and mood where work begins.
// The replies are the server's own. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, idle, chest, pit } from '../tools/standin.mjs';
import { GROUPS, commandText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
// What look shows you doing once it has begun.
const DOING = { till: 'tilling', plant: 'planting', water: 'watering', bake: 'baking', cook: 'cooking' };
/** What a command that worked says before the You line, and what it sent. */
async function says(argv, reply, scene = {}) {
  const fn = scene.fn ?? argv[0];
  const after = DOING[fn] && { after: view({ me: { doing: { kind: DOING[fn], text: DOING[fn] } } }) };
  const r = await once({ before: view(), ...after, ...scene, calls: { [fn]: reply, listen: idle, ...scene.calls } }, argv);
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
  // Fewer than asked for: so it says before it starts.
  assert.match((await says(['till', '6'], { x: 5, y: 4, direction: null, count: 4, asked: 6, already: false }))[0][0], /^You start tilling 4 cells, one after another, from \(5, 4\); no more of the 6 you asked for can be tilled here\. You are told/);
  assert.match((await says(['harvest'], { crop: 'potato', tiles: 2, already: false }))[0][0], /^You start reaping the ripe potato in your field \(2 cells\) into your arms/);
  assert.deepEqual((await says(['till', 'north', 'west'], { x: 3, y: 3, direction: 'north-west', already: false }))[1], { direction: 'north-west' });
  assert.deepEqual(await says(['plant', 'potato'], { crop: 'potato', tiles: 6, already: false }),
    [['You start sowing potato in the bare soil of your field (6 cells), one cell after another. You are told when you stop, and why; what is sown by then stays sown.'], { crop: 'potato' }]);
  assert.deepEqual(await says(['water'], { field: "Rowan's field", tiles: 4, already: false, spiritsText: 'Your spirits are low and the work goes slowly.' }),
    [["You start watering Rowan's field (4 cells), one cell after another. You are told when you stop, and why; what is watered by then stays watered.", 'Your spirits are low and the work goes slowly.'], {}]);
  // Others in reach that it could have been: the server's sentence, after what is started.
  const OTHERS = "Clover's field is also in reach; stand on a field to water that one.";
  assert.deepEqual((await says(['water'], { field: 'your field', tiles: 1, already: false, otherFieldsText: OTHERS, spiritsText: FLIES }))[0].slice(1), [OTHERS, FLIES]);
  assert.deepEqual(await says(['water'], { field: null, tiles: 0, already: true }), [['You are already watering.'], {}]);
});

test('what a field, a windmill, an oven and the bookshelf show, and the commands that work on them', async () => {
  const field = thing('tilled soil', { distance: 1, direction: 'north', owner: 'Rowan', mine: false, tiles: 12, states: { growing: 12 }, waiting: 4, actions: ['water'], plots: [],
    text: "Rowan's field, 12 cells: 8 growing, watered by Clover; 4 waiting for water. 3 of the watered cells are running low." });
  const books = [{ book: 'farming', title: 'Farming', price: 10, bought: true }, { book: 'cooking', title: 'Cooking', price: 10, bought: false }];
  const things = [field,
    thing('oven', { state: 'free', fire: 'out', holds: [], rent: { price: 4, paid: false, text: '4 coins a day, not paid for today' }, actions: ['rent'] }),
    thing('windmill', { rent: { price: 2, paid: true, text: '2 coins a day, paid for today' }, actions: ['mill'] }),
    thing('bookshelf', { books, text: 'Farming, bought; Cooking, 10 coins', actions: ['read farming', 'buy cooking'] })];
  const r = await once({ before: view({ things }) }, ['status']);
  assert.deepEqual(row(r, 'tilled soil'), ['1 cell north, by the mill', "Rowan's field, 12 cells: 8 growing, watered by Clover; 4 waiting for water. 3 of the watered cells are running low (town water)"]);
  assert.deepEqual(row(r, 'oven'), ['1 cell south, by the mill', 'free; not lit; 4 coins a day, not paid for today (town rent oven)']);
  assert.deepEqual(row(r, 'windmill'), ['1 cell south, the mill', '2 coins a day, paid for today (town mill)']);
  assert.deepEqual(row(r, 'bookshelf'), ['1 cell south, by the mill', 'Farming, bought; Cooking, 10 coins (town read farming, town buy cooking)']);
  for (const command of ['town water', 'town rent oven', 'town mill', 'town read farming', 'town buy cooking']) assert.ok(next(r).includes(command), command);
});

test('rent, buy and read a book', async () => {
  assert.deepEqual(await says(['rent'], { did: 'rented', kind: 'oven', paid: 4, coins: 8, text: 'You paid 4 coins. You can bake here until morning.' }),
    [['You paid 4 coins. You can bake here until morning. You have 8 coins now.'], {}]);
  const text = 'You bought the book "Farming" for 10 coins. Next to the bookshelf, town read farming reads it.';
  assert.deepEqual(await says(['buy', 'farming'], { did: 'bought', book: 'farming', title: 'Farming', paid: 10, coins: 1, text }), [[`${text} You have 1 coin now.`], { what: 'farming' }]);
  const sections = [{ kind: 'book', text: 'Crops', lines: ['A crop grows only while it is watered.'] }, { kind: 'book', text: 'Soil', lines: ['A bucket waters some.'] }];
  assert.deepEqual(await says(['read', 'farming'], { kind: 'bookshelf', book: 'farming', title: 'Farming', sections }),
    [['You read the book "Farming":', '  Crops', '    A crop grows only while it is watered.', '  Soil', '    A bucket waters some.'], { book: 'farming' }]);
  assert.equal((await once({ before: view() }, ['buy'])).code, 2);
});

test('a refusal names the command that gets on from there', async () => {
  assert.deepEqual(await refused(['plant'], 'Say what to plant. What can be planted: town plant wheat, town plant potato, town plant pumpkin.'),
    ['Say what to plant. What can be planted: town plant wheat, town plant potato, town plant pumpkin.', 'town plant wheat', 'town plant potato', 'town plant pumpkin']);
  assert.deepEqual((await refused(['mill'], 'The windmill is rented by the day: town rent, 2 coins.')).slice(1), ['town rent']);
  assert.deepEqual((await refused(['read'], 'Say which book: town read farming, town read cooking.')).slice(1), ['town read farming', 'town read cooking']);
  assert.deepEqual((await refused(['read', 'farming'], 'You haven\'t bought the book "Farming": town buy farming, 10 coins.')).slice(1), ['town buy farming']);
  assert.deepEqual(await refused(['water'], "There's no field within reach. Nearest: a field 5 cells south, by the mill."),
    ["There's no field in reach. Nearest: a field 5 cells south, by the mill.", 'town move field    walks to it']);
  assert.deepEqual(await refused(['water'], "There's no field within reach. Your field is 5 cells south, by the mill."),
    ["There's no field in reach. Your field is 5 cells south, by the mill.", 'town move field    walks to it']);
  // The cells of your own fields have names to walk to.
  assert.deepEqual((await refused(['harvest'], "There's no ripe crop within reach. Nearest: a ripe crop 5 cells east.")).slice(1), ['town move ripe crop    walks to it']);
  assert.deepEqual((await refused(['plant', 'wheat'], "There's no bare soil within reach. Nearest: bare soil 2 cells east, by the copse.")).slice(1), ['town move bare soil    walks to it']);
});

test('watering and a meal ending are told in the server\'s sentence, and getting up says how your mood changes the work', async () => {
  const text = 'You watered 10 cells. Your buckets are empty. 6 cells of this field still wait.';
  const e = { seq: 6, at: 1797728700000, kind: 'watered', tiles: 10, waiting: 6, reason: 'empty', text };
  // How the food has worn is at the end of the meal's own sentence (town-eno.3).
  const worn = "You've had a lot of pumpkin pie lately, and it lifts your spirits less.";
  const ate = { seq: 8, at: e.at, kind: 'ateFood', food: 'pumpkin pie', reason: 'done', state: 'fine', text: `You ate a pumpkin pie. ${worn}`, worn: 'less', wornText: worn };
  const r = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events: [e, { seq: 7, at: e.at, kind: 'watered' }, ate] } } }, ['log']);
  assert.deepEqual(r.out.split('\n').filter((l) => l.startsWith('  #')).map((l) => l.replace(/^  #\d+ \S+ +/, '')), [text, 'You stop watering.', ate.text]);
  assert.deepEqual((await says(['stop'], { spiritsText: FLIES }, { before: view({ me: { asleep: true } }), after: view() }))[0], ['You get up.', FLIES]);
});

test('the foods: pick berries, bake and cook by name, and eat what was made (town-eno.9)', async () => {
  const picked = { kind: 'berries', taken: 2, holding: { kind: 'berries', count: 5, freshness: 'fresh' }, state: 'bare' };
  assert.deepEqual(await says(['pick', '2'], picked), [['You picked 2 berries. The bush is bare now. You carry 5 berries (fresh).'], { count: 2 }]);
  assert.deepEqual(await says(['pick', 'berries'], { ...picked, state: 'berries' }), [['You picked 2 berries. The bush still has berries. You carry 5 berries (fresh).'], {}]);
  // Any other kind of thing is grabbed, as before.
  for (const argv of [['pick', 'up', 'wheat'], ['pick', 'wheat']]) assert.deepEqual((await says(argv, { kind: 'wheat', taken: 3, left: 0 }, { fn: 'grab' })), [['You took 3 wheat; none is left there.'], { kind: 'wheat' }]);
  assert.deepEqual(await says(['bake', 'pumpkin', 'pie', '2'], { food: 'pumpkin pie', count: 2, told: '2 pumpkin pies', already: false, spiritsText: FLIES }),
    [['You start baking 2 pumpkin pies, one after another, into your arms. You are told when you stop, and why; what is baked by then is yours.', FLIES], { food: 'pumpkin pie', count: 2 }]);
  assert.match((await says(['bake', 'pie', '1'], { food: 'pumpkin pie', count: 1, told: '1 pumpkin pie', already: false }))[0][0], /^You start baking 1 pumpkin pie into your arms\. /);
  assert.deepEqual(await says(['cook', 'fish', 'stew'], { food: 'fish stew', count: null, already: false }),
    [['You start cooking fish stew, one after another, into your arms. You are told when you stop, and why; what is cooked by then is yours.'], { food: 'fish stew' }]);
  assert.match((await says(['cook', 'raw', 'fish'], { food: 'cooked fish', count: null, raw: { kind: 'raw fish', count: 3, told: '3 raw fish', freshness: 'fresh' }, already: false }))[0][0], /^You start cooking 3 raw fish, .* the rest is still raw\.$/);
  assert.deepEqual(await says(['eat', 'fish', 'tacos'], { kind: 'fish tacos', already: false }, { after: view({ me: { eating: { kind: 'fish tacos' } } }) }),
    [['You start eating some fish tacos. You are told when they are eaten; if you move, talk or stop before that, they are untouched.'], { food: 'fish tacos' }]);
  assert.deepEqual((await refused(['bake'], 'Say what to bake. What can be made here now: town bake bread, town bake pumpkin pie.')).slice(1), ['town bake bread', 'town bake pumpkin pie']);
  assert.deepEqual((await says(['trade', 'Rosa', 'pumpkin', 'pie', '2', 'for', '10', 'coins'], { did: 'offered', offer: 'p:1/1', with: 'Rosa', text: 'You offer Rosa 2 fresh pumpkin pie for 10 coins.' }))[1],
    { what: 'offer', name: 'Rosa', give: [{ what: 'pumpkin pie', count: 2 }], want: [{ what: 'coins', count: 10 }] });
});

test('what an oven and a fire pit hold, a bush with picked berries at hand, and the foods made there', async () => {
  const bush = thing('berry bush', { state: 'berries', actions: ['eat berry bush', 'pick'] });
  const things = [thing('oven', { state: 'free', fire: 'lit', burns: 'up to a day', holds: ['flour', 'water', 'pumpkin'], actions: ['bake bread', 'bake pumpkin pie'] }),
    pit({ holds: ['pumpkin'], actions: ['put fire pit', 'cook raw fish', 'cook pumpkin soup'] }), bush];
  const r = await once({ before: view({ things, me: { carrying: { kind: 'berries', count: 2, freshness: 'fresh', actions: ['eat berries'] } } }) }, ['status']);
  assert.equal(row(r, 'oven')[1], 'free; lit, burns for up to a day; holds flour, water, pumpkin (town bake bread, town bake pumpkin pie)');
  assert.equal(row(r, 'fire pit')[1], 'lit, burns for up to half a day; holds pumpkin (town put fire pit, town cook raw fish, town cook pumpkin soup)');
  assert.equal(row(r, 'berry bush')[1], 'has berries (town eat berry bush, town pick)');
  for (const command of ['town bake pumpkin pie', 'town cook raw fish', 'town eat berry bush', 'town pick', 'town eat berries']) assert.ok(next(r).includes(command), command);
  assert.deepEqual((await says(['put', 'fire', 'pit'], { kind: 'pumpkin', put: 1, into: 'fire pit', state: 'out', holds: ['pumpkin', 'water'], holding: null }))[0], ['You put 1 pumpkin into the fire pit. The fire pit now has pumpkin, water. It is not lit.']);
});

test('a count of goods is told in the server\'s words wherever one is shown', async () => {
  const has = (count, own) => ({ kind: 'potato', count, told: `${count} ${count === 1 ? 'potato' : 'potatoes'}`, ...own });
  const field = thing('tilled soil', { mine: true, tiles: 1, states: { bare: 1 }, plots: [], actions: ['plant wheat', 'plant potato'], text: 'Your field, 1 cell: 1 bare.' });
  const things = [field, thing('potato', { state: 'on the ground', count: 18, told: '18 potatoes', actions: ['grab'] }), thing('stand', { buys: [{ ...has(1), count: undefined, price: 1, wants: 1 }], actions: [] })];
  const rosa = { playerId: 'p:3', name: 'Rosa', distance: 2, direction: 'east', status: 'free', movement: { kind: 'standing' }, actions: [], carrying: has(3) };
  const r = await once({ before: view({ things, players: [rosa], me: { carrying: has(2) } }) }, ['status']);
  assert.match(r.out, /^You: [^\n]*, carrying 2 potatoes; /);
  assert.match(r.out, /\n  Rosa [^\n]*, carrying 3 potatoes\n/);
  assert.equal(row(r, 'potato')[1], '18 potatoes on the ground (town grab potato)');
  assert.equal(row(r, 'stand')[1], 'still buys today: 1 potato at 1 coin each');
  for (const command of ['town plant wheat', 'town plant potato']) assert.ok(next(r).includes(command), command);
  const store = { ...has(5), holds: 60 };
  for (const [argv, reply, line] of [
    [['grab', 'potato'], { ...has(4), count: undefined, taken: 4, left: 0, holding: has(4) }, 'You took 4 potatoes; none is left there.'],
    [['drop', '1'], { ...has(1), count: undefined, put: 1, onTile: 1, holding: has(3) }, 'You put down 1 potato where you stand. You still carry 3 potatoes.'],
    [['put', 'fire', 'pit'], { ...has(2), count: undefined, put: 2, into: 'fire pit', state: 'lit', holds: ['potato'], holding: null }, 'You put 2 potatoes into the fire pit. The fire pit now has potato.'],
    [['deposit'], { ...has(5), count: undefined, deposited: 5, into: 'chest', store, holding: null }, 'You put 5 potatoes into your store in the chest. It now has 5 potatoes of 60.'],
    [['withdraw', 'potato', '2'], { ...has(2), count: undefined, withdrawn: 2, from: 'chest', store, holding: has(2) }, 'You took 2 potatoes out of your store in the chest. It now has 5 potatoes of 60. You carry 2 potatoes.'],
    [['sell'], { ...has(2), count: undefined, sold: 2, to: 'stand', paid: 2, coins: 3, holding: null }, 'You sold 2 potatoes at the stand for 2 coins, and have 3 coins now.'],
    [['sleep'], { on: 'ground', where: 'on the ground', already: false, dropped: has(2) }, 'You dropped 2 potatoes.'],
  ]) assert.ok((await says(argv, reply, argv[0] === 'sleep' ? { after: view({ me: { asleep: true } }) } : {}))[0].includes(line), line);
  assert.deepEqual((await says(['store'], { kind: 'chest', items: [store, { kind: 'flour', count: 0, told: '0 flour', holds: 75 }] }))[0], ['Your store in the chest: 5 potatoes of 60, 0 flour of 75.']);
});

test('a server at this contract from before the addition is a mismatch that says so', async () => {
  // It has no town:water; and its bake takes no food.
  for (const [argv, calls] of [[['water'], {}], [['bake', 'pumpkin', 'pie'], { bake: { extra: 'food' } }]]) {
    const r = await once({ before: view(), calls }, argv);
    assert.equal(r.code, 3);
    assert.match(r.err, /^error: This town's server does not have this yet, though it serves the player contract this CLI needs \(0\.4\.20\)\. The host needs to update the server/);
  }
});

test('help: the new commands and the bookshelf, and nothing the books are bought for', async () => {
  const taught = GROUPS.flatMap(([, names]) => names);
  for (const name of ['water', 'pick', 'rent', 'buy']) assert.ok(taught.includes(name) && playbookText().includes(`### town ${name}\n`), name);
  for (const word of ['book', 'books', 'bookshelf']) assert.equal((await once({ before: view() }, ['help', word])).out.trimEnd(), topicText('bookshelf'));
  const pages = [...['farming', 'coins', 'chest', 'bookshelf'].map(topicText), ...['plant', 'water', 'harvest', 'pick', 'mill', 'bake', 'cook', 'fish', 'rent', 'buy', 'read', 'put'].map(commandText)].join('\n');
  // No recipe, price, or time that a crop or a food takes; but the owner has it said what logs and ore bring at the stand.
  assert.doesNotMatch(pages.replace('The stand buys logs and ore too, at 1 coin each,', ''), /\bone (?:wheat|flour|water)\b|\d+ (?:coins?|town days?|minutes?)|a minute each/i);
});
