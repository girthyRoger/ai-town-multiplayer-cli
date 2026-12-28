// Furniture (contract 0.4.23, town-eno.24): what is made of it and where, how a piece is placed and taken up again, and that one that
// lies on the ground is goods. The rules and the sentences are the server's (convex/aiTown/furnishing.ts and seating.ts in ai-town-multiplayer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { groundView, run, standin } from '../tools/standin.mjs';
import { commandText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
async function played(scene, argv) {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return { ...r, seen: s.seen };
}
const at = { where: '6: 3-4', cells: [[3, 6], [4, 6]], inReach: true };
const tired = { needs: { hunger: 'fine', social: 'fine', energy: 'tired' } };
const bed = { kind: 'bed', count: 1, told: '1 bed' };
const placed = { id: 'bed:3,6', kind: 'bed', state: 'free', text: 'Your bed.', actions: ['sleep', 'grab bed'], ...at };

test('the next steps are to make a piece of what is in the workbench, to place the one that is carried, and to take up one that is placed', async () => {
  const bench = { id: 'workbench:3,6', kind: 'workbench', holds: ['12 planks'], text: 'Your workbench.', actions: ['make wooden axe', 'make bed'], ...at };
  const making = (await played({ before: groundView({ things: [bench] }) }, ['status'])).out;
  assert.match(making, /holds 12 planks/);
  assert.match(making, /town make bed +make a bed of what is in the workbench/);
  assert.match(making, /town make wooden axe +make a wooden axe of what you carry/);
  assert.match((await played({ before: groundView({ me: { carrying: { ...bed, actions: ['place bed'] } } }) }, ['status'])).out, /town place bed +set it in the next free place for one in here/);
  const own = (await played({ before: groundView({ me: tired, things: [placed] }) }, ['status'])).out;
  assert.match(own, /town sleep +sleep in the bed next to you/);
  assert.match(own, /town grab bed +take the bed up from its place, into your arms/);
});

test('a piece that another brought is offered to be taken out, once they are let no longer', async () => {
  const theirs = { ...placed, text: "Rosa's bed. Rosa lets nobody else sleep in it. You no longer let Rosa have it here: town grab bed takes it out, and it is kept for Rosa at the board.", keptFor: 'Rosa', actions: ['grab bed'] };
  assert.match((await played({ before: groundView({ me: tired, things: [theirs] }) }, ['status'])).out, /town grab bed +take Rosa's bed out: it is kept for Rosa at the board/);
});

test('a bed that lies on the ground is goods, and not slept in', async () => {
  const lying = { id: 'stack:3,6', state: 'on the ground', actions: ['grab'], ...bed, ...at, where: '6: 3' };
  const r = (await played({ before: groundView({ me: tired, things: [lying] }) }, ['status'])).out;
  assert.match(r, /1 bed on the ground/);
  assert.match(r, /town grab bed +take bed into your arms/);
  assert.match(r, /town sleep +sleep on the ground/);
});

test('what is typed is sent, and what became of it is said in the words of the town', async () => {
  const set = await played({ before: groundView(), calls: { place: { did: 'placed', kind: 'potted plant', text: 'Your potted plant stands in its place, at 6: 3.' } } }, ['place', 'my', 'potted', 'plant']);
  assert.deepEqual([set.seen.find((c) => c.fn === 'place').args.what, set.out.split('\n')[0]], ['potted plant', 'Your potted plant stands in its place, at 6: 3.']);
  const taken = await played({ before: groundView(), calls: { grab: { kind: 'bed', taken: 1, told: '1 bed', left: 0, from: 'its place', holding: bed, text: 'You took up the bed. It is in your arms.' } } }, ['grab', 'bed']);
  assert.match(taken.out, /^You took up the bed\. It is in your arms\.\n/);
  const cell = await played({ before: groundView() }, ['place', 'bed', '3', '6']);
  assert.match(cell.err, /^error: town place takes no cell[\s\S]*\nhint: town place/);
  assert.equal(cell.seen.some((c) => c.fn === 'place'), false);
});

test('inside a home the You line says how good it is, in the town\'s word; a town from before says nothing', async () => {
  const you = async (inside) => (await played({ before: groundView({ me: { inside } }) }, ['status'])).out.match(/^You: .*$/m)[0];
  assert.match(await you({ id: 'house:4,4', name: "Bram's house", home: 'comfortable' }), / inside Bram's house, a comfortable home, doing nothing/);
  assert.match(await you({ id: 'smithy:4,4:upstairs', name: "the upstairs of Bram's smithy", floor: 'upstairs', building: "Bram's smithy", home: 'plain' }), / upstairs in Bram's smithy, a plain home, doing nothing/);
  assert.match(await you({ id: 'house:4,4', name: "Bram's house" }), / inside Bram's house, doing nothing/);
});

test('help names the six kinds of comfort, and what each word for a home takes', () => {
  const text = topicText('homes').replace(/\s+/g, ' ');
  assert.match(text, /six kinds of comfort: a bed, warmth \(a lit fire\), a table with a chair, light \(a candlestick or an iron lantern\), decoration \(a potted plant or a copper hen\) and storage \(a chest\)/);
  assert.match(text, /Bare: no bed\. Plain: a bed\. Comfortable: a bed and two other kinds\. Fine: all six/);
});

test('how worn a piece is shows where it stands and as it is carried, and what is worn is repaired', async () => {
  const iron = { ...placed, id: 'iron-bed:3,6', kind: 'iron bed', text: 'Your iron bed.', wear: 'worn out', actions: ['sleep', 'repair', 'grab iron bed'] };
  const chest = { id: 'iron-chest:3,6', kind: 'iron chest', text: 'Your iron chest.', wear: 'nearly worn out', actions: ['store', 'withdraw'], ...at };
  const own = (await played({ before: groundView({ me: tired, things: [iron, chest] }) }, ['status'])).out;
  assert.match(own, /iron bed .*Your iron bed; worn out/);
  assert.match(own, /iron chest .*Your iron chest; nearly worn out/);
  assert.match(own, /town sleep +sleep in the bed next to you/);
  assert.match(own, /town repair +repair the iron bed with what you carry/);
  assert.match(own, /town grab iron bed +take the iron bed up from its place/);
  const carrying = { kind: 'copper hen', count: 1, told: '1 copper hen', wear: 'worn out', actions: ['place copper hen'] };
  const out = (await played({ before: groundView({ me: { carrying } }) }, ['status'])).out;
  assert.match(out, /carrying 1 copper hen \(worn out\)/);
  assert.match(out, /town place copper hen/);
});

test('help tells how one is made, placed and taken up, and not that beds are built', () => {
  assert.match(topicText('homes').replace(/\s+/g, ' '), /town put workbench puts in what you carry, and town make <piece> makes one/);
  for (const text of [topicText('homes'), topicText('building'), commandText('build')]) assert.doesNotMatch(text, /town build (bed|chest)/);
});

const table = (more = {}) => ({ id: 'table:5,7', kind: 'table', state: '3 chairs free', sitters: ['Rosa'], freeChairs: 3, text: "Bram's table. Rosa sits there; 3 chairs are free. On it: 2 bread.", actions: [], where: '5-6: 7', cells: [[5, 7], [6, 7]], inReach: true, distance: 1, direction: 'south', ...more });

test('at a table in a house the next steps are to sit, to set out food, and to eat or take what is on it; from further off, to walk there', async () => {
  const near = (await played({ before: groundView({ things: [table({ actions: ['sit', 'put', 'eat bread', 'grab bread'] })] }) }, ['status'])).out;
  assert.match(near, /Rosa sits there; 3 chairs are free\. On it: 2 bread/);
  for (const step of [/town sit +sit down at the table/, /town put table +set the food you carry out on the table/, /town eat bread +eat bread off the table/, /town grab bread +take bread off the table/]) assert.match(near, step);
  assert.doesNotMatch(near, /draughts/);
  const far = (await played({ before: groundView({ things: [table({ inReach: false, distance: 4 })] }) }, ['status'])).out;
  assert.match(far, /town move table/);
  assert.doesNotMatch(far, /town sit/);
});

test('sitting down, setting out food, taking it and joining from a chair are told as they are', async () => {
  const seated = groundView({ me: { seated: true, doing: { kind: 'sitting', text: 'sitting at a table' } }, things: [table({ sitters: ['you', 'Rosa'] })] });
  const sat = await played({ before: groundView(), after: seated, calls: { sit: { already: false, with: ['Rosa'], text: 'You sit down at the table. Rosa sits there too.' } } }, ['sit']);
  assert.match(sat.out, /^You sit down at the table\. Rosa sits there too\.\n/);
  assert.match(sat.out, /town stop +get up from the table/);
  const put = await played({ before: groundView(), calls: { put: { kind: 'bread', put: 2, told: '2 bread', into: 'table', text: 'On it: 2 bread.' } } }, ['put', 'table']);
  assert.match(put.out, /^You put 2 bread on the table\. On it: 2 bread\.\n/);
  const took = await played({ before: groundView(), calls: { grab: { kind: 'bread', taken: 1, told: '1 bread', left: 1, from: 'table', holding: { kind: 'bread', count: 1 } } } }, ['grab', 'bread', '1']);
  assert.match(took.out, /^You took 1 bread off the table; 1 left there\.\n/);
  const joins = await played({ before: seated, calls: { joinIn: { name: 'Rosa', members: ['Rosa', 'Finn'], here: true } } }, ['join', 'Rosa']);
  assert.match(joins.out, /^You are joining Rosa and Finn from where you are\. .* not welcomed within a minute, you stop joining\./);
});

test('a furnace that is still hot says so, beside whose it is', async () => {
  const furnace = { id: 'furnace:3,6', kind: 'furnace', text: 'It is yours. Nobody else may use it.', holds: ['2 copper ore'], ...at };
  const seen = async (more) => (await played({ before: groundView({ things: [{ ...furnace, ...more }] }) }, ['status'])).out.match(/^ +furnace .*$/m)[0];
  assert.match(await seen({ state: 'lit', burns: 'up to a quarter of a day' }), /lit, burns for up to a quarter of a day; It is yours\. Nobody else may use it; holds 2 copper ore/);
  assert.doesNotMatch(await seen({}), /lit/);
});
