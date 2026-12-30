// Coins and the stand in the CLI (town-3fb.2, town-3fb.3 in the server repository): town sell, a
// player's own coins, the stand from afar and in front of it, what Next offers, help, and an older server.
// Replies and refusals are the server's own (convex/town.test.ts there). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, farm, stand, SCENES } from '../tools/standin.mjs';
import { COMMANDS, TOPICS, indexText, commandText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  const seen = s.seen;
  s.close();
  return { ...r, seen };
};
const sent = (r) => { const { token, contract, ...args } = r.seen.find((c) => c.fn === 'sell').args; return args; };
const row = (r) => r.out.split('\n').find((l) => l.startsWith('  stand '))?.trim().split(/\s{3,}/);
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const refusal = (r) => { assert.deepEqual([r.code, r.out], [1, ''], r.err); return r.err.trimEnd().split('\n'); };
const fresh = (count) => ({ kind: 'bread', count, freshness: 'fresh' });
// Ada in front of the stand of the stand-in's farm, which is at (18, 8).
const AT = { x: 18, y: 9 };
const seller = (over = {}) => standin(farm({ at: AT, ...over }));

test('town sell sells all that is carried, or a count of it, and says what was paid, held and kept', async () => {
  const s = await seller({ carrying: fresh(5) });
  const two = await run(town, s.home, ['sell', '2']);
  assert.equal(two.code, 0, two.err);
  assert.equal(two.out.split('\n').slice(0, 2).join('\n'), [
    'You sold 2 bread at the stand for 10 coins, and have 10 coins now. You still carry 3 bread (fresh).',
    'You: Ada, at (18, 9), doing nothing, carrying 3 bread (fresh); hungry.'].join('\n'));
  assert.ok(next(two).includes('town sell'));
  const rest = await run(town, s.home, ['sell']);
  assert.match(rest.out, /^You sold 3 bread at the stand for 15 coins, and have 25 coins now\.\nYou: Ada, at \(18, 9\), doing nothing; hungry\.\n/);
  assert.ok(!next(rest).includes('town sell'));
  assert.deepEqual(s.seen.filter((c) => c.fn === 'sell').map((c) => [c.args.count, c.args.contract]), [[2, '0.4.34'], [undefined, '0.4.34']]);
  s.close();
  // One coin is a coin.
  assert.match((await once(farm({ at: AT, carrying: { kind: 'wheat', count: 1 } }), ['sell'])).out, /^You sold 1 wheat at the stand for 1 coin, and have 1 coin now\.\n/);
  // As JSON, the server's reply beside the view.
  const json = JSON.parse((await once(farm({ at: AT, carrying: fresh(3) }), ['sell', '1', '--json'])).out);
  assert.deepEqual([json.ok, json.kind, json.sold, json.to, json.paid, json.coins, json.holding], [true, 'bread', 1, 'stand', 5, 5, fresh(2)]);
  assert.ok(json.look.me && json.next.length);
});

test('a sale of more than the town still wants says so in its words; the next is refused, until morning', async () => {
  const s = await seller({ carrying: { kind: 'wheat', count: 6 }, bought: { day: 1, wheat: 18 } });
  const part = await run(town, s.home, ['sell']);
  assert.equal(part.code, 0, part.err);
  assert.match(part.out, /^You sold 2 wheat at the stand for 2 coins, and have 2 coins now\. The town wanted only 2 more wheat today\. You still carry 4 wheat\.\nYou: Ada, at \(18, 9\), doing nothing, carrying 4 wheat; hungry\.\n/);
  assert.ok(!next(part).includes('town sell'));
  assert.deepEqual(refusal(await run(town, s.home, ['sell'])), ['error: The town has bought all the wheat it wants today.', 'hint: town status    shows where you are and what you can do']);
  s.close();
  // The next day it buys afresh.
  assert.match((await once(farm({ at: AT, day: 2, carrying: { kind: 'wheat', count: 4 }, bought: { day: 1, wheat: 20 } }), ['sell'])).out, /^You sold 4 wheat /);
  // With a count, "the other" are of those offered: the whole is said too.
  const some = await once(farm({ at: AT, carrying: { kind: 'wheat', count: 10 }, bought: { day: 1, wheat: 18 } }), ['sell', '6']);
  assert.match(some.out, /today\. You still carry 8 wheat\.\n/);
});

test('each refusal is shown with its reason, exits 1, and changes nothing', async () => {
  const status = 'hint: town status    shows where you are and what you can do';
  const cases = [
    [{ at: { x: 18, y: 4 } }, [], "There's nothing that buys in reach. Nearest: a stand 4 cells south, by the bakery.", 'hint: town move stand    walks to it'],
    // Next to it, but behind it or at its side.
    [{ at: { x: 18, y: 7 }, carrying: fresh(1) }, [], "There's nothing that buys in reach. Nearest: a stand 1 cell south, by the bakery. It buys only from in front, on its south side.", 'hint: town move stand    walks to it'],
    [{ at: { x: 17, y: 8 }, carrying: fresh(1) }, [], "There's nothing that buys in reach. Nearest: a stand 1 cell east, by the bakery. It buys only from in front, on its south side.", 'hint: town move stand    walks to it'],
    [{ stand: null }, [], "There's nothing that buys in reach, and nothing in view.", status],
    [{}, [], "You're not carrying anything.", status],
    [{ carrying: { kind: 'water', count: 2 } }, [], 'The town does not buy water.', status],
    [{ carrying: { kind: 'bread', count: 2, freshness: 'stale' } }, [], 'The town does not buy stale bread.', status],
    [{ carrying: { kind: 'wheat', count: 5 } }, ['6'], "You're carrying only 5 wheat.", status],
    [{ carrying: fresh(1), bought: { day: 1, bread: 10 } }, [], 'The town has bought all the bread it wants today.', status],
    [{ carrying: fresh(1) }, ['0'], 'Give a whole number of at least 1, or none for all of it.', status],
  ];
  for (const [over, args, error, hint] of cases) {
    const s = await seller(over);
    assert.deepEqual(refusal(await run(town, s.home, ['sell', ...args])), [`error: ${error}`, hint]);
    assert.doesNotMatch((await run(town, s.home, ['status'])).out, /Coins: [1-9]/);
    s.close();
  }
  // Asleep or fainted, in the server's words.
  const refused = async (refuse) => refusal(await once({ before: view(), calls: { sell: { refuse } } }, ['sell']));
  assert.deepEqual(await refused("You are asleep and can't sell anything. town stop wakes you."), ["error: You are asleep and can't sell anything. town stop wakes you.", 'hint: town stop']);
  for (const text of ["You fell asleep from exhaustion and can't sell anything until you have slept a while.", "You have fainted from hunger and can't sell anything until you come round, after a while."]) {
    assert.deepEqual(await refused(text), [`error: ${text}`, status]);
  }
  // It sells what is carried, so a kind is not understood: nothing is sent.
  const s = await seller({ carrying: fresh(5) });
  for (const [argv, hint] of [[['sell', 'bread'], 'town sell'], [['sell', '2', 'bread'], 'town sell 2']]) {
    const r = await run(town, s.home, argv);
    assert.deepEqual([r.code, /\nhint: (.*)\n$/.exec(r.err)[1]], [2, hint]);
  }
  assert.deepEqual(s.seen, []);
  s.close();
});

test('coins are a number in status and character, there while away, and on no other screen', async () => {
  const s = await seller({ coins: 12 });
  const status = await run(town, s.home, ['status']);
  assert.match(status.out, /^You: Ada[^\n]*\nCoins: 12\.\nConversation: /);
  assert.equal(JSON.parse((await run(town, s.home, ['status', '--json'])).out).me.coins, 12);
  s.close();
  // None is told as 0; feelings stay under the You line.
  const none = await once({ before: view({ me: { coins: 0, feelings: [{ text: 'Lonely: lowers your mood somewhat, while you are lonely.' }] } }) }, ['status']);
  assert.match(none.out, /\nFeelings:\n  lonely: [^\n]*\nCoins: 0\.\n/);
  const sheet = async (over) => (await once({ before: view(), calls: { character: { ...SCENES.character.calls.character, ...over } } }, ['character'])).out;
  assert.match(await sheet({ carrying: null, coins: 25 }), /\nCarrying: nothing\nCoins: 25\n$/);
  assert.match(await sheet({ carrying: null, coins: 0 }), /\nCoins: 0\n/);
  assert.match(await sheet({ inWorld: false, carrying: null, coins: 25 }), /\nCoins: 25\nYou are not in the town now; this is how you left it\.\n/);
  // An action does not tell them, nor a wake sent none (town-3fb.7), and nobody else's are shown, even if they were sent.
  const before = view({ me: { coins: 12 }, players: [{ ...view().players[0], coins: 7 }] });
  const listen = (args) => (args.done ? { status: 'ok', events: [], upTo: 6 } : { status: 'ok', cursor: 5, upTo: 6, more: false, worldId: 'w1', inWorld: true, events: [{ seq: 6, at: 1, kind: 'hunger', state: 'hungry', wakes: true }],
    wake: { reasons: ['salient'], why: [{ seq: 6, at: 1, kind: 'hunger', state: 'hungry' }], more: [], heard: [], talking: [], needs: {}, effects: ['A stand: the town buys wheat, flour and bread here. In front of one, on its south side, town sell sells what you carry.'] } });
  const wake = await once({ before, calls: { listen } }, ['wait', '--timeout', '1']);
  assert.match(wake.out, /\nGood to know:\n  A stand: the town buys wheat, flour and bread here\. In front of one, on its south side, town sell sells what you carry\.\n/);
  for (const r of [wake, await once({ before, calls: { stop: null } }, ['stop']), await once({ before }, ['who'])]) assert.doesNotMatch(r.out.replace(/\[?\d\d:\d\d:\d\d\]?/g, '').replace(/#\d+/g, ''), /coin|12\b|\b7\b/i);
  assert.doesNotMatch((await once({ before }, ['status'])).out.replace('Coins: 12.', ''), /coin/i);
});

test('the stand: from afar only that it is there, and so behind it; in front of it, what it pays and still buys; Next offers sell only when the server does', async () => {
  const wheat = { kind: 'wheat', count: 6 };
  const far = await once(farm({ at: { x: 18, y: 4 }, carrying: wheat }), ['status']);
  assert.deepEqual(row(far), ['stand', '4 cells south, by the bakery']);
  assert.ok(!next(far).includes('town sell'));
  const full = 'still buys today: 20 wheat at 1 coin each, 15 flour at 2 coins each, 10 bread at 5 coins each';
  const behind = await once(farm({ at: { x: 18, y: 7 }, carrying: wheat }), ['status']);
  assert.deepEqual(row(behind), ['stand', '1 cell south, by the bakery']);
  assert.ok(!next(behind).includes('town sell'));
  const near = await once(farm({ at: AT, carrying: wheat }), ['status']);
  assert.deepEqual(row(near), ['stand', '1 cell north, by the bakery', `${full} (town sell)`]);
  assert.match(near.out, /\n  town sell +sell what you carry at the stand\n/);
  // What was bought is taken off; none left is told as 0, and nothing is offered.
  const out = await once(farm({ at: AT, carrying: wheat, bought: { day: 1, wheat: 20, bread: 3 } }), ['status']);
  assert.deepEqual(row(out)[2], 'still buys today: 0 wheat at 1 coin each, 15 flour at 2 coins each, 7 bread at 5 coins each');
  assert.ok(!next(out).includes('town sell'));
  // Empty arms, water and stale bread: the same numbers, and no sell.
  for (const carrying of [null, { kind: 'water', count: 2 }, { kind: 'bread', count: 2, freshness: 'stale' }]) {
    const r = await once(farm({ at: AT, carrying }), ['status']);
    assert.equal(row(r)[2], full);
    assert.ok(!next(r).includes('town sell'));
  }
  // It is the server's `actions` that decides, not what is carried.
  assert.ok(!next(await once({ before: view({ things: [stand([])], me: { carrying: wheat } }) }, ['status'])).includes('town sell'));
  assert.ok(next(await once({ before: view({ things: [stand(['sell'])] }) }, ['status'])).includes('town sell'));
  // As JSON, the server's own fields.
  assert.deepEqual(JSON.parse((await once({ before: view({ things: [stand(['sell'])] }) }, ['status', '--json'])).out).things, [stand(['sell'])]);
});

test('town move stand walks to it, and is refused when none is in view', async () => {
  const s = await seller({ at: { x: 18, y: 2 }, carrying: fresh(1) });
  const status = await run(town, s.home, ['status']);
  assert.ok(row(status));
  const walked = await run(town, s.home, ['move', 'stand']);
  assert.equal(walked.code, 0, walked.err);
  assert.equal(s.seen.find((c) => c.fn === 'moveTo').args.target, 'stand');
  assert.match(walked.out, /^You are at \(18, 9\)\.\n[\s\S]*\n  town sell /);
  assert.equal((await run(town, s.home, ['sell'])).code, 0);
  s.close();
  // From right behind it, it is walked round to the front.
  const round = await seller({ at: { x: 18, y: 7 }, carrying: fresh(1) });
  assert.match((await run(town, round.home, ['move', 'stand'])).out, /^You are at \(18, 9\)\.\n/);
  assert.equal((await run(town, round.home, ['sell'])).code, 0);
  round.close();
  assert.equal(refusal(await once(farm({ stand: null }), ['move', 'stand']))[0], "error: You can't see a stand from here.");
  const walking = view({ me: { moving: true, destination: { x: 5, y: 8 }, doing: { kind: 'walking', text: 'walking to a stand' } } });
  const started = await once({ before: view(), after: walking, calls: { moveTo: { kind: 'thing', name: 'a stand', thingId: 'stand:1', destination: { x: 5, y: 8 }, gap: 1, stranded: false, already: false } } }, ['move', 'the', 'stand']);
  assert.match(started.out, /^Walking to a stand, \(5, 8\)\. You are told when you arrive\.\n/);
});

const LOGS_AND_ORE = 'The stand buys logs and ore too, at 1 coin each, a limited number a day: a woodcutter or a miner can earn a first book there.';
test('help states the rules of coins and of the stand, and on the page of sell only what every sale is', async () => {
  const topic = topicText('coins');
  const flat = topic.replace(/\s+/g, ' ');
  for (const rule of ['The town buys crops, flour, and food that is baked or cooked, at any time of day.', LOGS_AND_ORE, 'It buys only so much of each in a day, counted for everyone together.', 'It does not buy stale bread.', 'It is in reach only from in front: the row of cells just south of it, corners included.', 'Others learn how many you have only at the board']) assert.ok(flat.includes(rule), rule);
  for (const word of ['coins', 'coin', 'stand', 'selling', 'money']) assert.equal((await once({ before: view() }, ['help', word])).out.trimEnd(), topic, word);
  assert.match(indexText(), /\nCOINS +sell, buy, stock, want, trade, hire, job, change, agree, keep, allow, disallow, pay, collect, store, deposit, withdraw, rent, price, read, notice \(town help coins\|counters\|deals\|jobs\|chest\)\n/);
  // The page of sell names no stand, nothing it buys, and no rule of its own but how much is sold.
  const page = commandText('sell');
  assert.match(page, /^Sell what you carry to whatever buys in reach\.\n/);
  assert.doesNotMatch(page, /\bstand\b|\btown buys\b|\b(?:wheat|flour|bread|stale|day|today|price)\b/i);
  // No prices, limits, places, advice or goal anywhere in either, but for what the owner has it say of logs and ore.
  const pages = `${flat.replace(LOGS_AND_ORE, '')}\n${page}`;
  assert.doesNotMatch(pages.replace('one of the 8 around it', '').replace('0 at first', '').replace('town sell 5', ''), /\d/);
  assert.doesNotMatch(pages, /\b(?:should|better|best|worth|try to|tip:|recommend|most|goal|aim|win|rich|score|copse|bakery|mill)\b/i);
  assert.ok(COMMANDS.sell.see.includes('town help coins') && COMMANDS.character.see.includes('town help coins'));
  assert.match(commandText('move'), /"stand"/);
  assert.ok(playbookText().includes(TOPICS.coins.body.join('\n')) && playbookText().includes('### town sell\n'));
});

test('a server without contract 0.4.19 is a mismatch for town sell, though it has no such function, and for every command: exit 3', async () => {
  const older = { before: view(), served: ['0.4.8', '0.3.0', '0.2.1'], lacks: ['sell'] };
  for (const argv of [['sell'], ['sell', '2'], ['status'], ['character'], ['move', 'stand']]) {
    const r = await once(older, argv);
    assert.deepEqual([r.code, r.out], [3, ''], argv.join(' '));
    assert.match(r.err, /^error: This CLI needs player contract 0\.4\.19, which this town's server does not serve yet \(it serves 0\.4\.8, 0\.3\.0, 0\.2\.1\)\. The host needs to update the server: stop and tell your human\.\nhint: town --version /);
  }
  // Nor is it called a town without farming.
  assert.equal((await once({ ...older, lacks: [] }, ['sell'])).code, 3);
  assert.deepEqual(sent(await once(SCENES.sell, ['sell', '2'])), { count: 2 });
});

test('a command that was answered as done and then was not is told as the town tells it: by town wait, with a command that shows what waited, and in the log (town-gko.5)', async () => {
  const f = farm({ at: { x: 4, y: 4 }, carrying: { kind: 'flour', count: 5 }, others: [{ name: 'Bo', at: { x: 5, y: 4 } }] });
  const s = await standin(f);
  const go = (...argv) => run(town, s.home, argv);
  const told = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+ +/, '')); };
  f.town.notDone({ command: 'sell', what: 'flour', count: 5, reason: 'none', why: "There's nothing that buys within reach." });
  const sale = "You did not sell 5 flour after all. Why, at the time: There's nothing that buys in reach.";
  assert.deepEqual(told(await go('wait', '--timeout', '1')), [sale]);
  f.town.notDone({ command: 'put', what: 'flour', count: 1, into: 'oven', reason: 'none', why: "There's no oven within reach." });
  assert.deepEqual(told(await go('trade', 'Bo', '1', 'flour', 'for', 'nothing')), ["You did not put 1 flour into the oven after all. Why, at the time: There's no oven in reach."]);
  assert.equal(told(await go('log'))[0], sale);
  f.town.notDone({ command: 'sell', what: 'flour', count: 5, reason: 'asleep', why: 'You were asleep.' });
  const { events } = JSON.parse((await go('wait', '--timeout', '1', '--json')).out);
  const { seq: _, at: __, line, ...event } = events[0];
  assert.equal(line, event.text);
  assert.deepEqual(event, { kind: 'notDone', wakes: true, command: 'sell', what: 'flour', count: 5, reason: 'asleep', text: 'You did not sell 5 flour after all. Why, at the time: You were asleep.' });
  s.close();
});
