// The chapter in the CLI (town-3fb.1 in the server repository): its three events, in the server's words.
// Run: node --test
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

test('the chapter: it begins, its last day comes and it ends, each told in the wake as the server words it', async () => {
  const p = await play({ coins: 12 });
  p.town.startChapter();
  assert.deepEqual(told(await p.go(...wait)), ['A chapter has begun. It lasts 168 days. What counts is the coins you hold when it ends.']);
  assert.match((await p.go('status')).out, /\nCoins: 0\.\n/);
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
  const texts = ['A chapter has begun. It lasts 168 days. What counts is the coins you hold when it ends. It is day 12 of 168.',
    'The chapter has ended while you were away. You held 12 coins.', 'A chapter began and ended while you were away. You held 0 coins at its end.'];
  for (const text of texts) assert.deepEqual(told(await wake({ seq: 6, at: 1, kind: 'chapter', what: 'began', onEntering: true, wakes: true, text })), [text]);
  const r = await wake({ seq: 6, at: 1, kind: 'hunger', state: 'hungry', wakes: true }, [{ kind: 'chapter', names: [], others: 1 }]);
  assert.match(r.out, /news of the chapter/);
});
