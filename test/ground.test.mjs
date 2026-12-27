// How a character is told of the ground (epic town-zy8, contract 0.4.18): every person, thing and place by its cells, a
// shape row by row; places described the first time they are seen; and, from a server from before, the view as it was.
//
// Both fixtures are one busy spot of the old town (convex/aiTown/busySpot.forTests.ts in ai-town-multiplayer).
// busy-spot-look.json is what a server sent a CLI on contract 0.4.17 there, and busy-spot-status-0.19.1.txt what CLI
// 0.19.1 printed of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run } from '../tools/standin.mjs';

process.env.TZ = 'UTC'; // "here since 11:50" is told by this machine's clock
const here = path.dirname(fileURLToPath(import.meta.url));
const town = path.join(here, '..', 'town.mjs');
const fixture = (name) => fs.readFileSync(path.join(here, 'fixtures', name), 'utf8').replace(/\r\n/g, '\n');
const before = JSON.parse(fixture('busy-spot-look.json'));
const printedBefore = fixture('busy-spot-status-0.19.1.txt');
/** The part `In view:` of a screen, up to `Next:`. */
const inViewOf = (text) => text.slice(text.indexOf('In view:'), text.indexOf('Next:'));
/** How long that part was at the busy spot, as CLI 0.19.1 printed it: the view by cells is to be no longer (town-zy8.7). */
const LENGTH_BEFORE = 2875;

/** What each command prints, one after another, in one folder of a town where `look` answers `reply`. */
async function printed(reply, ...commands) {
  const s = await standin({ before: reply });
  const outs = [];
  for (const argv of commands) {
    const r = await run(town, s.home, argv);
    assert.equal(r.code, 0, r.err);
    outs.push(r.out);
  }
  s.close();
  return outs;
}

test('a server from before the ground was told by cells: status is, to the letter, what CLI 0.19.1 printed', async () => {
  const [first, again] = await printed(before, ['status'], ['status']);
  assert.equal(first, printedBefore);
  assert.equal(again, printedBefore);
  assert.equal(inViewOf(first).length, LENGTH_BEFORE);
});
