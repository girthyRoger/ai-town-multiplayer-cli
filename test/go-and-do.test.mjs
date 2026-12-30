// Go there and do it (town-9jo.1): what is asked of a thing in view but out of reach is one command, which walks there first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { idle, run, standin, view } from '../tools/standin.mjs';

const town = fileURLToPath(new URL('../town.mjs', import.meta.url));
const TREE = { x: 9, y: 9 };
const FAR = { refuse: "There's no tree in reach. Nearest: a tree at (10, 9)." };
const at = 1797728700000;
const wake = (reasons, ...events) => ({ ...idle, events, upTo: events.at(-1).seq, wake: { reasons, why: events } });
const arrived = wake(['activityEnded'], { seq: 8, at, kind: 'arrived', position: TREE, destination: TREE });
/** A town where the first try is refused; `heard`: what each listen brings while you walk; `then`: the second try. */
async function chop(heard, then = { started: true }, more = {}) {
  let tries = 0, reads = 0;
  const calls = { moveTo: { destination: TREE, name: 'a tree', kind: 'thing', gap: 1 }, chop: () => (tries++ ? then : FAR), listen: ({ done }) => (done ? idle : heard[Math.min(reads++, heard.length - 1)]), ...more };
  const s = await standin({ before: view(), calls });
  try { return { ...(await run(town, s.home, ['chop'], { walks: true })), seen: s.seen.map((c) => c.fn).filter((fn) => ['chop', 'moveTo'].includes(fn)) }; } finally { s.close(); }
}

test('one command walks to the nearest one in view, and does it there', async () => {
  const r = await chop([arrived]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^You walked to a tree, \(9, 9\)\. You start cutting the tree down\./);
  assert.deepEqual(r.seen, ['chop', 'moveTo', 'chop']);
});

test('a mere sighting on the way is not told, and does not end it', async () => {
  const seen = wake(['salient'], { seq: 7, at, kind: 'seen', text: 'You see the mill at (3, 3).' });
  const r = await chop([seen, arrived]);
  assert.match(r.out, /^You walked to a tree/);
  assert.doesNotMatch(r.out, /the mill at/);
});

test('an invite, or what cannot be ignored, comes back at once, with what to run after it', async () => {
  for (const event of [wake(['salient'], { seq: 7, at, kind: 'invited', with: { playerId: 'p:2', name: 'Moss' } }), wake(['breakThrough'], { seq: 7, at, kind: 'hunger', level: 2, text: 'You are starving.' })]) {
    const r = await chop([event]);
    assert.match(r.out, /^Not done yet: [^\n]*When this is seen to: town chop\n/);
    assert.deepEqual(r.seen, ['chop', 'moveTo'], 'not done');
  }
});

test('gone on arrival: why, and what is nearest now; it does not walk again', async () => {
  const r = await chop([arrived], { refuse: "There's no tree in reach. Nearest: a tree at (30, 9)." });
  assert.equal(r.code, 1);
  assert.match(r.err, /^error: You walked to a tree, \(9, 9\)\. There's no tree in reach\. Nearest: a tree at \(30, 9\)\.\nhint: town move tree/);
  assert.deepEqual(r.seen, ['chop', 'moveTo', 'chop']);
});

test('with none in view, or no way there, the refusal stands as it was', async () => {
  const none = await chop([arrived], undefined, { chop: { refuse: "There's no tree in reach, and none in view." } });
  assert.match(none.err, /^error: There's no tree in reach, and none in view\./);
  const stuck = await chop([arrived], undefined, { moveTo: { refuse: 'You are asleep.' } });
  assert.match(stuck.err, /^error: There's no tree in reach\. Nearest: a tree at \(10, 9\)\./);
});
