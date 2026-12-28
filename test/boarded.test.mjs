// The public house of a new town, boarded up until players have mended it together (town-b4k.10). What is said of it is the server's
// (convex/aiTown/publicHouse.ts in ai-town-multiplayer): the CLI prints it, and offers the command that the server says works now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, boardedHouse, boardedText, groundView, idle, run, standin } from '../tools/standin.mjs';
import { commandText, newsText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
async function played(scene, argv = scene.argv) {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return r;
}
const flat = (text) => text.replace(/\s+/g, ' ');

test('going in, and what is inside, is refused with how the house is mended, and the hint is that command', async () => {
  for (const [fn, words, why] of [['door', 'door', ''], ['store', 'store', "There's no store within reach, and none in view. "], ['cook', 'cook pumpkin soup', "There's no stove within reach. "], ['read', 'read map', "There's no map of the town within reach. "]]) {
    const { code, err } = await played({ before: groundView(), calls: { [fn]: { refuse: why + boardedText(18) } } }, words.split(' '));
    assert.equal(code, 1, words);
    assert.ok(err.includes(boardedText(18)), err);
    assert.match(err, /\nhint: town repair\n$/, words);
  }
});

test('a book that is behind the boards is no step to take, as a hint or under Next, until the house is open', async () => {
  const told = (rest) => `You're not carrying any raw fish. The book "Still Waters: An Angler's Notes" (fishing)${rest}`;
  const shut = told(' tells what to make gutted fish of, at the bookshelf in the public house, once it is open: it is boarded up, and 30 wood mend it.');
  const refused = async (text) => (await played({ before: groundView(), calls: { gut: { refuse: text } } }, ['gut'])).err;
  const err = await refused(shut);
  assert.ok(err.startsWith(`error: ${shut}\n`), err);
  assert.doesNotMatch(err, /town (buy|read)/);
  assert.match(await refused(told(', at the bookshelf in the public house, tells what to make gutted fish of.')), /\nhint: town buy fishing    at the bookshelf in the public house\n$/);
  const events = [{ seq: 6, at: 1797728700000, kind: 'worked', text: shut, wakes: true }];
  const listen = (args) => (args.done ? idle : { ...idle, events, upTo: 6, wake: { reasons: ['salient'], why: events, more: [], heard: [], talking: [], needs: {}, effects: [] } });
  const { out } = await played({ before: groundView(), calls: { listen } }, ['wait', '--timeout', '1']);
  assert.ok(out.includes(shut), out);
  assert.doesNotMatch(out, /town buy fishing/);
});

test('the look has it in one line, with what it still wants; Next offers the repair where the server says it can be done, and else the walk there', async () => {
  const near = (await played({ before: groundView({ things: [boardedHouse(18)] }) }, ['look'])).out;
  assert.ok(near.includes(`${boardedText(18).slice(0, -1)}, in reach (town repair)\n`), near);
  assert.equal(near.split('is boarded up').length, 2);
  // The server tells its place too, on the same cells: one line for both.
  const place = { id: 'public-house', name: 'the public house', description: 'Boarded up: nobody can go in until it is mended with wood.', where: boardedHouse(18).where, inReach: true };
  const both = (await played({ before: groundView({ things: [boardedHouse(18)], places: [place] }) }, ['look'])).out;
  assert.equal(both.split('\n').filter((l) => l.includes('y 18-23: x 29-33')).length, 1, both);
  assert.match(near, /\n  town repair +repair the public house with what you carry\n/);
  // With no wood in the arms.
  const empty = (await played({ before: groundView({ things: [boardedHouse(18, { actions: [] })] }) }, ['look'])).out;
  assert.doesNotMatch(empty, /\n  town repair /);
  const far = (await played({ before: groundView({ things: [boardedHouse(18, { inReach: undefined, actions: [] })] }) }, ['look'])).out;
  assert.match(far, /\n  town move public house /);
});

test('town repair says that it begins, and what each piece and the opening are told as', async () => {
  const r = await played(SCENES['repair, the public house']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^You begin to repair the public house\./);
  const told = [['worked', 'You nailed 6 wood to the public house: 12 still wanted.'], ['woodGiven', 'Ada nails 6 wood to the public house: 12 still wanted.'], ['opened', 'The public house is mended: its boards are gone, and it is open to everyone, for good. Go in by its door.']];
  const events = told.map(([kind, text], i) => ({ seq: 6 + i, at: 1797728700000, kind, text, wakes: true }));
  const listen = (args) => (args.done ? idle : { ...idle, events, upTo: 8, wake: { reasons: ['salient'], why: events, more: [], heard: [], talking: [], needs: {}, effects: [] } });
  const { out } = await played({ before: groundView(), calls: { listen } }, ['wait', '--timeout', '1']);
  for (const [, text] of told) assert.ok(out.includes(text), out);
});

test('the board has it first', async () => {
  const { out } = await played(SCENES['read, while the public house is boarded up']);
  assert.ok(out.includes(`From the town: ${boardedText(12)}\n    Wood is cut from any tree.\n`), out);
  assert.ok(out.indexOf('boarded up') < out.indexOf('Moss: 12 coins'), out);
});

test('help says that it starts boarded up, how it is mended, and how to eat until then', () => {
  const needs = flat(topicText('needs'));
  assert.match(needs, /The public house of a new town is boarded up: nobody can go in until it is mended\. That takes 30 wood in all, from anyone.* then town repair by its door/);
  assert.match(needs, /While the house is boarded up, the notice board by it tells them: town move board, then town read/);
  assert.match(flat(topicText('building')), /It is boarded up, with the bookshelf inside, until players have given it 30 wood in all/);
  assert.match(flat(commandText('repair')), /The public house of a new town is boarded up.* works in the wood you carry, with bare hands/);
  assert.match(newsText('0.20.1'), /Boarded up +the public house opens once/);
});
