// The draughts table in the CLI (town-7lw.1 in the server repository): what status shows of it,
// sitting down and getting up. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, talking } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const HOUSE = { id: 'east-house', name: 'the east house' };
const table = (over = {}) => ({ id: 'draughts-table:east-house:1', kind: 'draughts table', state: 'free', text: 'a table for two; nobody is playing', freeChairs: 2, distance: 1, direction: 'south', actions: ['sit'], ...over });
const room = (over = {}) => view({ players: [], places: [], things: [table()], ...over, me: { inside: HOUSE, ...over.me } });
const seated = (over = {}) => room({
  things: [table({ state: 'one chair free', sitters: ['you'], text: 'you are seated; one chair is free', freeChairs: 1, actions: [] })],
  me: { seated: true, doing: { kind: 'sitting', text: 'sitting at the draughts table' } }, ...over,
});
const once = async (scene, argv) => {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return r;
};

test('status shows who sits at the table, and offers a chair or the walk to it', async () => {
  const near = await once({ before: room() }, ['status']);
  assert.match(near.out, /\n  draughts +1 cell south +a table for two; nobody is playing\n/);
  assert.match(near.out, /\n  town sit +sit down at the draughts table\n/);
  const far = await once({ before: room({ things: [table({ distance: 4, state: 'one chair free', text: 'Rowan is seated; one chair is free' })] }) }, ['status']);
  assert.match(far.out, /\n  draughts +4 cells south +Rowan is seated; one chair is free\n/);
  assert.match(far.out, /\n  town move draughts +walk to the draughts table, 4 cells south\n/);
  const full = await once({ before: room({ things: [table({ state: 'taken', text: 'Rowan and Sorrel are seated', actions: [] })] }) }, ['status']);
  assert.match(full.out, /Rowan and Sorrel are seated/);
  assert.doesNotMatch(full.out, /town sit/);
});

test('town sit says who is across the table; town stop gets up', async () => {
  const alone = await once({ before: room(), after: seated(), calls: { sit: { already: false, with: [] } } }, ['sit']);
  assert.equal(alone.code, 0, alone.err);
  assert.match(alone.out, /^You sit down at the draughts table\. The other chair is free\.\nYou: Ada, .*sitting at the draughts table/);
  assert.match(alone.out, /\n  town stop +get up from the table\n/);
  const across = await once({ before: room(), after: seated(), calls: { sit: { already: false, with: ['Rowan'] } } }, ['sit']);
  assert.match(across.out, /^You sit down at the draughts table\. Rowan sits across from you\.\n/);
  // Nobody walks to an invite across the table.
  const asked = await once({ before: seated(), after: seated({ invites: [], conversation: null, myInvite: { id: 'c:1', with: { name: 'Rowan', playerId: 'p:2' } } }), calls: { invite: { name: 'Rowan', playerId: 'p:2' } } }, ['invite', 'Rowan']);
  assert.match(asked.out + asked.err, /Invited Rowan\. Rowan has a minute to answer\.\n/);
  const up = await once({ before: seated(), after: room(), calls: { stop: null } }, ['stop']);
  assert.match(up.out, /^You get up from the table\.\n/);
  // Someone was quicker.
  const missed = await once({ before: room(), calls: { sit: { already: false, with: [] } } }, ['sit']);
  assert.equal(missed.code, 1);
  assert.match(missed.err, /^error: You did not get a chair at the table\./);
});

// ---------- the game (town-7lw.2) ----------
const START = `${'r'.repeat(12)}........${'b'.repeat(12)}`;
const game = (over = {}) => ({ with: { playerId: 'p:2', name: 'Rowan' }, colour: 'red', yourTurn: true, board: START, moves: 0, pieces: { you: 12, them: 12 }, quiet: 0,
  legal: [{ move: '9-13', captures: 0 }, { move: '9-14', captures: 0 }], ...over });
const playing = (over = {}, more = {}) => seated({ ...more, me: { seated: true, doing: { kind: 'playing', text: 'playing draughts with Rowan' }, draughts: game(over) } });

test('on your turn: the board, the last move, your moves with what they take, and nothing that leaves the table', async () => {
  const board = `..........r..b...${'.'.repeat(8)}..B....`;
  const mine = await once({ before: playing({ board, last: 'Rowan moved 18-14.', pieces: { you: 1, them: 2 }, quiet: 24, legal: [{ move: '11x18x25', captures: 2 }] }) }, ['draughts']);
  assert.equal(mine.code, 0, mine.err);
  assert.match(mine.out, /\nDraughts: you are red, Rowan is black\. Your turn\. You have 1 piece, Rowan 2 pieces\.\nLast move: Rowan moved 18-14\.\nBoard \(/);
  assert.match(mine.out, /\n {4}\. +1 +\. +2 +\. +3 +\. +4\n {3}5 +\. +6/);
  assert.match(mine.out, /r11/);
  assert.match(mine.out, /B28/);
  assert.match(mine.out, /for 12 moves each; at 20 each the game is a draw\.\nYou must capture\. Your moves: 11x18x25 \(takes 2\)\nNext:\n  town draughts <move> /);
  assert.doesNotMatch(mine.out, /town move|town stop|town door/);
  // Not your turn: one line, no board, and what to do is wait.
  const theirs = await once({ before: playing({ yourTurn: false, legal: undefined }) }, ['status']);
  assert.match(theirs.out, /\nDraughts: you are red, Rowan is black\. Rowan's turn\. [^\n]*\n(?!Last|Board)/);
  assert.match(theirs.out, /\nNext:\n  town wait +block until it is your turn\n/);
});

test('ask, agree, move, pause: each is sent as one command and says what happened', async () => {
  const send = async (scene, argv) => {
    const s = await standin(scene);
    const r = await run(town, s.home, argv);
    const sent = s.seen.find((c) => c.fn === 'draughts')?.args;
    s.close();
    return { ...r, sent };
  };
  const asked = await send({ before: room(), after: seated({ me: { seated: true, draughtsAsk: { by: 'you', to: 'Rowan' } } }), calls: { draughts: { did: 'asked', with: 'Rowan' } } }, ['draughts', 'Rowan']);
  assert.match(asked.out, /^You sit at the draughts table and ask Rowan to play draughts\.\n/);
  assert.match(asked.out, /block until Rowan answers/);
  assert.deepEqual([asked.sent.what, asked.sent.name], ['ask', 'Rowan']);
  const toMe = await once({ before: room({ me: { draughtsAsk: { by: 'Rowan', to: 'you' } } }) }, ['status']);
  assert.match(toMe.out, /\n  town draughts +play draughts with Rowan, as asked \(you sit down\)\n/);
  const agreed = await send({ before: room(), after: playing(), calls: { draughts: { did: 'agreed', with: 'Rowan', saved: true } } }, ['draughts']);
  assert.match(agreed.out, /^You agree to pick up your saved game of draughts with Rowan\.\n/);
  const moved = await send({ before: playing(), after: playing({ moves: 1, yourTurn: false }), calls: { draughts: { did: 'moved', with: 'Rowan', move: '9-14', captures: 0, moves: 1 } } }, ['draughts', '9-14']);
  assert.match(moved.out, /^You moved 9-14\.\n/);
  assert.deepEqual([moved.sent.what, moved.sent.move], ['move', '9-14']);
  const wrong = await send({ before: playing(), calls: { draughts: { refuse: "9-18 isn't a move you can make now. Your moves: 9-13, 9-14" } } }, ['draughts', '9-18']);
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /^error: 9-18 isn't a move you can make now\. Your moves: 9-13, 9-14/);
  assert.match(wrong.err, /\nhint: town draughts {4}shows the board/);
  const up = await send({ before: playing(), after: room(), calls: { stop: null } }, ['stop']);
  assert.match(up.out, /^You get up from the table, and lose the game of draughts to Rowan\.\n/);
  const wantsPause = await once({ before: playing({ pauseAsked: 'Rowan' }) }, ['status']);
  assert.match(wantsPause.out, /\nNext:\n  town draughts pause +agree to pause/);
});

test('what Next offers, the server takes: talk across the board, no walk out of a talk, and what stop costs', async () => {
  const moss = { playerId: 'p:3', name: 'Moss' }, rowan = { playerId: 'p:2', name: 'Rowan' };
  const invited = await once({ before: playing({}, { invites: [{ id: 'c:1', with: rowan, at: 1 }, { id: 'c:2', with: moss, at: 2 }] }) }, ['status']);
  assert.match(invited.out, /\n  town accept Rowan +say yes to Rowan's invite, and talk while you play\n  town decline Rowan /);
  assert.doesNotMatch(invited.out, /town accept Moss/);
  const talk = talking();
  assert.match((await once({ before: playing({}, talk) }, ['status'])).out, /\n  town leave +leave the conversation; the game goes on\n$/);
  // Asked to play from across the room, in a talk: the server would refuse the walk.
  const asked = await once({ before: view({ ...talk, things: [table({ distance: 5 })], me: { draughtsAsk: { by: 'Rowan', to: 'you' } } }) }, ['status']);
  assert.doesNotMatch(asked.out, /town move draughts/);
  // Walking over to an accepted talk, next to the table: the server would refuse the game.
  const c = { ...talk.conversation, state: 'accepted' };
  const going = await once({ before: room({ conversation: c, me: { draughtsAsk: { by: 'Rowan', to: 'you' } } }) }, ['status']);
  assert.doesNotMatch(going.out, /\n  town draughts /);
  const eating = await once({ before: seated({ ...talk, me: { seated: true, eating: { kind: 'bread' }, doing: { kind: 'talking', text: 'talking with Moss' } } }) }, ['status']);
  assert.match(eating.out, /\n  town stop +stop eating, and get up from the table\n/);
});

test('a move is named by its squares, a late one is not called played, and refusals point somewhere', async () => {
  const send = async (scene, argv) => {
    const s = await standin(scene);
    const r = await run(town, s.home, argv);
    s.close();
    return { ...r, sent: s.seen.find((c) => c.fn === 'draughts')?.args };
  };
  const moved = { did: 'moved', with: 'Rowan', move: '9-14', captures: 0, moves: 1 };
  const after = playing({ moves: 1, yourTurn: false });
  assert.equal((await send({ before: playing(), after, calls: { draughts: moved } }, ['draughts', '9', '14'])).sent.move, '9-14');
  assert.equal((await send({ before: playing({ legal: [{ move: '9x18', captures: 1 }] }), after, calls: { draughts: moved } }, ['draughts', '9-18'])).sent.move, '9x18');
  const over = { seq: 10, at: 1797728700000, kind: 'draughts', what: 'over', how: 'tooSlow', result: 'lost', with: { name: 'Rowan' }, text: 'Rowan beat you at draughts: you made no move for 5 minutes.' };
  const base = { status: 'ok', cursor: 5, events: [], upTo: 6, more: false, held: 0, worldId: 'w1', inWorld: true };
  const late = await send({ before: playing(), after: seated(), calls: { draughts: moved, listen: (args) => (args.done ? base : { ...base, events: [over] }) } }, ['draughts', '9-14']);
  assert.deepEqual([late.code, late.out], [1, '']);
  assert.match(late.err, /^error: Your move came too late\. Rowan beat you at draughts: you made no move for 5 minutes\.\n/);
  // With a watch running, the watch is told of it, and the command reads it in the log.
  const watched = { ...base, status: 'following' };
  const played = (events) => send({ before: playing(), after: seated(), calls: { draughts: moved, listen: watched, log: { worldId: 'w1', inWorld: true, events } } }, ['draughts', '9-14']);
  const heard = await played([{ ...over, seq: 3 }, over]);
  assert.deepEqual([heard.code, heard.out], [1, '']);
  assert.match(heard.err, /^error: Your move came too late\./);
  // The other gave up as it arrived: whether it was played can't be told, so it isn't claimed.
  const quit = await played([{ ...over, how: 'resigned', result: 'won', text: 'You beat Rowan at draughts: Rowan resigned.' }]);
  assert.match(quit.out, /^The game ended as that arrived\. You beat Rowan at draughts: Rowan resigned\.\n/);
  assert.match((await played([{ ...over, how: 'noPieces', result: 'won', text: 'You beat Rowan.' }])).out, /^You moved 9-14\.\n/);
  const far = await once({ before: room(), calls: { sit: { refuse: "There's nowhere to sit within reach. Nearest: a draughts table 5 cells south." } } }, ['sit']);
  assert.match(far.err, /\nhint: town move draughts table /);
  const kept = await once({ before: room(), calls: { invite: { refuse: "Your invite to Moss wasn't sent: you're playing draughts with Rowan, and would have to leave the table. town draughts pause asks Rowan to stop for now." } } }, ['invite', 'Moss']);
  assert.match(kept.err, /\nhint: town draughts pause\n?/);
  const away = await once({ before: room(), calls: { draughts: { refuse: 'You play at the draughts table, and none is within reach. town move draughts walks to one in view.' } } }, ['draughts']);
  assert.match(away.err, /\nhint: town move draughts\n?/);
  // A server from before the table: exit 3, like any mismatch.
  for (const name of ['sit', 'draughts']) assert.equal((await once({ before: room(), calls: { [name]: { refuse: { code: 'CONTRACT_UNSUPPORTED', update: 'server', served: ['0.4.7'] } } } }, [name])).code, 3);
});

test('draw and resign say what they did, and the game is told in a wake, a watch and the log', async () => {
  const drawn = await once({ before: playing(), after: playing({ drawAsked: 'you' }), calls: { draughts: { did: 'asked', with: 'Rowan' } } }, ['draughts', 'draw']);
  assert.match(drawn.out, /^You ask Rowan to call the game a draw\. Rowan's next move turns it down\.\n/);
  const gone = await once({ before: playing(), after: seated(), calls: { draughts: { did: 'resigned', with: 'Rowan' }, log: { worldId: 'w1', inWorld: true, events: [{ seq: 10, at: 1797728700000, kind: 'draughts', what: 'over', how: 'resigned', result: 'lost', with: { name: 'Rowan' }, text: 'Rowan beat you at draughts: you resigned.' }] } } }, ['draughts', 'resign', '--json']);
  assert.equal(JSON.parse(gone.out).did, 'resigned');
  const texts = ['Rowan moved 18-14. It is your turn.', 'Moss beat Sorrel at draughts.'];
  const events = [{ kind: 'draughts', what: 'turn', with: { name: 'Rowan' }, text: texts[0] }, { kind: 'draughtsNews', what: 'over', members: [{ name: 'Moss' }, { name: 'Sorrel' }], text: texts[1] }]
    .map((e, i) => ({ seq: i + 1, at: 1797728700000, wakes: true, ...e }));
  const base = { status: 'ok', events: [], upTo: 2, cursor: 0, worldId: 'w1', inWorld: true, more: false };
  const wake = { reasons: ['salient'], why: events, more: [{ kind: 'draughtsNews', names: ['Moss', 'Sorrel'], others: 0 }], heard: [], talking: [], needs: {} };
  const lines = (out) => out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+  /, ''));
  const waited = await once({ before: playing(), calls: { listen: (args) => (args.done ? base : { ...base, events, wake }) } }, ['wait', '--timeout', '1']);
  assert.deepEqual(lines(waited.out), texts);
  assert.match(waited.out, /\n  Also: Moss and Sorrel started or ended a game of draughts\.\n/);
  let reads = 0;
  const watched = await once({ before: playing(), calls: { listen: () => (reads++ ? { ...base, inWorld: false } : { ...base, events, wake }) } }, ['watch']);
  assert.deepEqual(lines(watched.out), texts);
  assert.deepEqual(lines((await once({ before: playing(), calls: { log: { worldId: 'w1', inWorld: true, events } } }, ['log'])).out), texts);
});
