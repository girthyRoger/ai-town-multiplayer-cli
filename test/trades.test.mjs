// Trades in the CLI (town-3fb.5 in the server repository): offering, answering, every way an offer
// ends, and what status and Next show. Replies, events and refusals are the server's own. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, farm, SCENES } from '../tools/standin.mjs';
import { TOPICS, NEWS, commandText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
// The stand-in's farm with Ada at (4, 4), and a way to play on it.
const play = async (over = {}) => {
  const f = farm({ at: { x: 4, y: 4 }, ...over });
  const s = await standin(f);
  return { ...f, s, close: () => s.close(), go: (...argv) => run(town, s.home, argv.length > 1 ? argv : argv[0].split(' ')) };
};
const first = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n')[0]; };
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const row = (r, kind) => r.out.split('\n').find((l) => l.startsWith(`  ${kind} `))?.trim().split(/\s{3,}/);
const refusal = (r) => { assert.deepEqual([r.code, r.out], [1, ''], r.err); return r.err.trimEnd().split('\n'); };
const told = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+ +/, '')); };
const status = 'hint: town status    shows where you are and what you can do';
const wait = ['wait', '--timeout', '1'];

const fresh = (count) => ({ kind: 'bread', count, freshness: 'fresh' });
const wheat = (count) => ({ kind: 'wheat', count });
const near = (over = {}) => ({ name: 'Bo', at: { x: 5, y: 4 }, ...over });
const rosa = (over = {}) => ({ name: 'Rosa', at: { x: 4, y: 3 }, ...over });
const c = (count) => [{ what: 'coins', count }], b = (count) => [{ what: 'bread', count }];
// In Next: the commands about offers that stand, and the form of a new offer, per person.
const trades = (r) => next(r).filter((x) => x.startsWith('town trade') && !x.includes('<give>'));
const forms = (r) => next(r).filter((x) => x.includes('<give>'));
const sentTrades = (seen) => seen.filter((x) => x.fn === 'trade').map(({ args: { token, contract, ...args } }) => args);

test('an offer is typed as it is said, and sent as two sides', async () => {
  const offer = (name, give, want) => ({ what: 'offer', name, give, want });
  const it = (what, count) => [{ what, count }];
  const cases = [
    ['Bo 3 bread for 10 coins', offer('Bo', it('bread', 3), it('coins', 10))],
    ['Bo 10 wheat for 5 flour', offer('Bo', it('wheat', 10), it('flour', 5))],
    ['Bo 2 bread for nothing', offer('Bo', it('bread', 2), [])],
    ['Bo nothing for 2 bread', offer('Bo', [], it('bread', 2))],
    ['Bo bread 3 for coins 10', offer('Bo', it('bread', 3), it('coins', 10))],
    ['with Mary Ann 1 coin for 1 bread', offer('Mary Ann', it('coin', 1), it('bread', 1))],
    ['accept', { what: 'accept' }], ['accept Rosa', { what: 'accept', name: 'Rosa' }], ['accept from Mary Ann', { what: 'accept', name: 'Mary Ann' }],
    ['decline', { what: 'decline' }], ['decline Rosa', { what: 'decline', name: 'Rosa' }], ['cancel', { what: 'cancel' }],
  ];
  for (const [typed, args] of cases) {
    // As words, and as one quoted word.
    for (const argv of [['trade', ...typed.split(' ')], ['trade', typed]]) {
      const r = await once({ before: view(), calls: { trade: { did: 'x', with: 'Bo', text: 'Done.' } } }, argv);
      assert.equal(first(r), 'Done.', typed);
      assert.deepEqual(sentTrades(r.seen), [args], typed);
    }
  }
  for (const typed of ['', 'Bo', 'Bo 3 bread', 'Bo bread for 10 coins', 'Bo 3 bread for', 'Bo 3 bread for coins', 'Bo 3 for 10', '3 bread for 10 coins', 'Bo 3 bread and 1 coin for 2 wheat', 'Bo 3 bread for 1 coin and 2 wheat', 'cancel Bo']) {
    const r = await once({ before: view() }, ['trade', ...typed.split(' ').filter(Boolean)]);
    assert.deepEqual([r.code, r.out], [2, ''], typed);
    assert.match(r.err, /^error: .*\nusage: town trade <name> <give> for <want>\n/, typed);
    assert.match(r.err, /\nexample: town trade /, typed);
    assert.deepEqual(sentTrades(r.seen), [], typed);
  }
});

test('offering, taking back, and an offer in place of another', async () => {
  const p = await play({ carrying: fresh(5), coins: 2, others: [near({ coins: 12 }), rosa({ coins: 3 })] });
  const offered = await p.go('trade Bo 3 bread for 10 coins');
  assert.equal(first(offered), 'You offer Bo 3 fresh bread for 10 coins.');
  assert.deepEqual(trades(offered), ['town trade cancel']);
  assert.match((await p.go('status')).out, /\nOffers:\n  You offer Bo 3 fresh bread for 10 coins\. \(town trade cancel\)\n/);
  assert.equal(first(await p.go('trade Rosa 1 bread for nothing')), 'You offer Rosa 1 fresh bread for nothing. You no longer offer Bo 3 fresh bread for 10 coins.');
  assert.deepEqual(p.state.others[0].told, ['Ada offers you 3 fresh bread for 10 coins.', 'Ada no longer offers you 3 fresh bread for 10 coins.']);
  const cancelled = await p.go('trade cancel');
  assert.equal(first(cancelled), 'You no longer offer Rosa 1 fresh bread for nothing.');
  assert.deepEqual(trades(cancelled), []);
  assert.doesNotMatch((await p.go('status')).out, /Offers:/);
  // An offer back takes the place of the one it answers, which is not told again as news.
  p.town.trade('Rosa', { what: 'offer', name: 'Ada', give: c(3), want: b(2) });
  const back = await p.go('trade Rosa 1 bread for 3 coins');
  assert.equal(first(back), "You offer Rosa 1 fresh bread for 3 coins. Rosa's offer of 3 coins for 2 bread is over.");
  assert.doesNotMatch(back.out, /Rosa offers you/);
  p.close();
});

test('an offer made to me wakes me, and is in status with the commands that answer it', async () => {
  const p = await play({ coins: 12, others: [near({ carrying: fresh(5) }), rosa({ carrying: wheat(9) })] });
  p.town.trade('Bo', { what: 'offer', name: 'Ada', give: b(3), want: c(10) });
  const wake = await p.go(...wait);
  assert.deepEqual(told(wake), ['Bo offers you 3 fresh bread for 10 coins.']);
  assert.deepEqual(trades(wake), ['town trade accept', 'town trade decline']);
  assert.match((await p.go('status')).out, /\nOffers:\n  Bo offers you 3 fresh bread for 10 coins\. \(town trade accept, town trade decline\)\n/);
  // With two, each is answered by name.
  p.town.trade('Rosa', { what: 'offer', name: 'Ada', give: [{ what: 'wheat', count: 4 }], want: [] });
  assert.deepEqual(trades(await p.go('status')), ['town trade accept Bo', 'town trade decline Bo', 'town trade accept Rosa', 'town trade decline Rosa']);
  assert.deepEqual(refusal(await p.go('trade accept')), ['error: More than one offer waits for your answer. Say whose: town trade accept Bo, town trade accept Rosa.', 'hint: town trade accept Bo', '      town trade accept Rosa']);
  assert.equal(first(await p.go('trade decline Rosa')), "You declined Rosa's offer of 4 wheat for nothing.");
  const done = await p.go('trade accept');
  assert.equal(first(done), 'You gave Bo 10 coins and got 3 fresh bread. You hold 2 coins.');
  assert.match(done.out, /\nYou: Ada, at \(4, 4\), doing nothing, carrying 3 bread \(fresh\); hungry\.\n/);
  assert.deepEqual(trades(done), []);
  assert.deepEqual([p.state.coins, p.state.others[0].coins, p.state.others[0].carrying.count], [2, 10, 2]);
  assert.deepEqual(p.state.others[0].told, ['You gave Ada 3 fresh bread and got 10 coins. You hold 10 coins.']);
  p.close();
});

test('Next offers only what the server does, in a conversation and at draughts too', async () => {
  const offer = (actions) => ({ id: 'p:2/1', give: b(3), want: c(10), secondsLeft: 60, with: { playerId: 'p:2', name: 'Moss' }, text: 'Moss offers you 3 fresh bread for 10 coins.', actions });
  const mine = (actions) => ({ ...offer(actions), text: 'You offer Moss 1 coin for 1 bread.' });
  for (const name of ['say', 'draughts, on your turn']) {
    const scene = SCENES[name], seen = scene.after ?? scene.before, base = typeof seen === 'function' ? seen() : seen;
    const shown = async (me) => trades(await once({ before: { ...base, me: { ...base.me, ...me } } }, ['status']));
    assert.deepEqual(await shown({ offers: [offer(['trade accept', 'trade decline'])], myOffer: mine(['trade cancel']) }), ['town trade accept', 'town trade decline', 'town trade cancel'], name);
    assert.deepEqual(await shown({ offers: [offer([])], myOffer: mine([]) }), [], name);
  }
});

test('Next shows the form of an offer for each person the server says can be offered one, and names no terms; their row in status is as before', async () => {
  const form = (name) => `town trade ${name} <give> for <want>`;
  // Bo and Mary Ann in reach, Cy two cells off.
  const others = [near(), near({ name: 'Mary Ann', at: { x: 3, y: 4 } }), near({ name: 'Cy', at: { x: 6, y: 4 } })];
  const p = await play({ others, carrying: fresh(2) });
  const status = await p.go('status');
  assert.deepEqual(forms(status), [form('Bo'), form('Mary Ann')]);
  assert.match(status.out, /\n  town invite Bo +ask Bo to talk\n  town trade Bo <give> for <want> +offer Bo a trade\n/);
  assert.deepEqual([row(status, 'Bo'), row(status, 'Cy')], [['Bo', '1 cell east', 'free, standing'], ['Cy', '2 cells east', 'free, standing']]);
  p.close();
  const none = await play({ others: [near({ name: 'Dee', asleep: true }), near({ name: 'Eve', cli: 'older' }), near({ name: 'Stella', cli: 'none' })] });
  const quiet = await none.go('status');
  assert.deepEqual([forms(quiet), next(quiet).filter((x) => x.startsWith('town invite'))], [[], ['town invite Eve', 'town invite Stella']]);
  none.close();
  // It is the server's `actions` that decide, not how near they are: in a conversation and at draughts.
  for (const name of ['say', 'draughts, on your turn']) {
    const scene = SCENES[name], seen = scene.after ?? scene.before, base = typeof seen === 'function' ? seen() : seen;
    for (const [actions, shown] of [[['trade'], [form('Moss')]], [[], []]]) {
      const players = [{ ...base.players[0], distance: 1, actions }];
      assert.deepEqual(forms(await once({ before: { ...base, players } }, ['status'])), shown, name);
    }
  }
});

test('an accept that comes to nothing says exactly why when it was my side, only that Bo cannot give or take when it was not, exits 0 and moves nothing', async () => {
  const cases = [
    [{ carrying: wheat(1) }, near({ carrying: fresh(3) }), b(3), c(10), () => {}, 'your arms hold 1 wheat.'],
    [{ carrying: fresh(4) }, near({ carrying: fresh(3) }), b(3), c(10), () => {}, 'your arms have no room for 3 more bread.'],
    [{ carrying: wheat(25) }, near({ carrying: fresh(3) }), b(3), c(10), () => {}, 'your arms are full of wheat.'],
    [{ coins: 9 }, near({ carrying: fresh(3) }), b(3), c(10), () => {}, "you don't have 10 coins."],
    [{}, near({ carrying: fresh(3) }), b(3), c(10), (p) => { p.state.others[0].carrying = null; }, 'Bo cannot give what was agreed.'],
    [{}, near({ coins: 11 }), c(10), [], (p) => { p.state.others[0].coins = 7; }, 'Bo cannot give what was agreed.'],
    [{}, near({ carrying: fresh(3) }), b(3), c(10), (p) => { p.state.others[0].carrying.freshness = 'stale'; }, 'Bo cannot give what was agreed.'],
    [{ carrying: { kind: 'flour', count: 4 } }, near({ coins: 11 }), c(10), [{ what: 'flour', count: 4 }], (p) => { p.state.others[0].carrying = wheat(6); }, 'Bo cannot take what was agreed.'],
    [{ carrying: { kind: 'flour', count: 3 } }, near({ coins: 11 }), c(10), [{ what: 'flour', count: 4 }], () => {}, "you don't carry 4 flour."],
  ];
  for (const [over, bo, give, want, then, why] of cases) {
    const p = await play({ coins: 12, ...over, others: [bo] });
    p.town.trade('Bo', { what: 'offer', name: 'Ada', give, want });
    const terms = / offers you (.*)\.$/.exec((await p.go('status')).out.match(/Bo offers you .*?\.(?= \()/)[0])[1];
    then(p);
    const before = JSON.stringify([p.state.coins, p.state.carrying, bo.carrying]);
    const r = await p.go('trade accept');
    assert.equal(first(r), `Bo's offer of ${terms} came to nothing: ${why}`);
    // The stand-in's Bo is told the other half of it: exactly why only when it was Bo's side.
    const bos = p.state.others[0].told.at(-1);
    if (/^Bo cannot/.test(why)) assert.match(bos, /came to nothing: you(r| no longer) /);
    else assert.equal(bos, `Your offer to Ada of ${terms} came to nothing: Ada cannot ${/arms/.test(why) ? 'take' : 'give'} what was agreed.`);
    assert.equal(JSON.stringify([p.state.coins, p.state.carrying, bo.carrying]), before);
    assert.deepEqual(trades(r), []);
    p.close();
  }
  // Goods for goods: the arms are looked at once what they give has left them.
  const p = await play({ carrying: wheat(10), others: [near({ carrying: { kind: 'flour', count: 5 } })] });
  p.town.trade('Bo', { what: 'offer', name: 'Ada', give: [{ what: 'flour', count: 5 }], want: [{ what: 'wheat', count: 10 }] });
  assert.equal(first(await p.go('trade accept')), 'You gave Bo 10 wheat and got 5 flour. You hold 0 coins.');
  assert.deepEqual([p.state.carrying, p.state.others[0].carrying], [{ kind: 'flour', count: 5 }, wheat(10)]);
  p.close();
});

test('every way an offer ends without me is told in a wake, once', async () => {
  const mine = 'Your offer to Bo of 3 fresh bread for 10 coins', his = "Bo's offer of 2 coins for 1 bread";
  const cases = [
    [(t) => t.trade('Bo', { what: 'accept' }), ['You gave Bo 3 fresh bread and got 10 coins. You hold 10 coins.']],
    [(t) => t.trade('Bo', { what: 'decline' }), ['Bo declined your offer of 3 fresh bread for 10 coins.']],
    [(t) => t.trade('Bo', { what: 'offer', name: 'Ada', give: c(7), want: b(3) }), ['Bo offers you 7 coins for 3 bread, in place of your offer of 3 fresh bread for 10 coins.']],
    [(t) => t.lapse(), [`${mine} has lapsed.`]],
    [(t) => t.sleep('Bo'), [`${mine} is over: Bo fell asleep.`]],
    [(t) => t.faint('Bo'), [`${mine} is over: Bo fainted.`]],
    [(t) => t.leave('Bo'), [`${mine} is over: Bo left the town.`]],
    [(t, state) => { state.others[0].at = { x: 9, y: 4 }; }, [`${mine} is over: you are no longer in reach of each other.`]],
    // Which of Bo's checks failed, and by how much, is not told; mine is.
    [(t, state) => { state.others[0].coins = 1; t.trade('Bo', { what: 'accept' }); }, [`${mine} came to nothing: Bo cannot give what was agreed.`]],
    ...[wheat(25), wheat(6), fresh(4)].map((carrying) => [(t, state) => { state.others[0].carrying = carrying; t.trade('Bo', { what: 'accept' }); }, [`${mine} came to nothing: Bo cannot take what was agreed.`]]),
    [(t, state) => { state.carrying = fresh(2); t.trade('Bo', { what: 'accept' }); }, [`${mine} came to nothing: you no longer carry 3 bread.`]],
    [(t, state) => { state.carrying = { ...fresh(5), freshness: 'stale' }; t.trade('Bo', { what: 'accept' }); }, [`${mine} came to nothing: your bread is no longer fresh.`]],
  ];
  for (const [act, texts] of cases) {
    const p = await play({ carrying: fresh(5), others: [near({ coins: 12 })] });
    await p.go('trade Bo 3 bread for 10 coins');
    act(p.town, p.state);
    assert.deepEqual(told(await p.go(...wait)), texts);
    assert.deepEqual(told(await p.go(...wait)), []);
    p.close();
  }
  // Of an offer made to me: taken back, replaced by one to me, and by one to someone else.
  for (const [act, texts] of [
    [(t) => t.trade('Bo', { what: 'cancel' }), ['Bo no longer offers you 2 coins for 1 bread.']],
    [(t) => t.trade('Bo', { what: 'offer', name: 'Rosa', give: c(1), want: [] }), ['Bo no longer offers you 2 coins for 1 bread.']],
    [(t) => t.trade('Bo', { what: 'offer', name: 'Ada', give: c(3), want: b(1) }), ['Bo offers you 3 coins for 1 bread, in place of 2 coins for 1 bread.']],
    [(t) => t.lapse(), [`${his} has lapsed.`]],
  ]) {
    const p = await play({ carrying: fresh(5), others: [near({ coins: 12 }), rosa()] });
    p.town.trade('Bo', { what: 'offer', name: 'Ada', give: c(2), want: b(1) });
    await p.go(...wait);
    act(p.town, p.state);
    assert.deepEqual(told(await p.go(...wait)), texts);
    p.close();
  }
});

test('each refusal is shown with its reason, exits 1, and leaves no offer', async () => {
  const cases = [
    [{ others: [near({ at: { x: 6, y: 4 } })], coins: 1 }, 'Bo 1 coin for nothing', 'Bo is 2 cells east: too far away to trade.'],
    [{ others: [near()] }, 'Rosa nothing for 1 bread', "You can't see Rosa from here. In view: Bo."],
    [{ others: [near()], carrying: fresh(5) }, 'Bo 6 bread for nothing', "You're carrying only 5 bread."],
    [{ others: [near()] }, 'Bo 1 wheat for nothing', "You're not carrying any wheat."],
    [{ others: [near()] }, 'Bo 1 coin for 1 bread', 'You have only 0 coins.'],
    [{ others: [near()] }, 'Bo nothing for nothing', 'There is nothing on either side of that offer.'],
    [{ others: [near()] }, 'Bo nothing for 3 gold', '"gold" can\'t be traded. What can be: coins, wheat, flour, bread, raw fish, cooked fish, wood.'],
    [{ others: [near()] }, 'Bo nothing for 1 water', '"water" can\'t be traded. What can be: coins, wheat, flour, bread, raw fish, cooked fish, wood.'],
    [{ others: [near()], carrying: { kind: 'water', count: 2 } }, 'Bo 2 water for nothing', '"water" can\'t be traded. What can be: coins, wheat, flour, bread, raw fish, cooked fish, wood.'],
    [{ others: [near()], carrying: fresh(5) }, 'Bo 0 bread for nothing', 'Say how many bread, as a whole number of at least 1.'],
    [{ others: [near({ asleep: true })], coins: 1 }, 'Bo 1 coin for nothing', "Bo can't trade: Bo is asleep."],
    [{ others: [near({ cli: 'none' })], coins: 1 }, 'Bo 1 coin for nothing', "Bo can't trade."],
    [{ others: [near({ cli: 'older' })], coins: 1 }, 'Bo 1 coin for nothing', "Bo can't trade: their town CLI is older and doesn't know how."],
    [{ others: [near()] }, 'accept', 'No offer waits for your answer.'],
    [{ others: [near()] }, 'decline', 'No offer waits for your answer.'],
    [{ others: [near()] }, 'cancel', 'You have no offer out.'],
  ];
  for (const [over, typed, error] of cases) {
    const p = await play(over);
    assert.equal(refusal(await p.go('trade', ...typed.split(' ')))[0], `error: ${error}`);
    assert.deepEqual(p.state.offers, []);
    p.close();
  }
  const asleep = "You are asleep and can't trade. town stop wakes you.";
  assert.deepEqual(refusal(await once({ before: view(), calls: { trade: { refuse: asleep } } }, ['trade', 'accept'])), [`error: ${asleep}`, 'hint: town stop']);
});

test('help states the rules of a trade, and no price nor whom to trade with; an older server is a mismatch', async () => {
  const page = commandText('trade'), flat = page.replace(/\s+/g, ' ');
  for (const rule of ['You have one offer out at a time', 'after a minute without an answer', 'have arms that can take what they get once what they give has left them', 'A trade is the only way coins pass from one character to another.']) assert.ok(flat.includes(rule), rule);
  assert.doesNotMatch(flat, /water|both are told why/i);
  assert.ok(flat.includes('is told exactly why. The other is told only that they could not give it, or could not take it.'));
  assert.doesNotMatch(flat, /\b(?:should|better|best|worth|fair|cheap|try to|tip:|recommend|haggle|profit)\b/i);
  assert.ok(playbookText().includes('### town trade\n'));
  assert.ok(NEWS.find(([v]) => v === '0.16')[1].some(([title]) => title === 'Trades'));
  for (const argv of [['trade', 'accept'], ['read']]) {
    const r = await once({ before: view(), served: ['0.4.8'], lacks: [argv[0]] }, argv);
    assert.deepEqual([r.code, r.out], [3, ''], argv[0]);
  }
});
