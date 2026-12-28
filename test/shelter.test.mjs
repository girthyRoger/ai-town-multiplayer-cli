// Rough shelter (contract 0.4.20, town-4rn.19): how a straw bed and a lean-to are told, slept in, built and let; and that a town from
// before them is played as ever. The rules and the sentences are the server's (convex/aiTown/shelter.ts in ai-town-multiplayer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { groundView, run, standin } from '../tools/standin.mjs';
import { commandText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
async function played(scene, argv) {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return { ...r, seen: s.seen };
}
const flat = (text) => text.replace(/\s+/g, ' ');
const at = { where: '6: 3-4', cells: [[3, 6], [4, 6]], inReach: true };
const straw = (more) => ({ id: 'straw-bed:3,6', kind: 'straw bed', name: 'your straw bed', state: 'free', text: 'Your straw bed.', actions: ['sleep', 'build lean-to'], ...at, ...more });
const leanTo = (more) => ({ id: 'lean-to:3,6', kind: 'lean-to', name: "Moss's lean-to", state: 'free', text: "Moss's lean-to. It is to let, for 4 coins a night.", rent: { price: 4, paid: false, text: '4 coins a night, not paid' }, actions: ['rent'], ...at, ...more });
const tired = (more) => ({ needs: { hunger: 'fine', social: 'fine', energy: 'tired' }, ...more });

test('status tells of both, and the next steps are to sleep there, build over the one, lay straw in the other, and rent', async () => {
  const mine = (await played({ before: groundView({ me: tired(), things: [straw()] }) }, ['status'])).out;
  assert.match(mine, /your straw bed .*free/);
  assert.match(mine, /town sleep +sleep on the straw bed next to you/);
  assert.match(mine, /town build lean-to +put a lean-to over this straw bed, of 20 wood/);
  const bare = (await played({ before: groundView({ me: tired(), things: [leanTo({ name: 'your lean-to', state: 'no straw', text: 'Your lean-to. Nobody else may sleep in it. There is no straw in it: whoever sleeps there sleeps on the ground.', rent: undefined, actions: ['build straw bed', 'price'] })] }) }, ['status'])).out;
  assert.match(bare, /There is no straw in it/i);
  assert.match(bare, /town build straw bed +lay new straw in this lean-to, of 5 wheat/);
  assert.match(bare, /town sleep +sleep on the ground/);
  const let_ = (await played({ before: groundView({ me: tired(), things: [leanTo()] }) }, ['status'])).out;
  assert.match(let_, /town rent lean-to +pay 4 coins for a night in the lean-to/);
});

test('tired, with enough wheat and nothing to sleep on, a straw bed is offered before the ground', async () => {
  const me = tired({ carrying: { kind: 'wheat', count: 5, told: '5 wheat' } });
  assert.match((await played({ before: groundView({ me }) }, ['status'])).out, /town build straw bed +make a straw bed of 5 of the wheat you carry/);
  assert.doesNotMatch((await played({ before: groundView({ me }), served: ['0.4.19'] }, ['status'])).out, /straw bed/);
});

test('what is typed is sent, and where one sleeps is said', async () => {
  const built = await played({ before: groundView(), calls: { build: { did: 'held', text: 'The ground is marked.' } } }, ['build', 'a', 'straw', 'bed']);
  assert.deepEqual(built.seen.filter((c) => c.fn === 'build').map((c) => [c.args.kind, c.args.contract]), [['straw bed', '0.4.31']]);
  const asleep = groundView({ me: { asleep: true, sleepingOn: 'lean-to' }, things: [leanTo({ state: 'taken', sleeper: 'you' })] });
  assert.match((await played({ before: groundView(), after: asleep, calls: { sleep: { on: 'lean-to', where: 'in a lean-to', already: false } } }, ['sleep'])).out, /^You go to sleep in a lean-to\./);
});

test('a town from before is played on the contract that is needed, and says that it has none of this', async () => {
  const scene = { before: groundView(), served: ['0.4.19', '0.3.0'], calls: { build: { refuse: '"straw bed" is nothing you can build. You can build a campfire.' }, sleep: { on: 'ground', where: 'on the ground', already: false } } };
  const r = await played(scene, ['build', 'straw', 'bed']);
  assert.equal(r.code, 1);
  assert.match(r.err, /^error: This town's server has no straw beds or lean-tos yet: the host needs to update it\.\nhint: town sleep/);
  // Asked once for more, and from then on for what is served.
  assert.deepEqual([...new Set(r.seen.map((c) => c.args.contract))], ['0.4.31', '0.4.19']);
  assert.equal(r.seen.filter((c) => c.args.contract === '0.4.31').length, 1);
  // One that serves what came between is asked for that.
  const between = await played({ ...scene, served: ['0.4.20'], calls: { build: { did: 'held', text: 'The ground is marked.' } } }, ['build', 'straw', 'bed']);
  assert.deepEqual([between.code, [...new Set(between.seen.map((c) => c.args.contract))]], [0, ['0.4.31', '0.4.20']]);
});

test('help tells for nothing what each takes, and what a night there does', () => {
  const topic = flat(topicText('shelter'));
  for (const said of ['A straw bed takes 5 wheat', 'A lean-to takes 20 wood', '80% rested', '90% rested', 'about 5 nights', 'It sleeps one']) assert.ok(topic.includes(said), said);
  assert.match(flat(commandText('build')), /A straw bed \(5 wheat\) and a lean-to \(20 wood\)/);
  assert.match(flat(commandText('sleep')), /80% on a straw bed, and to 60% on the ground/);
});
