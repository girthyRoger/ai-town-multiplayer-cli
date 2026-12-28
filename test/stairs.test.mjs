// The stairs in a smithy, a bakery and a mill (contract 0.4.25, town-1cf.1): that they are offered, taken, and told as the way they lead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { groundView, run, standin } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
async function played(scene, argv) {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return { ...r, seen: s.seen };
}
const SMITHY = "Bram's smithy";
const stairs = (state, inReach = true) => ({ id: `stairs:${state}`, kind: 'stairs', state, leadsTo: state === 'up' ? `the upstairs of ${SMITHY}` : SMITHY, actions: ['stairs'], where: '6-7: 9', cells: [[9, 6], [9, 7]], inReach });
const below = (inReach) => groundView({ me: { inside: { id: 'smithy:1,1', name: SMITHY, floor: 'downstairs', building: SMITHY } }, things: [stairs('up', inReach)] });
const above = () => groundView({ me: { inside: { id: 'smithy:1,1:upstairs', name: `the upstairs of ${SMITHY}`, floor: 'upstairs', building: SMITHY } }, things: [stairs('down')] });

test('next to the stairs the next step is to take them, and from further off to walk there', async () => {
  const near = (await played({ before: below() }, ['status'])).out;
  assert.match(near, /inside Bram's smithy/);
  assert.match(near, /town stairs +go upstairs/);
  assert.match((await played({ before: below(false) }, ['status'])).out, /town move stairs/);
  const up = (await played({ before: above() }, ['status'])).out;
  assert.match(up, /^You: .* upstairs in Bram's smithy,/m);
  assert.match(up, /town stairs +go downstairs/);
});

test('town stairs goes up and down, says so, and says when it did not', async () => {
  const up = await played({ before: below(), after: above(), calls: { stairs: { way: 'up', place: SMITHY } } }, ['stairs']);
  assert.match(up.out, /^You go upstairs in Bram's smithy\.\n/);
  const down = await played({ before: above(), after: below(), calls: { stairs: { way: 'down', place: SMITHY } } }, ['stairs']);
  assert.match(down.out, /^You go downstairs in Bram's smithy\.\n/);
  const crowded = await played({ before: below(), calls: { stairs: { way: 'up', place: SMITHY } } }, ['stairs']);
  assert.match(crowded.err, /^error: You did not get up the stairs: the other floor is crowded\./);
});
