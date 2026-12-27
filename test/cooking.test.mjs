// Fire, cooking and cooked fish in the CLI (town-8lk.3, .4 and .6 in the server repository): the fire pit and the oven's
// fire in status, wood put into either, town cook, and cooked fish wherever goods are named. Refusals and events are the
// server's own words. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, chest, idle, pit, run, standin, view } from '../tools/standin.mjs';
import { COMMANDS, NEWS, TOPICS, commandText, indexText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
const row = (r, kind) => r.out.split('\n').find((l) => l.startsWith(`  ${kind} `))?.trim().split(/\s{3,}/);
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const sent = (r, fn) => r.seen.filter((c) => c.fn === fn).map(({ args: { token, contract, ...args } }) => args);
const oven = (own = {}) => ({ ...pit(own), id: 'oven:1', kind: 'oven' });
const RAW = { kind: 'raw fish', count: 3, freshness: 'fresh' };
const COOKED = { kind: 'cooked fish', count: 2, freshness: 'fresh', actions: ['eat cooked fish'] };
const WOOD = { kind: 'wood', count: 7 };
const status = (things, me = {}) => once({ before: view({ things, me }) }, ['status']);

test('status shows a fire pit lit or out, how long it burns in words, and what can be done there now (town-8lk.3 criterion 8)', async () => {
  const lit = await status([pit({ actions: ['cook'] })], { carrying: RAW });
  assert.deepEqual(row(lit, 'fire pit'), ['fire pit', '1 cell east, by the copse', 'lit, burns for up to half a day (town cook)']);
  assert.ok(next(lit).includes('town cook'), lit.out);
  const out = await status([pit({ state: 'out', burns: undefined, actions: ['put'] })], { carrying: WOOD });
  assert.deepEqual(row(out, 'fire pit'), ['fire pit', '1 cell east, by the copse', 'out (town put fire pit)']);
  assert.ok(next(out).includes('town put fire pit') && !next(out).includes('town cook'), out.out);
  // Nothing to do there now: nothing is offered.
  assert.ok(!next(await status([pit()])).some((c) => /cook|put/.test(c)));
});

test('status shows whether an oven is in use, whether it is lit, and what is in it (town-8lk.6 criteria 12, 13)', async () => {
  for (const [own, says] of [
    [{ state: 'free', fire: 'lit', burns: 'more than a day', holds: ['flour', 'water'], actions: ['bake bread'] }, 'free; lit, burns for more than a day; holds flour, water (town bake bread)'],
    [{ state: 'free', fire: 'out', burns: undefined, holds: ['flour'], actions: ['put'] }, 'free; not lit; holds flour (town put oven)'],
    [{ state: 'free', fire: 'out', burns: undefined, holds: [] }, 'free; not lit'],
    [{ state: 'baking', fire: 'lit', burns: 'up to a day', holds: ['water'] }, 'baking; lit, burns for up to a day; holds water'],
  ]) assert.equal(row(await status([oven(own)]), 'oven')[2], says);
});

test('town put puts wood into a fire pit or an oven, and says that it is lit and for how long (town-8lk.3 criterion 6, town-8lk.6 criterion 12)', async () => {
  const put = async (words, value) => { const r = await once({ before: view(), calls: { put: value } }, ['put', ...words]); assert.equal(r.code, 0, r.err); return [sent(r, 'put')[0], r.out.split('\n')[0]]; };
  assert.deepEqual(await put(['fire', 'pit'], { kind: 'wood', put: 5, into: 'fire pit', state: 'lit', burns: 'more than a day', holding: { kind: 'wood', count: 2 } }),
    [{ kind: 'fire pit' }, 'You put 5 wood into the fire pit. The fire pit is lit: its wood burns for more than a day. You still carry 2 wood.']);
  assert.deepEqual(await put(['fire', 'pit', '1'], { kind: 'wood', put: 1, into: 'fire pit', state: 'lit', burns: 'up to a quarter of a day', holding: null }),
    [{ kind: 'fire pit', count: 1 }, 'You put 1 wood into the fire pit. The fire pit is lit: its wood burns for up to a quarter of a day.']);
  assert.deepEqual(await put(['oven'], { kind: 'wood', put: 1, into: 'oven', state: 'free', fire: 'lit', burns: 'up to a quarter of a day', holds: ['flour'], holding: null }),
    [{ kind: 'oven' }, 'You put 1 wood into the oven. The oven is lit: its wood burns for up to a quarter of a day.']);
  assert.equal((await put(['oven'], { kind: 'flour', put: 1, into: 'oven', state: 'free', fire: 'out', holds: ['flour', 'water'], holding: null }))[1], 'You put 1 flour into the oven. The oven now has flour, water. It is not lit.');
  assert.equal((await put(['oven'], { kind: 'flour', put: 1, into: 'oven', state: 'free', fire: 'lit', burns: 'up to a day', holds: ['flour', 'water'], holding: null }))[1], 'You put 1 flour into the oven. The oven now has flour, water.');
  const both = await once({ before: view(), calls: { put: { refuse: 'More than one thing within reach takes wood. Say which: town put fire pit, town put oven.' } } }, ['put']);
  assert.deepEqual([both.code, both.err], [1, 'error: More than one thing in reach takes wood. Say which: town put fire pit, town put oven.\nhint: town put fire pit\n      town put oven\n']);
});

test('town cook starts to cook, says what will be told, and sends the reason; another food goes by its name (town-8lk.4 criterion 9)', async () => {
  const r = await once(SCENES.cook, ['cook', '--because', 'supper']);
  assert.equal(r.out.split('\n')[0], 'You start cooking 3 raw fish, one after another, into your arms. You are told when you stop, and why; what is cooked by then is yours, and the rest is still raw.');
  assert.deepEqual([sent(r, 'cook'), r.seen.find((c) => c.fn === 'cook').args.contract], [[{ because: 'supper' }], '0.4.18']);
  assert.match(r.out, /^You: Ada, at \(4, 4\), cooking/m);
  assert.ok(next(r).includes('town wait') && next(r).includes('town stop'), r.out);
  for (const words of [['fish'], ['raw', 'fish'], ['all', 'the', 'fish']]) assert.equal((await once(SCENES.cook, ['cook', ...words])).code, 0, words.join(' '));
  assert.equal((await once({ ...SCENES.cook, calls: { cook: { count: 3, already: true } } }, ['cook'])).out.split('\n')[0], 'You are already cooking.');
  assert.deepEqual(sent(await once(SCENES.cook, ['cook', 'all', 'the', 'fish']), 'cook'), [{ food: 'fish' }]);
});

test('each refusal is shown with its reason and exits 1, with the walk or the command it names (town-8lk.4 criterion 9, town-8lk.6 criterion 13)', async () => {
  for (const [command, refuse, hint] of [
    ['cook', "There's no fire pit within reach. Nearest: a fire pit 4 cells north, by the copse.", 'town move fire pit    walks to it'],
    ['cook', 'This fire pit is not lit: there is no wood in it.', 'town status    shows where you are and what you can do'],
    ['cook', "You're not carrying any raw fish.", 'town status    shows where you are and what you can do'],
    ['bake', 'This oven is not lit: there is no wood in it.', 'town status    shows where you are and what you can do'],
  ]) {
    const r = await once({ before: view(), calls: { [command]: { refuse } } }, [command]);
    assert.deepEqual([r.code, r.out, r.err], [1, '', `error: ${refuse.replace('within reach', 'in reach')}\nhint: ${hint}\n`]);
  }
  const older = await once({ before: view(), served: ['0.4.13', '0.3.0', '0.2.1'], lacks: ['cook'] }, ['cook']);
  assert.deepEqual([older.code, older.out], [3, '']);
});

test('the end of cooking, and of eating a cooked fish, are told in a wake, in the log, and as a line when there is more (town-8lk.4)', async () => {
  const cooked = { seq: 6, at: 1, wakes: true, kind: 'cooked', count: 1, reason: 'fireOut', lies: 2, text: 'You cooked 1 fish. The fire went out. The 2 raw fish that were not cooked lie on the ground where you were.' };
  const ate = { seq: 7, at: 2, wakes: true, kind: 'ateCookedFish', reason: 'full', state: 'fine', text: 'You ate a cooked fish, and you are full.' };
  const wake = { reasons: ['activityEnded'], why: [cooked], more: [{ kind: 'cooked', names: [], others: 0 }, { kind: 'ateCookedFish', names: [], others: 0 }], heard: [], talking: [], needs: {}, effects: [] };
  const r = await once({ before: view({ things: [pit({ state: 'out', burns: undefined })], me: { carrying: COOKED } }), calls: { listen: (args) => (args.done ? idle : { ...idle, events: [cooked, ate], upTo: 7, wake }) } }, ['wait', '--timeout', '1']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /You cooked 1 fish\. The fire went out\. The 2 raw fish that were not cooked lie on the ground where you were\./);
  assert.match(r.out, /your cooking ended.*you stopped eating/s);
  const log = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events: [cooked, ate] } } }, ['log']);
  assert.match(log.out, /The fire went out\.[^]*You ate a cooked fish, and you are full\./);
});

test('cooked fish is eaten, and named wherever goods are (town-8lk.4 criteria 10, 11)', async () => {
  const seen = await status([], { carrying: COOKED, needs: { hunger: 'hungry' } });
  assert.ok(next(seen).includes('town eat cooked fish'), seen.out);
  assert.match(seen.out, /carrying 2 cooked fish \(fresh\)/);
  assert.doesNotMatch(seen.out, /no berry bush/);
  const eat = await once({ before: view(), after: view({ me: { eating: { kind: 'cooked fish' }, doing: { kind: 'eating', text: 'eating cooked fish' } } }), calls: { eat: { kind: 'cooked fish', already: false } } }, ['eat', 'cooked', 'fish']);
  assert.deepEqual([sent(eat, 'eat'), eat.out.split('\n')[0]], [[{ food: 'cooked fish' }], 'You start eating a cooked fish. You are told when it is eaten; if you move, talk or stop before that, it is untouched.']);
  const which = await once({ before: view(), calls: { eat: { refuse: 'Say what to eat. What works here: town eat cooked fish, town eat berries.' } } }, ['eat']);
  assert.match(which.err, /\nhint: town eat cooked fish\n {6}town eat berries\n$/);
  const out = await once({ before: view({ things: [chest(['store'])] }), calls: { withdraw: { kind: 'cooked fish', withdrawn: 2, from: 'chest', store: { kind: 'cooked fish', count: 13, holds: 15, freshness: 'fresh' }, holding: COOKED } } }, ['withdraw', 'cooked', 'fish', '2']);
  assert.equal(out.out.split('\n')[0], 'You took 2 cooked fish out of your store in the chest. It now has cooked fish 13 of 15 (fresh). You carry 2 cooked fish (fresh).');
  for (const words of [['2', 'cooked', 'fish'], ['cooked', 'fish', '2']]) {
    const offer = await once({ before: view({ me: { carrying: COOKED } }), calls: { trade: { did: 'offered', with: 'Moss', text: 'You offer Moss 2 cooked fish for 3 coins.' }, listen: idle } }, ['trade', 'Moss', ...words, 'for', '3', 'coins']);
    assert.deepEqual(sent(offer, 'trade'), [{ what: 'offer', name: 'Moss', give: [{ what: 'cooked fish', count: 2 }], want: [{ what: 'coins', count: 3 }] }], words.join(' '));
  }
});

test('help: town cook, the fire in put and bake, a line each in How to play, and the news; rules only (town-8lk.3, .4, .6)', async () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  const [page, put, bake] = ['cook', 'put', 'bake'].map((c) => flat(commandText(c)));
  for (const rule of ['cooked one after another, into your arms', 'What is cooked by then is yours, and the rest is raw as before', 'it is a whole meal', 'It keeps longer in a room than out in the town.', 'An oven cooks no fish, and a fire pit bakes no bread.', 'Any number of people cook at one fire pit at a time.']) assert.ok(page.includes(rule), rule);
  for (const rule of ['A fire pit takes wood, and what is cooked in it.', 'Either is lit while there is wood in it, and out when there is none', 'one piece at a time', 'Anyone can put wood in, and anyone can use the fire.']) assert.ok(put.includes(rule), rule);
  for (const rule of ['An oven is lit while there is wood in it.', 'Wood is only what it burns', 'the fire goes out']) assert.ok(bake.includes(rule), rule);
  // How much wood goes in and how long it lasts are for a player to see.
  assert.doesNotMatch(put.replace(/town put oven 5/g, ''), /\d/);
  for (const text of [page, put, bake]) assert.doesNotMatch(text, /\b(?:should|better|best|worth|try to|tip:|recommend|goal|aim|win|rich|safe)\b/i);
  const play = flat(TOPICS.play.body.join(' '));
  assert.ok(play.includes('11. A fire pit is lit while there is wood in it: town put puts in the wood you carry, and town cook cooks the raw fish you carry there (town cook --help).'));
  assert.ok(play.includes('12. An oven, too, is lit while there is wood in it, and bakes only then (town bake --help).'));
  assert.match(indexText(), /fish, chop, cook, make, equip, unequip \(town help farming\|tools\)/);
  for (const name of ['The fire pit', 'Cooked fish', 'The oven']) assert.ok(NEWS.find(([v]) => v === '0.17')[1].some(([n]) => n === name), name);
  assert.ok(COMMANDS.cook && playbookText().includes('### town cook\n'));
  for (const [word, topic] of [['cooking', 'farming'], ['cooked fish', 'farming'], ['fire pit', 'campfire'], ['campfire', 'campfire']]) assert.equal((await once({ before: view() }, ['help', ...word.split(' ')])).out.trimEnd(), topicText(topic));
  assert.ok(flat(topicText('coins')).includes('It does not buy raw fish, cooked fish or wood.'));
});
