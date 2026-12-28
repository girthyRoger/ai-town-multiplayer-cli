// Eating while talking (town-eno.25): a meal goes on through a talk and can be begun in one. The server words what goes on; the CLI offers
// the food that is at hand, and says what a meal and a talk do to each other. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { idle, run, standin, talking, view } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return r; };
const commands = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const BREAD = { kind: 'bread', count: 2, actions: ['eat bread'] };
const STEW = { id: 'stack:4,5', kind: 'fish stew', count: 1, where: '(4, 5)', inReach: true, actions: ['grab', 'eat fish stew'] };
const BUSH = { id: 'bush:1', kind: 'berry bush', where: '4: 2-3', inReach: true, state: 'has berries', actions: ['eat berries'] };
const talk = (me = {}, over = {}) => { const t = talking(); return view({ ...t, ...over, me: { ...t.me, ...me } }); };
const seat = { seated: true, draughts: { with: { playerId: 'p:2', name: 'Moss' }, colour: 'red', yourTurn: true, board: `${'r'.repeat(12)}........${'b'.repeat(12)}`, moves: 0, pieces: { you: 12, them: 12 }, quiet: 0, legal: [{ move: '9-13', captures: 0 }] } };

test('town status in a talk offers the food in your arms and in reach, and nothing else to do with it; so too over a game', async () => {
  const status = async (scene) => commands(await once({ before: scene }, ['status']));
  const food = await status(talk({ carrying: BREAD, needs: { hunger: 'hungry' } }, { things: [STEW, BUSH] }));
  assert.deepEqual(food.filter((c) => /eat|grab|drop/.test(c)), ['town eat bread', 'town eat fish stew', 'town eat berries']);
  assert.ok((await status(talk({ ...seat, carrying: BREAD }))).includes('town eat bread'));
  assert.ok(!(await status(talk({ carrying: { ...BREAD, actions: [] } }))).some((c) => /eat/.test(c)));
});

test('eating as you talk: the talk is as it was, town stop ends the meal, and no other meal is offered', async () => {
  const r = await once({ before: talk({ carrying: BREAD, eating: { kind: 'bread' }, doing: { kind: 'talking', text: 'eating bread, talking with Moss' } }) }, ['status']);
  assert.match(r.out, /^You: .*eating bread, talking with Moss/m);
  assert.deepEqual(commands(r).filter((c) => /eat|stop|leave$/.test(c)), ['town stop', 'town leave']);
});

test('town invite from a meal says that you go on with it', async () => {
  const before = view({ me: { eating: { kind: 'bread' }, doing: { kind: 'eating', text: 'eating bread' } } });
  const after = view({ me: { eating: { kind: 'bread' }, doing: { kind: 'inviting', text: "eating bread, waiting for Moss's answer" } }, myInvite: { id: 'c:1', with: { playerId: 'p:2', name: 'Moss' }, at: 1 } });
  const r = await once({ before, after, calls: { invite: { name: 'Moss', playerId: 'p:2' }, listen: idle } }, ['invite', 'Moss']);
  assert.equal(r.out.split('\n')[0], 'Invited Moss. Moss has a minute to answer, and you go on eating bread meanwhile.');
});
