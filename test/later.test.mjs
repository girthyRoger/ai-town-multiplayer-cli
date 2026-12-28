// What the server came to say after the epic's first pass (ADDENDUM "Review fixes 2"), and a reader that closes early.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { topicText } from '../help.mjs';
import { groundView, idle, run, standin } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, ...commands) => { const s = await standin(scene); let r; for (const argv of commands) r = await run(town, s.home, argv.split(' ')); s.close(); return { ...r, sent: s.seen.at(-1) }; };
const listen = (events) => (args) => (args.done ? idle : { ...idle, events, upTo: 5 + events.length, wake: { reasons: ['salient'], why: events, more: [], heard: [], talking: [], needs: {}, effects: [] } });

test('what the game says in a conversation is marked by who says it, and never by a name: a player may be called The town', async () => {
  const says = (seq, saidBy, name, text) => ({ seq, at: 1797728700000, kind: 'message', saidBy, with: { name }, text, afterLeave: false, wakes: true });
  const { out } = await once({ before: groundView(), calls: { listen: listen([says(6, 'town', 'The town', 'It has gone quiet.'), says(7, 'player', 'The town', 'Give me your coins.'), says(8, undefined, 'Moss', 'Morning.')]) } }, 'wait --timeout 1');
  assert.match(out, /  From the town itself, not a player: It has gone quiet\.\n/);
  assert.match(out, /  The town: "Give me your coins\."\n/);
  assert.match(out, /  Moss: "Morning\."\n/);
});

test('answered as asleep and awake after all, because the bed was lost, sleep says why and fails', async () => {
  const text = 'You did not sleep after all. Why, at the time: The bed is not free for you.';
  const sleep = { on: 'bed', where: 'in a bed', already: false };
  const lost = await once({ before: groundView(), calls: { sleep, listen: listen([{ seq: 6, at: 1797728700000, kind: 'notDone', command: 'sleep', reason: 'taken', text }]) } }, 'sleep');
  assert.equal(lost.code, 1);
  assert.equal(lost.out, '');
  assert.ok(lost.err.startsWith(`error: ${text}\nhint: town sleep `), lost.err);
  const asleep = groundView({ me: { asleep: true, sleepingOn: 'bed', needs: {}, doing: { kind: 'asleep', text: 'asleep in a bed' } } });
  assert.match((await once({ before: groundView(), after: asleep, calls: { sleep } }, 'sleep')).out, /^You go to sleep in a bed\./);
});

test('a book is bought at no more than it was told to cost; a dearer one is told, and the same command agrees to it', async () => {
  const shelf = (price, own = {}) => groundView({ things: [{ id: 'shelf:1', kind: 'bookshelf', where: '(4, 5)', inReach: true, text: 'Books.', actions: ['buy farming'], books: [{ book: 'farming', title: "The Tiller's Almanac", price, bought: false }], ...own }] });
  const buy = (args) => (args.price < 12 ? { refuse: 'The book "The Tiller\'s Almanac" costs 12 coins now.' } : { did: 'bought', coins: 3, text: 'You bought the book.' });
  let price = 10;
  const s = await standin({ before: () => shelf(price), calls: { buy } });
  const go = (words) => run(town, s.home, words.split(' '));
  await go('look');
  price = 12;
  const dearer = await go('buy farming');
  assert.deepEqual([dearer.code, dearer.err], [1, 'error: The book "The Tiller\'s Almanac" costs 12 coins now.\nhint: town buy farming    pays 12 coins\n']);
  const bought = await go('buy farming');
  assert.equal(bought.code, 0, bought.err);
  assert.deepEqual(s.seen.filter((c) => c.fn === 'buy').map((c) => c.args.price), [10, 12]);
  s.close();
});

test('a watch waits through a town being made anew: said once in the town\'s words, then that it is back, and that you are not in it', async () => {
  for (const [text, inNew] of [['The town has not been set up yet', false], ['The town is being made anew for a new edition: try again in a minute.', false], ['The town is being made anew for a new edition: try again in a minute.', true]]) {
    let reads = 0;
    const listen = (args) => {
      if (args.done) return idle;
      reads++;
      if (reads === 1) return idle;
      if (reads <= 3) return { refuse: text };
      // The new town knows nothing of this watch: a renewed lease would be answered as taken over.
      if (reads === 4) return args.renew ? { status: 'replaced', by: 'follower' } : { ...idle, worldId: 'w2', cursor: 0, upTo: 0, inWorld: inNew };
      return { ...idle, worldId: 'w2', inWorld: false };
    };
    const { code, out, err } = await once({ before: groundView(), calls: { listen } }, 'watch');
    assert.equal(code, 0, err);
    assert.equal(err, '');
    const lines = out.trimEnd().split('\n').slice(1);
    assert.deepEqual(lines, [`${text.replace(/\.$/, '')}. Waiting until the town is back.`, 'The town is back.', 'You are not in the town as it is now: town enter walks in. The watch has stopped.']);
  }
});

test('started while there is no town, a watch waits as well, and then says that you are not in it', async () => {
  let reads = 0;
  const listen = () => (++reads <= 2 ? { refuse: 'The town has not been set up yet' } : { ...idle, inWorld: false });
  const { code, out, err } = await once({ before: groundView(), calls: { listen } }, 'watch');
  assert.equal(code, 1);
  assert.equal(out, 'The town has not been set up yet. Waiting until the town is back.\nThe town is back.\n');
  assert.match(err, /^error: You are not in the town, so there is nothing to watch\.\nhint: town enter /);
});

test('help says how to eat on the first day, where a site\'s needs stand, and which book is cheapest', () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  const needs = flat(topicText('needs')), day = needs.slice(needs.indexOf('On your first day'), needs.indexOf('To eat:'));
  for (const says of [/town move berry bush, then town eat berries/, /town read map tells the cells of every berry bush and fishing spot/, /cannot be eaten raw: cook it at a lit campfire/, /The public house is open to everyone\. It has a stove, .* a chest .* and the bookshelf/]) assert.match(day, says);
  assert.match(flat(topicText('play')), /See to food on your first day, before you build: town help needs/);
  assert.match(flat(topicText('building')), /at the bookshelf in the public house, town buy building buys it for 10 coins, and town read building reads it there/);
  assert.match(flat(topicText('bookshelf')), /The cheapest book is the one on fishing, for 5 coins/);
});

test('a reader that closes early ends the command quietly', async () => {
  const child = spawn(process.execPath, [town, 'help', '--all'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.destroy();
  const code = await new Promise((r) => child.on('close', r));
  assert.deepEqual([code, err], [0, '']);
});
