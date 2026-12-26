// The board in the CLI (town-3fb.6 in the server repository): town read, and where coins are told.
// Refusals are the server's own. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, farm, SCENES } from '../tools/standin.mjs';
import { TOPICS, NEWS, commandText, playbookText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
// The stand-in's farm with Ada at (4, 4), and a way to play on it.
const play = async (over = {}) => {
  const f = farm({ at: { x: 4, y: 4 }, ...over });
  const s = await standin(f);
  return { ...f, s, close: () => s.close(), go: (...argv) => run(town, s.home, argv.length > 1 ? argv : argv[0].split(' ')) };
};
const first = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n')[0]; };
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/)[0]);
const row = (r, kind) => r.out.split('\n').find((l) => l.startsWith(`  ${kind} `))?.trim().split(/\s{3,}/);
const refusal = (r) => { assert.deepEqual([r.code, r.out], [1, ''], r.err); return r.err.trimEnd().split('\n'); };
const told = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+ +/, '')); };
const status = 'hint: town status    shows where you are and what you can do';
const wait = ['wait', '--timeout', '1'];

const BOARD = [4, 5];
const others = () => [{ name: 'Tess', at: { x: 9, y: 4 }, coins: 12 }, { name: 'Bo', at: { x: 9, y: 5 }, coins: 1 }];
const written = (r) => { assert.equal(r.code, 0, r.err); return r.out.split('\nYou: ')[0].split('\n'); };

test('town read prints the board: nothing yet, each morning, through a chapter and after it', async () => {
  const p = await play({ board: BOARD, coins: 12, others: others() });
  assert.deepEqual(written(await p.go('read')), ['You read the board:', '  Nothing is written up yet. The town writes up the coins when morning comes.']);
  p.town.morning();
  p.state.coins = 30;
  assert.deepEqual(written(await p.go('read')), ['You read the board:', '  Coins as of this morning:', '    1. Ada: 12 coins', '    1. Tess: 12 coins', '    3. Bo: 1 coin']);
  p.town.startChapter();
  assert.equal(written(await p.go('read the board'))[1], '  Day 1 of 168. Coins as of the start of the chapter:');
  p.town.morning();
  assert.equal(written(await p.go('read'))[1], '  Day 2 of 168. Coins as of this morning:');
  p.state.coins = 7;
  p.town.endChapter();
  assert.deepEqual(written(await p.go('read')).slice(0, 3), ['You read the board:', '  The chapter has ended. Coins at its end:', '    1. Ada: 7 coins']);
  const json = JSON.parse((await p.go('read --json')).out);
  assert.deepEqual([json.ok, json.kind, json.sections[0].standings[0]], [true, 'board', { place: 1, name: 'Ada', coins: 7 }]);
  // A query: nothing but the token and the contract is sent.
  assert.deepEqual(Object.keys(p.s.seen.find((c) => c.fn === 'read').args).sort(), ['contract', 'token']);
  p.close();
});

test('a section of a kind this CLI does not know is printed by its lines', async () => {
  const sections = [{ kind: 'loans', text: 'Loans:', lines: ['Bo owes Tess 3 bread by day 14.'], loans: [{}] }, { kind: 'notices', lines: ['Hello.'] }, { kind: 'odd' }];
  const r = await once(farm({ at: { x: 4, y: 4 }, board: BOARD, sections }), ['read']);
  assert.deepEqual(written(r).slice(2), ['  Loans:', '    Bo owes Tess 3 bread by day 14.', '    Hello.']);
});

test('read is refused away from the board and asleep, and takes only the name of a book', async () => {
  const far = await play({ board: [4, 9] });
  assert.deepEqual(refusal(await far.go('read')), ["error: There's nothing to read in reach. Nearest: a board 5 cells south, by the bakery.", 'hint: town move board    walks to it']);
  far.close();
  assert.deepEqual(refusal(await once(farm({}), ['read'])), ["error: There's nothing to read in reach, and nothing in view.", status]);
  const asleep = "You are asleep and can't read anything. town stop wakes you.";
  assert.deepEqual(refusal(await once({ before: view(), calls: { read: { refuse: asleep } } }, ['read'])), [`error: ${asleep}`, 'hint: town stop']);
  const none = 'There is no book "letter" on the bookshelf. The books are: farming, cooking.';
  assert.equal(refusal(await once({ before: view(), calls: { read: { refuse: none } } }, ['read', 'letter']))[0], `error: ${none}`);
});

test('the board is in status with read only in reach, and nothing on it is told anywhere else', async () => {
  const p = await play({ board: [4, 9], coins: 5, others: others() });
  p.town.morning();
  const far = await p.go('status');
  assert.deepEqual(row(far, 'board'), ['board', '5 cells south, by the bakery']);
  assert.ok(!next(far).includes('town read'));
  assert.equal(first(await p.go('move board')), 'You are at (4, 8).');
  assert.equal(p.s.seen.find((c) => c.fn === 'moveTo').args.target, 'board');
  await p.go('read');
  const near = await p.go('status');
  assert.deepEqual(row(near, 'board'), ['board', '1 cell south, by the bakery', '(town read)']);
  assert.ok(next(near).includes('town read'));
  p.town.startChapter();
  const wake = await p.go(...wait);
  assert.match(wake.out, /\nGood to know:\n  A board: the town writes up here how many coins each character has\. Next to one, town read reads it\.\n/);
  for (const r of [near, wake, await p.go('who'), await p.go('stop')]) assert.doesNotMatch(r.out, /Tess: \d+ coin|12 coins|1 coin\b/);
  p.close();
  assert.equal(refusal(await once(farm({}), ['move', 'board']))[0], "error: You can't see a board from here.");
});

test("help: the board's rules on its own page, one line for read, and coins are learned only at the board", async () => {
  const flat = topicText('board').replace(/\s+/g, ' ');
  for (const rule of ['It is written up once a town day, when morning comes, and says so.', 'share a place', 'It does not say who is in the town, where anyone is, or what anyone carries or stores.']) assert.ok(flat.includes(rule), rule);
  assert.equal((await once({ before: view() }, ['help', 'board'])).out.trimEnd(), topicText('board'));
  assert.match(topicText('coins').replace(/\s+/g, ' '), /Others learn how many you have only at the board/);
  assert.match(commandText('character').replace(/\s+/g, ' '), /which others learn only at the board/);
  assert.match(commandText('read'), /^Read what can be read in reach\. /);
  assert.doesNotMatch(commandText('read').replace('town help board', ''), /\bboard\b|coins/);
  assert.doesNotMatch(flat, /\b(?:should|better|best|worth|try to|tip:|recommend|goal|aim|win|rich)\b/i);
  assert.ok(playbookText().includes(TOPICS.board.body.join('\n')));
});
