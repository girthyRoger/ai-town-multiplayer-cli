// Mood in the CLI (town-eno.1 in the server repository): the word beside the needs, the sentence of
// each event that tells of it, and help that says it exists and nothing of what moves it.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEELINGS, SCENES, farm, standin, run, view } from '../tools/standin.mjs';
import { COMMANDS, TOPICS, commandText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const WORDS = ['miserable', 'low', 'neutral', 'content', 'happy'];
const once = async (scene, argv) => {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  const seen = s.seen;
  s.close();
  return { ...r, seen };
};
const feeling = (mood, needs = {}) => view({ me: { needs: { hunger: 'fine', social: 'fine', energy: 'fine', mood, ...needs } } });
const sheet = (mood) => ({ before: view(), calls: { character: { ...SCENES.character.calls.character, energy: { state: 'fine' }, mood } } });
const lines = (out) => out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+  /, ''));

test('status shows the word after the needs, and leaves neutral out as it does fine; character always shows it', async () => {
  for (const word of WORDS) {
    const status = await once({ before: feeling(word) }, ['status']);
    assert.equal(status.code, 0, status.err);
    assert.equal(status.out.split('\n')[0], `You: Ada, at (4, 4), doing nothing${word === 'neutral' ? '' : `; ${word}`}.`);
    assert.match((await once(sheet({ state: word }), ['character'])).out, new RegExp(`\\nEnergy: fine\\nMood: ${word}\\nDoing: `));
  }
  const both = await once({ before: feeling('low', { hunger: 'hungry', energy: 'tired' }) }, ['status']);
  assert.match(both.out, /^You: Ada, at \(4, 4\), doing nothing; hungry, tired, low\.\n/);
  // A mood offers nothing: Next is what it would be without one.
  const next = (out) => out.slice(out.indexOf('\nNext:\n'));
  assert.equal(next((await once({ before: feeling('miserable') }, ['status'])).out), next((await once({ before: feeling('neutral') }, ['status'])).out));
  // --json gives the word as the server sends it, neutral too.
  assert.equal(JSON.parse((await once({ before: feeling('neutral') }, ['status', '--json'])).out).me.needs.mood, 'neutral');
  assert.deepEqual(JSON.parse((await once(sheet({ state: 'low' }), ['character', '--json'])).out).mood, { state: 'low' });
});

test('what life you are used to is one line with the mood, in the server\'s words, and its change is told as sent (town-eno.20)', async () => {
  const usedTo = { state: 'simple', text: 'You are used to a simple life.' };
  const seen = feeling('neutral');
  seen.me.usedTo = usedTo;
  seen.me.feelings = [FEELINGS.ateBread];
  assert.match((await once({ before: seen }, ['status'])).out, /doing nothing\.\nYou are used to a simple life\.\nFeelings:\n/);
  const c = sheet({ state: 'content' });
  c.calls.character = { ...c.calls.character, usedTo, feelings: [FEELINGS.ateBread] };
  assert.match((await once(c, ['character'])).out, /\nMood: content\nYou are used to a simple life\.\nFeelings:\n/);
  assert.doesNotMatch((await once({ before: feeling('content') }, ['status'])).out, /used to/);

  const text = 'You have got used to a simpler life.';
  const events = [{ seq: 1, at: Date.UTC(2026, 11, 22, 14), wakes: false, kind: 'usedTo', state: 'simple', text }];
  assert.deepEqual(lines((await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events } } }, ['log'])).out), [text]);
});

test('help says that one gets used to living well, and that it passes slowly', () => {
  const needs = topicText('needs').replace(/\s+/g, ' ');
  assert.match(needs, /You also get used to living well\. .* that passes too, but slowly, over many days/);
  assert.doesNotMatch(needs, /\d+ ?%|zero point|standard of living/);
});

test('without a mood (none yet, or during a conversation) nothing is said of it', async () => {
  for (const mood of [null, undefined]) assert.doesNotMatch((await once(sheet(mood), ['character'])).out, /mood/i);
  assert.match((await once({ before: feeling(undefined) }, ['status'])).out, /^You: Ada, at \(4, 4\), doing nothing\.\n/);
});

test('wait, watch and log tell a mood event in the server\'s words, and what a meal or a sleep did to it once', async () => {
  const told = [
    { kind: 'ateBread', reason: 'full', state: 'fine', text: 'You ate a bread, and you are full. You ate a bread: it lifts your mood somewhat.', moodText: 'You ate a bread: it lifts your mood somewhat.', feelingText: 'You ate a bread: it lifts your mood somewhat.' },
    { kind: 'mood', state: 'content', text: 'You feel content.' },
    { kind: 'wokeUp', reason: 'rested', phase: 'morning', text: 'You wake up, only half rested. It is morning. You slept on the ground: it lowers your mood a lot.', moodText: 'You slept on the ground: it lowers your mood a lot.', feelingText: 'You slept on the ground: it lowers your mood a lot.' },
    { kind: 'mood', state: 'low', text: 'You feel low.' },
  ];
  const events = told.map((e, i) => ({ seq: i + 1, at: Date.UTC(2026, 11, 22, 14, 0, i), wakes: true, ...e }));
  const base = { status: 'ok', events: [], upTo: events.length, cursor: 0, worldId: 'w1', inWorld: true, more: false };
  const wake = { reasons: ['salient'], why: events, more: [{ kind: 'mood', names: [], others: 0 }], heard: [], talking: [], needs: { hunger: 'fine', social: 'fine', energy: 'fine', mood: 'low' } };
  const listen = (args) => (args.done ? base : { ...base, events, wake });
  const expected = told.map((e) => e.text);

  const waited = await once({ before: view(), calls: { listen } }, ['wait', '--timeout', '1']);
  assert.equal(waited.code, 0, waited.err);
  assert.deepEqual(lines(waited.out), expected);
  assert.match(waited.out, /\n  Also: your mood changed\.\n/);
  assert.match(waited.out, /\nYou: Ada, at \(4, 4\), doing nothing; low\.\n/);
  const json = JSON.parse((await once({ before: view(), calls: { listen } }, ['wait', '--timeout', '1', '--json'])).out);
  assert.equal(json.wake.needs.mood, 'low');
  assert.deepEqual(json.events.map((e) => e.line), expected);

  let reads = 0;
  const watched = await once({ before: view(), calls: { listen: () => (reads++ ? { ...base, inWorld: false } : { ...base, events, wake }) } }, ['watch']);
  assert.deepEqual(lines(watched.out), expected);

  const log = await once({ before: view(), calls: { log: { worldId: 'w1', inWorld: true, events } } }, ['log', '-n', '20']);
  assert.deepEqual(lines(log.out), expected);
  // Asked on this contract: on an older one the server leaves mood out.
  assert.equal(log.seen.find((c) => c.fn === 'log').args.contract, '0.4.31');
});

test('played through: a bread eaten, and the mood it leaves', async () => {
  const s = await standin(farm({ carrying: { kind: 'bread', count: 1, freshness: 'fresh' } }));
  assert.match((await run(town, s.home, ['status'])).out, /; hungry\.\n/);
  await run(town, s.home, ['eat', 'bread']);
  const ate = (await run(town, s.home, ['wait'])).out;
  assert.deepEqual(lines(ate), ['You ate a bread, and you are full. You ate a bread: it lifts your mood somewhat.', 'You feel content.']);
  assert.match((await run(town, s.home, ['status'])).out, /^You: Ada, at \(4, 4\), doing nothing; content\.\nFeelings:\n  ate a bread: lifts your mood somewhat, for a few hours\nCoins: 0\.\nConversation: /);
  s.close();
});

// But for how one slept, and a fire, which help tells for nothing (town-b4k.12, first-day.test.mjs).
const FREE = /night on the ground lowers your mood|falling asleep close to a lit fire/;

test('help says that mood exists and lists its words from the lowest; it names nothing that moves it', async () => {
  const paragraphs = topicText('needs').split(/\n\s*\n/).filter((p) => /\bmood\b/.test(p) && /miserable/.test(p));
  assert.equal(paragraphs.length, 1);
  const mood = paragraphs[0].replace(/\s+/g, ' ');
  assert.match(mood, /from lowest to highest: miserable, low, neutral, content, happy\. It is made of your feelings: each comes from something that happened to you/);
  assert.match(commandText('character').replace(/\s+/g, ' '), /mood \(miserable, low, neutral, content, happy\)/);
  // Every sentence of help that speaks of mood, wherever it is.
  const pages = [...Object.keys(TOPICS).map(topicText), ...Object.keys(COMMANDS).map(commandText)];
  const said = [mood, ...pages.flatMap((p) => p.replace(/\s+/g, ' ').split(/(?<=[.:;]) /).filter((x) => /\bmood\b/i.test(x) && !FREE.test(x)))].join('\n');
  assert.doesNotMatch(said, /\b(?:bread|beds?|ground|berry|berries|eat(?:ing)?|sleep(?:ing)?|should|better|improve|lifts?|raises?)\b/i);
  assert.equal((await once({ before: view() }, ['help', 'mood'])).out.trimEnd(), topicText('needs'));
});

test('a town without contract 0.4.19 is refused as any older one is: exit 3, and the host is to update', async () => {
  const r = await once({ before: view(), calls: { character: { refuse: { code: 'CONTRACT_UNSUPPORTED', update: 'server', served: ['0.4.6'] } } } }, ['character']);
  assert.equal(r.code, 3);
  assert.equal(r.out, '');
  assert.match(r.err, /needs player contract 0\.4\.19, which this town's server does not serve yet \(it serves 0\.4\.6\)/);
});
