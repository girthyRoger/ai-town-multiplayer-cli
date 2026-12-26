// Day, night and rest in the CLI (epic town-4rn in the server repository): town sleep, town door,
// town stop while asleep, what status shows of energy, the time of day and a room, what Next
// offers, and the sentence each new event gets. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standin, run, view } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const HOUSE = { id: 'west-house', name: 'the west house' };
const doorIn = { id: 'door:west-house:in', kind: 'door', state: 'in', leadsTo: 'the west house', distance: 1, direction: 'north', actions: ['door'] };
const doorOut = { id: 'door:west-house:out', kind: 'door', state: 'out', leadsTo: 'the town', distance: 1, direction: 'south', actions: ['door'] };
const bed = (n, over = {}) => ({ id: `bed:west-house:${n}`, kind: 'bed', state: 'free', distance: 3 + n, direction: 'north', actions: ['sleep'], ...over });
// The room as look shows it: its beds and its door, nobody, no places.
const room = (over = {}) => view({
  players: [], places: [], time: { phase: 'evening' },
  things: [doorOut, bed(0), bed(1, { state: 'taken', sleeper: 'Moss', actions: [] })],
  ...over,
  me: { position: { x: 79, y: 8 }, inside: HOUSE, needs: { hunger: 'fine', social: 'fine', energy: 'tired' }, ...over.me },
});
const once = async (scene, argv) => {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  const seen = s.seen;
  s.close();
  return { ...r, seen };
};

test('town door goes through and shows what is in view on the other side', async () => {
  const going = await once({ before: view({ things: [doorIn], time: { phase: 'evening' } }), after: room(), calls: { door: { way: 'in', place: 'the west house' } } }, ['door']);
  assert.equal(going.code, 0, going.err);
  assert.equal(going.out, [
    'You go into the west house.',
    'You: Ada, at (79, 8) inside the west house, doing nothing; tired.',
    'Time: evening.',
    'In view:',
    '  (no people)',
    '  door   1 cell south    leads out to the town',
    '  bed    3 cells north   free',
    '  bed    4 cells north   taken: Moss is asleep in it',
    '  (you are inside the west house: you see only this room; its door leads out)',
    'Next:',
    '  town door           go through the door: it leads out to the town',
    '  town move bed       walk to the free bed, 3 cells north',
    '  town sleep          sleep on the ground, where you stand (a poor rest)',
    '  town move <x> <y>   walk to any cell',
    '  town wait           block until something happens; this keeps you in the town',
    '',
  ].join('\n'));

  const coming = await once({ before: room(), after: view({ things: [doorIn], time: { phase: 'night' } }), calls: { door: { way: 'out', place: 'the west house' } } }, ['door']);
  assert.match(coming.out, /^You come out of the west house\.\nYou: Ada, at \(4, 4\), doing nothing; hungry\.\nTime: night\.\nIn view:\n  Moss /);
  assert.match(coming.out, /\n  door +1 cell north +leads into the west house\n/);
  assert.match(coming.out, /\n  town door +go through the door: it leads into the west house\n/);

  // Refused by the town: its own words, and the walk to a door as the hint.
  const none = await once({ before: view(), calls: { door: { refuse: "You're not next to a door. town move door walks to the nearest one in view." } } }, ['door']);
  assert.equal(none.code, 1);
  assert.match(none.err, /^error: You're not next to a door\./);
  // A crowded doorway: the door was used, and the player is still where they were.
  const crowded = await once({ before: view({ things: [doorIn] }), calls: { door: { way: 'in', place: 'the west house' } } }, ['door']);
  assert.equal(crowded.code, 1);
  assert.match(crowded.err, /^error: You did not get through the door into the west house: the doorway is crowded\./);
});

test('town sleep says where; town stop gets a sleeper up; a sleeper is offered only waking', async () => {
  const asleep = (on, text) => room({ me: { asleep: true, sleepingOn: on, canGetUp: true, doing: { kind: 'asleep', text } } });
  const inBed = await once({ before: room({ things: [doorOut, bed(0, { distance: 1 })] }), after: asleep('bed', 'asleep in a bed'), calls: { sleep: { on: 'bed', where: 'in a bed', already: false } } }, ['sleep']);
  assert.equal(inBed.code, 0, inBed.err);
  assert.equal(inBed.out, [
    'You go to sleep in a bed. You wake when you are rested, or when you become starving, weak or dying; town stop gets you up sooner.',
    'You: Ada, at (79, 8) inside the west house, asleep in a bed; tired.',
    'Next:',
    '  town wait        block until you wake up',
    '  town stop        get up now',
    '  town character   how you are',
    '',
  ].join('\n'));
  // Answered as if on the ground, a step from the bed: what is said is where you do sleep.
  const late = await once({ before: room(), after: asleep('bed', 'asleep in a bed'), calls: { sleep: { on: 'ground', where: 'on the ground', already: false } } }, ['sleep']);
  assert.match(late.out, /^You go to sleep in a bed\. [^]*, asleep in a bed; tired\.\n/);

  const ground = await once({ before: view(), after: view({ me: { asleep: true, sleepingOn: 'ground', canGetUp: false, doing: { kind: 'asleep', text: 'asleep on the ground' } } }), calls: { sleep: { on: 'ground', where: 'on the ground', already: false } } }, ['sleep', '--because', 'worn out']);
  assert.match(ground.out, /^You go to sleep on the ground\./);
  assert.deepEqual(ground.seen.find((c) => c.fn === 'sleep').args.because, 'worn out');
  // Collapsed and still spent: getting up is not offered.
  assert.doesNotMatch(ground.out, /\n  town stop/);
  const again = await once({ before: asleep('bed', 'asleep in a bed'), calls: { sleep: { on: 'bed', where: 'in a bed', already: true } } }, ['sleep']);
  assert.match(again.out, /^You are already asleep in a bed\.\n/);

  const up = await once({ before: asleep('bed', 'asleep in a bed'), after: room({ things: [doorOut, bed(0, { distance: 1 })] }), calls: { stop: null } }, ['stop']);
  assert.equal(up.code, 0, up.err);
  assert.match(up.out, /^You get up\.\nYou: Ada, at \(79, 8\) inside the west house, doing nothing; tired\.\nNext:\n/);
  // Tired, next to a free bed: sleeping in it is offered, and not the ground.
  assert.match(up.out, /\n  town sleep +sleep in the bed next to you\n/);
  assert.doesNotMatch(up.out, /on the ground/);
  // Not tired: sleep is not offered at all.
  const rested = await once({ before: room({ me: { needs: { hunger: 'fine', social: 'fine', energy: 'fine' } } }) }, ['status']);
  assert.doesNotMatch(rested.out, /town sleep|town move bed/);
});

test('status in a room names it and leaves the map out; a cell in the room can be walked to', async () => {
  const status = await once({ before: room() }, ['status']);
  assert.match(status.out, /^You: Ada, at \(79, 8\) inside the west house, doing nothing; tired\.\nTime: evening\.\n/);
  assert.doesNotMatch(status.out, /the map is/);
  // x 79 is past the town's 64 columns: in a room the town's size is not what limits a walk.
  const walk = await once({ before: room(), after: room({ me: { moving: true, destination: { x: 79, y: 6 } } }), calls: { move: { reachable: true, destination: { x: 79, y: 6 } } } }, ['move', '79', '6']);
  assert.equal(walk.code, 0, walk.err);
  assert.match(walk.out, /^Walking to \(79, 6\)\./);
  const outside = await once({ before: view() }, ['move', '79', '6']);
  assert.match(outside.err, /^error: \(79, 6\) is off the map/);
  // Someone asleep in view shows as asleep.
  const sleeper = await once({ before: view({ players: [{ playerId: 'p:2', name: 'Moss', position: { x: 5, y: 4 }, distance: 1, direction: 'east', status: 'free', asleep: true, movement: { kind: 'standing' }, actions: [] }] }) }, ['status']);
  assert.match(sleeper.out, /\n  Moss +1 cell east +asleep\n/);
});

test('each event of day, night and rest has its own sentence', async () => {
  const events = [
    { kind: 'energy', state: 'tired', text: 'You are tired. Sleeping restores you: town sleep.' },
    { kind: 'energy', state: 'exhausted' },
    { kind: 'fellAsleep', on: 'ground', text: 'You are exhausted and fall asleep where you stand.' },
    { kind: 'wokeUp', reason: 'rested', phase: 'night', text: 'You wake up rested. It is still night.' },
    { kind: 'timeOfDay', phase: 'night', text: 'Night has fallen.' },
    { kind: 'timeOfDay', phase: 'morning' },
    { kind: 'door', with: { name: 'Moss' }, way: 'in', seen: 'leaving', place: 'the west house', direction: 'north', cells: 3, text: 'Moss goes into the west house.' },
    { kind: 'activityChanged', with: { name: 'Rosa' }, activity: 'asleep', direction: 'east', cells: 2 },
    { kind: 'activityChanged', with: { name: 'Rosa' }, activity: 'standing', was: 'asleep', direction: 'east', cells: 2 },
    { kind: 'ended', with: { name: 'Rosa' }, reached: 'talking', reason: 'asleep', by: 'them' },
    { kind: 'somethingNew', text: 'The bell rings. town look shows more.' },
    { kind: 'somethingElse' },
  ].map((e, i) => ({ seq: i + 1, at: Date.UTC(2026, 11, 15, 14, 0, i), wakes: true, ...e }));
  const r = await once({ before: view(), calls: { listen: (args) => (args.done ? { status: 'ok', events: [], upTo: events.length, worldId: 'w1', inWorld: true }
    : { status: 'ok', events, upTo: events.length, worldId: 'w1', inWorld: true, wake: { reasons: ['salient'], why: events, more: [], heard: [], talking: [], needs: { hunger: 'fine', social: 'fine', energy: 'exhausted' } } }) } }, ['wait', '--timeout', '1']);
  assert.equal(r.code, 0, r.err);
  const said = r.out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+  /, ''));
  assert.deepEqual(said, [
    'You are tired. Sleeping restores you: town sleep.',
    'You are exhausted.',
    'You are exhausted and fall asleep where you stand.',
    'You wake up rested. It is still night.',
    'Night has fallen.',
    'It is morning.',
    'Moss goes into the west house (3 cells north).',
    'Rosa (2 cells east) fell asleep.',
    'Rosa (2 cells east) woke up.',
    'Rosa fell asleep; the conversation ended.',
    // A kind from a newer server: its own sentence, in this CLI's words; without one, the kind.
    'The bell rings. town status shows more.',
    'Something happened (somethingElse).',
  ]);
  assert.match(r.out, /\nYou: Ada, at \(4, 4\), doing nothing; exhausted\.\n/);
});
