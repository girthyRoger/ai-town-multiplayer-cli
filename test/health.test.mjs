// Health and dying in the CLI (town-0jt.1 in the server repository): the word in status and town character, each change of it,
// dying, seeing someone die, what ends with it, and the rules in help. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIED, SCENES, idle, run, standin, talking, view } from '../tools/standin.mjs';
import { NEWS, TOPICS, commandText, indexText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return { ...r, seen: s.seen }; };
const you = (r) => r.out.split('\n').find((l) => l.startsWith('You: '));
const moss = { playerId: 'p:2', name: 'Moss' };
const rosa = { playerId: 'p:3', name: 'Rosa' };
/** The lines of town log for these events, without number and time. */
const told = async (...events) => {
  const r = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events: events.map((e, i) => ({ seq: i + 1, at: 1, ...e })) } } }, ['log']);
  assert.equal(r.code, 0, r.err);
  return r.out.split('\n').filter((l) => /#\d+ /.test(l)).map((l) => l.replace(/^.*?\d\d:\d\d:\d\d\s+/, ''));
};

test('status shows weak or dying beside the needs, and nothing while healthy; town character always (town-0jt.1 criteria 1, 6)', async () => {
  const line = async (needs, over = {}) => you(await once({ before: view({ ...over, me: { ...over.me, needs } }) }, ['status']));
  assert.equal(await line({ hunger: 'starving', health: 'weak', energy: 'tired', mood: 'low' }), 'You: Ada, at (4, 4), doing nothing; starving, weak, tired, low.');
  assert.equal(await line({ hunger: 'starving', health: 'dying' }), 'You: Ada, at (4, 4), doing nothing; starving, dying.');
  assert.equal(await line({ hunger: 'fine', health: 'healthy' }), 'You: Ada, at (4, 4), doing nothing.');
  // During a conversation, as the server sends it then.
  assert.equal(await line({ health: 'dying' }, talking()), 'You: Ada, at (4, 4), talking with Moss; dying.');
  const { calls } = SCENES.character;
  const own = await once({ before: view(), calls: { character: { ...calls.character, hunger: { state: 'starving' }, health: { state: 'weak' }, energy: { state: 'fine' } } } }, ['character']);
  assert.match(own.out, /\nHunger: starving\nHealth: weak\nEnergy: fine\n/);
  assert.equal(own.seen.find((c) => c.fn === 'character').args.contract, '0.4.20');
  // Someone without health (built from a town that sends none): no line for it.
  assert.doesNotMatch((await once(SCENES.character, ['character'])).out, /Health/);
});

test('each change of it is told, in the log and as what a wake adds (town-0jt.1 criterion 6)', async () => {
  const texts = ['You are weak.', 'You are dying.', 'You are no longer dying. You are weak.', 'You are healthy again.'];
  assert.deepEqual(await told(...texts.map((text) => ({ kind: 'health', state: 'weak', was: 'healthy', text }))), texts);
  const weak = { seq: 6, at: 1, kind: 'health', state: 'weak', was: 'healthy', text: texts[0], wakes: true };
  const wake = { reasons: ['breakThrough'], why: [weak], more: [{ kind: 'health', names: [], others: 0 }, { kind: 'died', names: [], others: 0 }, { kind: 'deathSeen', names: ['Moss'], others: 0 }], heard: [], talking: [], needs: { hunger: 'starving', health: 'weak' }, effects: [] };
  const r = await once({ before: view(), calls: { listen: (args) => (args.done ? idle : { ...idle, events: [weak], upTo: 6, wake }) } }, ['wait', '--timeout', '1']);
  assert.match(r.out, /Woken: something you can't ignore\.\n.*You are weak\.\n {2}Also: your health changed; you died; Moss died\.\n/);
  assert.match(you(r), /; starving, weak\.$/);
});

test('dying is told in a wake: why, what is lost and kept, and where one is (town-0jt.1 criteria 7 to 10)', async () => {
  const r = await once(SCENES['a death'], ['wait', '--timeout', '1']);
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes(DIED.text), r.out);
  assert.equal(you(r), 'You: Ada, at (30, 12), doing nothing.');
});

test('someone in view who died, and what ended with it (town-0jt.1 criteria 11, 12)', async () => {
  const ended = (over) => ({ kind: 'ended', conversationId: 'c:1', with: moss, reason: 'died', by: 'them', byName: 'Moss', numMessages: 2, ...over });
  assert.deepEqual(await told(
    { kind: 'deathSeen', with: moss, direction: 'east', cells: 3, text: 'Moss died.' },
    { kind: 'deathSeen', with: moss, direction: 'east', cells: 0, text: 'Moss died.' },
    ended({ reached: 'talking', role: 'inviter' }),
    ended({ reached: 'invited', role: 'inviter' }),
    ended({ reached: 'invited', role: 'invitee' }),
    ended({ reached: 'talking', role: 'inviter', group: true }),
    { kind: 'memberLeft', with: moss, reason: 'died', members: [rosa] },
    { kind: 'joinEnded', with: moss, reason: 'died', via: 'joinIn', members: [rosa] },
    { kind: 'tradeOver', with: moss, how: 'died', by: 'them', text: 'Your offer to Moss of 1 coin for 2 wheat is over: Moss died.' },
  ), [
    'Moss died (3 cells east).',
    'Moss died (right here).',
    'Moss died; the conversation ended.',
    'Moss died, so your invite to Moss was closed.',
    "Moss died, so Moss's invite to you was closed.",
    'Moss died, so the conversation has ended.',
    'Moss died and is out of the conversation; still talking: Rosa.',
    "Moss died on the way and won't join.",
    'Your offer to Moss of 1 coin for 2 wheat is over: Moss died.',
  ]);
  const last = (by) => once({ before: view({ lastConversation: { id: 'c:0', with: moss, members: [moss], reached: 'talking', role: 'inviter', reason: 'died', by, byName: by === 'you' ? undefined : 'Moss', numMessages: 4 } }) }, ['status']);
  assert.match((await last('them')).out, /a conversation with Moss, 4 messages, Moss died/);
  assert.match((await last('you')).out, /a conversation with Moss, 4 messages, you died/);
});

test('a town without health is one to update: exit 3 (town-0jt.1 criterion 13)', async () => {
  const r = await once({ before: view(), served: ['0.4.14', '0.3.0', '0.2.1'] }, ['status']);
  assert.deepEqual([r.code, r.out], [3, '']);
});

test('help: what health is, when it moves, what dying takes and keeps; rules only (town-0jt.1)', async () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  const needs = flat(topicText('needs'));
  for (const rule of [
    'Health: healthy, weak, dying. It falls while you are starving, awake or asleep: from full to none in two town days.',
    'While you are hungry it stays as it is.', 'It comes back while your hunger is fine: from none to full in two town days.', 'It stands still while you are away.',
    'With no health left your character dies.', 'It loses its coins: they are gone, and nobody gets them.', 'for anyone to pick up',
    'It keeps its name, look, description and memories, its store in the chest, what the town keeps for it at the board, and its debts',
    'It is in the town again at once', 'Its needs and its health are those of someone new to the town, and the feelings it had are gone. It is still used to the life it lived.', 'Whoever could see it is told that it died.',
  ]) assert.ok(needs.includes(rule), rule);
  const body = TOPICS.needs.body.join('\n');
  const own = body.slice(body.indexOf('Health: healthy'), body.indexOf('You also have a mood'));
  assert.doesNotMatch(own, /\b(?:should|better|best|worth|try to|tip:|recommend|goal|aim|win|rich|safe|avoid|careful|must|soon)\b/i);
  assert.ok(flat(TOPICS.play.body.join(' ')).includes('While you are starving your health falls; with none left your character dies, and is in the town again without its coins and what it carried (town help needs).'));
  assert.ok(flat(commandText('character')).includes('health (healthy, weak, dying)'));
  assert.ok(NEWS.find(([v]) => v === '0.17')[1].some(([name]) => name === 'Health'));
  assert.ok(indexText().trimEnd().split('\n').length <= 48);
});
