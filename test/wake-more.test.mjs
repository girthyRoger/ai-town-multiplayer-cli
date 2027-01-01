// What a wake says of the events past those it names, and of an invite that a door ended (server 0.18.1).
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const once = async (scene, argv) => { const s = await standin(scene); const r = await run(town, s.home, argv); s.close(); return r; };
const woken = (events, more = []) => once({ before: view(), calls: { listen: (args) => (args.done ? { status: 'ok', events: [], upTo: 9 }
  : { status: 'ok', cursor: 5, upTo: 9, more: false, worldId: 'w1', inWorld: true, events, wake: { reasons: ['salient'], why: events, more, heard: [], talking: [], needs: {}, effects: [] } }) } }, ['wait', '--timeout', '1']);
const also = async (more) => { const r = await woken([], more); assert.equal(r.code, 0, r.err); return /\n?Also: (.*)\.\n/.exec(r.out.replace(/^ +/gm, ''))[1].split('; '); };

// Every kind of event a player can be told: those about someone or something, by name, and those about the player alone.
// Not `overheard` and `talkingNearby`, which a wake tells under Heard.
const NAMED = ['fed', 'inView', 'outOfView', 'activityChanged', 'thingChanged', 'seen', 'notThere', 'door', 'deathSeen', 'collapseSeen', 'lifted', 'draughtsNews', 'message', 'invited', 'accepted', 'talking', 'quiet', 'partnerLeft', 'memberLeft',
  'joining', 'joined', 'joinEnded', 'ended', 'tradeOffer', 'tradeDone', 'tradeOver', 'debt', 'treat'];
const OWN = ['hunger', 'warmth', 'winterNews', 'health', 'condition', 'collapsed', 'cameRound', 'social', 'energy', 'mood', 'usedTo', 'practice', 'feeling', 'died', 'fainted', 'woke', 'fellAsleep', 'wokeUp', 'timeOfDay', 'removed', 'admitted', 'waitEnded', 'arrived', 'stopped', 'stoppedEating',
  'tilled', 'planted', 'watered', 'harvested', 'milled', 'baked', 'cooked', 'fished', 'caught', 'chopped', 'treeGrew', 'ateBread', 'ateCookedFish', 'ateFood', 'spoiled', 'storeSpoiled', 'keptSpoiled', 'draughts', 'chapter', 'notDone', 'toolWorn', 'toolBroke', 'worked', 'withered', 'merchant', 'merchantPlays'];

test('every kind of event has its words where a wake only counts it', async () => {
  const source = fs.readFileSync(town, 'utf8');
  const worded = source.slice(source.indexOf('function eventText('), source.indexOf('// A newcomer\'s way into a group ended'));
  const known = [...worded.matchAll(/case '(\w+)'/g)].map((m) => m[1]).filter((k) => !['overheard', 'talkingNearby'].includes(k));
  assert.deepEqual(known.filter((k) => ![...NAMED, ...OWN].includes(k)), []);
  for (const [i, said] of (await also(NAMED.map((kind, i) => ({ kind, names: [`Name${i}`], others: 2 })))).entries()) assert.match(said, new RegExp(`^Name${i} and 2 others [a-z]+`), NAMED[i]);
  // Those told alike are told once. A server before 0.18.1 counts them as others.
  for (const others of [0, 1]) for (const said of await also(OWN.map((kind) => ({ kind, names: [], others })))) {
    assert.match(said, / /);
    assert.doesNotMatch(said, /other|someone|something else/);
  }
  assert.deepEqual(await also([{ kind: 'feeling', names: [], others: 1 }, { kind: 'mood', names: [], others: 1 }, { kind: 'seen', names: ['the fire pit by the lake'], others: 0 }, { kind: 'aNewKind', names: [], others: 1 }]),
    ['you have a new feeling', 'your mood changed', 'the fire pit by the lake came into view', 'something else happened']);
});

test('an invite that ended as one of the two went through a door says so, and not that they left the town', async () => {
  const ended = (role, seq) => ({ seq, at: 1, wakes: true, kind: 'ended', with: { name: 'Rowan' }, role, reached: 'invited', reason: 'left', by: 'them', afterLeave: null });
  const { out } = await woken([ended('inviter', 6), ended('invitee', 7)]);
  assert.match(out, /Rowan went through a door, so your invite to Rowan was closed\.\n.*Rowan went through a door, so Rowan's invite to you was closed\./);
  const last = async (by) => (await once({ before: view({ lastConversation: { id: 'c:1', with: { name: 'Rowan' }, role: 'invitee', reached: 'invited', reason: 'left', by, numMessages: 0 } }) }, ['status'])).out;
  assert.match(await last('you'), /Your last: Rowan's invite, 0 messages, you went through a door\./);
  assert.match(await last('them'), /Your last: Rowan's invite, 0 messages, Rowan went through a door\./);
});

test('the walk offered to tilled soil is to your own field, before a nearer one of someone else\'s', async () => {
  const field = (id, distance, mine) => ({ id, kind: 'tilled soil', state: 'tilled', tiles: 1, states: { bare: 1 }, mine, owner: mine ? 'Ada' : 'Moss', text: `${mine ? 'Your' : "Moss's"} field, 1 cell: 1 bare.`, distance, direction: 'east', actions: [], plots: [] });
  const { out } = await once({ before: view({ things: [field('soil:7,4', 3, false), field('soil:12,4', 8, true)] }) }, ['status']);
  assert.match(out, /\n  town move tilled soil +walk there, 8 cells east\n/);
});
