// What players put up, dig, work and deal in (epics town-b4k, town-p59, town-beo, town-r1r, town-mzt): what the CLI sends for what is
// typed, and how it lays out the answer. The rules and the sentences are the server's (convex/api/building.ts, upkeep.ts,
// metal.ts and trade.ts in ai-town-multiplayer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, buildingSite, built, byThing, counter, groundView, idle, run, standin, view } from '../tools/standin.mjs';
import { COMMANDS, TOPICS, commandText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
/** One command in a scene: { code, out, err }, and what it sent in `sent` ({ fn, args }, without the sign-in). */
async function played(scene, argv = scene.argv) {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return { ...r, sent: s.seen.filter((c) => c.fn !== 'look' && c.fn !== 'listen').map(({ fn, args: { token, contract, ...args } }) => ({ fn, args })) };
}
const first = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n')[0]; };
/** What a command sends, by its words, in a town that answers any of it. */
const sends = async (fn, words) => (await played({ before: groundView(), calls: { [fn]: { text: 'Done.', coins: 1 } } }, words.split(' '))).sent.map(({ args }) => args);
const refused = async (fn, words, refuse) => (await played({ before: groundView(), calls: { [fn]: { refuse } } }, words.split(' '))).err;
const row = async (thing) => (await played({ before: groundView({ things: [thing] }) }, ['look'])).out;
const flat = (text) => text.replace(/\s+/g, ' ');

test('each command sends what was typed, and prints what the town says', async () => {
  const said = {
    'build, confirmed': { kind: 'smithy', x: 10, y: 4, confirm: true }, 'build, working': {}, repair: {}, 'take down': {}, mine: { count: 3 }, smelt: { metal: 'copper' },
    'make, at an anvil': { what: 'nails', count: 7 }, gut: {}, 'gut, some': { count: 2 }, saw: { count: 9 }, price: { coins: 4 }, 'rent, a bed': {}, stock: { count: 5, price: 2 }, 'stock, none': {},
    want: { count: 10, what: 'copper ore', price: 2 }, 'want, none': {}, 'buy, goods': { what: 'plank', count: 3 }, 'sell, at a counter': {}, 'till, a box': { box: '38-42 20-22' },
  };
  for (const [name, args] of Object.entries(said)) {
    const scene = SCENES[name], [[fn, { text }]] = Object.entries(scene.calls);
    const r = await played(scene);
    assert.deepEqual(r.sent, [{ fn, args }], name);
    assert.ok(first(r).startsWith(text.replace('within reach', 'in reach')), `${name}: ${first(r)}`);
  }
});

test('town build asks first: the answer marks nothing, and the next step is the same with --confirm', async () => {
  const r = await played(SCENES.build);
  assert.deepEqual(r.sent, [{ fn: 'build', args: { kind: 'smithy', x: 10, y: 4 } }]);
  assert.match(r.out, /Nothing is marked yet[\s\S]*\nNext:\n  town build smithy 10 4 --confirm +mark this ground as your building site\n/);
  const json = JSON.parse((await played(SCENES.build, [...SCENES.build.argv, '--json'])).out);
  assert.equal(json.next[0].command, 'town build smithy 10 4 --confirm');
  assert.doesNotMatch((await played(SCENES['build, confirmed'])).out, /--confirm/);
  // However the cell is typed; and with no cell, for what has none.
  for (const words of ['build smithy (10, 4)', 'build a smithy at 10,4', 'build smithy 10 4']) assert.deepEqual(await sends('build', words), [{ kind: 'smithy', x: 10, y: 4 }], words);
  assert.deepEqual(await sends('build', 'build campfire'), [{ kind: 'campfire' }]);
  assert.equal((await played(SCENES.build, ['build', 'smithy', '10'])).code, 2);
  assert.match(await refused('build', 'build smithy', 'Say where its top left cell is to be: town build smithy <x> <y>. That tells you what it would cover, and marks nothing yet.'), /\nhint: town build smithy <x> <y>\n$/);
  assert.match(await refused('build', 'build bed 4 4', 'A bed goes to the next free place for one in your house: town build bed, with no cell.'), /\nhint: town build bed\n$/);
});

test('what is brought to a building site is told with how far it is; what is put into a furnace, with what it holds', async () => {
  assert.equal(first(await played(SCENES['put, into a building site'])), "You put 15 wood into the building site. Bram's building site (a smithy): 24 wood brought, none worked in. It wants more.");
  const furnace = { before: groundView(), calls: { put: { kind: 'wood', put: 2, told: '2 wood', into: 'furnace', holds: ['copper ore', 'wood'], holding: null } } };
  assert.equal(first(await played(furnace, ['put', 'furnace'])), 'You put 2 wood into the furnace. The furnace now has copper ore, wood.');
  assert.match(await refused('put', 'put', 'More than one thing in reach takes wood. Say which: town put fire pit, town put building site.'), /\nhint: town put fire pit\n {6}town put building site\n$/);
});

test('town take down is one command of two words, and town take is still grab', async () => {
  for (const words of ['take down', 'takedown']) assert.deepEqual((await played(SCENES['take down'], words.split(' '))).sent, [{ fn: 'takeDown', args: {} }], words);
  // It is for good, so a name that it would not heed is refused.
  assert.equal((await played(SCENES['take down'], ['take', 'down', 'bakery'])).code, 2);
  assert.deepEqual(await sends('grab', 'take wheat'), [{ kind: 'wheat' }]);
  for (const words of [['take', 'down', '--help'], ['help', 'take', 'down']]) assert.equal((await played(SCENES['take down'], words)).out.trimEnd(), commandText('take down'));
  assert.equal((await played(SCENES.look, ['take', '--help'])).out.trimEnd(), commandText('grab'));
  assert.match(await refused('takeDown', 'take down', "Your smithy can't be taken down until it is empty. Still there: bread in a chest; 10 coins set aside at the counter for what you ask for (town want none)."), /^error: Your smithy can't[^\n]*bread in a chest[^\n]*\nhint: town want none\n$/);
  assert.match(await refused('build', 'build', 'It is worn out: town take down, or town repair.'), /\nhint: town take down\n {6}town repair\n$/);
});

test('till takes a box x first, or as a view tells a shape, and one cell', async () => {
  for (const [words, box] of [['till 38-42 20-22', '38-42 20-22'], ['till 38 20', '38 20'], ['till (38, 20)', '38 20'], ['till 20-22: 38-42', '38-42 20-22'], ['till 20: 38-42', '38-42 20']]) assert.deepEqual(await sends('till', words), [{ box }], words);
  assert.deepEqual(await sends('till', 'till 6'), [{ count: 6 }]);
  assert.deepEqual(await sends('till', 'till north west'), [{ direction: 'north-west' }]);
  // A server from before boxes does not fit this CLI.
  assert.equal((await played({ before: view(), calls: { till: { extra: 'box' } } }, ['till', '38', '20'])).code, 3);
});

test('a price, a stock and an order are numbers of coins, or none; what is unclear sends nothing', async () => {
  assert.deepEqual(await sends('price', 'price none'), [{}]);
  assert.deepEqual(await sends('price', 'price 4 coins'), [{ coins: 4 }]);
  assert.deepEqual(await sends('stock', 'stock 5 at 2 coins each'), [{ count: 5, price: 2 }]);
  assert.deepEqual(await sends('want', 'want 10 planks for 2'), [{ count: 10, what: 'planks', price: 2 }]);
  for (const words of ['price', 'price oven 4', 'stock', 'stock 5', 'stock 5 plank 2', 'want', 'want planks 2', 'want 10 planks', 'mine rock', 'saw planks', 'gut plank', 'repair smithy', 'buy']) {
    const r = await played({ before: view() }, words.split(' '));
    assert.equal(r.code, 2, words);
    assert.deepEqual(r.sent, [], words);
  }
});

test('buying and selling are at a counter or as before, by what the town answers', async () => {
  assert.equal(first(await played(SCENES['sell, at a counter'])), 'You brought 5 wood that Bram asked for, and were paid 5 coins. No more are wanted at that price. You have 5 coins now. You still carry 3 wood.');
  assert.equal(first(await played(SCENES['buy, goods'])), 'You bought 3 planks from Bram for 6 coins. You have 3 coins now.');
  // A server from before counters sells a book by that name alone, and no goods.
  const { buy } = SCENES.buy.calls;
  const older = { ...SCENES.buy, calls: { buy: (args) => (args.what === undefined ? buy : { extra: 'what' }) } };
  const book = await played(older);
  assert.deepEqual(book.sent.map((c) => c.args), [{ what: 'farming' }, { book: 'farming' }]);
  assert.ok(first(book).startsWith(buy.text));
  assert.equal((await played(older, ['buy', 'plank', '3'])).code, 3);
  assert.deepEqual((await sends('trade', 'trade Rosa copper bars 2 for 3 coins'))[0].give, [{ what: 'copper bars', count: 2 }]);
});

test('a server without a command is a mismatch, and says so', async () => {
  for (const words of ['build', 'repair', 'take down', 'mine', 'smelt', 'gut', 'saw', 'price 4', 'stock 5 2', 'want 5 wood 2']) assert.equal((await played({ before: view(), calls: {} }, words.split(' '))).code, 3, words);
});

test('the view says whose a thing is, how worn, what it holds and what it costs, each once', async () => {
  assert.match(await row(built({ wear: 'worn', actions: ['repair', 'take down'] })), /\n  your smithy +y 4-7: x 10-14 +door at \(12, 7\); worn, in reach \(town repair, town take down\)\n/);
  assert.match(await row(buildingSite(['build'])), /9 wood brought, 2 worked in\. It wants more, in reach \(town build\)\n/);
  assert.match(await row(byThing('oven', { state: 'free', fire: 'lit', holds: ['flour'], text: "Bram's oven.", rent: { price: 4, paid: false, text: '4 coins a day, not paid for today' }, actions: ['rent'] })), /  free; lit; Bram's oven; holds flour; 4 coins a day, not paid for today, in reach \(town rent oven\)\n/);
  const bed = await row(byThing('bed', { state: 'taken', sleeper: 'Una', text: "Bram's bed. It is to let, for 5 coins a night.", rent: { price: 5, paid: false, text: '5 coins a night, not paid' }, actions: ['rent'] }));
  assert.match(bed, /  taken: Una is asleep in it; Bram's bed\. It is to let, for 5 coins a night, in reach \(town rent bed\)\n/);
  assert.match(bed, /\n  town rent bed +pay 5 coins for a night in the bed\n/);
  // No walk is offered to what nothing is done at.
  for (const kind of ['rubble', 'house']) assert.doesNotMatch(await row(byThing(kind, { where: '(4, 12)', inReach: undefined })), new RegExp(`town move ${kind}`));
  assert.match(await row(byThing('copper rock', { where: '(4, 12)', inReach: undefined })), /\n  town move copper rock /);
});

test('what waits at a counter is not told by what is kept at the board, and is named kind by kind', async () => {
  const kept = { text: 'Kept for you: 5 flour, 2 bread.', items: [{ kind: 'flour', count: 5 }, { kind: 'bread', count: 2 }] };
  const { out } = await played({ before: groundView({ things: [counter(['collect'])], me: { needs: {}, kept } }) }, ['look']);
  assert.match(out, /\n  town collect +take the goods kept for you at the counter into your arms\n/);
  assert.doesNotMatch(out, /town collect flour/);
  const waiting = [{ kind: 'plank', count: 5, told: '5 planks' }, { kind: 'nails', count: 2, told: '2 nails' }];
  const named = (await played({ before: groundView({ things: [{ ...counter(['collect']), counter: { forSale: [], wanted: [], waiting } }], me: { needs: {}, kept } }) }, ['look'])).out;
  assert.match(named, /\n  town collect plank +take the plank kept for you at the counter into your arms\n  town collect nails +/);
});

test('a chest in a house of yours has no limit, and may be empty', async () => {
  const store = (items) => played({ before: groundView(), calls: { store: { kind: 'chest', items } } }, ['store']);
  assert.equal(first(await store([{ kind: 'plank', count: 90, told: '90 planks' }])), 'Your store in the chest: 90 planks.');
  assert.equal(first(await store([])), 'Your store in the chest: nothing.');
});

test('the board\'s counters and beds are read with the rest', async () => {
  const sections = [{ kind: 'counters', text: 'For sale and wanted at counters, whether their owners are there or away:', lines: ['The public house, (20, 33): For sale: 5 planks at 2 coins each (Bram).'] },
    { kind: 'beds', text: 'Beds to let:', lines: ["Bram's house, door at (12, 7): 5 coins a night"], beds: [{ owner: 'Bram', price: 5, x: 12, y: 7 }] }];
  const { out } = await played({ before: groundView(), calls: { read: { kind: 'board', sections } } }, ['read']);
  for (const { text, lines } of sections) assert.ok(out.includes(`  ${text}\n    ${lines[0]}\n`), out);
});

test('what becomes of what was put up is told in the town\'s sentence, and counted past what a wake lists', async () => {
  const events = [['built', 'Your smithy stands.'], ['lapsed', 'Your building site is gone.'], ['takenDown', 'The house was taken down.'], ['movedAside', 'You were moved aside.'], ['worked', 'You mined 2 copper rocks.']].map(([kind, text], i) => ({ seq: 6 + i, at: 1797728700000, kind, text, wakes: true }));
  const more = ['built', 'lapsed', 'takenDown', 'movedAside'].map((kind) => ({ kind, names: [], others: 0 }));
  const listen = (args) => (args.done ? idle : { ...idle, events, upTo: 10, wake: { reasons: ['salient'], why: events, more, heard: [], talking: [], needs: {}, effects: [] } });
  const { out } = await played({ before: groundView(), calls: { listen } }, ['wait', '--timeout', '1']);
  for (const { text } of events) assert.ok(out.includes(text), text);
  assert.doesNotMatch(out, /something else happened/);
});

test('a player who is called as a command is stays a name: it becomes no hint, and is not rewritten', async () => {
  assert.doesNotMatch(await refused('stock', 'stock 1 1', "This is town quit's counter."), /hint: town quit/);
  assert.match(await refused('sell', 'sell', "That is town observe's anvil: town rent, 3 coins."), /^error: That is town observe's anvil: town rent, 3 coins\.\nhint: town rent\n$/);
  const said = 'You bought 1 plank from town observe for 2 coins.';
  assert.ok(first(await played({ before: groundView(), calls: { buy: { did: 'bought', from: 'town observe', coins: 3, text: said } } }, ['buy', 'plank'])).startsWith(said));
  const sections = [{ kind: 'standings', text: 'Coins now:', lines: ['1. town observe: 5 coins'] }, { kind: 'counters', text: 'For sale:', lines: ['The public house, (20, 33): For sale: 5 planks at 2 coins each (town observe).'] }];
  const { out } = await played({ before: groundView(), calls: { read: { kind: 'board', sections } } }, ['read']);
  for (const { lines: [line] } of sections) assert.ok(out.includes(line), out);
});

test('work the town has no sentence for is still told as begun', async () => {
  assert.equal(first(await played({ before: groundView(), calls: { build: { did: 'working', already: false, text: '' } } }, ['build'])), 'You begin.');
  assert.equal(first(await played({ before: groundView(), calls: { build: { did: 'working', already: true, text: '' } } }, ['build'])), 'You are already at it.');
});

test('hints name what a refusal names, up to where its sentence goes on', async () => {
  for (const [text, hints] of [
    ['Say what to smelt. What can be smelted here now: town smelt copper, town smelt iron.', ['town smelt copper', 'town smelt iron']],
    ['More than one kind of thing waits for you here: 5 planks, 2 iron. Say which: town collect plank and town collect iron.', ['town collect plank', 'town collect iron']],
    ['There is a place for no more. town stock none takes what is there off sale.', ['town stock none']],
    ['Say how many, what, and the price of each: town want <count> <what> <price>.', ['town want <count> <what> <price>']],
    ['A bush. town eat berries eats some.', ['town eat berries']],
    ['town put puts in the wood you carry.', ['town put']],
    ['Next to one, town read reads it.', ['town read']],
    ['A box is x first, then y: town till 38-42 20-22; one cell is town till 38 20.', ['town till 38-42 20-22']],
  ]) assert.equal((await refused('sell', 'sell', text)).split('\n').slice(1, -1).map((l) => l.slice(6)).join('|'), hints.join('|'));
});

test('help teaches the dry run, the gap, raising together, taking down, metal, homes and counters, and no number of what a thing takes', async () => {
  const build = flat(commandText('build')), building = flat(topicText('building')), down = flat(commandText('take down'));
  assert.match(build, /Always run it without --confirm first/);
  assert.ok(build.indexOf('town build smithy 12 20 ') < build.indexOf('town build smithy 12 20 --confirm'));
  for (const says of [/a gap one cell wide that can be walked/, /two at work are done in half the time/, /First town build smithy <x> <y>, without --confirm/, /must be empty first/, /What is still in it then is lost/, /in the book on building/, /nobody has used for 7 town days is abandoned, and a workbench is anyone's after 3/, /keeps a building yours is that you are in it, or that anyone uses what is in it/, /Whoever paid today to use something in it has those coins back/]) assert.match(building, says);
  for (const says of [/has to be empty first/, /half of what it was built of lies there/, /what is still in it then is lost/, /Whoever paid today to use something in it has those coins back/]) assert.match(down, says);
  for (const topic of ['building', 'metal', 'homes', 'counters']) {
    assert.ok(TOPICS[topic].body.every((l) => l.length <= 100), topic);
    assert.doesNotMatch(topicText(topic).replace('30 wood in all', ''), /\d+ (wood|logs?|copper|iron|ore|planks?|nails)/, topic);
  }
  for (const [word, topic] of [['smithy', 'building'], ['building site', 'building'], ['anvil', 'metal'], ['ore', 'metal'], ['house', 'homes'], ['bed', 'homes'], ['counter', 'counters']]) assert.equal((await played(SCENES.look, ['help', ...word.split(' ')])).out.trimEnd(), topicText(topic), word);
  for (const name of ['build', 'repair', 'take down', 'mine', 'smelt', 'saw', 'gut', 'price', 'stock', 'want', 'rent', 'buy', 'grab', 'put', 'cook', 'bake', 'mill', 'move', 'invite']) assert.ok(COMMANDS[name].happens.every((l) => l.length <= 100), name);
});

/** Commands one after another in one folder, each in the scene as it is by then: what each sent, and its error. */
async function inTurn(scene, ...commands) {
  const s = await standin(scene), done = [];
  for (const words of commands) {
    const from = s.seen.length, r = await run(town, s.home, words.split(' '));
    done.push({ ...r, sent: s.seen.slice(from).filter((c) => c.fn !== 'look' && c.fn !== 'listen').map(({ args: { token, contract, ...args } }) => args)[0] });
  }
  s.close();
  return done;
}
const toLet = (kind, price) => byThing(kind, { rent: { price, paid: false, text: `${price} coins a day, not paid for today` }, actions: ['rent'] });
const onSale = (kind, told, price, own = {}) => ({ kind, count: 5, told, price, who: 'Bram', ...own });

test('help knows the town as it is: none of what it had before, and what was put in can be taken back', () => {
  const pages = [...Object.keys(TOPICS).filter((t) => t !== 'campfire').map(topicText), ...Object.keys(COMMANDS).map(commandText)].map(flat);
  for (const page of pages) assert.doesNotMatch(page, /windmill|barrel|fire pit|the public building|the town's (?:oven|fee)|fee of the town/i, page.slice(0, 60));
  assert.doesNotMatch(pages.join('\n'), /can ?not be taken out (?:of|again, nor)|can not be taken/);
  assert.match(flat(commandText('grab')), /what you put into an oven, a fire, a furnace or an anvil yourself and is still in there you can take back/);
  for (const command of ['rent', 'buy']) assert.match(flat(commandText(command)), /never pay more .*The same command again then pays it/);
});

test('rent and buy pay at most the price that was told; a dearer one is told, and the same command again agrees to it', async () => {
  let ovenCosts = 4, planksCost = 2;
  const before = () => groundView({ things: [toLet('oven', ovenCosts), toLet('bed', 5), { ...counter(['buy plank']), counter: { forSale: [onSale('plank', '5 planks', 9), onSale('plank', '5 planks', 1, { who: 'Ada', mine: true }), onSale('plank', '5 planks', planksCost)], wanted: [], waiting: [] } }] });
  const paid = { did: 'rented', coins: 3, text: 'Paid.' };
  const calls = {
    rent: ({ kind, price }) => (kind === 'oven' && price < ovenCosts ? { refuse: `The oven costs ${ovenCosts} coins a day now.` } : paid),
    buy: ({ price }) => (price < planksCost ? { refuse: `The price of planks is ${planksCost} coins each here now.` } : paid),
  };
  const scene = { before, calls };
  assert.deepEqual((await inTurn(scene, 'rent oven', 'look', 'rent', 'rent the oven', 'rent bed', 'buy planks 3', 'buy plank', 'buy nails')).filter((r) => r.sent).map((r) => r.sent),
    [{ kind: 'oven' }, {}, { kind: 'oven', price: 4 }, { kind: 'bed', price: 5 }, { what: 'planks', count: 3, price: 2 }, { what: 'plank', price: 2 }, { what: 'nails' }], 'with nothing told yet, or two to choose from, none is sent');
  assert.deepEqual((await inTurn({ before: () => groundView({ things: [toLet('oven', 4)] }), calls: { rent: paid } }, 'look', 'rent'))[1].sent, { price: 4 });
  const s = await standin(scene);
  await run(town, s.home, ['look']);
  [ovenCosts, planksCost] = [6, 3];
  const dearer = await run(town, s.home, ['rent', 'oven']);
  assert.deepEqual([dearer.code, dearer.err], [1, 'error: The oven costs 6 coins a day now.\nhint: town rent oven    pays 6 coins\n']);
  assert.equal((await run(town, s.home, ['rent', 'oven'])).code, 0);
  s.close();
  const t = await standin(scene);
  await run(town, t.home, ['look']);
  planksCost = 8;
  assert.equal((await run(town, t.home, ['buy', 'planks', '2'])).err, 'error: The price of planks is 8 coins each here now.\nhint: town buy planks 2    pays 8 coins each\n');
  t.close();
});

test('a price told as you are woken is the one that rent pays', async () => {
  const wake = (args) => (args.done ? idle : { ...idle, upTo: 7, wake: { reasons: ['heartbeat'], why: [], more: [], heard: [], talking: [], needs: {}, effects: [] } });
  const [, rented] = await inTurn({ before: () => groundView({ things: [toLet('oven', 4)] }), calls: { listen: wake, rent: { did: 'rented', coins: 3, text: 'Paid.' } } }, 'wait --timeout 1', 'rent oven');
  assert.deepEqual(rented.sent, { kind: 'oven', price: 4 }, rented.err);
});

test('a server without a kind or a price for rent does not fit this CLI', async () => {
  for (const extra of ['kind', 'price']) assert.equal((await played({ before: groundView(), calls: { rent: { extra } } }, ['rent', 'oven'])).code, 3, extra);
});

test('at a counter Next names what is bought and at what price, and who wants what you carry', async () => {
  const deals = { forSale: [onSale('plank', '5 planks', 3), onSale('plank', '5 planks', 2, { who: 'Una' })], wanted: [onSale('wood', '5 wood', 1), onSale('wood', '9 wood', 2, { who: 'Una' }), onSale('wood', '9 wood', 7, { mine: true })], waiting: [] };
  const { out } = await played({ before: groundView({ things: [{ ...counter(['buy plank', 'sell']), counter: deals }], me: { needs: {}, carrying: { kind: 'wood', count: 8, told: '8 wood' } } }) }, ['look']);
  assert.match(out, /\n  town buy plank +buy one plank at the counter, for 2 coins; with a number, that many\n/);
  assert.match(out, /\n  town sell +bring wood that Una asks for here, and be paid 2 coins each at once\n/);
});

test('whatever the server says can be done has its command, with what it does', async () => {
  const at = (kind, action, command, over = {}) => [{ things: [byThing(kind, { actions: [action], ...over })] }, command];
  const mine = (me, command) => [{ things: [], me: { needs: {}, ...me } }, command];
  for (const [over, command] of [
    at('oven', 'grab flour', 'town grab flour +take flour back out of the oven'), at('fire pit', 'grab raw fish', 'town grab raw fish +take raw fish back out of the campfire', { name: 'campfire' }),
    at('fire pit', 'put campfire', 'town put campfire +put what you carry into the campfire', { name: 'campfire' }), at('furnace', 'put furnace', 'town put furnace '), at('stove', 'cook pumpkin soup', 'town cook pumpkin soup '),
    at('anvil', 'make iron axe', 'town make iron axe '), at('furnace', 'smelt iron', 'town smelt iron '), at('saw bench', 'saw', 'town saw '), at('millstone', 'mill', 'town mill '), at('oven', 'price', 'town price <coins> '),
    at('oven', 'repair', 'town repair '), at('smithy', 'take down', 'town take down '), at('building site', 'build', 'town build +work'), at('iron rock', 'mine', 'town mine '), at('chest', 'store', 'town store '),
    at('counter', 'stock none', 'town stock none '), at('counter', 'want none', 'town want none '), at('counter', 'want', 'town want <count> '), at('counter', 'stock', 'town stock <count> '), at('wheat', 'grab', 'town grab wheat +take wheat into your arms', { count: 3 }),
    mine({ carrying: { kind: 'iron axe', count: 1, actions: ['equip iron axe'] } }, 'town equip iron axe +hang it on your belt'),
    mine({ carrying: { kind: 'raw fish', count: 3, actions: ['gut'] } }, 'town gut +gut the raw fish you carry'),
    mine({ belt: [{ kind: 'knife', actions: ['unequip knife'] }] }, 'town unequip knife +take it off your belt, into your arms'),
    mine({ inside: { name: 'your house', actions: ['build bed', 'build chest'] } }, 'town build bed +build a bed into this house\n  town build chest +build a chest into this house'),
  ]) assert.match((await played({ before: groundView(over) }, ['look'])).out, new RegExp(`\\nNext:\\n(?:  .*\\n)*?  ${command}`), command);
  // And nothing is guessed at that the server does not say.
  const { out } = await played({ before: groundView({ me: { needs: {}, carrying: { kind: 'wooden axe', count: 1 }, belt: [{ kind: 'knife' }] } }) }, ['look']);
  assert.doesNotMatch(out, /town (?:equip|unequip|gut)/);
});

test('goods come back out of what they were put into, and a chest of nobody\'s is no store of yours', async () => {
  const grab = (left) => played({ before: groundView(), calls: { grab: { kind: 'flour', taken: 2, told: '2 flour', left, from: 'oven', holding: { kind: 'flour', count: 2 } } } }, ['grab', 'flour']);
  assert.equal(first(await grab(3)), 'You took 2 flour out of the oven; 3 more there are yours to take.');
  assert.equal(first(await grab(0)), 'You took 2 flour out of the oven.');
  const [store, called] = [{ kind: 'plank', count: 4, told: '4 planks' }, 'the chest of an abandoned house'];
  assert.equal(first(await played({ before: groundView(), calls: { store: { kind: 'chest', called, items: [store] } } }, ['store'])), 'The chest of an abandoned house: 4 planks.');
  assert.equal(first(await played({ before: groundView(), calls: { withdraw: { kind: 'plank', withdrawn: 2, told: '2 planks', from: 'chest', called, store, holding: { kind: 'plank', count: 2, told: '2 planks' } } } }, ['withdraw', 'plank', '2'])), 'You took 2 planks out of the chest of an abandoned house. It now has 4 planks. You carry 2 planks.');
  assert.equal(first(await played({ before: groundView(), calls: { deposit: { kind: 'plank', deposited: 2, told: '2 planks', into: 'chest', called, store } } }, ['deposit'])), 'You put 2 planks into the chest of an abandoned house. It now has 4 planks.');
});

test('what was paid while you were away, given back, or taken down is told once, in the town\'s sentence', async () => {
  const text = 'The oven is taken down. You gave back 4 coins that had been paid for its use today.';
  const down = await played({ before: groundView(), calls: { takeDown: { did: 'takenDown', id: 'x', kind: 'bakery', what: 'bakery', refunded: 4, text } } }, ['take', 'down']);
  assert.equal(down.out.split('4 coins').length, 2, down.out);
  const events = [{ kind: 'takings', for: 'use', coins: 4, text: 'While you were away, you were paid 4 coins for the use of your oven.' }, { kind: 'lapsed', now: 'pulledDown', text: 'Your old mill was taken down by Una.' }].map((e, i) => ({ seq: 6 + i, at: 1797728700000, ...e }));
  const more = events.map(({ kind }) => ({ kind, names: [], others: 0 }));
  const listen = (args) => (args.done ? idle : { ...idle, events, upTo: 7, wake: { reasons: ['salient'], why: events, more, heard: [], talking: [], needs: {}, effects: [] } });
  const { out } = await played({ before: groundView(), calls: { listen } }, ['wait', '--timeout', '1']);
  for (const e of events) assert.ok(out.includes(e.text), out);
  assert.match(out, /  Also: you were paid, or had coins back; something that was put up is gone, or nobody's\.\n/);
});

test('--confirm is for build alone: with anything else nothing is sent', async () => {
  const site = (await inTurn(SCENES.build, '--confirm build smithy 12 20', 'build smithy 12 20 --confirm')).map((r) => r.sent);
  assert.ok(site[0]?.confirm, 'before the command as after it');
  assert.deepEqual(site[0], site[1]);
  for (const words of ['take down --confirm', 'gut --confirm', 'rent oven --confirm', 'invite Moss --confirm']) {
    const r = await played({ before: groundView(), calls: {} }, words.split(' '));
    assert.deepEqual([r.code, r.sent], [2, []], words);
    assert.match(r.err, /^error: town [a-z ]+ has no flag --confirm\.\nusage: /, words);
  }
});
