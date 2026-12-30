// The first lines are enough (town-9jo.2): smaller models often keep no more of an answer than its first three lines. These say what
// happened, with what cannot wait, how you are, and what you can do. Everything else comes after, and nothing is left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { UNWATCHED } from '../help.mjs';
import { SCENES, run, standin, view } from '../tools/standin.mjs';

const town = fileURLToPath(new URL('../town.mjs', import.meta.url));
async function lines(scene, argv) {
  const s = await standin(scene);
  try { return (await run(town, s.home, argv, { raw: true })).out.replace(`${UNWATCHED}\n`, '').trimEnd().split('\n'); } finally { s.close(); }
}

test('what an action did, how you are, and what you can do, in three lines', async () => {
  for (const name of ['chop', 'eat', 'move to a name', 'accept', 'sell']) {
    const [did, you, can] = await lines(SCENES[name], SCENES[name].argv);
    assert.doesNotMatch(did, /^(You:|Next:|Can do:)/, `${name}: ${did}`);
    assert.match(you, /^You: Ada, at /, name);
    assert.match(can, /^Can do: [^|\n]+/, name);
  }
});

test('what is asked for to be read comes first, whole', async () => {
  const out = await lines(SCENES['look at a thing'] ?? { before: view(), calls: { log: { worldId: 'w1', inWorld: true, events: [{ seq: 4, at: 1797728700000, kind: 'watered' }] } } }, SCENES['look at a thing']?.argv ?? ['log']);
  assert.ok(out.findIndex((l) => l.startsWith('You: ')) > 1, out.join('\n'));
});

test('what cannot wait ends the first line; hungry alone does not', async () => {
  const me = (needs) => { const v = view(); return view({ me: { ...v.me, needs: { ...v.me.needs, ...needs } } }); };
  const did = async (needs) => (await lines({ ...SCENES.chop, before: me(needs), after: me(needs) }, ['chop']))[0];
  assert.match(await did({ hunger: 'starving' }), / You are starving\.$/);
  assert.match(await did({ hunger: 'starving', health: 'weak' }), / You are starving and weak\.$/);
  assert.doesNotMatch(await did({ hunger: 'hungry' }), /You are hungry/);
});

test('status begins with how you are and what you can do; the whole of Next is still at its end', async () => {
  const all = await lines({ before: view() }, ['status']);
  assert.match(all[0], /^You: Ada, at /);
  assert.match(all[1], /^Can do: /);
  const next = all.slice(all.indexOf('Next:') + 1).map((l) => l.trim().split(/ {2,}/)[0]);
  assert.ok(next.length >= 5);
  assert.equal(all[1], `Can do: ${next.slice(0, 5).join(' | ')}`);
});
