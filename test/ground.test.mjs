// How a character is told of the ground (epic town-zy8, contract 0.4.18): every person, thing and place by its cells, a
// shape row by row; places described the first time they are seen; and, from a server from before, the view as it was.
//
// Both fixtures are one busy spot of the old town (convex/aiTown/busySpot.forTests.ts in ai-town-multiplayer).
// busy-spot-look.json is what a server sent a CLI on contract 0.4.17 there, and busy-spot-status-0.19.1.txt what CLI
// 0.19.1 printed of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WINDMILL, groundView, idle, run, standin } from '../tools/standin.mjs';

process.env.TZ = 'UTC'; // "here since 11:50" is told by this machine's clock
const here = path.dirname(fileURLToPath(import.meta.url));
const town = path.join(here, '..', 'town.mjs');
const fixture = (name) => fs.readFileSync(path.join(here, 'fixtures', name), 'utf8').replace(/\r\n/g, '\n');
const before = JSON.parse(fixture('busy-spot-look.json'));
const printedBefore = fixture('busy-spot-status-0.19.1.txt');
/** The part `In view:` of a screen, up to `Next:`. */
const inViewOf = (text) => text.slice(text.indexOf('In view:'), text.indexOf('Next:'));
/** How long that part was at the busy spot, as CLI 0.19.1 printed it: the view by cells is to be no longer (town-zy8.7). */
const LENGTH_BEFORE = 2875;
/** What it may take with each place described: enough for a word to change, and not for a part to be added. */
const FIRST_SIGHT = 3000;

/** What each command prints, one after another, in one folder of a town where `look` answers `reply`. */
async function printed(reply, ...commands) {
  const s = await standin({ before: reply });
  const outs = [];
  for (const argv of commands) {
    const r = await run(town, s.home, argv);
    assert.equal(r.code, 0, r.err);
    outs.push(r.out);
  }
  s.close();
  return outs;
}

test('a server from before the ground was told by cells: status is, to the letter, what CLI 0.19.1 printed', async () => {
  const [first, again] = await printed(before, ['status'], ['status']);
  assert.equal(first, printedBefore);
  assert.equal(again, printedBefore);
  assert.equal(inViewOf(first).length, LENGTH_BEFORE);
});

// busy-spot-ground.json is the same spot as a server on contract 0.4.18 tells it (convex/util/fixtures there). Its cells are those of the old reply
// (`cells`, `position`, `plots`) and, for places, water and trees, of the old town's map, within the 12 cells one sees people.
const now = JSON.parse(fixture('busy-spot-ground.json'));

/** The cells of `where`, as "x,y", sorted; it must be told in the one form (cells.ts in ai-town-multiplayer reads it the same way). */
function cellsOf(where) {
  const point = /^\((\d+), (\d+)\)$/.exec(where);
  if (point) return [`${point[1]},${point[2]}`];
  const range = (text) => {
    const [, from, to = from] = /^(\d+)(?:-(\d+))?$/.exec(text) ?? assert.fail(`${text} in ${where}`);
    return Array.from({ length: to - from + 1 }, (_, i) => Number(from) + i);
  };
  return where.split('; ').flatMap((row) => {
    const [ys, xs] = row.split(': ');
    return range(ys).flatMap((y) => xs.split(', ').flatMap(range).map((x) => `${x},${y}`));
  }).sort();
}
const same = (cells) => cells.map(([x, y]) => `${x},${y}`).sort();

test('the busy spot by its cells is the one the old reply tells: everyone and everything, in the same order, on the same cells', () => {
  assert.deepEqual(now.players.map((p) => [p.name, cellsOf(p.where)]), before.players.map((p) => [p.name, same([[p.position.x, p.position.y]])]));
  assert.deepEqual(now.things.map((t) => [t.id, cellsOf(t.where)]), before.things.map((t) => [t.id, same(t.cells)]));
  assert.deepEqual(now.places.map((p) => p.id), before.places.map((p) => p.id));
  // What a place is told by has the cell that was nearest.
  before.places.forEach((p, i) => assert.ok(cellsOf(now.places[i].where).includes(`${p.nearest.x},${p.nearest.y}`), p.name));
  // A field's parts are all of its cells, each once.
  const own = now.things.find((t) => t.mine);
  assert.deepEqual(own.parts.flatMap((p) => cellsOf(p.where)).sort(), cellsOf(own.where));
  // Nothing of the old form is left for the layout to lean on.
  for (const x of [...now.players, ...now.things, ...now.places]) for (const key of ['distance', 'direction', 'nearest', 'near']) assert.ok(!(key in x), `${x.id ?? x.name}: ${key}`);
});

test('the view by cells: your own first and by what grows where, then people, things and places, and where a building would fit', async () => {
  const [first, again] = await printed(now, ['status'], ['look']);
  const view = inViewOf(again);
  assert.equal(view, [
    'In view:',
    '  (the map is 64 by 48 cells: x grows east, y grows south; a shape is told as y: x; town move takes x, then y)',
    'Yours:',
    '  your field       y 20: x 38, 41-42; 21: 38-42; 22: 38-41; 23: 40   13 cells, in reach (town harvest)',
    '    bare soil                    (40, 23)',
    '    tall and green wheat         y 21: x 38-42',
    '    ripe wheat                   y 20: x 38, 41-42',
    '    potatoes waiting for water   y 22: x 38-41',
    'People:',
    '  Theo             (35, 20)           free, watering; here since 11:50',
    '  Rosa             (43, 23)           talking with Finn, standing; here since 11:50',
    '  Finn             (44, 23)           talking with Rosa, standing; here since 11:50',
    '  Moss             (34, 26)           free, walking north, towards you, carrying 12 wheat; here since 11:50',
    'Things, nearest first:',
    '  door             (40, 20)           leads into the east house, in reach',
    '  wheat            (39, 23)           6 wheat on the ground',
    "  Theo's field     y 14: x 36-37; 15-22: 36   10 cells: 7 growing; 3 waiting for water",
    '  wood             (43, 20)           9 wood on the ground',
    '  stand            y 25: x 36-38',
    '  windmill         y 25-29: x 41-43   2 coins a day, not paid for today',
    '  bread            (44, 22)           3 bread on the ground, fresh',
    '  berry bush       y 16-17: x 30-32   has berries',
    '  door             y 25: x 30-31      leads into the bakery',
    '  water            (29, 19)',
    '  campfire         (34, 31)           lit, burns for up to a quarter of a day',
    '  trees            y 9: x 39; 10-11: 37-40; 12: 32-33, 36-39; 13: 31-33, 36-39',
    'Places, nearest first:',
    '  the meadow       y 15-16: x 36, 42-49; 17-19: 36, 42-50; 20: 36-38, 41-50; 21: 36-51',
    '  the east house   y 14: x 38-40; 15-19: 37-41; 20: 39-40',
    '  the north road   y 10: x 35; 11-25: 34-35   runs south to the crossroads; north to the north edge of the map',
    '  the south road   y 26-27: x 36-39; 28: 38-39; 29: 38-40; 30: 39-43; 31: 39-45; 32: 43   runs south to the south edge of the map; west to the crossroads',
    '  the bakery       y 20: x 30-32; 21-25: 29-33',
    '  the crossroads   y 26-27: x 34-35',
    '  the copse        y 9: x 39; 10: 36-40; 11: 33, 36-40; 12: 32-33, 36-40; 13: 31-33, 36-40; 14: 30-33, 36-37',
    '  the east green   y 10: x 41-43; 11: 41-45; 12: 41-46; 13: 41-47; 14: 41-48',
    '  the pond         y 15-16: x 29; 17-19: 28-29',
    '  further off, the nearest cell of each: the cliffs at the falls (31, 11), the lake (37, 34), the south woods (41, 34), the north-east woods (52, 14), the waterfall (26, 13), the high pool (28, 8)',
    'Open grass where a building would fit:',
    '  y 17-30: x 45-55',
    '  y 9-16: x 43-47',
    '',
  ].join('\n'));
  // On first sight each place is described, in full; status and look have the one view, and one memory of it.
  const described = now.places.filter((p) => !p.far).map((p) => `  ${p.name}: ${p.description}`);
  assert.equal(inViewOf(first), `${view}New to you:\n${described.join('\n')}\n`);
  // Look has nothing of your account, and both say where the walks go.
  assert.match(first, /\nCoins: 14\./);
  assert.match(again, /^You: Tess, at \(39, 21\), doing nothing, carrying 3 wheat; hungry\.\nIn view:/);
  assert.match(again, /\n  town move wheat +walk there, \(39, 23\)\n  town move berry bush +walk there\n  town door +go through the door: it leads into the east house\n  town move the north road +walk there\n  town drop +put the wheat you carry on the ground, where you stand\n/);
});

test('the busy spot by its cells is no longer than it was by distances; the first time, with every place in it described, it may be (town-zy8.7)', async () => {
  const [first, again] = (await printed(now, ['look'], ['look'])).map((text) => inViewOf(text).length);
  assert.ok(again <= LENGTH_BEFORE, `${again} characters, ${LENGTH_BEFORE} before`);
  assert.ok(first <= FIRST_SIGHT, `${first} characters at first sight, at most ${FIRST_SIGHT}`);
});

// crowded-spot-ground.json: what stood around (51, 26) in the town that the end-to-end run built up (40 things and more, 11 places), put
// together, for no reply was kept from that very spot, out of those recorded around it, so that CLI 0.20.0 as it was prints what it
// printed there, to the letter. Modelled on others of their kind, for no recorded reply has them, are two doors, two workbenches, two
// campfires, and the houses at (49, 1) and (55, 1) with their places; the rest is as the server sent it, but for reach. Its view took
// 4,410 characters, where CLI 0.19.1 took 2,324 for the old form.
const CROWDED = 2700;

test('a spot crowded with buildings is told in brief: like things share a line, doors go with their buildings, and what is close by is whole', async () => {
  const [first, again] = await printed(JSON.parse(fixture('crowded-spot-ground.json')), ['look'], ['look']);
  const view = inViewOf(again);
  assert.ok(view.length <= CROWDED, `${view.length} characters, at most ${CROWDED}`);
  assert.ok(inViewOf(first).length <= CROWDED + 1200, `${inViewOf(first).length} characters with the places described`);
  // Yours are together, wherever they stand, each with the cell its door is at.
  assert.match(view, /\nYours:\n  your smithy +y 28-33: x 43-47 +door at \(44, 33\)\n  your house [^\n]*door at \(60, 26\)\n/);
  // The nearest of a kind has its line; those that stand no differently, a name and cells each, and past three their number.
  assert.match(view, /\n  Elsa's house +y 20-26: x 45-49 +a bed to let, 4 coins a night; door at \(48, 26\)\n    more like it: Iris's house y 32-38: x 49-53, [^\n]* and 4 further off\n/);
  assert.match(view, /\n  campfire +\(49, 29\) +out\n    more like it: \(49, 17\), \(53, 17\), \(41, 27\) and 5 further off\n/);
  // In reach, both the building and its door have theirs; out of reach the building tells the door.
  assert.match(view, /\n  door +y 25: x 52-53 +leads into Cormac's bakery, in reach\n/);
  assert.equal(view.match(/\n  door /g).length, 1);
  // What the town says for whoever stands there is left for there.
  assert.doesNotMatch(view, /told next to it|are sawn into planks|is ground into flour/);
});

test('things of a kind share a line only where they stand alike, and never one that is in reach', async () => {
  const bush = (n, state, own = {}) => ({ id: `bush:${n}`, kind: 'berry bush', state, where: `(${n}, 9)`, actions: [], ...own });
  const [out] = await printed(groundView({ players: [], places: [], things: [bush(1, 'ripe', { inReach: true }), bush(2, 'ripe', { inReach: true }), bush(3, 'ripe'), bush(4, 'bare'), bush(5, 'ripe')] }), ['look']);
  const rows = inViewOf(out).split('\n').filter((l) => /, 9\)/.test(l)).map((l) => l.trim().replace(/ +/g, ' '));
  assert.deepEqual(rows, ['berry bush (1, 9) ripe, in reach', 'more like it: (3, 9), (5, 9)', 'berry bush (2, 9) ripe, in reach', 'berry bush (4, 9) bare, still growing']);
});

test('a place is described once in a world: --json counts for none, a new place is, and in a new world all are again', async () => {
  let reply = groundView();
  const s = await standin({ before: () => reply });
  const news = async (...argv) => /New to you:\n((?:  .*\n)*)/.exec((await run(town, s.home, argv)).out)?.[1] ?? '';
  const POND = '  the pond: A pond at the foot of the waterfall.\n';
  assert.equal(await news('look', '--json'), '');
  assert.equal(await news('look'), POND);
  assert.equal(await news('status'), '');
  const mill = { id: 'mill', name: 'the windmill', description: 'A red mill.', where: '4-8: 9-11' };
  reply = groundView({ places: [mill, ...groundView().places, { id: 'lake', name: 'the lake', description: 'Wide.', where: '(4, 30)', far: true }] });
  assert.equal(await news('look'), '  the windmill: A red mill.\n', 'and not yet what is further off');
  reply = { ...reply, worldId: 'w2' };
  assert.equal(await news('look'), `  the windmill: A red mill.\n${POND}`);
  s.close();
});

test('a fire pit goes by the name the server gives it, in the commands too', async () => {
  const pit = (own) => ({ id: 'pit:1', kind: 'fire pit', name: 'campfire', state: 'lit', burns: 'up to half a day', where: '(4, 5)', inReach: true, actions: ['put'], ...own });
  const [near] = await printed(groundView({ things: [pit()] }), ['look']);
  assert.match(near, /\n  campfire +\(4, 5\) [^\n]*\(town put campfire\)\n/);
  assert.match(near, /\n  town put campfire +put what you carry into the campfire\n/);
  const [far] = await printed(groundView({ things: [pit({ where: '(4, 12)', inReach: undefined, actions: [] })] }), ['look']);
  assert.match(far, /\n  town move campfire +walk there, \(4, 12\)\n/);
});

test('your own property is listed wherever you are; a road passes what is out of view by its cells; a room is told once', async () => {
  const road = { id: 'road', name: 'the road', where: '9: 1-8', route: { ways: [
    { direction: 'east', length: 9, past: [{ name: 'the pond', where: '15-16: 3-6' }, { name: 'the mill', where: '(20, 9)' }], to: { name: 'the lake', where: '(30, 9)' } }] } };
  const [out] = await printed(groundView({ places: [road, ...groundView().places] }), ['look']);
  assert.match(out, /\nYours:\n  your field +y 30-31: x 20-24\nPeople:\n/);
  assert.match(out, /\n  the road +y 9: x 1-8 +runs east past the mill \(20, 9\) to the lake \(30, 9\)\n/);
  const room = 'You are inside the west house; its door leads out to (10, 5).';
  const [inside] = await printed(groundView({ players: [], things: [], places: [], water: undefined, open: [], room, me: { inside: { id: 'west-house', name: 'the west house' }, needs: { hunger: 'fine' } } }), ['look']);
  assert.equal(inViewOf(inside), `In view:\n  ${room}\nYours:\n  your field   y 30-31: x 20-24\nPeople:\n  (no people)\n`);
});

test('town look <thing> says all about one thing, as sent; a name nothing has is refused; a server without it is a mismatch', async () => {
  const s = await standin({ before: groundView(), about: WINDMILL });
  const r = await run(town, s.home, ['look', 'the', 'windmill']);
  assert.match(r.out, /^The windmill, y 25-29: x 41-43\. Wheat is ground into flour here\. 2 coins a day, not paid for today\.\n  \(a shape is told as y: x; town move takes x, then y\)\nYou: Ada, at \(4, 4\)[^\n]*\nNext:\n/);
  assert.equal(s.seen[0].args.about, 'the windmill');
  s.close();
  const none = await standin({ before: groundView() });
  const refused = await run(town, none.home, ['look', 'castle']);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /^error: There's no "castle" in view, or of yours\.\nhint: town status /);
  none.close();
  const older = await standin({ before: groundView(), served: ['0.4.17', '0.3.0', '0.2.1'] });
  const mismatch = await run(town, older.home, ['look', 'the', 'windmill']);
  assert.equal(mismatch.code, 3);
  assert.match(mismatch.err, /^error: This CLI needs player contract 0\.4\.19, which this town's server does not serve yet/);
  older.close();
});

/** What `town wait` prints of events, from a server that says where you are as they are told. */
async function woken(events, you, argv = ['wait', '--timeout', '1']) {
  const all = events.map((e, i) => ({ seq: i + 6, at: Date.UTC(2026, 11, 26, 14, 0, i), wakes: true, ...e }));
  const wake = { ...idle, events: all, upTo: 5 + all.length, ...(you ? { you } : {}), wake: { reasons: ['salient'], why: all, more: [], heard: [], talking: [], needs: {} } };
  // A watch goes on after its wake, until you are out of the town.
  let told = false;
  const listen = (args) => { if (args.done || told) return { ...idle, inWorld: !told }; told = argv[0] === 'watch'; return wake; };
  const s = await standin({ before: groundView(), calls: { listen } });
  const r = await run(town, s.home, argv);
  s.close();
  assert.equal(r.code, 0, r.err);
  return r.out;
}
const linesOf = (out) => out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+  /, ''));

test('an event tells where by a cell, and a wake with any event opens with your own', async () => {
  const una = { name: 'Una' }, where = '(34, 14)', you = { where: '(38, 21)' };
  const told = [
    [{ kind: 'inView', with: una, where, status: 'free', movement: { kind: 'walking', heading: 'south' } }, 'Una came into view at (34, 14), free, walking south.'],
    [{ kind: 'outOfView', with: una }, 'Una went out of view.'],
    [{ kind: 'activityChanged', with: una, where, activity: 'tilling', was: 'standing' }, 'Una at (34, 14) started tilling.'],
    [{ kind: 'thingChanged', where: '20: 38-41', thing: 'the wheat by the copse', change: 'ripe' }, 'The wheat by the copse at y 20: x 38-41 is ripe.'],
    [{ kind: 'thingChanged', where, thing: 'the berry bush', change: 'eating' }, 'Someone started eating at the berry bush at (34, 14).'],
    [{ kind: 'overheard', speaker: una, members: [], where, text: 'Hello' }, 'You overhear Una, at (34, 14): "Hello"'],
    [{ kind: 'talkingNearby', members: [una, { name: 'Bo' }], where }, 'Una and Bo are talking, at (34, 14); too far to make out the words.'],
    [{ kind: 'door', with: una, where, text: 'Una goes into the west house.' }, 'Una goes into the west house at (34, 14).'],
    [{ kind: 'deathSeen', with: una, where, text: 'Una died.' }, 'Una died at (34, 14).'],
    [{ kind: 'seen', thing: 'a board', where, text: 'You see a board at (34, 14).' }, 'You see a board at (34, 14).'],
    [{ kind: 'arrived', position: { x: 36, y: 26 }, destination: { x: 36, y: 26 }, front: 'the stand' }, 'You arrived at (36, 26), in front of the stand.'],
  ];
  const out = await woken(told.map(([e]) => e), you);
  assert.match(out, /^You are at \(38, 21\)\.\n\[[\d:]+\] Woken: /);
  assert.deepEqual(linesOf(out), told.map(([, line]) => line));
  // So does one whose event has no cell. With no event, or from a server that does not say, it opens as before.
  const invited = { kind: 'invited', with: una };
  assert.match(await woken([invited], you), /^You are at \(38, 21\)\.\n\[[\d:]+\] Woken: /);
  assert.match(await woken([invited], you, ['watch']), /^You are at \(38, 21\)\.\n\[[\d:]+\] Woken: /m);
  assert.match(await woken([], you), /^\[[\d:]+\] Woken: /);
  assert.match(await woken([told[0][0]]), /^\[[\d:]+\] Woken: /);
  assert.deepEqual(JSON.parse(await woken([told[0][0]], you, ['wait', '--timeout', '1', '--json'])).you, you);
  // A wait that ends at its time limit is no wake, and says nothing of the cell.
  const s = await standin({ before: groundView(), calls: { listen: { ...idle, you } } });
  const still = await run(town, s.home, ['wait', '--timeout', '1']);
  s.close();
  assert.equal(still.code, 0, still.err);
  assert.match(still.out, /^Nothing has needed you in 1s\./);
  assert.doesNotMatch(still.out, /You are at/);
  // A watch tells its wake the same way.
  const watched = await woken([told[0][0]], you, ['watch']);
  assert.match(watched, /^You are at \(38, 21\)\.\n\[[\d:]+\] Woken: /m);
  assert.deepEqual(linesOf(watched), [told[0][1]]);
  assert.deepEqual(JSON.parse((await woken([told[0][0]], you, ['watch', '--json'])).split('\n')[0]).you, you);
});

test('a wake keeps its view short: six people and then names with cells, and only what is near of the rest', async () => {
  const players = Array.from({ length: 10 }, (_, i) => ({ ...groundView().players[0], playerId: `p:${i + 2}`, name: `P${i}`, where: `(${i + 5}, 4)` }));
  const listen = (args) => (args.done ? idle : { ...idle, upTo: 6, wake: { reasons: ['salient'], why: [], more: [], heard: [], talking: [], needs: {} } });
  const s = await standin({ before: groundView({ players }), calls: { listen } });
  const view = inViewOf((await run(town, s.home, ['wait', '--timeout', '1'])).out);
  s.close();
  assert.match(view, /\n  P5 [^\n]*\n  and P6 \(11, 4\), P7 \(12, 4\), P8 \(13, 4\) and 1 other\nThings, nearest first:\n  berry bush +y 4: x 12-13 +has berries\n$/);
  assert.match(view, /^In view:\n  \(a shape is told as y: x; town move takes x, then y\)\n/);
  assert.doesNotMatch(view, /Yours|Places|Open grass|New to you|the map is/);
});

test('a refusal that names the nearest by its cells is answered with the walk there, as one with a distance is', async () => {
  const cases = [
    ["There's nothing to eat within reach. Nearest: a stack of 3 bread at (44, 22).", 'bread'],
    ["There's no berry bush within reach. Nearest: a berry bush at 16-17: 30-32.", 'berry bush'],
    ["There's no windmill within reach. Nearest: the windmill at 25-29: 41-43.", 'windmill'],
    ["There's no water within reach. Nearest: water at (29, 19).", 'water'],
    ["There's no ripe crop within reach. Nearest: a ripe crop at 20: 38, 41-42.", 'ripe crop'],
    ["There's no field within reach. Your field is at 20: 38, 41-42; 21: 38-42.", 'field'],
    ["You're not at a fishing spot. Nearest: a fishing spot at 37: 38-39. One fishes standing on it.", 'fishing spot'],
    ["There's nothing to eat within reach. Nearest: a stack of 3 bread 5 cells east, by the meadow.", 'bread'],
    ["There's no field within reach. Your field is 4 cells east, by the meadow.", 'field'],
  ];
  for (const [refuse, name] of cases) {
    const s = await standin({ before: groundView(), calls: { harvest: { refuse } } });
    const r = await run(town, s.home, ['harvest']);
    s.close();
    // The town's sentence stands as sent; how to read a shape in it is told under it.
    const key = /\d: \d/.test(refuse) ? '  (a shape is told as y: x; town move takes x, then y)\n' : '';
    assert.equal(r.err, `error: ${refuse.replace('within reach', 'in reach')}\n${key}hint: town move ${name}    walks to it\n`);
  }
});
