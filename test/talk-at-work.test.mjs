// Talking while at work (server 0.19.2): who is at work stays there and goes on, and the other comes to them. The server words it; the CLI
// says nobody walks who doesn't, and says it as before where a server sends no words. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { idle, run, standin, view } from '../tools/standin.mjs';
import { COMMANDS, TOPICS } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return r; };
const next = (r) => r.out.split('\nNext:\n')[1].trimEnd().split('\n').map((l) => l.trim().split(/\s{3,}/));
const Moss = { playerId: 'p:2', name: 'Moss' };
const COMING = 'fishing, and Moss is walking over to talk with you';
const doing = (text, kind = 'talking') => ({ me: { doing: { kind, text } } });
const accepted = (text, role = 'invitee') => view({ ...doing(text), conversation: { id: 'c:2', state: 'accepted', role, with: Moss, messages: [] } });
const invited = view({ ...doing('fishing', 'fishing'), invites: [{ id: 'c:2', with: Moss, at: 1 }] });
const accept = (text, after) => once({ before: invited, after, calls: { accept: { id: 'c:2', name: 'Moss', ...(text ? { text } : {}) }, listen: idle } }, ['accept']);

test('town accept says in the server\'s words who walks and who goes on with their work', async () => {
  const stays = await accept('Moss walks over to you, and you go on fishing.', accepted(COMING));
  assert.equal(stays.out.split('\n')[0], "Accepted Moss's invite. Moss walks over to you, and you go on fishing. You are talking once you meet; Moss speaks first.");
  assert.match(stays.out, new RegExp(`^You: Ada, at \\(4, 4\\), ${COMING}`, 'm'));
  assert.deepEqual(next(stays).filter(([command]) => /wait|stop|leave/.test(command)), [['town wait', 'block until you meet'], ['town stop', 'stop fishing'], ['town leave', 'call it off']]);
  const near = await accept('You can talk from where you are, and you go on fishing.', view({ ...doing('fishing, talking with Moss'), conversation: { id: 'c:2', state: 'talking', role: 'invitee', with: Moss, messages: [] } }));
  assert.equal(near.out.split('\n')[0], "Accepted Moss's invite. You can talk from where you are, and you go on fishing.");
  // An older server says nothing of it, and walks both.
  const older = await accept(undefined, accepted('walking over to talk with Moss'));
  assert.equal(older.out.split('\n')[0], "Accepted Moss's invite. You are walking to each other, and are talking once you meet; Moss speaks first.");
});

test('town accept shows the refusal of one who is at work too, with both commands it names', async () => {
  const refuse = "You can't accept Moss's invite: you are fishing and Moss is baking, too far apart to talk. One of you has to stop and walk over: town stop, then town accept Moss.";
  const r = await once({ before: invited, calls: { accept: { refuse } } }, ['accept']);
  assert.equal(r.code, 1);
  assert.equal(r.err.split('\n')[0], `error: ${refuse}`);
  assert.match(r.err, /^hint: town stop/m);
});

test('town status, and what is refused meanwhile, say who walks to whom', async () => {
  const mine = await once({ before: accepted(COMING, 'inviter') }, ['status']);
  assert.match(mine.out, new RegExp(`^Conversation: Moss accepted your invite; you are ${COMING}\\.$`, 'm'));
  const theirs = await once({ before: accepted('walking over to talk with Moss') }, ['status']);
  assert.match(theirs.out, /^Conversation: You accepted Moss's invite; you are walking over to talk with Moss\.$/m);
  assert.match((await once({ before: accepted(COMING) }, ['move', '10', '12'])).err, /^error: Moss is walking over to you, so you cannot walk elsewhere\./);
  assert.match((await once({ before: accepted('walking over to talk with Moss') }, ['move', '10', '12'])).err, /^error: You are walking over to Moss, so/);
});

test('someone in view at work and in a conversation is shown with both', async () => {
  const shown = async (p) => (await once({ before: view({ players: [{ playerId: 'p:2', name: 'Moss', distance: 1, direction: 'north', relationship: 'stranger', activity: 'fishing', ...p }] }) }, ['status'])).out;
  assert.match(await shown({ status: 'accepted', withName: 'Rosa' }), /about to talk with Rosa, fishing/);
  assert.match(await shown({ status: 'accepted', withName: 'you' }), /about to talk with you, fishing/);
  assert.match(await shown({ status: 'talking', withName: 'you' }), /talking with you, fishing/);
  assert.match(await shown({ status: 'talking', withName: 'Rosa' }), /talking with Rosa, fishing/);
});

test('town invite from work says that you go on with it, and not that you walk', async () => {
  const invite = (text) => once({ before: view(doing('fishing', 'fishing')), after: view({ ...doing(text, 'inviting'), myInvite: { id: 'c:1', with: Moss, at: 1 } }), calls: { invite: { name: 'Moss', playerId: 'p:2' }, listen: idle } }, ['invite', 'Moss']);
  assert.equal((await invite("fishing, waiting for Moss's answer")).out.split('\n')[0], 'Invited Moss. Moss has a minute to answer, and you go on fishing meanwhile.');
  assert.equal((await invite("waiting for Moss's answer")).out.split('\n')[0], 'Invited Moss. Moss has a minute to answer, and you walk over to them meanwhile.');
});

test('the news of a yes is told in the server\'s words', async () => {
  const told = async (more) => {
    const event = { seq: 6, at: 1, wakes: true, kind: 'accepted', conversationId: 'c:1', with: Moss, ...more };
    const wake = { reasons: [], why: [event], more: [], heard: [], talking: [], needs: {}, effects: [] };
    return (await once({ before: view(), calls: { listen: (args) => (args.done ? idle : { ...idle, events: [event], upTo: 6, wake }) } }, ['wait', '--timeout', '1'])).out;
  };
  assert.match(await told({ here: true, text: 'Moss accepted your invite. Moss walks over to you, and you go on fishing.' }), /Moss accepted your invite\. Moss walks over to you, and you go on fishing\./);
  assert.match(await told({}), /Moss accepted your invite; you are walking to each other\./);
});

test('town stop at work in a conversation waits until the work has stopped, and leaves the talk', async () => {
  const talk = (text) => view({ ...doing(text), conversation: { id: 'c:2', state: 'talking', role: 'invitee', with: Moss, messages: [] } });
  const r = await once({ before: talk('fishing, talking with Moss'), after: talk('talking with Moss'), calls: { stop: null } }, ['stop']);
  assert.match(r.out, /^Stopped at \(4, 4\)\.\n[\s\S]*^You: Ada, at \(4, 4\), talking with Moss/m);
});

test('help says that a conversation ends no work but that on the soil', () => {
  for (const name of ['fish', 'chop', 'cook', 'mill', 'make', 'build', 'mine']) assert.doesNotMatch(COMMANDS[name].happens.join(' '), /\btalk or|talked|accepting one does/, name);
  assert.match(COMMANDS.till.happens.join(' '), /move, talk or town stop/);
  assert.match(TOPICS.conversations.body.join('\n'), /stays and goes on with it, and the other walks over to them/);
});
