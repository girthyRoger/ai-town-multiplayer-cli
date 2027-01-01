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
  assert.equal(own.seen.find((c) => c.fn === 'character').args.contract, '0.4.37');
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

const WORDS = 'Hypothermia, severe, from the cold. You are confused and slow. Worse than this, people collapse.';
const ILL = [{ name: 'hypothermia', stage: 'severe', from: 'the cold', text: WORDS }, { name: 'starvation', stage: 'minor', from: 'hunger', text: 'Starvation, minor, from hunger. Your stomach is empty.' }];

test('what the body suffers from is listed in status and in town character, and nothing is while there is none (town-0jt.5)', async () => {
  const status = async (conditions) => (await once({ before: view({ me: { needs: { hunger: 'starving', health: 'weak', conditions } } }) }, ['status'])).out;
  assert.match(await status(ILL), /; starving, weak\.\nBody:\n {2}Hypothermia, severe, from the cold\. .*\n {2}Starvation, minor, from hunger\. /);
  assert.doesNotMatch(await status([]), /Body:/);
  const { calls } = SCENES.character;
  const own = await once({ before: view(), calls: { character: { ...calls.character, health: { state: 'dying' }, collapsed: true, conditions: ILL } } }, ['character']);
  assert.match(own.out, /\nHealth: dying; you have collapsed\nBody:\n {2}Hypothermia, severe/);
});

test('conditions, collapsing and being carried are told in the server\'s words (town-0jt.5)', async () => {
  const texts = [`You have hypothermia: severe, from the cold.`, 'You have collapsed: you are too weak to stand.', 'You have come round, and can stand again.', "Moss collapsed at (9, 4), and can't get up.", 'Moss picked you up, and is carrying you.'];
  assert.deepEqual(await told({ kind: 'condition', condition: 'hypothermia', stage: 2, text: texts[0] }, { kind: 'collapsed', text: texts[1] }, { kind: 'cameRound', text: texts[2] }, { kind: 'collapseSeen', with: moss, what: 'collapsed', text: texts[3] }, { kind: 'lifted', by: moss, what: 'lifted', text: texts[4] }), texts);
});

test('collapsed, one is offered only what still works; someone collapsed is offered to be carried, and is put down with town put down (town-0jt.5)', async () => {
  const down = await once({ before: view({ me: { collapsed: true, carriedBy: 'Moss', needs: {} } }) }, ['status']);
  assert.equal(you(down), 'You: Ada, at (4, 4), collapsed, carried by Moss.');
  const next = down.out.slice(down.out.indexOf('Next:'));
  assert.doesNotMatch(next, /town (?:move|eat|sleep|drop|commit|chop) /);
  const beside = view();
  Object.assign(beside.players[0], { collapsed: true, actions: ['invite', 'carry'] });
  const seen = await once({ before: beside }, ['status']);
  assert.match(seen.out, /\n {2}Moss .*collapsed/);
  assert.match(seen.out, /town carry Moss +pick Moss up, who has collapsed, and carry them/);
  const lift = await once({ before: beside, calls: { lift: { did: 'lifted', with: 'Moss', text: 'You pick Moss up.' } } }, ['carry', 'Moss']);
  assert.match(lift.out, /^You pick Moss up\.\n/);
  assert.equal(lift.seen.find((c) => c.fn === 'lift').args.name, 'Moss');
  const carrying = view({ me: { carries: 'Moss', needs: {} } });
  assert.match((await once({ before: carrying }, ['status'])).out, /You: Ada, at \(4, 4\), doing nothing, carrying Moss\.[^]*town put down +lay Moss down where you are/);
  const laid = await once({ before: carrying, calls: { layDown: { did: 'laidDown', with: 'Moss', text: 'You put Moss down.' } } }, ['put', 'down']);
  assert.match(laid.out, /^You put Moss down\.\n/);
});

test('someone collapsed is offered to be fed, and laid in a bed next to one; the ill are offered to lie in (town-0jt.6)', async () => {
  const beside = view({ me: { carrying: { kind: 'bread', count: 2, told: '2 bread' }, needs: {} } });
  Object.assign(beside.players[0], { collapsed: true, liesIn: 'a bed', actions: ['invite', 'feed'] });
  const seen = (await once({ before: beside }, ['status'])).out;
  assert.match(seen, /\n {2}Moss .*collapsed, lying in a bed/);
  assert.match(seen, /town feed Moss +feed Moss, who has collapsed, one bread of yours/);
  const text = 'You feed Moss a bread.';
  for (const [typed, args] of [[['Moss'], { name: 'Moss' }], [['Moss', 'bread'], { name: 'Moss', food: 'bread' }], [['a', 'bread', 'to', 'Moss'], { name: 'Moss', food: 'bread' }], [['Moss', 'some', 'fish', 'tacos'], { name: 'Moss', food: 'fish tacos' }], [[], {}]]) {
    const fed = await once({ before: beside, calls: { feed: { did: 'fed', with: 'Moss', food: 'bread', text } } }, ['feed', ...typed]);
    const { name, food } = fed.seen.find((c) => c.fn === 'feed').args;
    assert.deepEqual([fed.out.split('\n')[0], name, food], [text, args.name, args.food]);
  }
  const bed = { id: 'bed:1', kind: 'bed', state: 'free', distance: 1, direction: 'north', actions: [] };
  const carrying = view({ me: { carries: 'Moss', needs: {} }, things: [bed] });
  assert.match((await once({ before: carrying }, ['status'])).out, /town put down bed +lay Moss in the bed next to you\n.*town put down +lay Moss down where you are/);
  const laid = await once({ before: carrying, calls: { layDown: { did: 'laidDown', with: 'Moss', bed: 'bed', text: 'You lay Moss in a bed.' } } }, ['put', 'down', 'bed']);
  assert.equal(laid.seen.find((c) => c.fn === 'layDown').args.bed, true);
  const ill = (stage) => once({ before: view({ me: { needs: { conditions: [{ name: 'frostbite in the hands', stage, text: 'Frostbite.' }] } }, things: [{ ...bed, actions: ['sleep'] }] }) }, ['status']);
  assert.match((await ill('moderate')).out, /town sleep +lie down in the bed next to you, as you are ill/);
  assert.doesNotMatch((await ill('minor')).out, /town sleep/);
  assert.equal(you(await once({ before: view({ me: { collapsed: true, liesIn: 'a bed', needs: {} } }) }, ['status'])), 'You: Ada, at (4, 4), collapsed, lying in a bed.');
});

test('help: what a body suffers from, what it takes, collapsing, and what dying takes and keeps; rules only (town-0jt.1, town-0jt.5)', async () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  const needs = flat(topicText('needs'));
  for (const rule of [
    'minor, moderate, severe or extreme.', 'Starvation comes of an empty stomach, awake or asleep: severe after about a town day of it, and death after about two.', 'Once you eat it falls again',
    'you cannot fell, mine or build, nor carry anyone.', 'You can still walk, eat, cook, trade and talk.', 'It stands still while you are away.', 'can look, listen and speak, and nothing else.', 'Nobody can take anything from you.',
    'A condition that kills ends in death if it goes on past extreme.', 'It loses its coins: they are gone, and nobody gets them.', 'for anyone to pick up',
    'It keeps its name, look, description and memories, its store in the chest, what the town keeps for it at the board, and its debts',
    'It is in the town again at once', 'Its needs and its body are those of someone new to the town, and the feelings it had are gone. It is still used to the life it lived.', 'Whoever could see it is told that it died.',
  ]) assert.ok(needs.includes(rule), rule);
  const body = TOPICS.needs.body.join('\n');
  const own = body.slice(body.indexOf('Your body: '), body.indexOf('You also have a mood'));
  assert.doesNotMatch(own, /\b(?:should|better|best|worth|try to|tip:|recommend|goal|aim|win|rich|safe|avoid|careful|must|soon)\b|%/i);
  assert.ok(flat(TOPICS.play.body.join(' ')).includes('Starving for two town days kills you: your character dies, and is in the town again without its coins and what it carried (town help needs).'));
  assert.ok(flat(commandText('character')).includes('health (healthy, weak, dying)'));
  assert.ok(NEWS.find(([v]) => v === '0.17')[1].some(([name]) => name === 'Health'));
  assert.ok(indexText().trimEnd().split('\n').length <= 48);
});
