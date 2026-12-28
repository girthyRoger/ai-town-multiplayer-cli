// Hiring (town-g8u.22) and letting others work your fields (town-g8u.20): what is sent for what is typed, and what is printed of it.
// The server's side is convex/api/offers.ts and permissions.ts in ai-town-multiplayer.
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
  return { ...r, sent: s.seen.filter((c) => ['hire', 'job', 'allow', 'disallow'].includes(c.fn)).map(({ fn, args: { token, contract, ...args } }) => ({ fn, args })) };
}
const above = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\nYou: ')[0].split('\n'); };
/** As a shell splits it. */
const typed = (line) => line.match(/"[^"]*"|\S+/g).map((w) => w.replace(/^"|"$/g, ''));
const coins = (count) => ({ what: 'coins', count });

test('town hire takes who, the work, the day and the pay, as they are said', async () => {
  const day = { by: 20 }, pay = { after: coins(10) };
  const cases = [
    ['Moss to harvest 50 wheat by day 20 for 4 coins now and 6 after', { doing: 'harvest', crop: 'wheat', count: 50, ...day, now: coins(4), after: coins(6) }],
    ['Moss to reap 50 wheat by day 20 for 10 coins', { doing: 'harvest', crop: 'wheat', count: 50, ...day, ...pay }],
    ['Moss to sow 30 cells of potatoes in 7 days for 10 coins after', { doing: 'plant', crop: 'potatoes', count: 30, in: 7, ...pay }],
    ['Moss to water 30 cells today for 5 bread now and 10 coins after', { doing: 'water', count: 30, in: 0, now: { what: 'bread', count: 5 }, ...pay }],
    ['Moss to water 30 by day 20 for 10 coins now', { doing: 'water', count: 30, ...day, now: coins(10) }],
    ['Moss to "mend the fence by day 3 for me" by day 20 for 2 raw fish without access', { words: 'mend the fence by day 3 for me', ...day, after: { what: 'raw fish', count: 2 }, access: false }],
    ['Moss to dance today for nothing with access', { words: 'dance', in: 0, access: true }],
  ];
  for (const [line, args] of cases) assert.deepEqual((await played(SCENES.hire, ['hire', ...typed(line)])).sent, [{ fn: 'hire', args: { name: 'Moss', ...args } }], line);
  assert.deepEqual((await played(SCENES.hire, ['hire', ...typed('Old Tom to water 3 today for nothing')])).sent[0].args.name, 'Old Tom');
  assert.deepEqual((await played(SCENES['hire cancel'])).sent, [{ fn: 'hire', args: { cancel: true } }]);
});

test('what town hire can not tell is sent to nobody, and it says how that is typed', async () => {
  for (const [line, says] of [
    ['', /Hire whom/], ['Moss', /"to"/], ['Moss to', /what they are to do/], ['Moss to mend the fence by day 20 for 10 coins', /in your own words, in quotes/],
    ['Moss to harvest wheat by day 20 for 10 coins', /how much to harvest/], ['Moss to harvest 50 by day 20 for 10 coins', /which crop/], ['Moss to water 30 wheat today for 10 coins', /counted in cells/],
    ['Moss to harvest 50 wheat for 10 coins', /the day and the pay/], ['Moss to harvest 50 wheat by day 20', /the day and the pay/], ['Moss to harvest 50 wheat tomorrow for 10 coins', /./],
    ['Moss to harvest 50 wheat today for coins', /the pay/], ['Moss to harvest 50 wheat today for 2 coins and 3 bread', /Only one kind/],
  ]) {
    const r = await played(SCENES.hire, ['hire', ...(line ? typed(line) : [])]);
    assert.deepEqual([r.code, r.sent], [2, []], line);
    assert.match(r.err, says, line);
  }
});

test('an offer of a job is answered with town job, and a job is named by its number or not at all', async () => {
  for (const [line, args] of [
    ['take', { what: 'take' }], ['take Moss', { what: 'take', name: 'Moss' }], ['decline from Moss', { what: 'decline', name: 'Moss' }], ['', { what: 'show' }], ['7', { what: 'show', job: 7 }],
    ['started', { what: 'started' }], ['done 7', { what: 'done', job: 7 }], ['7 done', { what: 'done', job: 7 }], ['accept 7', { what: 'accept', job: 7 }], ['call off 7', { what: 'callOff', job: 7 }], ['call off', { what: 'callOff' }], ['keep', { what: 'keep' }],
  ]) assert.deepEqual((await played(SCENES.job, ['job', ...line.split(' ').filter(Boolean)])).sent, [{ fn: 'job', args }], line);
  const odd = await played(SCENES.job, ['job', 'finish', 'it']);
  assert.deepEqual([odd.code, odd.sent], [2, []]);
  // The commands that a refusal names are its hints.
  const which = await played({ before: view(), calls: { job: { refuse: 'More than one of your jobs fits. Say which: town job call off 1, town job call off 4.' } } }, ['job', 'call', 'off']);
  assert.match(which.err, /\nhint: town job call off 1\n {6}town job call off 4\n/);
  const whose = await played({ before: view(), calls: { job: { refuse: 'More than one job offer waits for your answer. Say whose: town job take Moss, town job take Rosa.' } } }, ['job', 'take']);
  assert.match(whose.err, /\nhint: town job take Moss\n {6}town job take Rosa\n/);
});

test('status has your jobs with what can be done about each, and Next those that wait for your answer', async () => {
  const { out } = await played(SCENES['status, jobs']);
  assert.match(out, /\nOffers:\n {2}Moss offers you a job \(harvest 50 wheat [^\n]*\(town job take, town job decline\)\n/);
  assert.match(out, /\nJobs:\n {2}Job 1: Moss works for you: "mend the fence" [^\n]* \(town job accept 1, town job call off 1\)\n {2}Job 2: /);
  assert.match(out, /\nAllowed:\n {2}Rosa may work your fields\.\n {2}You may work Moss's fields while job 3 is open\.\n/);
  const next = out.split('\nNext:\n')[1].split('\n').map((l) => l.trim().split(/\s{2,}/)[0]).filter((l) => /^town (job|hire)/.test(l));
  assert.deepEqual(next, ['town job take', 'town job decline', 'town job accept 1', 'town job call off 2', 'town job keep 2']);
  const offered = (await played(SCENES.hire)).out;
  assert.match(offered, /\n {2}town hire cancel +take back the job you offer Moss\n/);
  assert.match((await played({ ...SCENES['status, jobs'], before: SCENES.hire.before })).out, /\n {2}town hire Moss to <work> <day> for <pay> +offer Moss a job\n/);
});

test('town allow and town disallow name who and what', async () => {
  for (const command of ['allow', 'disallow']) {
    const r = await played(SCENES[command], [command, 'Old', 'Tom', 'field']);
    assert.deepEqual(r.sent, [{ fn: command, args: { name: 'Old Tom', what: 'fields' } }]);
    assert.deepEqual(above(r), [SCENES[command].calls[command].text]);
    for (const words of [[], ['Moss'], ['Moss', 'house']]) assert.deepEqual([(await played(SCENES[command], [command, ...words])).code], [2]);
  }
});
