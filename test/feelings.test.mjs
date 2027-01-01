// Feelings in the CLI (town-eno.6 in the server repository): what mood is made of, in the server's
// words; company told as a feeling and no longer as a need; help that names no cause.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEELINGS, SCENES, standin, run, view } from '../tools/standin.mjs';
import { COMMANDS, TOPICS, commandText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  const seen = s.seen;
  s.close();
  assert.equal(r.code, 0, r.err);
  return { ...r, seen };
};
const { sleptOnGround, lonely, ateBread } = FEELINGS;
const ROWS = [
  '  slept on the ground: lowers your mood a lot, for about a day',
  '  lonely: lowers your mood somewhat, while you are lonely',
  '  ate a bread: lifts your mood somewhat, for a few hours',
];
const me = (feelings, needs = {}) => view({ me: { needs: { hunger: 'fine', social: 'fine', energy: 'fine', mood: 'neutral', ...needs }, ...(feelings ? { feelings } : {}) } });
const sheet = (over) => ({ before: view(), calls: { character: { ...SCENES.character.calls.character, energy: { state: 'fine' }, ...over } } });
const next = (out) => out.slice(out.indexOf('\nNext:\n'));

test('status lists the feelings under the You line, in the server\'s order; company is not among the needs', async () => {
  const held = [sleptOnGround, lonely, ateBread];
  const r = await once({ before: me(held, { hunger: 'hungry', social: 'lonely', mood: 'low' }) }, ['status']);
  assert.ok(r.out.startsWith(['You: Ada, at (4, 4), doing nothing; hungry, low.', 'Feelings:', ...ROWS, 'Conversation: none.'].join('\n')), r.out);
  assert.doesNotMatch(r.out.split('\n').slice(1, 5).join('\n'), /\d/);
  // Whatever order the server sends is the order shown.
  const other = await once({ before: me([ateBread, sleptOnGround]) }, ['status']);
  assert.ok(other.out.includes(['Feelings:', ROWS[2], ROWS[0], 'Conversation:'].join('\n')), other.out);
  for (const social of ['lonely', 'very lonely']) {
    assert.match((await once({ before: me([], { social }) }, ['status'])).out, /^You: Ada, at \(4, 4\), doing nothing\.\nConversation: /);
  }
  // Next offers the same whatever is felt.
  const without = await once({ before: me([], { hunger: 'hungry' }) }, ['status']);
  assert.equal(next(r.out), next(without.out));
});

test('no Feelings block when there are none, or during a conversation', async () => {
  for (const before of [me([]), me(undefined), SCENES.say.before]) assert.doesNotMatch((await once({ before }, ['status'])).out, /feeling/i);
  for (const over of [{ mood: { state: 'neutral' }, feelings: [] }, { mood: { state: 'low' } }]) assert.doesNotMatch((await once(sheet(over), ['character'])).out, /feeling/i);
});

test('character lists them under the mood, and says nothing of company beside the needs', async () => {
  const r = await once(sheet({ social: { state: 'lonely' }, mood: { state: 'low' }, feelings: [sleptOnGround, lonely] }), ['character']);
  assert.ok(r.out.includes(['Hunger: hungry', 'Energy: fine', 'Mood: low', 'Feelings:', ROWS[0], ROWS[1], 'Doing: doing nothing'].join('\n')), r.out);
  assert.doesNotMatch(r.out, /company/i);
});

test('--json passes the feelings, and company, through as the server sends them', async () => {
  const feelings = [sleptOnGround, ateBread];
  const status = JSON.parse((await once({ before: me(feelings, { social: 'lonely' }) }, ['status', '--json'])).out);
  assert.deepEqual([status.me.feelings, status.me.needs.social], [feelings, 'lonely']);
  const character = JSON.parse((await once(sheet({ social: { state: 'lonely' }, feelings }), ['character', '--json'])).out);
  assert.deepEqual([character.feelings, character.social], [feelings, { state: 'lonely' }]);
});

const MOSS = { playerId: 'p:2', name: 'Moss' };
const GOOD_TALK = 'You had a good talk: it lifts your mood a little.';
const ENDED = { kind: 'ended', conversationId: 'c:1', with: MOSS, role: 'inviter', reached: 'talking', reason: 'left', by: 'them', canRemember: true, feelingText: GOOD_TALK };
const numbered = (told) => told.map((e, i) => ({ seq: i + 6, at: Date.UTC(2026, 11, 22, 14, 0, i), wakes: true, ...e }));

test('each event tells the feeling it started once: after this CLI\'s own line, or in the server\'s text', async () => {
  const ground = 'You slept on the ground: it lowers your mood a lot.';
  const cases = [
    [ENDED, `Moss left the conversation. ${GOOD_TALK} Nothing of it is kept unless you keep it: town remember "<in your own words>"`],
    [{ kind: 'hunger', state: 'hungry' }, 'You are hungry.'],
    [{ kind: 'hunger', state: 'starving', feelingText: 'You are malnourished: it lowers your mood a lot.' }, 'You are starving. You are malnourished: it lowers your mood a lot.'],
    [{ kind: 'social', state: 'lonely', feelingText: 'You are lonely: it lowers your mood somewhat.' }, "You feel lonely: you haven't talked with anyone for a while. You are lonely: it lowers your mood somewhat."],
    [{ kind: 'social', state: 'very lonely', feelingText: 'You are very lonely: it lowers your mood a lot.' }, "You feel very lonely: you haven't talked with anyone for a long while. You are very lonely: it lowers your mood a lot."],
    [{ kind: 'wokeUp', text: `You wake up, only half rested. ${ground}`, moodText: ground, feelingText: ground }, `You wake up, only half rested. ${ground}`],
    [{ kind: 'feeling', text: GOOD_TALK, feelingText: GOOD_TALK }, GOOD_TALK],
    [{ kind: 'mood', state: 'neutral', text: 'The night on the ground is behind you. You feel neutral.' }, 'The night on the ground is behind you. You feel neutral.'],
  ];
  const events = numbered(cases.map(([e]) => e));
  const expected = cases.map(([, line]) => line);
  const lines = (out) => out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+  /, ''));
  const base = { status: 'ok', events: [], upTo: 20, cursor: 0, worldId: 'w1', inWorld: true, more: false };
  const wake = { reasons: ['salient'], why: events, more: [{ kind: 'social', names: [], others: 0 }, { kind: 'feeling', names: [], others: 0 }], heard: [], talking: [], needs: { hunger: 'starving', social: 'very lonely', energy: 'fine', mood: 'low' } };
  const listen = (args) => (args.done ? base : { ...base, events, wake });

  const waited = (await once({ before: view(), calls: { listen } }, ['wait', '--timeout', '1'])).out;
  assert.deepEqual(lines(waited), expected);
  assert.match(waited, /\n  Also: you got lonelier; you have a new feeling\.\n/);
  // A wake's You line has no company among the needs either.
  assert.match(waited, /\nYou: Ada, at \(4, 4\), doing nothing; starving, low\.\n/);
  const json = JSON.parse((await once({ before: view(), calls: { listen } }, ['wait', '--timeout', '1', '--json'])).out);
  assert.deepEqual(json.events.map(({ line, ...e }) => e), events);
  assert.equal(json.wake.needs.social, 'very lonely');

  let reads = 0;
  const watched = await once({ before: view(), calls: { listen: () => (reads++ ? { ...base, inWorld: false } : { ...base, events, wake }) } }, ['watch']);
  assert.deepEqual(lines(watched.out), expected);
  const log = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events } } }, ['log']);
  assert.deepEqual(lines(log.out), expected);
  // Their last line, answered as the conversation ends: the ending is said already, the feeling is not.
  const said = await once({ before: SCENES.say.before, after: view(), calls: { say: null, conversationMessages: [], listen: { ...base, events: numbered([ENDED]) } } }, ['say', 'Bye']);
  assert.match(said.out, /the conversation is over\./);
  assert.equal(said.out.split(GOOD_TALK).length, 2, said.out);
});

test('town wait until lonely still works', async () => {
  const idle = { status: 'ok', cursor: 5, events: [], upTo: 5, more: false, held: 0, worldId: 'w1', inWorld: true };
  const r = await once({ before: view(), calls: { wait: { waiting: 'until you are lonely' }, listen: idle } }, ['wait', 'until', 'lonely', '--timeout', '1']);
  const { args } = r.seen.find((c) => c.fn === 'wait');
  assert.deepEqual([args.until, args.contract], ['lonely', '0.4.38']);
  assert.match(r.out, /^You wait until you are lonely\./);
});

// The causes that help does name, for nothing: how one slept, and a fire (town-b4k.12, first-day.test.mjs).
const FREE = /night on the ground lowers your mood|falling asleep close to a lit fire/;

test('help says what mood is made of and the three strengths in order, and names no cause', async () => {
  const needs = topicText('needs');
  // What dying does to a mood is told with the rest of dying (health.test.mjs).
  const said = needs.split(/\n\s*\n/).filter((p) => /\b(?:mood|feelings?)\b/.test(p) && !p.startsWith('Needs (') && !p.startsWith('A condition that kills')).join('\n').replace(/\s+/g, ' ');
  assert.match(said, /made of your feelings: each comes from something that happened to you, [^.]*and passes\./);
  assert.match(said, /from weakest to strongest: a little, somewhat, a lot\./);
  assert.match(said, /Company is not a need: going without it is felt in your mood\. So is hunger at its worst\./);
  const everywhere = [...Object.keys(TOPICS).map(topicText), ...Object.keys(COMMANDS).map(commandText)]
    .flatMap((p) => p.replace(/\s+/g, ' ').split(/(?<=[.:;]) /)).filter((x) => /\b(?:mood|feelings?)\b/i.test(x) && !FREE.test(x)).join('\n');
  // The bands of hunger, listed on the page of town character, are not a cause of anything there.
  for (const text of [said, everywhere.replace('hunger (fine, hungry, starving)', 'hunger')]) assert.doesNotMatch(text, /bread|\bbeds?\b|ground|talk|starving|lonely/i);
  // Company is no longer among the needs described.
  assert.match(needs, /You have two needs/);
  assert.doesNotMatch(needs, /lonel/i);
  for (const word of ['feelings', 'feeling', 'mood', 'company']) assert.equal((await once({ before: view() }, ['help', word])).out.trimEnd(), needs);
});
