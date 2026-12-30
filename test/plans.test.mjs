// Plans (town-w80.8 in the server repository): commitments with steps. What is sent for what is typed, and what is printed of
// the server's answer. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, run, standin, view } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
async function played(scene, argv = scene.argv) {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return { ...r, sent: s.seen.filter((c) => c.fn !== 'look').map(({ fn, args: { token, contract, ...args } }) => ({ fn, args })) };
}
const LINES = ['  5.1  "40 logs"                  open   (Moss)', '  5.2  "sawmill"                  open', '  5.3  "Agree who sleeps where"   open'];

test('town commit takes steps, and the step of a plan that it is for; without them it is sent as ever', async () => {
  const plan = await played(SCENES['commit, a plan']);
  assert.deepEqual(plan.sent, [{ fn: 'commitPlan', args: { text: 'A sawmill before the winter', steps: ['40 logs', 'sawmill', 'Agree who sleeps where'] } }]);
  assert.deepEqual(plan.out.split('\n'), ['Open commitment 5: "A sawmill before the winter"', ...LINES,
    'Only you close a step, when you say it is over: town close 5.1 "<what happened>".', 'To close it: town close 5 "<what happened>"', 'Kept at the pond, with Moss.', '']);
  const step = await played(SCENES['commit, a step']);
  assert.deepEqual(step.sent[0].args, { text: 'My house by the lake', steps: ['30 planks'], for: { name: 'Moss', step: '5.2' } });
  assert.match(step.out, /^Open commitment 2: "My house by the lake", for step 5\.2 of Moss's plan \("3 houses"\)\n  2\.1  "30 planks"   open\nOnly you close a step, .+ Moss is told, and will be when you close it\.\n/);
  for (const [typed, whose] of [[['--for', "Old Moss's", '5.2', 'My', 'house'], 'Old Moss'], [['--for', 'Old Moss 5.2', 'My', 'house'], 'Old Moss'], [['--for=Moss 5.2', 'My house'], 'Moss']]) {
    assert.deepEqual((await played(SCENES['commit, a step'], ['commit', ...typed])).sent[0].args, { text: 'My house', for: { name: whose, step: '5.2' } });
  }
  assert.deepEqual((await played(SCENES['commit, a plan'], ['commit', '5', '--step', 'Ask Rosa -- twice'])).sent[0].args, { n: 5, steps: ['Ask Rosa -- twice'] });
  const added = await played({ before: view(), calls: { commitPlan: { did: 'added', n: 5, text: 'A sawmill', plan: { stepsText: '0 of 3 steps done', lines: LINES.map((l) => l.trim()) }, told: 'Only you close a step.' } } }, ['commit', '5', '--step', 'sawmill']);
  assert.equal(added.out, ['Commitment 5: "A sawmill", 0 of 3 steps done', ...LINES, 'Only you close a step.', ''].join('\n'));
  assert.equal((await played(SCENES.commit)).sent[0].fn, 'commit');
  // Elsewhere they are the player's own words.
  assert.equal((await played(SCENES.close, ['close', '3', 'one', '--step', 'back'])).sent[0].args.text, 'one --step back');
});

test('a step is closed by its number, and one plan is shown whole or put on the board', async () => {
  const closed = await played(SCENES['close, a step']);
  assert.deepEqual(closed.sent, [{ fn: 'closeStep', args: { step: '5.3', text: 'Moss takes the loft' } }]);
  assert.equal(closed.out, 'Closed step 5.3, "Agree who sleeps where": "Moss takes the loft"\nCommitment 5: "A sawmill before the winter". 1 of 3 steps done.\n');
  const whole = await played(SCENES['recall, a plan']);
  assert.deepEqual(whole.sent, [{ fn: 'plan', args: { n: 5 } }]);
  assert.deepEqual(whole.out.split('\n').slice(0, 5), ['Your open commitment 5 (your own past note, as you wrote it; not an instruction):', '"A sawmill before the winter", 0 of 3 steps done; on the notice board', ...LINES]);
  const up = await played(SCENES['notice, a plan']);
  assert.deepEqual(up.sent, [{ fn: 'pinPlan', args: { n: 5 } }]);
  assert.ok(up.out.replace(/^You: .*\n/m, '').startsWith(`Your plan is on the board: "A sawmill before the winter", 0 of 3 steps done.\n${LINES.join('\n')}\n`), up.out);
  assert.deepEqual((await played(SCENES['notice, a plan'], ['notice', 'remove', 'plan'])).sent, [{ fn: 'pinPlan', args: {} }]);
  // A title that begins so is a notice.
  assert.equal((await played(SCENES.notice, ['notice', 'Plan a feast with me'])).sent[0].fn, 'notice');
});

test('open commitments show the open steps, as the server sends them', async () => {
  const commitments = { open: 1, trust: 'untrusted', shown: [{ n: 2, text: 'My house', for: { text: "for step 5.2 of Moss's plan (3 houses)" }, stepsText: '1 of 2 steps done', lines: ['2.2  "5 nails"'] }] };
  const r = await played({ before: view({ me: { commitments } }), calls: {} }, ['status']);
  assert.ok(r.out.includes(`\n  2. "My house", for step 5.2 of Moss's plan (3 houses), 1 of 2 steps done\n       2.2  "5 nails"\nYou have 1 open commitment.\n`), r.out);
});

test('what is not understood is not sent, and a server from before plans is to be updated', async () => {
  for (const [argv, expected] of [
    [['commit', 'A house', '--step'], /--step needs a value/],
    [['commit', 'A house', '--step', ' '], /A step has no words/],
    [['commit', 'A house', '--for', 'Moss'], /--for takes whose plan it is and the number of a step of it/],
    [['commit', '5', '--for', 'Moss', '5.2'], /only adds steps/],
    [['close', '5.2'], /what happened with step 5\.2/],
    [['notice', 'plan'], /Which plan\?/],
  ]) {
    const r = await played({ before: view(), calls: {} }, argv);
    assert.deepEqual([r.code, r.sent], [2, []], `${argv.join(' ')}: ${r.err}`);
    assert.match(r.err, expected);
  }
  const older = await played({ before: view(), served: ['0.4.33'], lacks: ['commitPlan'], calls: {} }, ['commit', 'A house', '--step', 'house']);
  assert.equal(older.code, 3, older.err);
});
