// The draughts table in the CLI (town-7lw.1 in the server repository): what status shows of it,
// sitting down and getting up. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const HOUSE = { id: 'east-house', name: 'the east house' };
const table = (over = {}) => ({ id: 'draughts-table:east-house:1', kind: 'draughts table', state: 'free', text: 'a table for two; nobody is playing', freeChairs: 2, distance: 1, direction: 'south', actions: ['sit'], ...over });
const room = (over = {}) => view({ players: [], places: [], things: [table()], ...over, me: { inside: HOUSE, ...over.me } });
const seated = (over = {}) => room({
  things: [table({ state: 'one chair free', sitters: ['you'], text: 'you are seated; one chair is free', freeChairs: 1, actions: [] })],
  me: { seated: true, doing: { kind: 'sitting', text: 'sitting at the draughts table' } }, ...over,
});
const once = async (scene, argv) => {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return r;
};

test('status shows who sits at the table, and offers a chair or the walk to it', async () => {
  const near = await once({ before: room() }, ['status']);
  assert.match(near.out, /\n  draughts +1 cell south +a table for two; nobody is playing\n/);
  assert.match(near.out, /\n  town sit +sit down at the draughts table\n/);
  const far = await once({ before: room({ things: [table({ distance: 4, state: 'one chair free', text: 'Rowan is seated; one chair is free' })] }) }, ['status']);
  assert.match(far.out, /\n  draughts +4 cells south +Rowan is seated; one chair is free\n/);
  assert.match(far.out, /\n  town move draughts +walk to the draughts table, 4 cells south\n/);
  const full = await once({ before: room({ things: [table({ state: 'taken', text: 'Rowan and Sorrel are seated', actions: [] })] }) }, ['status']);
  assert.match(full.out, /Rowan and Sorrel are seated/);
  assert.doesNotMatch(full.out, /town sit/);
});

test('town sit says who is across the table; town stop gets up', async () => {
  const alone = await once({ before: room(), after: seated(), calls: { sit: { already: false, with: [] } } }, ['sit']);
  assert.equal(alone.code, 0, alone.err);
  assert.match(alone.out, /^You sit down at the draughts table\. The other chair is free\.\nYou: Ada, .*sitting at the draughts table/);
  assert.match(alone.out, /\n  town stop +get up from the table\n/);
  const across = await once({ before: room(), after: seated(), calls: { sit: { already: false, with: ['Rowan'] } } }, ['sit']);
  assert.match(across.out, /^You sit down at the draughts table\. Rowan sits across from you\.\n/);
  // Nobody walks to an invite across the table.
  const asked = await once({ before: seated(), after: seated({ invites: [], conversation: null, myInvite: { id: 'c:1', with: { name: 'Rowan', playerId: 'p:2' } } }), calls: { invite: { name: 'Rowan', playerId: 'p:2' } } }, ['invite', 'Rowan']);
  assert.match(asked.out + asked.err, /Invited Rowan\. Rowan has a minute to answer\.\n/);
  const up = await once({ before: seated(), after: room(), calls: { stop: null } }, ['stop']);
  assert.match(up.out, /^You get up from the table\.\n/);
  // Someone was quicker.
  const missed = await once({ before: room(), calls: { sit: { already: false, with: [] } } }, ['sit']);
  assert.equal(missed.code, 1);
  assert.match(missed.err, /^error: You did not get a chair at the table\./);
});
