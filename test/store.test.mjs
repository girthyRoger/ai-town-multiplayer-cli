// The chest and a store of one's own in it, in the CLI (town-3fb.4 in the server repository).
// Refusals are the server's own. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, farm, chest } from '../tools/standin.mjs';
import { TOPICS, commandText, playbookText, topicText } from '../help.mjs';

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

const wheat = (count) => ({ kind: 'wheat', count });
const fresh = (count) => ({ kind: 'bread', count, freshness: 'fresh' });
const CHEST = [4, 5];
const ADVICE = /\b(?:should|better|best|worth|try to|tip:|recommend|most(?! it)|goal|aim|win|rich|safe)\b/i;
const sent = (p, fn) => p.s.seen.filter((c) => c.fn === fn).map(({ args: { token, contract, ...args } }) => args);

const LISTED = /\b(?:40|43|44|75|15) (?:wheat|flour|bread)|(?:wheat|flour|bread) \d+ of|"holds"|"items"|"store":|your store:/i;

test('town store lists every kind with the most the store holds, and changes nothing', async () => {
  const p = await play({ chest: CHEST, store: { wheat: 40, bread: 3 } });
  assert.equal(first(await p.go('store')), 'Your store in the chest: wheat 40 of 75, flour 0 of 75, bread 3 of 15 (fresh), raw fish 0 of 15, cooked fish 0 of 15, wood 0 of 45.');
  const json = JSON.parse((await p.go('store', '--json')).out);
  assert.deepEqual([json.ok, json.kind, json.items], [true, 'chest', [{ kind: 'wheat', count: 40, holds: 75 }, { kind: 'flour', count: 0, holds: 75 }, { kind: 'bread', count: 3, holds: 15, freshness: 'fresh' }, { kind: 'raw fish', count: 0, holds: 15 }, { kind: 'cooked fish', count: 0, holds: 15 }, { kind: 'wood', count: 0, holds: 45 }]]);
  assert.deepEqual(p.state.store, { wheat: 40, bread: 3 });
  p.close();
  assert.equal(first(await once(farm({ chest: CHEST }), ['store'])), 'Your store in the chest: wheat 0 of 75, flour 0 of 75, bread 0 of 15, raw fish 0 of 15, cooked fish 0 of 15, wood 0 of 45.');
});

test('deposit and withdraw move things between the arms and the store, all or a count, and say what it then has', async () => {
  const p = await play({ chest: CHEST, carrying: wheat(12) });
  assert.equal(first(await p.go('deposit 5')), 'You put 5 wheat into your store in the chest. It now has wheat 5 of 75. You still carry 7 wheat.');
  assert.equal(first(await p.go('deposit')), 'You put 7 wheat into your store in the chest. It now has wheat 12 of 75.');
  assert.equal(first(await p.go('withdraw wheat 2')), 'You took 2 wheat out of your store in the chest. It now has wheat 10 of 75. You carry 2 wheat.');
  assert.equal(first(await p.go('withdraw wheat')), 'You took 10 wheat out of your store in the chest. It now has wheat 0 of 75. You carry 12 wheat.');
  assert.deepEqual([sent(p, 'deposit'), sent(p, 'withdraw'), sent(p, 'put'), sent(p, 'grab')], [[{ count: 5 }, {}], [{ kind: 'wheat', count: 2 }, { kind: 'wheat' }], [], []]);
  p.close();
  // What does not fit stays in the arms; no more is taken than they hold.
  const q = await play({ chest: CHEST, carrying: fresh(5), store: { bread: 12, wheat: 40 } });
  assert.equal(first(await q.go('deposit')), 'You put 3 bread into your store in the chest. It now has bread 15 of 15 (fresh). 2 did not fit. You still carry 2 bread (fresh).');
  assert.equal(first(await q.go('withdraw bread')), 'You took 3 bread out of your store in the chest. It now has bread 12 of 15 (fresh). You carry 5 bread (fresh).');
  const json = JSON.parse((await q.go('deposit', '1', '--json')).out);
  assert.deepEqual([json.ok, json.kind, json.deposited, json.into, json.store], [true, 'bread', 1, 'chest', { kind: 'bread', count: 13, holds: 15, freshness: 'fresh' }]);
  q.close();
});

test('put and grab do not reach a store', async () => {
  const p = await play({ chest: CHEST, carrying: wheat(5), store: { flour: 9 } });
  assert.deepEqual(refusal(await p.go('put')), ["error: There's nothing that takes wheat in reach. town drop puts it down.", 'hint: town drop']);
  p.state.carrying = null;
  assert.deepEqual(refusal(await p.go('grab flour')), ["error: There's no flour in reach, and none in view.", status]);
  assert.deepEqual([p.state.store, p.state.carrying], [{ flour: 9 }, null]);
  p.close();
  for (const name of ['put', 'grab']) assert.doesNotMatch(commandText(name), /\bstore\b|chest|from </);
});

test('no status, wake, log or character sheet carries what is in the store, as text or --json, next to the chest or not', async () => {
  for (const at of [{ x: 4, y: 4 }, { x: 4, y: 9 }]) {
    const p = await play({ at, chest: CHEST, store: { wheat: 40, flour: 43, bread: 15 } });
    const near = at.y === 4;
    assert.deepEqual(row(await p.go('status'), 'chest'), near ? ['chest', '1 cell south, by the bakery', '(town store, town withdraw <kind>)'] : ['chest', '4 cells north, by the bakery']);
    for (const argv of [['status'], ['log'], ['character'], wait]) {
      for (const json of [[], ['--json']]) {
        if (argv === wait) p.town.startChapter();
        const r = await p.go(...argv, ...json);
        if (argv !== wait) assert.ok(r.code === 0 || argv[0] === 'character', r.err);
        else assert.match(r.out, /chapter has begun/i);
        // What a chest is, told once, names what one holds, and is the same for everyone.
        assert.doesNotMatch(r.out.replace(/up to 75 wheat, 75 flour, 15 bread, 15 raw fish, 15 cooked fish and 45 wood/g, ''), LISTED, `${argv.join(' ')} ${json}`);
      }
    }
    p.close();
  }
  // Nor what follows a walk to it, nor the screen after another command there.
  const w = await play({ chest: [4, 9], store: { wheat: 40 } });
  const walked = await w.go('move chest');
  assert.equal(first(walked), 'You are at (4, 8).');
  assert.doesNotMatch(walked.out, LISTED);
  w.close();
});

test('Next and the chest\'s row offer a command only when the server does', async () => {
  const offered = async (actions) => {
    const r = await once({ before: view({ players: [], things: [chest(actions)], me: { carrying: wheat(2) } }) }, ['status']);
    return [next(r).filter((c) => /^town (store|deposit|withdraw|put|grab)/.test(c)), row(r, 'chest')[2]];
  };
  assert.deepEqual(await offered([]), [[], undefined]);
  assert.deepEqual(await offered(['store', 'withdraw']), [['town store', 'town withdraw <kind>'], '(town store, town withdraw <kind>)']);
  assert.deepEqual(await offered(['store', 'deposit', 'withdraw']), [['town store', 'town deposit', 'town withdraw <kind>'], '(town store, town deposit, town withdraw <kind>)']);
  const far = await once(farm({ chest: [4, 9], carrying: wheat(1) }), ['status']);
  assert.deepEqual(next(far).filter((c) => /chest|store|deposit|withdraw/.test(c)), ['town move chest']);
});

test('each refusal is shown with its reason, exits 1, and hints only at what is named', async () => {
  const far = "There's no store in reach. Nearest: a chest 5 cells south, by the bakery.", go = 'hint: town move chest    walks to it';
  const cases = [
    ...['store', 'deposit', 'withdraw wheat'].flatMap((c) => [[{ chest: [4, 9], carrying: wheat(1) }, c, far, go], [{}, c, "There's no store in reach, and none in view.", status]]),
    [{ chest: CHEST }, 'deposit', "You're not carrying anything.", status],
    [{ chest: CHEST, carrying: { kind: 'water', count: 2 } }, 'deposit', "A chest takes only wheat, flour, bread, raw fish, cooked fish and wood, and you're carrying 2 water.", status],
    [{ chest: CHEST, carrying: wheat(5) }, 'deposit 6', "You're carrying only 5 wheat.", status],
    [{ chest: CHEST, carrying: wheat(5) }, 'deposit 0', 'Give a whole number of at least 1, or none for all of it.', status],
    [{ chest: CHEST, carrying: wheat(5), store: { wheat: 75 } }, 'deposit', 'Your store is full of wheat: 75 is as much as it holds.', status],
    [{ chest: CHEST }, 'withdraw water', 'You can\'t withdraw "water". What can be withdrawn: wheat, flour, bread, raw fish, cooked fish, wood.', status],
    [{ chest: CHEST }, 'withdraw wheat', "There's no wheat in your store.", status],
    [{ chest: CHEST, store: { wheat: 40 }, carrying: { kind: 'flour', count: 1 } }, 'withdraw wheat', "You're carrying 1 flour, and you can carry only one kind of thing at a time.", status],
    [{ chest: CHEST, store: { wheat: 40 }, carrying: wheat(25) }, 'withdraw wheat', 'Your arms are full: 25 wheat is as much as you can carry.', status],
    [{ chest: CHEST, store: { wheat: 40 } }, 'withdraw wheat 41', 'Your store has only 40 wheat.', status],
  ];
  for (const [over, argv, error, ...hints] of cases) {
    const p = await play(over);
    const before = JSON.stringify([p.state.carrying, p.state.store]);
    assert.deepEqual(refusal(await p.go(argv)), [`error: ${error}`, ...hints], argv);
    assert.equal(JSON.stringify([p.state.carrying, p.state.store]), before);
    p.close();
  }
  for (const [argv, text] of [[['store'], "You are asleep and can't look into your store. town stop wakes you."], [['deposit'], "You are asleep and can't deposit anything. town stop wakes you."], [['withdraw', 'wheat'], "You are asleep and can't withdraw anything. town stop wakes you."]]) {
    assert.deepEqual(refusal(await once({ before: view(), calls: { [argv[0]]: { refuse: text } } }, argv)), [`error: ${text}`, 'hint: town stop']);
  }
  // Not understood: nothing is sent.
  for (const [argv, error, hint] of [[['store', 'wheat'], /takes no "wheat"/, 'town store'], [['deposit', 'wheat', '5'], /takes only how many/, 'town deposit 5'], [['withdraw'], /Withdraw what\?/, 'town withdraw --help'], [['withdraw', '5'], /Withdraw what\?/, 'town withdraw --help']]) {
    const r = await once({ before: view() }, argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.err, error);
    assert.ok(r.err.includes(`\nusage: town ${argv[0]}`) && r.err.trimEnd().endsWith(`hint: ${hint}`), r.err);
    assert.deepEqual(r.seen, []);
  }
});

test('bread that spoiled in the store is told at the chest; what a chest is, once', async () => {
  const p = await play({ chest: [4, 9], store: { bread: 3 } });
  p.town.spoil();
  assert.deepEqual(told(await p.go(...wait)), []);
  // The walk ends next to the chest: it is told there, once.
  const walked = await p.go('move chest');
  const wakes = [walked, await p.go(...wait), await p.go(...wait)].map((r) => r.out).join('\n');
  assert.equal(wakes.split('3 bread in your store has spoiled.').length - 1, 1, wakes);
  p.close();
  const q = await play({ chest: CHEST, store: { bread: 3 } });
  q.town.spoil();
  const r = await q.go(...wait);
  assert.deepEqual(told(r), ['3 bread in your store has spoiled.']);
  assert.match(r.out, /\nGood to know:\n  A chest: you have a store of your own in it, for up to 75 wheat, 75 flour, 15 bread, 15 raw fish, 15 cooked fish and 45 wood\. Next to one, town store lists what is in yours, town deposit puts in what you carry, and town withdraw <kind> takes it out\./);
  q.close();
});

test('town move chest walks to it, and is refused when none is in view', async () => {
  const p = await play({ chest: [4, 9] });
  assert.equal((await p.go('move chest')).code, 0);
  assert.equal(p.s.seen.find((c) => c.fn === 'moveTo').args.target, 'chest');
  p.close();
  assert.equal(refusal(await once(farm({}), ['move', 'chest']))[0], "error: You can't see a chest from here.");
});

test("help: the chest's rules are the chest's; the commands say only that they work on a store in reach", async () => {
  const flat = topicText('chest').replace(/\s+/g, ' ');
  for (const rule of ['Your store in the chest holds up to 75 wheat, 75 flour, 15 bread, 15 raw fish, 15 cooked fish and 45 wood. It holds no water.', 'Bread keeps in it as it does in a room', 'Nobody else can see into it, put into it or take from it', 'What is in your store is told only by town store']) assert.ok(flat.includes(rule), rule);
  assert.doesNotMatch(flat, /town (?:put|grab)\b/);
  assert.equal((await once({ before: view() }, ['help', 'chest'])).out.trimEnd(), topicText('chest'));
  for (const name of ['store', 'deposit', 'withdraw']) {
    const page = commandText(name);
    assert.match(page, /\bstore in reach\b/);
    assert.doesNotMatch(page.replace('town help chest', ''), /\bchest\b|75|\b15\b/);
    assert.doesNotMatch(page, ADVICE);
  }
  assert.doesNotMatch(flat, ADVICE);
  assert.ok(playbookText().includes(TOPICS.chest.body.join('\n')));
});

test('help: goods that spoil, put together, have the average age by how many of each, in the chest and in a trade (town-8lk.8 criterion 1)', () => {
  const [chests, trade] = [topicText('chest'), commandText('trade')].map((page) => page.replace(/\s+/g, ' '));
  assert.ok(chests.includes('Bread put in with bread has the average age of all of it, by how many of each there were.'));
  assert.ok(trade.includes('Bread that joins bread has the average age of all of it, by how many of each there were, and so has fish that joins fish of the same kind.'));
});
