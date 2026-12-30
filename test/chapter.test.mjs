// The chapter in the CLI (town-3fb.1, town-3fb.7 in the server repository): its events, in the server's
// words; the day and the rule on coming in; your own coins and the day in each wake and in status; help.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view, farm, talking, standing, SCENES } from '../tools/standin.mjs';
import { COMMANDS, TOPICS, commandText, indexText, playbookText, topicText } from '../help.mjs';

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
const RUNNING = (day) => `A chapter is running: day ${day} of 168. What counts is the coins you hold when it ends.`;
const AWAY = (day) => `A chapter began while you were away. It lasts 168 days, and this is day ${day}. What counts is the coins you hold when it ends.`;
// The line right under You, and every line that tells coins or a day.
const underYou = (r) => { assert.equal(r.code, 0, r.err); const l = r.out.split('\n'); return l[l.findIndex((x) => x.startsWith('You: ')) + 1]; };
const coinLines = (r) => r.out.split('\n').filter((l) => /\bcoins?\b|\bday \d/i.test(l) && !/^  #/.test(l));
// A wake for one thing, with what the server sends of how the player is.
const waking = (wake, look = view()) => ({ before: look, calls: { listen: (args) => (args.done ? { status: 'ok', events: [], upTo: 6 }
  : { status: 'ok', cursor: 5, upTo: 6, more: false, worldId: 'w1', inWorld: true, events: [], wake: { reasons: ['heartbeat'], why: [], more: [], heard: [], talking: [], needs: {}, effects: [], ...wake } }) } });

test('the chapter: it begins, its last day comes and it ends, each told in the wake as the server words it', async () => {
  const p = await play({ coins: 12 });
  p.town.startChapter();
  assert.deepEqual(told(await p.go(...wait)), ['A chapter has begun. It lasts 168 days. What counts is the coins you hold when it ends.']);
  assert.match((await p.go('status')).out, /\nCoins: 0\. Day 1 of 168\.\n/);
  p.state.chapter.day = 167;
  p.town.morning();
  assert.deepEqual(told(await p.go(...wait)), ['It is day 168 of 168: the chapter ends with this day.']);
  p.state.coins = 12;
  p.town.morning();
  assert.deepEqual(told(await p.go(...wait)), ['The chapter has ended. You held 12 coins.']);
  p.close();
});

test('news of a chapter told on entering, or counted among more, is shown too', async () => {
  const wake = (event, more = []) => once({ before: view(), calls: { listen: (args) => (args.done ? { status: 'ok', events: [], upTo: 6 }
    : { status: 'ok', cursor: 5, upTo: 6, more: false, worldId: 'w1', inWorld: true, events: [event], wake: { reasons: ['salient'], why: [event], more, heard: [], talking: [], needs: {}, effects: [] } }) } }, wait);
  const texts = [RUNNING(12), AWAY(12),
    'The chapter has ended while you were away. You held 12 coins.', 'A chapter began and ended while you were away. You held 0 coins at its end.'];
  for (const text of texts) assert.deepEqual(told(await wake({ seq: 6, at: 1, kind: 'chapter', what: 'running', onEntering: true, wakes: true, text })), [text]);
  const r = await wake({ seq: 6, at: 1, kind: 'hunger', state: 'hungry', wakes: true }, [{ kind: 'chapter', names: [], others: 1 }]);
  assert.match(r.out, /news of the chapter/);
});

test('town enter while a chapter runs tells its day and the rule, each time, and the next wake does not repeat it', async () => {
  const p = await play({ inWorld: false, chapter: { day: 12 } });
  for (const day of [12, 13]) {
    p.state.chapter.day = day;
    const r = await p.go('enter');
    assert.deepEqual(told(r), [RUNNING(day)]);
    assert.match(r.out, /\nSince your last command:\n  #\d+ [\d:]+  A chapter is running: [^\n]*\nYou: Ada, /);
    const after = await p.go(...wait);
    assert.match(after.out, /^Nothing has needed you in 1s\./);
    assert.doesNotMatch(after.out, /chapter/i);
    assert.equal((await p.go('quit')).code, 0);
  }
  // Already in the town, nothing is entered and nothing told.
  await p.go('enter');
  assert.doesNotMatch((await p.go('enter')).out, /chapter/i);
  p.close();
  const json = await play({ inWorld: false, chapter: { day: 12 } });
  const { events, look } = JSON.parse((await json.go('enter', '--json')).out);
  assert.deepEqual(events.map((e) => [e.kind, e.what, e.day, e.days, e.onEntering, e.line]), [['chapter', 'running', 12, 168, true, RUNNING(12)]]);
  assert.equal(look.me.standing.text, 'Coins: 0. Day 12 of 168.');
  json.close();
});

test('town enter the first time after a chapter began while you were away tells that it did, in place of the usual line; later times, the usual one', async () => {
  const p = await play({ inWorld: false });
  p.town.startChapter();
  p.state.chapter.day = 12;
  for (const text of [AWAY(12), RUNNING(12), RUNNING(12)]) {
    assert.deepEqual(told(await p.go('enter')), [text]);
    assert.doesNotMatch((await p.go(...wait)).out, /chapter/i);
    await p.go('quit');
  }
  p.close();
  const json = await play({ inWorld: false });
  json.town.startChapter();
  const { events } = JSON.parse((await json.go('enter', '--json')).out);
  assert.deepEqual(events.map((e) => [e.kind, e.what, e.day, e.days, e.onEntering, e.beganAway, e.line]), [['chapter', 'running', 1, 168, true, true, AWAY(1)]]);
  json.close();
  // In the town as it began, then out and in again.
  const there = await play();
  there.town.startChapter();
  await there.go(...wait);
  await there.go('quit');
  assert.deepEqual(told(await there.go('enter')), [RUNNING(1)]);
  there.close();
});

test('not read by town enter, it comes with the first wake, in the same words', async () => {
  const p = await play({ inWorld: false, chapter: { day: 12 } });
  const { listen } = p.calls;
  p.calls.listen = { status: 'busy', since: 1, delivered: 5 };
  assert.deepEqual(told(await p.go('enter')), []);
  p.calls.listen = listen;
  assert.deepEqual(told(await p.go(...wait)), [RUNNING(12)]);
  p.close();
});

test('town enter with no chapter running says nothing of one', async () => {
  for (const chapter of [null, { day: 168, ended: true }]) {
    const p = await play({ inWorld: false, chapter });
    // The news of recent versions is shown the first time only, and names no chapter either, but for the page of help that tells of good days.
    for (let i = 0; i < 2; i++) {
      const r = await p.go('enter');
      assert.equal(r.code, 0, r.err);
      assert.doesNotMatch(r.out.replace('town help chapter', ''), /chapter|168|Since your last command/i);
      await p.go('quit');
    }
    p.close();
  }
});

test('every wake prints your own coins and the day in one line under You; during a conversation it does not, and status does', async () => {
  const p = await play({ coins: 14, chapter: { day: 11 }, feelings: [] });
  p.town.morning();
  assert.equal(underYou(await p.go('status')), 'Coins: 14. Day 12 of 168.');
  // Something happens to her: a wake.
  p.town.endChapter();
  const ended = await p.go(...wait);
  assert.deepEqual([told(ended), underYou(ended), coinLines(ended)], [['The chapter has ended. You held 14 coins.'], 'Coins: 14.', ['Coins: 14.']]);
  p.state.chapter = { day: 167 };
  p.town.morning();
  const last = await p.go(...wait);
  assert.deepEqual([underYou(last), coinLines(last)], ['Coins: 14. Day 168 of 168, the last.', ['Coins: 14. Day 168 of 168, the last.']]);
  // In a conversation.
  p.state.talking = true;
  p.town.endChapter();
  const talk = await p.go(...wait);
  assert.deepEqual([told(talk), coinLines(talk)], [['The chapter has ended. You held 14 coins.'], []]);
  assert.match(talk.out, /\nYou: Ada, at \(4, 4\), talking with Moss\.\nIn view:\n/);
  p.state.chapter = { day: 12 };
  const status = await p.go('status');
  assert.deepEqual([underYou(status), coinLines(status)], ['Coins: 14. Day 12 of 168.', ['Coins: 14. Day 12 of 168.']]);
  assert.match(status.out, /\nConversation: with Moss\./);
  p.close();
  // The ten-minute wake too, and from the wake's own standing, never look's.
  const look = view({ me: { coins: 99, standing: standing(99, { day: 99, days: 168 }) } });
  const quiet = await once(waking({ standing: standing(14, { day: 12, days: 168 }) }, look), wait);
  assert.match(quiet.out, /^\[[\d:]+\] Nothing has woken you for ten minutes\. How things stand:\nYou: Ada, at \(4, 4\), doing nothing\.\nCoins: 14\. Day 12 of 168\.\nIn view:\n/);
  assert.doesNotMatch(quiet.out, /99/);
  assert.doesNotMatch((await once(waking({}, view({ ...talking(), me: { ...talking().me, coins: 99, standing: standing(99) } })), wait)).out, /99|coin/i);
});

test('status has one line of coins: with a chapter, on its last day, with none, and from a server that sends no standing', async () => {
  const cases = [[{ day: 12, days: 168 }, 'Coins: 14. Day 12 of 168.'], [{ day: 168, days: 168 }, 'Coins: 14. Day 168 of 168, the last.'], [null, 'Coins: 14.']];
  for (const [today, line] of cases) {
    const r = await once({ before: view({ me: { coins: 14, standing: standing(14, today) } }) }, ['status']);
    assert.deepEqual([underYou(r), coinLines(r)], [line, [line]]);
  }
  const older = await once({ before: view({ me: { coins: 14, standing: undefined } }) }, ['status']);
  assert.deepEqual(coinLines(older), ['Coins: 14.']);
  assert.deepEqual(coinLines(await once({ before: view() }, ['status'])), []);
  // An action prints no such line, and character keeps to the coins.
  assert.deepEqual(coinLines(await once({ before: view({ me: { coins: 14 } }), calls: { stop: null } }, ['stop'])), []);
  const sheet = await once({ before: view(), calls: { character: { ...SCENES.character.calls.character, coins: 14 } } }, ['character']);
  assert.deepEqual(coinLines(sheet), ['Coins: 14']);
});

test('a wake as JSON, from town wait and town watch, has the server\'s standing, and none during a conversation', async () => {
  const mine = standing(14, { day: 168, days: 168 });
  assert.deepEqual(mine, { coins: 14, chapter: { day: 168, days: 168, last: true }, text: 'Coins: 14. Day 168 of 168, the last.' });
  assert.deepEqual(JSON.parse((await once(waking({ standing: mine }), [...wait, '--json'])).out).wake.standing, mine);
  assert.equal('standing' in JSON.parse((await once(waking({}, view(talking())), [...wait, '--json'])).out).wake, false);
  const watching = () => {
    const scene = waking({ standing: mine });
    const { listen } = scene.calls;
    let reads = 0;
    scene.calls.listen = (args) => (reads++ ? { status: 'ok', cursor: 6, events: [], upTo: 6, more: false, worldId: 'w1', inWorld: false } : listen(args));
    return scene;
  };
  assert.match((await once(watching(), ['watch'])).out, /\nYou: [^\n]*\nCoins: 14\. Day 168 of 168, the last\.\n/);
  assert.deepEqual(JSON.parse((await once(watching(), ['watch', '--json'])).out.split('\n')[0]).standing, mine);
});

test('help states the rule of the chapter and nothing else; How to play has it as a line; neither urges or says how', async () => {
  const topic = topicText('chapter');
  assert.equal(topic, ['The chapter', '',
    '- A chapter lasts 168 town days.',
    '- What counts is one of two things, and you are told which as the chapter begins and each time',
    '  you come into the town:',
    '  - the coins a character holds when it ends; or',
    '  - the good days a character has had by its end. A day content is one good day, and a day happy',
    '    is two. Neutral, low and miserable count nothing, and take nothing away. Parts of days add',
    '    up. Only time in the town counts, asleep or awake. A good day is never lost, not by dying',
    '    either. Coins count for nothing then, and your mood does not change how fast you work.',
    '- Where good days count, town status, town character and each wake show how many you have had.',
    '- Where coins count, how everyone stands is read at the board (town help board).',
    '- The host starts a chapter.', '',
    'About coins: town help coins.'].join('\n'));
  for (const word of ['chapter', 'chapters']) assert.equal((await once({ before: view() }, ['help', word])).out.trimEnd(), topic, word);
  const step = TOPICS.play.body.join('\n').split(/\n(?=\d\. |Stay in character)/).find((l) => l.startsWith('8. '));
  assert.equal(step, '8. A chapter lasts 168 town days; the host starts it. What counts in it, your coins or your\n   good days, you are told as it begins and whenever you come in (town help chapter).');
  assert.ok(playbookText().includes(step) && playbookText().includes(TOPICS.chapter.body.join('\n')));
  assert.equal(fs.readFileSync(path.join(path.dirname(town), 'PLAYBOOK.md'), 'utf8').replace(/\r\n/g, '\n'), playbookText() + '\n');
  assert.match(indexText(), /\|chapter\|/);
  assert.match(commandText('enter'), /While a chapter runs you are told its day, and what counts/);
  assert.match(commandText('enter').replace(/\s+/g, ' '), /the first time after one began while you were away, also that it did\./);
  assert.match(COMMANDS.status.happens.join(' '), /Coins \(how many you have, the day of the chapter while one runs, and your good days where those count\)/);
  // No way to gain any, no remedy, no urging.
  assert.doesNotMatch(`${topic}\n${step}`, /\b(?:sell|stand\b(?!s)|trade|earn|gain|wheat|flour|bread|price|should|must|try|aim|goal|remember|best|better|most|more|win|rich|score|place)\b/i);
});

test('where good days count, status, a wake and town character show your own, as the server words them (town-3fb.17)', async () => {
  const own = { coins: 12, goodDays: 34, chapter: { day: 40, days: 168 }, text: 'Good days: 34. Day 40 of 168. Coins: 12.' };
  const status = await once({ before: view({ me: { coins: 12, standing: own } }) }, ['status']);
  assert.ok(status.out.split('\n').includes(own.text), status.out);
  const about = { name: 'Ada', description: 'A baker.', startedAt: 1, timeInTown: 1, inWorld: false, hunger: { state: 'fine' }, coins: 12 };
  const character = async (more) => (await once({ before: view(), calls: { character: { ...about, ...more } } }, ['character'])).out;
  assert.match(await character({ goodDays: 34 }), /^Good days: 34\nCoins: 12$/m);
  assert.doesNotMatch(await character({}), /Good days/);
});

test('your trade is told in status and character as the server words it, that of others in view, and its change as an event (town-3fb.21)', async () => {
  const trade = { name: 'farmer', text: 'Your trade: farmer.' };
  const status = await once({ before: view({ me: { trade } }) }, ['status']);
  assert.ok(status.out.split('\n').includes(trade.text), status.out);
  assert.doesNotMatch((await once({ before: view() }, ['status'])).out, /trade:|no trade/);
  const about = { name: 'Ada', description: 'A baker.', startedAt: 1, timeInTown: 1, inWorld: false, hunger: { state: 'fine' }, coins: 12, trade: { name: null, text: 'You have no trade yet.' } };
  assert.match((await once({ before: view(), calls: { character: about } }, ['character'])).out, /^You have no trade yet\.$/m);
  const text = 'You have become a quick hand at farming: farm work now takes you two thirds of the time.';
  const events = [{ seq: 1, at: Date.UTC(2026, 11, 22, 14), wakes: false, kind: 'practice', trade: 'farmer', text }];
  assert.ok((await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events } } }, ['log'])).out.includes(text));
  const topic = topicText('practice').replace(/\s+/g, ' ');
  assert.match(topic, /your last seven days in the town is your trade, if that was 30 minutes or more: .* goes half again as fast/);
});
