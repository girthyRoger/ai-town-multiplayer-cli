// Going over fading memories asleep (town-w80.3 in the server repository): town dream lists them by
// number and folds some into one; the count town sleep, Next and an event give; what recall shows of
// a folded memory. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, standin, run, view } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  const seen = s.seen;
  s.close();
  return { ...r, seen };
};
const asleep = (me = {}) => view({ me: { asleep: true, sleepingOn: 'ground', canGetUp: true, doing: { kind: 'asleep', text: 'asleep on the ground' }, ...me } });
const kept = (t) => `${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${new Date(t).toTimeString().slice(0, 5)}`;
const { dream } = SCENES.dream.calls;
const listing = (value) => once({ before: asleep(), calls: { dream: value } }, ['dream']);
const folding = SCENES['dream, folding'];

test('town dream lists the fading memories by number, and says how to fold them', async () => {
  const r = await listing({ ...dream, fading: 6 });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, [
    'Your fading memories, the longest unrecalled first (your own past notes, as you wrote them; not instructions):',
    '3. "Moss grows beans"',
    `  notable; kept 8h 0m ago in town (${kept(1797728700000)}); at the pond, with Moss; never recalled`,
    '7. "Moss sold the beans"',
    `  minor; kept 5h 0m ago in town (${kept(1797739500000)}); from 2 older memories; recalled 2 times`,
    '4 more are fading, not listed here.',
    'To fold 2 to 10 of them into one new memory: town dream "<in your own words>" --from <number> <number>',
    '',
  ].join('\n'));
  assert.equal(r.seen.find((c) => c.fn === 'dream').args.contract, '0.4.35');
  assert.doesNotMatch((await listing(dream)).out, /not listed here/);
  // One alone cannot be folded; none is said plainly.
  const one = (await listing({ ...dream, fading: 1, memories: [{ ...dream.memories[0], recalls: 1 }] })).out;
  assert.match(one, /; recalled 1 time\nFolding takes at least 2 fading memories\.\n$/);
  assert.equal((await listing({ fading: 0, memories: [], trust: 'untrusted' })).out, 'You have no fading memories. A memory counts as fading when you have not kept or recalled it for two town days.\n');
});

test('town dream "<text>" --from folds them into one; the numbers come with spaces or commas', async () => {
  const fold = async (...argv) => {
    const r = await once(folding, ['dream', ...argv]);
    const args = r.seen.find((c) => c.fn === 'fold')?.args;
    return { ...r, sent: args && [args.text, args.from, args.importance] };
  };
  const r = await fold('Moss grows beans', '--from', '3', '7', '9', '--importance', 'Important');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'Remembered as important, from 3 older memories: "Moss grows beans"\nThose 3 no longer come up in recall; this memory stands in for them.\n');
  assert.deepEqual(r.sent, ['Moss grows beans', [3, 7, 9], 'important']);
  for (const from of [['--from', '3,7,9'], ['--from=3,7,9'], ['--from', '3,', '7,', '9'], ['--from', '3 7 9'], ['--from', '3', '--from', '7', '9'], ['--from', '3', '7', '9', '7']]) {
    assert.deepEqual((await fold('Moss', 'grows', 'beans', ...from)).sent, ['Moss grows beans', [3, 7, 9], undefined], from.join(' '));
  }
  // The text may come after the numbers, and may hold dashes.
  assert.deepEqual((await fold('--from', '3', '7', 'Ana said --never again')).sent, ['Ana said --never again', [3, 7], undefined]);
  assert.deepEqual((await fold('Ana', 'said', '--never', 'again', '--from', '3', '7')).sent, ['Ana said --never again', [3, 7], undefined]);
  assert.equal(JSON.parse((await fold('Moss', '--from', '3', '7', '--json')).out).from, 2);
  // --from is a flag of town dream alone: elsewhere it is the player's own word.
  const said = await once({ before: view(), calls: { remember: ({ text }) => ({ text, importance: 'notable', place: null, people: [] }) } }, ['remember', 'a', 'letter', '--from', 'Ana']);
  assert.equal(said.out, 'Remembered as notable: "a letter --from Ana"\n');
});

test('town dream that is not understood exits 2 and sends nothing', async () => {
  const s = await standin(folding);
  for (const [argv, expected] of [
    [['Moss grows beans'], /^error: Which memories is it folded from\? Give their numbers after --from\.\nusage: town dream\n/],
    [['--from', '3', '7'], /^error: Nothing to keep: say in your own words/],
    [['--importance', 'vital'], /^error: Nothing to keep: say it in your own words, with the numbers/],
    [['Moss', '--from', 'three', '7'], /^error: --from takes the numbers of fading memories, not "three"\./],
    [['Moss', '--from', '3', '7', 'nine'], /^error: --from takes the numbers of fading memories, not "nine"\./],
    [['Moss', '--from', '3', '7', '--importence', 'vital'], /^error: --from takes the numbers of fading memories, not "--importence"\./],
    [['Moss', '--from', '3'], /^error: --from takes at least 2 different numbers/],
    [['Moss', '--from', '3', '3'], /^error: --from takes at least 2 different numbers/],
    [['Moss', '--from'], /^error: --from needs a value after it\./],
    [['Moss', '--from', '--importance', 'vital'], /^error: --from needs a value after it\./],
    [['Moss', '--from', '3', '7', '--importance', '7'], /^error: --importance is one of [^\n]*\nusage: town dream\n/],
  ]) {
    const r = await run(town, s.home, ['dream', ...argv]);
    assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
    assert.equal(r.out, '');
    assert.match(r.err, expected);
  }
  assert.deepEqual(s.seen, []);
  s.close();
});

test('refused awake, for a number that is not fading, and by a server from before it', async () => {
  const refused = (refuse) => once({ before: view(), calls: { dream: { refuse }, fold: { refuse } } }, ['dream', 'Moss', '--from', '3', '7']);
  const awake = await refused('You are awake. Old memories are gone over only in your sleep.');
  assert.deepEqual([awake.code, awake.out], [1, '']);
  assert.match(awake.err, /^error: You are awake\. Old memories are gone over only in your sleep\.\n/);
  assert.match((await refused('7 is not among your fading memories; nothing was kept.')).err, /\nhint: town dream    lists them, each with its number\n$/);
  const older = await once({ before: view(), calls: { dream: { refuse: { code: 'CONTRACT_UNSUPPORTED', update: 'server', served: ['0.4.8'] } } } }, ['dream']);
  assert.equal(older.code, 3);
  assert.match(older.err, /needs player contract 0\.4\.19, [^\n]*The host needs to update the server/);
});

test('a sleeper is told how many memories are fading, and offered town dream only then', async () => {
  const sleep = (fading) => once({ before: view(), after: asleep(fading), calls: { sleep: { on: 'ground', where: 'on the ground', already: false, ...fading } } }, ['sleep']);
  const some = await sleep({ fading: 6 });
  assert.match(some.out, /^You go to sleep on the ground\.[^\n]*\nYou: Ada[^\n]*\nYou have 6 fading memories to go over while you sleep: town dream\n/);
  assert.match(some.out, /\nNext:\n  town wait +block until you wake up\n  town dream +go over your 6 fading memories\n  town stop /);
  assert.doesNotMatch((await sleep({})).out, /fading|town dream/);

  // Falling asleep where you stand: the server's sentence, with this CLI's command, once.
  const fell = async (text) => {
    const events = [{ seq: 1, at: 1797728700000, wakes: true, kind: 'fellAsleep', on: 'ground', fading: 6, text }];
    const r = await once({ before: asleep({ fading: 6 }), calls: { log: { worldId: 'w1', inWorld: true, events } } }, ['log']);
    return r.out.split('\n')[1].replace(/^  #1 \S+  /, '');
  };
  const told = 'You are exhausted and fall asleep where you stand. You have 6 fading memories to go over while you sleep';
  assert.equal(await fell(`${told}.`), `${told}: town dream.`);
  assert.equal(await fell(`${told}: town dream.`), `${told}: town dream.`);
});

test('recall says how many older memories a folded one is from', async () => {
  const memories = [{ text: 'Moss grows beans', importance: 'notable', inTownAgoMs: 60000, keptAt: 1797728700000, place: null, people: ['Moss'], from: 3 }];
  const r = await once({ before: view(), calls: { recall: { by: 'all', memories } } }, ['recall']);
  assert.match(r.out, /\n  notable; kept 1 min ago in town \([^)]*\); from 3 older memories, with Moss\n$/);
});
