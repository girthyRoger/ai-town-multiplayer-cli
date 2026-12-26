// Deals in the CLI (epic town-g8u in the server repository): a side of a trade owed by a day, the debts
// written down for it, paying and collecting, what status, Next and the board show, what is told, and help.
// Replies, events and refusals are the server's own. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, farm, SCENES } from '../tools/standin.mjs';
import { TOPICS, NEWS, commandText, indexText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
const BOARD = [4, 5];
/** The stand-in's farm with Ada at (4, 4) and Bo beside, on day 13 of a chapter (`day`), with `coins` and what she was told so far heard. */
const play = async ({ day = 13, coins = 0, others = [bo()], ...over } = {}) => {
  const held = others.map((o) => o.coins ?? 0);
  const f = farm({ at: { x: 4, y: 4 }, others, ...over });
  if (day) { f.town.startChapter(); f.state.chapter.day = day; f.state.others.forEach((o, i) => { o.coins = held[i]; }); }
  f.state.coins = coins;
  f.town.quiet = () => f.calls.listen({});
  f.town.quiet();
  const s = await standin(f);
  return { ...f, s, close: () => s.close(), go: (...argv) => run(town, s.home, argv.length > 1 ? argv : argv[0].split(' ')) };
};
const bo = (over = {}) => ({ name: 'Bo', at: { x: 5, y: 4 }, ...over });
const rosa = (over = {}) => ({ name: 'Rosa', at: { x: 4, y: 3 }, ...over });
const flour = (count) => ({ kind: 'flour', count }), wheat = (count) => ({ kind: 'wheat', count });
const bread = (count, freshness = 'fresh') => ({ kind: 'bread', count, freshness });
const c = (count, day = {}) => [{ what: 'coins', count, ...day }], f = (count, day = {}) => [{ what: 'flour', count, ...day }], b = (count, day = {}) => [{ what: 'bread', count, ...day }];
/** A debt made as a gift is, of a side owed for nothing: Ada's to `name`, or theirs to Ada. */
const owes = (p, name, side) => { assert.ok(!p.town.trade(name, { what: 'offer', name: 'Ada', give: [], want: side }).refuse); assert.equal(p.calls.trade({ what: 'accept', name }).did, 'traded'); p.town.quiet(); };
const owed = (p, name, side) => { const r = p.town.trade(name, { what: 'offer', name: 'Ada', give: side, want: [] }); assert.ok(!r.refuse, r.refuse?.message ?? r.refuse); p.calls.trade({ what: 'accept', name }); p.town.quiet(); };
const first = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n')[0]; };
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/));
const does = (r, word) => next(r).filter(([command]) => command.startsWith(`town ${word}`));
const row = (r, kind) => r.out.split('\n').find((l) => l.startsWith(`  ${kind} `))?.trim().split(/\s{3,}/);
const refusal = (r) => { assert.deepEqual([r.code, r.out], [1, ''], r.err); return r.err.split('\n')[0].replace(/^error: /, ''); };
const told = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+ +/, '')); };
/** The lines under a heading, up to the next line that is not indented. */
const under = (r, heading) => { const l = r.out.split('\n'), at = l.indexOf(heading); if (at < 0) return null; const rest = l.slice(at + 1), end = rest.findIndex((x) => !x.startsWith('  ')); return rest.slice(0, end).map((x) => x.trim()); };
const board = (r) => { assert.equal(r.code, 0, r.err); const l = r.out.split('\n'); return l.slice(l.findIndex((x) => /Debts|Kept/.test(x)), l.findIndex((x) => x.startsWith('You: '))).map((x) => x.slice(2)); };
const wait = 'wait --timeout 1';
const sent = (seen, fn) => seen.filter((x) => x.fn === fn).map(({ args: { token, contract, ...args } }) => [args, contract]);

test('a day is typed on either side, either way, and sent with the side', async () => {
  const cases = [
    ['Bo 10 wheat for 5 flour by day 20', {}, { by: 20 }], ['Bo 10 wheat by day 12 for 5 flour', { by: 12 }, {}],
    ['Bo 10 wheat for 5 flour in 7 days', {}, { in: 7 }], ['Bo 10 wheat in 1 day for 5 flour today', { in: 1 }, { in: 0 }],
    ['Bo 10 wheat for 5 flour in 0 days', {}, { in: 0 }], ['Bo 10 wheat by today for flour 5 by Day 9', { in: 0 }, { by: 9 }],
    // Which days can be named is the server's to say.
    ['Bo 10 wheat for 5 flour by day -3', {}, { by: -3 }], ['Bo 10 wheat for 5 flour in 1.5 days', {}, { in: 1.5 }],
  ];
  for (const [typed, give, want] of cases) for (const argv of [['trade', ...typed.split(' ')], ['trade', typed]]) {
    const r = await once({ before: view(), calls: { trade: { did: 'x', with: 'Bo', text: 'Done.' } } }, argv);
    assert.equal(first(r), 'Done.', typed);
    assert.deepEqual(sent(r.seen, 'trade'), [[{ what: 'offer', name: 'Bo', give: [{ what: 'wheat', count: 10, ...give }], want: [{ what: 'flour', count: 5, ...want }] }, '0.4.17']], typed);
  }
  for (const typed of ['5 flour by 20', '5 flour by day', '5 flour on day 20', '5 flour in 7', '5 flour in a week', '5 flour tomorrow', '5 flour by day 20 in 7 days', 'nothing by day 20', '5 flour day 20']) {
    for (const words of [`Bo 10 wheat for ${typed}`, `Bo ${typed} for 10 wheat`]) {
      const r = await once({ before: view() }, ['trade', ...words.split(' ')]);
      assert.deepEqual([r.code, r.out, sent(r.seen, 'trade')], [2, '', []], words);
      assert.match(r.err, /^error: .*day.*\nusage: town trade <name> <give> for <want>\n/, words);
    }
  }
});

test('a deal made by me: the offer with its day both ways, and the debt told with its number to both', async () => {
  const p = await play({ carrying: wheat(10) });
  assert.equal(first(await p.go('trade Bo 10 wheat for 5 flour in 7 days')), 'You offer Bo 10 wheat for 5 flour by day 20, 7 days from now.');
  assert.deepEqual(under(await p.go('status'), 'Offers:'), ['You offer Bo 10 wheat for 5 flour by day 20, 7 days from now. (town trade cancel)']);
  p.town.trade('Bo', { what: 'accept' });
  assert.deepEqual(told(await p.go(wait)), ['You gave Bo 10 wheat. Debt 1: Bo owes you 5 flour by day 20.']);
  assert.deepEqual(told(await p.go('log')).slice(-1), ['You gave Bo 10 wheat. Debt 1: Bo owes you 5 flour by day 20.']);
  const status = await p.go('status');
  assert.deepEqual(under(status, 'Debts:'), ['Debt 1: Bo owes you 5 flour by day 20, in 7 days.']);
  assert.deepEqual(does(status, 'pay'), []);
  p.close();
});

test('a deal made to me: accepting it says what I owe, with its number, and status and Next have it', async () => {
  const p = await play({ others: [bo({ carrying: wheat(10), coins: 3 })] });
  p.town.trade('Bo', { what: 'offer', name: 'Ada', give: [{ what: 'wheat', count: 10 }], want: f(5, { by: 20 }) });
  const offered = await p.go(wait);
  assert.deepEqual(told(offered), ['Bo offers you 10 wheat for 5 flour by day 20, 7 days from now.']);
  const accepted = await p.go('trade accept');
  assert.equal(first(accepted), 'You got 10 wheat from Bo. Debt 1: You owe Bo 5 flour by day 20.');
  assert.deepEqual(does(accepted, 'pay'), [['town pay 1', 'pay Bo what you owe on debt 1']]);
  // Each side owed is a debt of its own; the numbers go on, by who made the offer.
  p.town.trade('Bo', { what: 'offer', name: 'Ada', give: c(1, { in: 1 }), want: c(40, { by: 168 }) });
  assert.deepEqual(told(await p.go(wait)), ['Bo offers you 1 coin by day 14, 1 day from now, for 40 coins by day 168, 155 days from now.']);
  assert.equal(first(await p.go('trade accept')), 'Debt 2: Bo owes you 1 coin by day 14. Debt 3: You owe Bo 40 coins by day 168.');
  const status = await p.go('status');
  assert.deepEqual(under(status, 'Debts:'), ['Debt 2: Bo owes you 1 coin by day 14, in 1 day.', 'Debt 1: You owe Bo 5 flour by day 20, in 7 days.', 'Debt 3: You owe Bo 40 coins by day 168, in 155 days.']);
  assert.deepEqual(does(status, 'pay').map(([x]) => x), ['town pay 1', 'town pay 3']);
  const json = JSON.parse((await p.go('status --json')).out);
  assert.deepEqual((json.look ?? json).me.debts.map((d) => d.number), [2, 1, 3]);
  p.close();
});

test('a day that cannot be named is refused with those that can, and so is one for a character whose CLI is older', async () => {
  const p = await play({ coins: 5, others: [bo(), rosa({ cli: 'no deals' })] });
  const range = 'The days that can be named are 13, today, to 168, the last of the chapter.';
  assert.equal(refusal(await p.go('trade Bo 1 coin for 1 bread by day 12')), `Day 12 can't be named. ${range}`);
  assert.equal(refusal(await p.go('trade Bo 1 coin for 1 bread in 156 days')), `Day 169 can't be named. ${range}`);
  assert.equal(refusal(await p.go('trade Rosa 1 coin for 1 bread by day 20')), "Rosa can't be offered anything owed by a day: their town CLI is older and doesn't know how.");
  assert.equal(first(await p.go('trade Rosa 1 coin for 1 bread')), 'You offer Rosa 1 coin for 1 bread.');
  p.state.chapter.day = 168;
  assert.equal(refusal(await p.go('trade Bo 1 coin for 1 bread by day 20')), "Day 20 can't be named. The day that can be named is 168, today.");
  assert.equal(first(await p.go('trade Bo 1 coin for 1 bread today')), 'You offer Bo 1 coin for 1 bread by day 168, today. You no longer offer Rosa 1 coin for 1 bread.');
  p.close();
  const none = await play({ day: 0, coins: 5 });
  assert.equal(refusal(await none.go('trade Bo 1 coin for 1 bread by day 20')), 'No chapter is running, so nothing can be owed.');
  none.close();
});

test('an offer with a day is over when the day has passed, and when the chapter ends', async () => {
  const p = await play({ coins: 5 });
  await p.go('trade Bo 1 coin today for 1 bread');
  p.town.morning();
  assert.deepEqual(told(await p.go(wait)), ['Your offer to Bo of 1 coin by day 13 for 1 bread is over: day 13 has passed.']);
  await p.go('trade Bo 1 coin by day 20 for 1 bread');
  p.town.endChapter();
  assert.deepEqual(told(await p.go(wait)), ['The chapter has ended. You held 5 coins.', 'Your offer to Bo of 1 coin by day 20 for 1 bread is over: the chapter has ended.']);
  p.close();
});

test('paying what is typed: a number or a name, with a count or none', async () => {
  const cases = [
    ['1', { debt: 1 }], ['1 2', { debt: 1, count: 2 }], ['debt 1 2', { debt: 1, count: 2 }], ['Bo', { name: 'Bo' }], ['Bo 2', { name: 'Bo', count: 2 }], ['Mary Ann 2', { name: 'Mary Ann', count: 2 }], ['1 0', { debt: 1, count: 0 }],
  ];
  for (const [typed, args] of cases) for (const argv of [['pay', ...typed.split(' ')], ['pay', typed]]) {
    const r = await once({ before: view(), calls: { pay: { did: 'paid', debt: 1, text: 'You paid.' } } }, argv);
    assert.equal(first(r), 'Debt 1: You paid.', typed);
    assert.deepEqual(sent(r.seen, 'pay'), [[args, '0.4.17']], typed);
  }
  for (const typed of ['', '1 flour', '1 2 flour', 'Bo 5 flour', 'Bo 2 3']) {
    const r = await once({ before: view() }, ['pay', ...typed.split(' ').filter(Boolean)]);
    assert.deepEqual([r.code, r.out, sent(r.seen, 'pay')], [2, '', []], typed);
    assert.match(r.err, /\nusage: town pay <number of the debt> \[<count>\]\n/, typed);
  }
});

test('paying someone in reach, in part and in full', async () => {
  const p = await play({ carrying: flour(6) });
  owes(p, 'Bo', f(5, { by: 20 }));
  const part = await p.go('pay 1 2');
  assert.equal(first(part), 'Debt 1: You paid Bo 2 flour. 3 flour is still owed by day 20.');
  assert.deepEqual(does(part, 'pay').map(([x]) => x), ['town pay 1']);
  assert.deepEqual(under(await p.go('status'), 'Debts:'), ['Debt 1: You owe Bo 3 flour by day 20, in 7 days.']);
  const full = await p.go('pay Bo');
  assert.equal(first(full), 'Debt 1: You paid Bo 3 flour. Nothing more is owed on it.');
  assert.deepEqual([does(full, 'pay'), under(await p.go('status'), 'Debts:')], [[], null]);
  assert.deepEqual([p.state.carrying, p.state.others[0].carrying], [flour(1), flour(5)]);
  assert.deepEqual(p.state.others[0].told.slice(-2), ['Ada paid you 2 flour of the 5 owed by day 20.', 'Ada paid you 3 flour of the 3 owed by day 20.']);
  p.close();
});

test('each refusal of a payment is the server\'s own, moves nothing and exits 1', async () => {
  const p = await play({ coins: 3, others: [bo(), rosa()] });
  assert.equal(refusal(await p.go('pay 7')), 'There is no debt 7.');
  assert.equal(refusal(await p.go('pay Bo')), 'You owe Bo nothing.');
  owes(p, 'Bo', f(5, { by: 20 }));
  owes(p, 'Bo', c(10, { by: 14 }));
  owed(p, 'Bo', c(4, { by: 15 }));
  owes(p, 'Rosa', b(2, { by: 20 }));
  p.town.trade('Rosa', { what: 'offer', name: 'Bo', give: [], want: c(1, { by: 20 }) }); p.town.trade('Bo', { what: 'accept' });
  owes(p, 'Rosa', c(1, { by: 20 })); p.calls.pay({ debt: 6 });
  p.state.coins = 3;
  const cases = [
    ['pay Bo', 'You owe Bo more than one debt: 1. 5 flour by day 20, in 7 days; 2. 10 coins by day 14, in 1 day.'],
    ['pay 3', 'Debt 3 is owed to you.'], ['pay 5', 'Debt 5 is not yours.'], ['pay 6', 'Nothing more is owed on debt 6.'],
    ['pay 1 0', 'Give a whole number of at least 1, or none for all of it.'],
    ['pay 1 6', "You can't pay 6 flour. 5 flour is still owed."], ['pay 1', 'You carry no flour. 5 flour is still owed.'],
    ['pay 2', 'You have 3 coins. 10 coins are still owed.'],
    [wheat(10), 'pay 1', 'You carry 10 wheat. 5 flour is still owed.'], [flour(3), 'pay 1', 'You carry 3 flour. 5 flour is still owed.'],
    [bread(2, 'stale'), 'pay 4', 'Your bread is not fresh. 2 bread is still owed.'],
  ];
  for (const x of cases) {
    const [typed, says] = x.slice(-2);
    p.state.carrying = x.length > 2 ? x[0] : null;
    assert.equal(refusal(await p.go(typed)), says);
  }
  // The other cannot take it, away from the board.
  p.state.carrying = flour(5);
  const [them] = p.state.others;
  them.carrying = wheat(1);
  assert.equal(refusal(await p.go('pay 1')), 'Bo cannot take it now. 5 flour is still owed.');
  them.asleep = true;
  assert.equal(refusal(await p.go('pay 1')), 'Bo is asleep. 5 flour is still owed.');
  them.asleep = false; them.fainted = true;
  assert.equal(refusal(await p.go('pay 1')), 'Bo has fainted. 5 flour is still owed.');
  them.fainted = false; them.at = { x: 9, y: 4 };
  assert.equal(refusal(await p.go('pay 1')), 'Bo is not in reach. 5 flour is still owed.');
  assert.deepEqual([p.state.carrying, p.state.coins, p.state.debts[0].left], [flour(5), 3, 5]);
  p.town.endChapter();
  assert.equal(refusal(await p.go('pay 1')), "Debt 1 is unpaid at the chapter's end. Nothing can be paid on it.");
  p.close();
  const asleep = "You are asleep and can't pay anything. town stop wakes you.";
  const r = await once({ before: view(), calls: { pay: { refuse: asleep } } }, ['pay', '1']);
  assert.equal(refusal(r), asleep);
  assert.match(r.err, /\nhint: town stop\n/);
});

test('paying through the town, next to the board', async () => {
  const p = await play({ board: BOARD, carrying: flour(5), coins: 12, others: [bo(), rosa()] });
  owes(p, 'Bo', f(5, { by: 20 }));
  owes(p, 'Rosa', c(10, { by: 14 }));
  p.town.leave('Bo');
  p.state.others[0].at = { x: 9, y: 4 };
  const status = await p.go('status');
  assert.deepEqual(does(status, 'pay'), [['town pay 2', 'pay Rosa what you owe on debt 2, at the board'], ['town pay 1', 'pay Bo what you owe on debt 1, at the board']]);
  assert.deepEqual(row(status, 'board').at(-1), '(town read, town pay <number>)');
  assert.equal(first(await p.go('pay 1 2')), 'Debt 1: You paid Bo 2 flour through the town. It is kept for Bo at the board. 3 flour is still owed by day 20.');
  assert.equal(first(await p.go('pay Bo')), 'Debt 1: You paid Bo 3 flour through the town. It is kept for Bo at the board. Nothing more is owed on it.');
  assert.equal(first(await p.go('pay 2 9')), 'Debt 2: You paid Rosa 9 coins through the town. 1 coin is still owed by day 14.');
  assert.equal(first(await p.go('pay 2')), 'Debt 2: You paid Rosa 1 coin through the town. Nothing more is owed on it.');
  assert.deepEqual([p.state.others[0].coins, p.state.away[0].kept, p.state.coins], [10, [flour(5)], 2]);
  // Bo hears of it as they next come in.
  p.town.comeIn('Bo');
  assert.deepEqual(p.state.others[1].told.slice(-2), Array(2).fill(0).map((_, i) => `Ada paid you ${[2, 3][i]} flour through the town. It is kept for you at the board.`));
  p.close();
});

test('what is paid to me is told with the number of the debt, in a wake, after a command and in the log', async () => {
  const p = await play({ board: BOARD, carrying: wheat(1), others: [bo({ carrying: flour(5), coins: 9 })] });
  owed(p, 'Bo', f(5, { by: 20 }));
  owed(p, 'Bo', c(9, { by: 13 }));
  p.town.pay('Bo', { debt: 2, count: 4 });
  assert.deepEqual(told(await p.go(wait)), ['Debt 2: Bo paid you 4 coins of the 9 owed by day 13.']);
  // My arms hold wheat, and Bo is next to the board: it goes through the town.
  p.town.pay('Bo', { debt: 1 });
  assert.deepEqual(told(await p.go(wait)), ['Debt 1: Bo paid you 5 flour through the town. It is kept for you at the board.']);
  p.town.pay('Bo', { debt: 2, count: 2 });
  assert.deepEqual(told(await p.go('trade Bo 1 wheat for nothing')), ['Debt 2: Bo paid you 2 coins of the 5 owed by day 13.']);
  p.state.others[0].at = { x: 3, y: 6 };
  p.town.pay('Bo', { debt: 2 });
  assert.ok(told(await p.go(wait)).includes('Debt 2: Bo paid you 3 coins through the town. You hold 9 coins.'));
  assert.ok(told(await p.go('log')).includes('Debt 1: Bo paid you 5 flour through the town. It is kept for you at the board.'));
  // What the town found, as it came to a payment, was otherwise than it had answered.
  const why = { news: 'notPaid', number: 3, with: 'Bo', what: 'flour', count: 5, left: 5, why: { reason: 'apart' } };
  p.town.payment(why);
  assert.deepEqual(told(await p.go(wait)), ['Debt 3: Your payment of 5 flour to Bo was not made. Bo is not in reach. 5 flour is still owed.']);
  p.close();
});

test('collecting: all of it, a number of it, a kind of several, and what does not fit stays', async () => {
  const p = await play({ board: BOARD, kept: [flour(30), bread(2)] });
  const status = await p.go('status');
  assert.match(status.out, /\nKept for you: 30 flour, 2 bread \(fresh\)\.\n/);
  assert.deepEqual(does(status, 'collect'), [['town collect flour', 'take the flour kept for you at the board into your arms'], ['town collect bread', 'take the bread kept for you at the board into your arms']]);
  assert.equal(row(status, 'board').at(-1), '(town read, town collect)');
  assert.equal(refusal(await p.go('collect')), 'More than one kind of thing is kept for you: 30 flour, 2 bread (fresh).');
  assert.equal(first(await p.go('collect flour')), 'You collected 25 flour. Kept for you: 5 flour, 2 bread (fresh).');
  assert.equal(refusal(await p.go('collect flour')), 'Your arms are full: 25 flour is as much as you can carry.');
  assert.equal(refusal(await p.go('collect bread')), "You're carrying 25 flour, and you can carry only one kind of thing at a time.");
  p.state.carrying = null;
  assert.equal(first(await p.go('collect 1 bread')), 'You collected 1 bread. Kept for you: 5 flour, 1 bread (fresh).');
  p.state.carrying = null;
  assert.equal(refusal(await p.go('collect bread 2')), 'Only 1 bread is kept for you.');
  assert.equal(first(await p.go('collect bread')), 'You collected 1 bread. Kept for you: 5 flour.');
  p.state.carrying = null;
  const last = await p.go('collect');
  assert.equal(first(last), 'You collected 5 flour.');
  assert.deepEqual(does(last, 'collect'), []);
  assert.deepEqual(sent(p.s.seen, 'collect').slice(0, 2), [[{}, '0.4.17'], [{ kind: 'flour' }, '0.4.17']]);
  p.close();
});

test('each other refusal of collecting', async () => {
  const p = await play({ board: BOARD });
  assert.equal(refusal(await p.go('collect')), 'Nothing is kept for you.');
  p.state.kept = [flour(5)];
  assert.equal(refusal(await p.go('collect wheat')), 'No wheat is kept for you.');
  assert.equal(refusal(await p.go('collect coins')), 'You can\'t collect "coins". What can be collected: wheat, flour, bread, raw fish, cooked fish, wood.');
  assert.equal(refusal(await p.go('collect flour 0')), 'Give a whole number of at least 1, or none for all of it.');
  p.close();
  const far = await play({ board: [4, 9], kept: [flour(5)] });
  const r = await far.go('collect');
  assert.equal(refusal(r), "There's no board in reach. Nearest: a board 5 cells south, by the bakery.");
  assert.match(r.err, /\nhint: town move board /);
  assert.deepEqual([does(await far.go('status'), 'collect'), /[Kk]ept for you/.test((await far.go('status')).out)], [[], false]);
  far.close();
  const none = await play({});
  assert.equal(refusal(await none.go('collect')), "There's no board in reach, and none in view.");
  none.close();
  const asleep = "You are asleep and can't collect anything. town stop wakes you.";
  assert.equal(refusal(await once({ before: view(), calls: { collect: { refuse: asleep } } }, ['collect'])), asleep);
});

test('away from the board status says only that something is kept, once told of it; bread kept spoils, and that is told there', async () => {
  const p = await play({ board: BOARD, others: [bo({ carrying: bread(2), at: { x: 5, y: 5 } })] });
  owed(p, 'Bo', b(2, { by: 20 }));
  p.state.carrying = wheat(1);
  p.town.pay('Bo', { debt: 1 });
  p.town.quiet();
  p.state.at = { x: 9, y: 4 };
  const away = await p.go('status');
  assert.match(away.out, /\nSomething is kept for you at the board\.\n/);
  assert.doesNotMatch(away.out, /Kept for you/);
  p.town.ageKept();
  p.state.at = { x: 4, y: 4 };
  assert.match((await p.go('status')).out, /\nKept for you: 2 bread \(stale\)\.\n/);
  p.state.at = { x: 9, y: 4 };
  p.town.ageKept();
  assert.deepEqual(told(await p.go(wait)), []);
  p.state.at = { x: 4, y: 4 };
  assert.deepEqual(told(await p.go(wait)), ['2 bread kept for you has spoiled.']);
  p.close();
});

test('a debt through its mornings: overdue is told once and shown, paid late in part and in full', async () => {
  const p = await play({ day: 19, carrying: flour(5), others: [bo({ coins: 10 })] });
  owes(p, 'Bo', f(5, { by: 20 }));
  owed(p, 'Bo', c(10, { by: 20 }));
  p.town.morning();
  assert.deepEqual(under(await p.go('status'), 'Debts:'), ['Debt 1: You owe Bo 5 flour by day 20, today.', 'Debt 2: Bo owes you 10 coins by day 20, today.']);
  assert.deepEqual(told(await p.go(wait)), []);
  p.town.morning();
  assert.deepEqual(told(await p.go(wait)), ['Debt 1: The 5 flour you owe Bo was due on day 20. It is overdue.', 'Debt 2: The 10 coins Bo owes you were due on day 20. They are overdue.']);
  p.town.morning(); p.town.morning();
  assert.deepEqual(told(await p.go(wait)), []);
  const status = await p.go('status');
  assert.deepEqual(under(status, 'Debts:'), ['Debt 1: You owe Bo 5 flour, due day 20, 3 days overdue.', 'Debt 2: Bo owes you 10 coins, due day 20, 3 days overdue.']);
  assert.deepEqual(does(status, 'pay').map(([x]) => x), ['town pay 1']);
  assert.equal(first(await p.go('pay 1 2')), 'Debt 1: You paid Bo 2 flour. 3 flour is still owed, due day 20, 3 days overdue.');
  assert.equal(first(await p.go('pay 1')), 'Debt 1: You paid Bo 3 flour. Nothing more is owed on it.');
  p.town.pay('Bo', { debt: 2 });
  assert.deepEqual(told(await p.go(wait)), ['Debt 2: Bo paid you 10 coins of the 10 owed, due day 20.']);
  assert.deepEqual(p.state.debts.map((d) => [d.state, d.paidOn]), [['paidLate', 23], ['paidLate', 23]]);
  p.close();
});

test('as the chapter ends each debt still owed is unpaid, and the next chapter has none of them', async () => {
  const p = await play({ day: 168, coins: 4, carrying: flour(5) });
  owes(p, 'Bo', f(5, { today: undefined, by: 168 }));
  owed(p, 'Bo', c(1, { by: 168 }));
  p.town.morning();
  assert.deepEqual(told(await p.go(wait)), ['The chapter has ended. You held 4 coins.', "Debt 1: You owed Bo 5 flour, due day 168, unpaid at the chapter's end.", "Debt 2: Bo owed you 1 coin, due day 168, unpaid at the chapter's end."]);
  const status = await p.go('status');
  assert.deepEqual(under(status, 'Debts:'), ["Debt 1: You owed Bo 5 flour, due day 168, unpaid at the chapter's end.", "Debt 2: Bo owed you 1 coin, due day 168, unpaid at the chapter's end."]);
  assert.deepEqual([does(status, 'pay'), p.state.coins], [[], 4]);
  p.town.startChapter();
  assert.equal(under(await p.go('status'), 'Debts:'), null);
  p.close();
});

test('what became of my debts while I was away is told as I come in, once', async () => {
  const p = await play({ day: 13, others: [bo({ carrying: flour(5), at: { x: 5, y: 5 } })], board: BOARD });
  owed(p, 'Bo', f(5, { by: 20 }));
  owes(p, 'Bo', c(2, { by: 13 }));
  assert.equal((await p.go('quit')).code, 0);
  p.town.pay('Bo', { debt: 1 });
  p.town.morning();
  p.town.endChapter();
  const news = ['Debt 1: Bo paid you 5 flour through the town. It is kept for you at the board.',
    // That it was overdue before is not told: it is so no longer.
    'The chapter has ended while you were away. You held 0 coins.', "Debt 2: You owed Bo 2 coins, due day 13, unpaid at the chapter's end."];
  const entered = await p.go('enter');
  assert.deepEqual([...told(entered), ...told(await p.go(wait))], news);
  assert.deepEqual(told(await p.go(wait)), []);
  p.close();
  // Overdue as I come in: told with what is owed by then, and not at all once paid.
  const o = await play({ day: 13, others: [bo({ carrying: flour(5), coins: 1, at: { x: 5, y: 5 } })], board: BOARD });
  owed(o, 'Bo', f(5, { by: 13 }));
  owed(o, 'Bo', c(1, { by: 13 }));
  await o.go('quit');
  o.town.morning();
  o.town.pay('Bo', { debt: 1, count: 2 });
  o.town.pay('Bo', { debt: 2 });
  assert.deepEqual([...told(await o.go('enter')), ...told(await o.go(wait))], ['Debt 1: Bo paid you 2 flour through the town. It is kept for you at the board.', 'Debt 1: The 3 flour Bo owes you was due on day 13. It is overdue.',
    'Debt 2: Bo paid you 1 coin through the town. You hold 1 coin.', 'A chapter is running: day 14 of 168. What counts is the coins you hold when it ends.']);
  o.close();
});

test('the board: the debts of the chapter as of the morning, and what is kept for me alone', async () => {
  const p = await play({ board: BOARD, coins: 9, others: [bo(), rosa()] });
  p.town.morning();
  assert.deepEqual(board(await p.go('read')), ['Debts as of this morning:', '  No debts this chapter.']);
  owes(p, 'Bo', f(5, { by: 14 }));
  owes(p, 'Rosa', c(1, { by: 20 }));
  p.town.trade('Rosa', { what: 'offer', name: 'Bo', give: f(9, { by: 15 }), want: [] }); p.town.trade('Bo', { what: 'accept' });
  owes(p, 'Bo', c(3, { by: 14 }));
  assert.deepEqual(board(await p.go('read')), ['Debts as of this morning:', '  No debts this chapter.']);
  p.state.carrying = flour(2);
  await p.go('pay 1 2'); await p.go('pay 2');
  p.town.morning();
  await p.go('pay 4');
  p.town.morning();
  p.state.kept = [flour(5), bread(2)];
  p.town.leave('Rosa');
  const read = await p.go('read');
  assert.deepEqual(board(read), ['Debts as of this morning:', '  1. Ada owes Bo 3 of 5 flour, due day 14, overdue.', '  3. Rosa owes Bo 9 flour, due day 15, overdue.',
    '  4. Ada paid Bo 3 coins on day 15, due day 14.', '  2. Ada paid Rosa 1 coin, due day 20.', 'Kept for you: 5 flour, 2 bread (fresh).']);
  p.town.endChapter();
  assert.deepEqual(board(await p.go('read')).slice(0, 2), ["Debts at the chapter's end:", "  1. Ada owed Bo 3 of 5 flour, due day 14, unpaid at the chapter's end."]);
  const { sections } = JSON.parse((await p.go('read --json')).out);
  assert.deepEqual(sections.map((x) => x.kind), ['standings', 'debts', 'kept']);
  p.close();
});

test('news of debts past what a wake lists is counted by whose they are', async () => {
  const wake = (more) => ({ ...SCENES['a wake'], calls: { listen: (args) => { const r = SCENES['a wake'].calls.listen(args); return r.wake ? { ...r, wake: { ...r.wake, more } } : r; } } });
  const r = await once(wake([{ kind: 'debt', names: ['Bo', 'Rosa'], others: 0 }]), ['wait', '--timeout', '1']);
  assert.match(r.out, /Bo and Rosa had a debt with you that changed|Bo, Rosa had a debt with you that changed/);
});

test('help: the topic, the trade form with a day, pay and collect, and the news of the version', async () => {
  const deals = topicText('deals').replace(/\s+/g, ' ');
  for (const said of ['"by day 20" is a day of the chapter; "in 7 days" is counted from today', 'the town writes down a debt', 'It does not collect what is owed.', 'With the other in reach', 'next to the board, through the town',
    'Bread must be fresh.', 'Bread kept there ages as it does in a room, and spoils in time.', 'is overdue', "unpaid at the chapter's end", 'The board lists every debt of the chapter, with its number']) assert.ok(deals.includes(said), said);
  const pages = ['pay', 'collect', 'trade'].map(commandText);
  assert.doesNotMatch([topicText('deals'), ...pages].join('\n'), /\b(?:should|better|best|worth|fair|cheap|try to|tip:|recommend|haggle|profit|trust|promise|risk|careful|lend|loan|interest|reputation)\b/i);
  assert.match(pages[0], /\nUSAGE\n  town pay <number of the debt> \[<count>\]\n  town pay <name> \[<count>\]\n/);
  assert.match(pages[1], /\nUSAGE\n  town collect \[<kind>\] \[<count>\]\n/);
  assert.match(pages[2], /for 5 flour by day 20\n[^]*in 7 days for 3 bread\n[^]*town help deals/);
  assert.match(topicText('board'), /town help deals/);
  assert.match(indexText(), /\|deals\|/);
  assert.ok(indexText().split('\n').length <= 48);
  assert.ok(!/\bdeals?\b|\bowed?\b|town pay/i.test(topicText('play')), 'How to play is as it was');
  const [, items, more] = NEWS.find(([v]) => v === '0.16');
  assert.ok(items.some(([name]) => name === 'Deals') && more.includes('town help deals'));
  for (const word of ['deals', 'debt', 'debts', 'owe']) assert.equal((await once({ before: view() }, ['help', word])).out.trimEnd(), topicText('deals'), word);
  assert.ok(TOPICS.deals.summary);
});
