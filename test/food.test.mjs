// What food carries, what you have had enough of, and keeping food in salt (contract 0.4.38, town-0jt.7). The rules and the
// sentences are the server's (convex/aiTown/nutrients.ts and curing.ts in ai-town-multiplayer). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, groundView, run, standin, view } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
async function played(scene, ...commands) {
  const s = await standin(scene), ran = [];
  for (const argv of commands) ran.push(await run(town, s.home, argv));
  s.close();
  return { ...ran.at(-1), ran, sent: (fn) => s.seen.filter((c) => c.fn === fn).map(({ args: { token: _, contract: __, ...args } }) => args) };
}
const bread = { kind: 'bread', count: 2, told: '2 bread', freshness: 'fresh', carries: 'carbs and fibre' };

test('what food carries is told in your arms, on the ground, in your store and where it is sold', async () => {
  const things = [{ id: 's', ...bread, count: 5, told: '5 bread', state: 'on the ground', where: '(4, 5)', inReach: true },
    { id: 'stand', kind: 'stand', where: '(5, 4)', inReach: true, buys: [{ kind: 'fish stew', wants: 3, told: '3 fish stews', price: 9, carries: 'carbs, protein and vitamins' }] }];
  const scene = { before: groundView({ me: { carrying: bread }, things }), calls: { store: { kind: 'chest', items: [{ kind: 'potato', count: 4, told: '4 potatoes', holds: 25, carries: 'carbs' }] } } };
  const { ran: [status, store] } = await played(scene, ['status'], ['store']);
  assert.match(status.out, /^You: .*carrying 2 bread \(fresh; carries carbs and fibre\)/);
  assert.match(status.out, /5 bread on the ground, fresh; carries carbs and fibre/);
  assert.match(status.out, /3 fish stews at 9 coins each \(carries carbs, protein and vitamins\)/);
  assert.match(store.out, /^Your store in the chest: 4 potatoes of 25 \(carries carbs\)\.\n/);
});

test('status and character say which nutrients you have had enough of, where that counts, and nothing elsewhere', async () => {
  const text = 'You have had enough carbs and fibre lately. No protein for 1 day. No vitamins for 3 days.';
  const { calls } = SCENES.character;
  const has = { before: view({ me: { nutrition: { text } } }), calls: { character: { ...calls.character, nutrition: { text } } } };
  for (const r of (await played(has, ['status'], ['character'])).ran) assert.ok(r.out.includes(`\nFood: ${text}\n`), r.out);
  for (const r of (await played({ before: view(), calls }, ['status'], ['character'])).ran) assert.doesNotMatch(r.out, /^Food:/m);
});

test('a barrel in view says what is in it, and is put into and taken out of by its name', async () => {
  const barrel = { id: 'b', kind: 'salting barrel', name: 'your salting barrel', owner: 'you', where: '(4, 5)', inReach: true, text: 'In it: 3 salted fish; 4 gutted fish in salt, all ready in about half a day.', actions: ['put', 'grab salted fish'] };
  const calls = { put: { kind: 'salt', put: 2, told: '2 salt', into: 'salting barrel', text: 'In it: 2 salt.' } };
  const r = await played({ before: groundView({ things: [barrel] }), calls }, ['status'], ['put', 'salting', 'barrel', '2']);
  assert.match(r.ran[0].out, /In it: 3 salted fish; 4 gutted fish in salt, all ready in about half a day, in reach/);
  assert.match(r.ran[0].out, /town grab salted fish +take salted fish back out of the salting barrel/);
  assert.deepEqual(r.sent('put'), [{ kind: 'salting barrel', count: 2 }]);
  assert.match(r.out, /^You put 2 salt into the salting barrel\. In it: 2 salt\.\n/);
});

test('salt is bought from the merchant by the number, at the price told for each', async () => {
  const merchant = { id: 'merchant', kind: 'merchant', where: '(4, 5)', inReach: true, text: 'Gideon sells: salt, 1 coin each (50 left).', wares: [{ kind: 'salt', price: 1, left: 50, each: true }], actions: ['buy salt'] };
  const r = await played({ before: groundView({ things: [merchant] }), calls: { buy: { did: 'bought', kind: 'salt', coins: 30, text: 'You bought 10 salt from Gideon for 10 coins.' } } }, ['status'], ['buy', 'salt', '10']);
  assert.match(r.ran[0].out, /town buy salt +buy salt from the merchant, for 1 coin each; with a number, that many\n/);
  assert.deepEqual(r.sent('buy'), [{ what: 'salt', count: 10, price: 1 }]);
});

test('the new foods can be eaten and offered by their names of two words', async () => {
  const r = await played({ before: view(), calls: { trade: { did: 'x', with: 'Bo', text: 'Done.' } } }, ['trade', 'Bo', 'salted', 'fish', '2', 'for', '3', 'pickled', 'cabbage']);
  assert.deepEqual(r.sent('trade'), [{ what: 'offer', name: 'Bo', give: [{ what: 'salted fish', count: 2 }], want: [{ what: 'pickled cabbage', count: 3 }] }]);
});
