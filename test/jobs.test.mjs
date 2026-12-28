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
  return { ...r, sent: s.seen.filter((c) => ['hire', 'job', 'change', 'answerChange', 'allow', 'disallow'].includes(c.fn)).map(({ fn, args: { token, contract, ...args } }) => ({ fn, args })) };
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

test('a job for anyone is put up on the board, taken from it and taken off it by its number (town-g8u.23)', async () => {
  const up = await played(SCENES['hire, anyone']);
  assert.deepEqual(up.sent, [{ fn: 'hire', args: { name: 'anyone', doing: 'harvest', crop: 'wheat', count: 50, by: 20, now: coins(4), after: coins(6) } }]);
  assert.deepEqual(above(up), [SCENES['hire, anyone'].calls.hire.text]);
  assert.match((await played({ before: SCENES['hire, anyone'].after }, ['status'])).out, /\nJobs:\n {2}Job 7: On the board for anyone: harvest 50 wheat [^\n]* \(town hire cancel 7\)\n/);
  assert.deepEqual((await played(SCENES['hire cancel, a job on the board'])).sent, [{ fn: 'hire', args: { cancel: true, job: 7 } }]);
  assert.deepEqual((await played(SCENES['job, take, on the board'])).sent, [{ fn: 'job', args: { what: 'take', job: 7 } }]);
  assert.equal((await played(SCENES['hire cancel'], ['hire', 'cancel', 'Moss'])).code, 2);
  const which = await played({ before: view(), calls: { hire: { refuse: 'You have more than one job on the board. Say which: town hire cancel 1, town hire cancel 2.' } } }, ['hire', 'cancel']);
  assert.match(which.err, /\nhint: town hire cancel 1\n {6}town hire cancel 2\n/);
  const own = await played({ before: view(), calls: { job: { refuse: 'Job 7 is your own. town hire cancel 7 takes it down.' } } }, ['job', 'take', '7']);
  assert.match(own.err, /\nhint: town hire cancel 7\b/);
  const far = await played({ before: view(), calls: { job: { refuse: "There's no board within reach. Jobs for anyone are put up and taken there: town move board walks to it once it is in view." } } }, ['job', 'take', '7']);
  assert.match(far.err, /\nhint: town move board\b/);
});

test('next to the board Next says when jobs are there to take', async () => {
  const at = (jobsToTake) => played({ before: view({ things: [{ id: 'board:1', kind: 'board', where: '(4, 5)', distance: 1, inReach: true, actions: ['read'] }], me: { jobsToTake } }) }, ['status']);
  assert.match((await at(2)).out, /\n {2}town read +read the board: 2 jobs are there for anyone to take\n/);
  assert.match((await at(undefined)).out, /\n {2}town read +read the board\n/);
});

test('a town from before jobs on the board is sent nothing that it would take for something else', async () => {
  for (const argv of [['hire', ...typed('anyone to water 3 today for nothing')], ['hire', 'cancel', '7'], ['job', 'take', '7']]) {
    const r = await played({ before: view(), served: ['0.4.21'], calls: { hire: {}, job: {} } }, argv);
    assert.equal(r.code, 1, argv.join(' '));
    assert.match(r.err, /has no jobs on the board yet/);
  }
  const face = await played({ ...SCENES['job, take'], served: ['0.4.21'] });
  assert.equal(face.code, 0, face.err);
});

test('town change says only what is to change, of a job or a debt by its number (town-g8u.24)', async () => {
  const cases = [
    ['3 to 30 wheat by day 25 for 8 coins', { number: 3, to: { count: 30, what: 'wheat' }, by: 25, after: coins(8) }],
    ['job 3 to harvest 30 wheat', { number: 3, to: { count: 30, what: 'wheat' } }], ['3 to 30 cells of wheat', { number: 3, to: { count: 30, what: 'wheat' } }], ['3 to 30 cells today', { number: 3, to: { count: 30, what: 'cells' }, in: 0 }],
    ['debt 4 in 7 days', { number: 4, in: 7 }], ['4 to 3 flour', { number: 4, to: { count: 3, what: 'flour' } }], ['4 to 3', { number: 4, to: { count: 3 } }], ['4 to nothing', { number: 4, to: { count: 0 } }],
    ['3 to "mend the fence by day 3" by day 9 with access', { number: 3, words: 'mend the fence by day 3', by: 9, access: true }], ['3 to dance', { number: 3, words: 'dance' }],
    ['3 for nothing', { number: 3, after: coins(0) }], ['3 without access', { number: 3, access: false }], ['3 for 2 raw fish without access', { number: 3, after: { what: 'raw fish', count: 2 }, access: false }],
  ];
  for (const [line, args] of cases) assert.deepEqual((await played(SCENES.change, ['change', ...typed(line)])).sent, [{ fn: 'change', args }], line);
  assert.deepEqual(above(await played(SCENES.change)), [SCENES.change.calls.change.text]);
  for (const [line, says] of [['', /Give the number/], ['Moss by day 3', /Give the number/], ['3', /what is to change/], ['3 to mend the fence', /in quotes/], ['3 to potatoes 3 4', /how much/], ['3 tomorrow', /"tomorrow" is not something/], ['3 for 4 coins now', /no pay now/]]) {
    const r = await played(SCENES.change, ['change', ...(line ? typed(line) : [])]);
    assert.deepEqual([r.code, r.sent], [2, []], line);
    assert.match(r.err, says, line);
  }
});

test('what the other asks is answered with town agree or town keep, and both are in Next and beside what they are about', async () => {
  for (const [line, args] of [['agree 3', { answer: 'agree', number: 3 }], ['agree', { answer: 'agree' }], ['keep job 3', { answer: 'keep', number: 3 }], ['keep', { answer: 'keep' }]]) {
    assert.deepEqual((await played(SCENES[line.split(' ')[0]], line.split(' '))).sent, [{ fn: 'answerChange', args }], line);
  }
  assert.equal((await played(SCENES.agree, ['agree', 'Moss'])).code, 2);
  const { out } = await played(SCENES['status, changes']);
  assert.match(out, /\n {2}Job 3: [^\n]* Moss asks to change it to: [^\n]* To agree: town agree 3\. /);
  assert.match(out, /\n {2}Debt 4: [^\n]* You asked to change it to 5 flour by day 30, /);
  const next = out.split('\nNext:\n')[1].split('\n').map((l) => l.trim().split(/\s{2,}/)[0]).filter((l) => /^town (job|agree|keep)/.test(l));
  // What you asked yourself waits for the other.
  assert.deepEqual(next, ['town agree 3', 'town keep 3']);
  const passed = await played({ before: view(), calls: { answerChange: { refuse: "Day 2 has passed, so it can't be by then. Ask for another day: town change 1 by day <day>." } } }, ['agree']);
  assert.match(passed.err, /\nhint: town change 1 by day <day>\n/);
  const which = await played({ before: view(), calls: { answerChange: { refuse: 'More than one fits. Say which: town keep 1, town keep 4.' } } }, ['keep']);
  assert.match(which.err, /\nhint: town keep 1\n {6}town keep 4\n/);
  const old = await played({ before: view(), served: ['0.4.25'], calls: { change: {} } }, ['change', '1', 'today']);
  assert.match(old.err, /has no way to change what was agreed yet/);
});

test('town allow and town disallow name who and what', async () => {
  for (const command of ['allow', 'disallow']) {
    const r = await played(SCENES[command], [command, 'Old', 'Tom', 'field']);
    assert.deepEqual(r.sent, [{ fn: command, args: { name: 'Old Tom', what: 'fields' } }]);
    assert.deepEqual(above(r), [SCENES[command].calls[command].text]);
    assert.deepEqual((await played(SCENES[command], [command, 'Old', 'Tom', 'furniture'])).sent, [{ fn: command, args: { name: 'Old Tom', what: 'furniture' } }]);
    for (const words of [[], ['Moss'], ['Moss', 'house']]) assert.deepEqual([(await played(SCENES[command], [command, ...words])).code], [2]);
    const bare = await played(SCENES[command], [command, 'Moss']);
    assert.match(bare.err, new RegExp(`Say what to ${command}: fields or furniture\\.[\\s\\S]*town ${command} Moss furniture`));
  }
});
