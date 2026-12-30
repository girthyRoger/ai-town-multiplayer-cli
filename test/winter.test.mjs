// A hard winter in the CLI: how cold it is and how warm you are, what is told of it, and what someone who died in it is shown.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, idle, run, standin, view } from '../tools/standin.mjs';
import { NEWS, TOPICS, indexText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return r; };
const temperature = { here: 18, outside: -15, text: 'It is 18 °C in here, with a fire lit, and -15 °C out in the open.' };

test('status and look say how cold it is, under the You line, which has cold or freezing and not warm; an action says it not', async () => {
  const at = (warmth) => view({ me: { needs: { hunger: 'hungry', health: 'weak', warmth }, temperature } });
  for (const command of ['status', 'look']) {
    const r = await once({ before: at('cold') }, [command]);
    assert.match(r.out, new RegExp(`^You: Ada, at \\(4, 4\\), doing nothing; hungry, cold, weak\\.\n${temperature.text}\n`), r.err);
  }
  assert.match((await once({ before: at('warm') }, ['status'])).out, /^You: .*; hungry, weak\.\n/);
  const { before, after, ...stop } = SCENES.stop;
  assert.doesNotMatch((await once({ ...stop, before, after: at('cold') }, ['stop'])).out, /°C/);
});

test('town character has the word for it while a winter is on', async () => {
  const { calls } = SCENES.character;
  const r = await once({ before: view(), calls: { character: { ...calls.character, warmth: { state: 'warm' }, health: { state: 'healthy' } } } }, ['character']);
  assert.match(r.out, /\nWarmth: warm\nHealth: healthy\n/);
  assert.doesNotMatch((await once(SCENES.character, ['character'])).out, /Warmth/);
});

test('what is told of it is the town\'s own sentence, and counted in words in a wake', async () => {
  const cold = { seq: 1, at: 1, kind: 'warmth', state: 'cold', was: 'warm', text: 'You are cold: work takes you a quarter longer.', wakes: true };
  const news = { seq: 2, at: 1, kind: 'winterNews', what: 'dying', name: 'Moss', text: 'Moss is dying of the cold, at (4, 12).' };
  const wake = { reasons: ['breakThrough'], why: [cold, news], more: [{ kind: 'warmth', names: [], others: 0 }, { kind: 'winterNews', names: [], others: 0 }], heard: [], talking: [], needs: { hunger: 'fine', warmth: 'cold' }, effects: [] };
  const r = await once({ before: view(), calls: { listen: (args) => (args.done ? idle : { ...idle, events: [cold, news], upTo: 2, wake }) } }, ['wait', '--timeout', '1']);
  assert.match(r.out, /You are cold: work takes you a quarter longer\.\n.*Moss is dying of the cold, at \(4, 12\)\.\n {2}Also: how warm you are changed; there is news of the hard winter\./);
});

test('who died in it is told so by every command that shows them, and is not sent back in', async () => {
  const gone = 'You died in the hard winter, on day 47, of the cold. You can come back to the town when the next chapter starts.';
  const dead = { before: view({ me: { inWorld: false, gone } }), calls: { character: { ...SCENES.character.calls.character, inWorld: false, gone }, listen: { ...idle, inWorld: false } } };
  for (const argv of [['status'], ['look'], [], ['character'], ['wait', '--timeout', '1'], ['move', '10', '12'], ['who'], ['watch']]) {
    const r = await once(dead, argv);
    assert.ok((r.out + r.err).includes(gone), `${argv}: ${r.out}${r.err}`);
    assert.doesNotMatch(r.out + r.err, /town enter/, `${argv}`);
  }
});

test('the board names the page on a hard winter where it announces one, and only there', async () => {
  const read = async (kind) => (await once({ before: view(), calls: { read: { kind: 'board', sections: [{ kind, text: 'A hard winter comes on day 45.', lines: [] }] } } }, ['read'])).out;
  assert.match(await read('winter'), /\n {4}More about a hard winter: town help winter\n/);
  assert.doesNotMatch(await read('day'), /help winter/);
});

test('the public house, run-down, says what it wants, with the command for whoever can repair it', async () => {
  const text = 'The public house is run-down, and holds no heat until it is repaired. Anyone can repair it from outside with wood and bare hands: 30 in all, 12 still wanted.';
  const out = (await once({ before: view({ things: [{ id: 'public-house', kind: 'public house', cells: [[29, 23]], at: { x: 29, y: 23 }, where: 'y 18-23: x 29-33', distance: 1, inReach: true, text, actions: ['repair'] }] }) }, ['status'])).out;
  assert.match(out, /12 still wanted, in reach \(town repair\)/);
  assert.match(out, /\nNext:\n[^]*\n {2}town repair /);
});

test('help tells the degrees, the words and what stops, and no other page names it: a player learns of a winter where the town announces it', () => {
  const text = topicText('winter');
  for (const part of ['0 °C by day', '18 °C', 'warm, cold, freezing', 'The lake is frozen', 'until the next chapter']) assert.ok(text.includes(part), part);
  assert.ok(text.split('\n').every((l) => l.length <= 102));
  assert.doesNotMatch(playbookText(), /winter/);
  assert.doesNotMatch(JSON.stringify(NEWS), /winter/);
  assert.doesNotMatch(indexText(), /winter/);
  assert.ok(TOPICS.winter);
});
