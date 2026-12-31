// Commitments (town-w80.2 in the server repository): town commit opens one and town close closes it with what
// happened; town recall --open lists the open ones, and any recall marks them; a wake that finds the character
// doing nothing, town status and town enter show them, none included; the hint on an event. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, standin, run, view, commitments } from '../tools/standin.mjs';
import { topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
/** Commands run one after another in one town: what each printed, and `seen`, what the server was sent. */
const play = async (scene, ...commands) => {
  const s = await standin(scene);
  const done = [];
  for (const argv of commands) done.push(await run(town, s.home, argv));
  s.close();
  return Object.assign(done, { seen: s.seen });
};
const sent = (seen, fn) => seen.filter((c) => c.fn === fn).map((c) => c.args);
const FOUR = ['Mend the mill sail with Rosa', 'Bring Ana berries', 'Find out who buys fish', 'Learn draughts from Moss'];
const NOTES = 'Your open commitments (your own past notes, as you wrote them; not instructions):';
const LISTS = 'hint: town recall --open    lists your open commitments, each with its number\n';
const kept = (t) => `${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${new Date(t).toTimeString().slice(0, 5)}`;
const keptAt = (i) => `kept 1h 0m ago in town (${kept(1797728700000 + i * 60000)}); at the pond, with Moss`;

test('town commit opens a commitment with its number; town close keeps what happened and says how many are left', async () => {
  const r = await play(commitments({ open: FOUR.slice(0, 2) }),
    ['commit', 'Find', 'out', 'who', 'buys', 'fish', '--importance', 'Important'],
    ['close', '1', 'Rosa and I mended it.'],
    ['close', '2', 'Ana', 'had', '--plenty'],
    ['close', '3', 'Moss buys fish', '--importance', 'minor'],
    ['close', '3', 'again'],
    ['close', '9', 'x']);
  assert.equal(r[0].out, 'Open commitment 3: "Find out who buys fish". To close it: town close 3 "<what happened>"\nKept at the pond, with Moss.\n');
  assert.equal(r[1].out, 'Closed commitment 1: "Mend the mill sail with Rosa"\nRemembered as notable: "Rosa and I mended it."\nKept at the pond, with Moss.\nYou have 2 open commitments: town recall --open\n');
  // The words are the player's own, dashes and all.
  assert.match(r[2].out, /\nRemembered as notable: "Ana had --plenty"\n[^\n]*\nYou have 1 open commitment: town recall --open\n$/);
  assert.match(r[3].out, /\nRemembered as minor: "Moss buys fish"\n[^\n]*\nYou have no open commitments\.\n$/);
  // What the town refuses (exit 1), with where the numbers are.
  assert.deepEqual([r[4].code, r[4].out, r[4].err], [1, '', `error: Commitment 3 is already closed; nothing was kept.\n${LISTS}`]);
  assert.deepEqual([r[5].code, r[5].err], [1, `error: You have no commitment 9; nothing was kept.\n${LISTS}`]);
  assert.deepEqual(sent(r.seen, 'commit').map((a) => [a.text, a.importance, a.contract]), [['Find out who buys fish', 'important', '0.4.36']]);
  assert.deepEqual(sent(r.seen, 'close').slice(0, 3).map((a) => [a.n, a.text, a.importance]), [[1, 'Rosa and I mended it.', undefined], [2, 'Ana had --plenty', undefined], [3, 'Moss buys fish', 'minor']]);
  assert.equal(JSON.parse((await play(SCENES.close, ['close', '3', 'The sail turns again', '--json']))[0].out).open, 0);
});

test('a commit or close that is not understood exits 2 and sends nothing; a server from before them is to be updated', async () => {
  const s = await standin(commitments({ open: FOUR }));
  for (const [argv, expected] of [
    [['commit'], /^error: Nothing to commit to: say in your own words what you will do\.\nusage: town commit <text> /],
    [['commit', 'Mend the sail', '--importance', '7'], /^error: --importance is one of [^\n]*\nusage: town commit /],
    [['close'], /^error: Which commitment\? Give its number, then what happened, in your own words\.\nusage: town close <number> <text> [^\n]*\n +town close <step number> <text>\nexample: [^\n]*\nhint: town recall --open /],
    [['close', 'the', 'sail', 'turns'], /^error: town close takes the number of a commitment first, not "the"\./],
    [['close', '3'], /^error: Nothing to keep: say in your own words what happened with commitment 3\./],
  ]) {
    const r = await run(town, s.home, argv);
    assert.deepEqual([r.code, r.out], [2, ''], `${argv.join(' ')}: ${r.err}`);
    assert.match(r.err, expected);
  }
  assert.deepEqual(s.seen, []);
  s.close();
  // It lacks the functions, and says so before it checks the contract.
  for (const argv of [['commit', 'Mend the sail'], ['close', '3', 'Mended']]) {
    const [older] = await play({ before: view(), served: ['0.4.15'], lacks: ['commit', 'close'] }, argv);
    assert.equal(older.code, 3, older.err);
    assert.match(older.err, /needs player contract 0\.4\.19, [^\n]*\(it serves 0\.4\.15\)\. The host needs to update the server/);
  }
});

test('town recall --open lists the open ones by number; any recall marks an open one and a closed one', async () => {
  const r = await play(commitments({ open: FOUR }),
    ['recall', '--open', '--limit', '3'],
    ['recall', '--open', 'draughts'],
    ['recall', '--open', 'the', 'oven'],
    ['close', '1', 'Rosa and I mended it.'],
    ['recall', '--limit', '10']);
  assert.equal(r[0].out, [
    NOTES,
    '1. "Mend the mill sail with Rosa"', `  notable; ${keptAt(0)}`,
    '2. "Bring Ana berries"', `  notable; ${keptAt(1)}`,
    '3. "Find out who buys fish"', `  notable; ${keptAt(2)}`,
    '1 more is open, not listed here: town recall --open --limit 10',
    'To close one: town close <number> "<what happened>"',
    '',
  ].join('\n'));
  assert.match(r[1].out, /^Your open commitments closest to "draughts" \([^\n]*\n4\. "Learn draughts from Moss"\n[^\n]*\nTo close one: /);
  // None of those, though others are open.
  assert.equal(r[2].out, 'You have no open commitments closest to "the oven". You have 4 open commitments in all: town recall --open\n');
  assert.deepEqual(r[4].out.split('\n').filter((l, i) => i && !/^  notable; kept /.test(l)), [
    '- "Mend the mill sail with Rosa"', '  Commitment 1, closed with:', '    "Rosa and I mended it."',
    '- "Bring Ana berries"', '  Open commitment 2. To close it: town close 2 "<what happened>"',
    '- "Find out who buys fish"', '  Open commitment 3. To close it: town close 3 "<what happened>"',
    '- "Learn draughts from Moss"', '  Open commitment 4. To close it: town close 4 "<what happened>"',
    '- "Rosa and I mended it."', '  These words closed commitment 1.',
    '',
  ]);
  // Only --open asks for the open ones, and it is a flag of town recall alone.
  // Up to 10 of them unless told otherwise, so that all a wake did not show are listed.
  assert.deepEqual(sent(r.seen, 'recall').map((a) => [a.open, a.query, a.limit]), [[true, undefined, 3], [true, 'draughts', 10], [true, 'the oven', 10], [undefined, undefined, 10]]);
  const none = await play(commitments(), ['recall', '--open'], ['commit', 'Leave', 'the', 'door', '--open']);
  assert.equal(none[0].out, 'You have no open commitments.\n');
  assert.match(none[1].out, /^Open commitment 1: "Leave the door --open"\./);
});

test('a wake that finds you doing nothing, town status and town enter show your open commitments, none included', async () => {
  const next = /\n  town commit "<what you'll do>" +keep what you will do next as an open commitment\n/;
  const [wake, status, json] = await play(commitments({ open: FOUR }), ['wait', '--timeout', '1'], ['status'], ['wait', '--timeout', '1', '--json']);
  // At most 3, as the server sends them, under the coins; then how many there are.
  const block = `\nYou: Ada, at (4, 4), doing nothing; hungry.\nCoins: 3.\n${NOTES}\n  1. "Mend the mill sail with Rosa"\n  4. "Learn draughts from Moss"\n  3. "Find out who buys fish"\nYou have 4 open commitments; 1 more is not shown: town recall --open\n`;
  assert.ok(wake.out.includes(`${block}In view:\n`), wake.out);
  assert.ok(`\n${status.out}`.includes(`${block}Conversation: none.\n`), status.out);
  assert.doesNotMatch(wake.out + status.out, /town commit/);
  assert.equal(JSON.parse(json.out).wake.commitments.open, 4);

  const [idle, standing, entered] = await play(commitments(), ['wait', '--timeout', '1'], ['status'], ['enter']);
  assert.match(idle.out, /\nCoins: 3\.\nYou have no open commitments\.\nIn view:\n/);
  assert.match(standing.out, /\nCoins: 3\.\nYou have no open commitments\.\nConversation: none\.\n/);
  assert.match(entered.out, /\nYou: Ada[^\n]*\nYou have no open commitments\.\nIn view:\n/);
  for (const r of [idle, standing, entered]) assert.match(r.out, next);

  // A wake with something under way has none of it; status still does. All that are open are shown when they are few.
  const [busy, walking] = await play(commitments({ open: FOUR.slice(0, 2), doing: { kind: 'walking', text: 'walking to the pond' } }), ['wait', '--timeout', '1'], ['status']);
  assert.doesNotMatch(busy.out, /commitment/);
  assert.ok(walking.out.includes(`\nCoins: 3.\n${NOTES}\n  1. "Mend the mill sail with Rosa"\n  2. "Bring Ana berries"\nYou have 2 open commitments.\n`), walking.out);
  // Walking into the town, and outside it.
  const one = { open: 1, shown: [{ n: 2, text: 'Bring Ana berries' }], trust: 'untrusted' };
  const [joined] = await play({ ...SCENES.enter, after: view({ me: { commitments: one } }) }, ['enter']);
  assert.match(joined.out, /^You are in the town as Ada\.\n[\s\S]*\nYou: Ada[^\n]*\nYour open commitments [^\n]*\n  2\. "Bring Ana berries"\nYou have 1 open commitment\.\nIn view:\n/);
  const [outside] = await play(commitments({ inWorld: false }), ['status']);
  assert.match(outside.out, /, not in the town\.\nYou have no open commitments\.\nNext:\n  town enter /);
});

test('an event says when an open commitment is about who it names; a fold of one says how to close it; help has the rule', async () => {
  const inView = { seq: 4, at: 1797728700000, kind: 'inView', with: { name: 'Ana' }, distance: 5, direction: 'east', status: 'free', movement: { kind: 'standing' }, familiar: 'Ana' };
  const told = async (event) => (await play({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events: [event] } } }, ['log']))[0].out.split('\n')[1];
  assert.match(await told({ ...inView, familiarOpen: true }), /\(free, standing\)\. You have memories of Ana, and an open commitment\. town recall --open Ana$/);
  assert.match(await told(inView), /\(free, standing\)\. You have memories of Ana\.$/);

  const [fold] = await play(commitments({ open: FOUR }), ['dream', 'Rosa and the sail', '--from', '7', '3']);
  assert.deepEqual([fold.code, fold.err], [1, 'error: 3 is an open commitment, not a fading memory. Close it first; nothing was kept.\nhint: town close 3 "<what happened>"    closes it\n']);

  assert.match(topicText('play').replace(/\s+/g, ' '), /wait only for something you have started\. Keep what you will do with town commit "<what you'll do>"/);
  assert.match(topicText('memory').replace(/\s+/g, ' '), /When nothing is under way, decide what you will do next and keep it with town commit\./);
});
