// The visiting merchant (contract 0.4.31, town-3fb.18): what they sell in town status, buying at the price told, and tea and gifts shared.
// The rules and the sentences are the server's (convex/aiTown/merchant*.ts in ai-town-multiplayer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { groundView, idle, run, standin, talking } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
async function played(scene, ...commands) {
  const s = await standin(scene), ran = [];
  for (const argv of commands) ran.push(await run(town, s.home, argv));
  s.close();
  return { ...ran.at(-1), ran, sent: (fn) => s.seen.filter((c) => c.fn === fn).map(({ args: { token: _, contract: __, ...args } }) => args) };
}
const merchant = { id: 'merchant', kind: 'merchant', state: 'selling', where: '25: 31', cells: [[31, 25]], inReach: true, text: 'Gideon sells: lollipop, 10 coins (2 left); pot of tea, 20 coins (1 left); wrapped gift, sold out.',
  wares: [{ kind: 'lollipop', price: 10, left: 2 }, { kind: 'pot of tea', price: 20, left: 1 }, { kind: 'wrapped gift', price: 30, left: 0 }], actions: ['buy lollipop', 'buy pot of tea'] };
const carrying = (kind, actions) => ({ carrying: { kind, count: 1, told: `1 ${kind}`, ...(actions ? { actions } : {}) } });

test('next to the merchant it is told what they sell, and each that can be bought is a step; from afar, the walk', async () => {
  const near = await played({ before: groundView({ things: [merchant] }) }, ['status']);
  assert.match(near.out, /Gideon sells: lollipop, 10 coins \(2 left\)/);
  assert.match(near.out, /town buy lollipop +buy a lollipop from the merchant, for 10 coins\n/);
  assert.match(near.out, /town buy pot of tea +buy a pot of tea from the merchant, for 20 coins\n/);
  const far = await played({ before: groundView({ things: [{ ...merchant, inReach: false, text: undefined, actions: [] }] }) }, ['status']);
  assert.match(far.out, /town move merchant /);
});

test('a treat is bought at the price that was told', async () => {
  const text = 'You bought a lollipop from Gideon for 10 coins. town eat lollipop eats it.';
  const r = await played({ before: groundView({ things: [merchant] }), calls: { buy: { did: 'bought', kind: 'lollipop', coins: 40, text } } }, ['status'], ['buy', 'lollipop']);
  assert.deepEqual(r.sent('buy'), [{ what: 'lollipop', price: 10 }]);
  assert.match(r.out, /^You bought a lollipop from Gideon for 10 coins\. town eat lollipop eats it\. You have 40 coins now\.\n/);
});

test('tea is poured in a conversation, and water still goes into a barrel', async () => {
  const c = talking({});
  const tea = groundView({ ...c, me: { ...c.me, ...carrying('pot of tea', ['pour tea']) } });
  const text = 'You pour the tea for Moss and yourself. The pot is empty.';
  const r = await played({ before: tea, calls: { pour: { did: 'poured', with: ['Moss'], text }, put: { kind: 'water', put: 1, into: 'barrel', state: 'half full' } } }, ['status'], ['pour', 'barrel'], ['pour', 'tea']);
  assert.match(r.ran[0].out, /town pour tea +pour the tea you carry for everyone in your conversation/);
  assert.deepEqual([r.sent('put').length, r.sent('pour').length], [1, 1]);
  assert.match(r.out, /^You pour the tea for Moss and yourself\./);
});

test('a gift is offered to who can be given it, by name; goods are for a trade', async () => {
  const v = groundView({ me: carrying('wrapped gift') });
  v.players[0].actions = ['invite', 'give'];
  const scene = { before: v, calls: { give: { did: 'gave', with: 'Moss', text: 'You give Moss the wrapped gift, and they open it.' } } };
  const r = await played(scene, ['status'], ['give', 'Moss'], ['give', 'gift', 'to', 'Moss'], ['give', 'Moss', 'the', 'gift']);
  assert.match(r.ran[0].out, /town give Moss +give Moss the wrapped gift you carry, to open at once/);
  assert.deepEqual(r.sent('give'), [{ name: 'Moss' }, { name: 'Moss' }, { name: 'Moss' }]);
  assert.match(r.out, /^You give Moss the wrapped gift, and they open it\.\n/);
  const goods = await played(scene, ['give', 'Moss', '5', 'wheat']);
  assert.deepEqual([goods.code, goods.sent('give').length], [2, 0]);
  assert.match(goods.err, /town trade/);
});

test('news of the merchant is printed as the town tells it, with where the flute is heard', async () => {
  const events = [
    { seq: 6, at: 1, kind: 'merchant', what: 'coming', text: 'Gideon, a visiting merchant, is coming into the town.' },
    { seq: 7, at: 2, kind: 'merchantPlays', where: '(31, 25)', text: 'Gideon the merchant sits by the horse and plays the flute.' },
    { seq: 8, at: 3, kind: 'treat', what: 'got', with: ['Moss'], text: 'Moss gave you a wrapped gift, and you opened it. It lifts your mood somewhat.' },
  ];
  const r = await played({ before: groundView(), calls: { log: { ...idle, events, upTo: 8 } } }, ['log']);
  for (const said of [/is coming into the town\./, /plays the flute\. They are at \(31, 25\)\./, /you opened it\. It lifts your mood somewhat\./]) assert.match(r.out, said);
});
