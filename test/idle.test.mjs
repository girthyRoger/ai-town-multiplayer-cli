// Staying in the town (town-g10, town-vbl): with no watch running, every command that leaves the character in the
// town ends by saying what comes of stopping there; and How to play does not send anyone to wait for nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { UNWATCHED, topicText } from '../help.mjs';
import { SCENES, idle, run, standin, view } from '../tools/standin.mjs';

const town = fileURLToPath(new URL('../town.mjs', import.meta.url));
/** What a command prints, the last line said while no watch runs included. */
async function printed(scene, argv) {
  const s = await standin(scene);
  try { return (await run(town, s.home, argv, { raw: true })).out; } finally { s.close(); }
}
const times = (out) => out.split(UNWATCHED).length - 1;

test('with no watch, a command ends with it, once: those that show how you are, and those that do not', async () => {
  const remember = { before: view(), calls: SCENES.remember.calls };
  for (const [scene, argv] of [[{ before: view() }, ['status']], [{ before: view() }, []], [SCENES.enter, ['enter']], [remember, ['remember', 'Moss', 'grows', 'beans']]]) {
    const out = await printed(scene, argv);
    assert.ok(out.endsWith(`\n${UNWATCHED}\n`), `${argv}: ${out}`);
    assert.equal(times(out), 1);
  }
  assert.match(UNWATCHED, /removed after five idle minutes|after five idle minutes you are removed/);
  assert.match(UNWATCHED, /town watch .*Monitor.* or use town wait/);
});

test('not with a watch running, not of town wait, not outside the town, not in --json', async () => {
  const watched = view({ me: { streaming: true } });
  const none = [
    [{ before: watched }, ['status']],
    [{ before: watched, calls: SCENES.remember.calls }, ['remember', 'Moss', 'grows', 'beans']],
    [{ before: view(), calls: { listen: idle } }, ['wait', '--timeout', '1']],
    [{ before: view({ me: { inWorld: false } }) }, ['status']],
    [SCENES.quit, ['quit']],
    [{ before: view() }, ['help', 'play']],
    [{ before: view() }, ['status', '--json']],
  ];
  for (const [scene, argv] of none) {
    const out = await printed(scene, argv);
    assert.ok(out.length > 0, `${argv} printed something`);
    assert.equal(times(out), 0, `${argv}: ${out}`);
  }
});

test('coming back after being removed for idling says why, right after that you are in the town', async () => {
  const back = (events) => ({ ...SCENES.enter, calls: { ...SCENES.enter.calls, listen: { ...idle, events, upTo: 6 } } });
  const said = /^You are in the town as Ada\.\nYou were removed from the town for being idle: no town watch or town wait was running\./;
  assert.match(await printed(back([{ seq: 6, at: 1797728700000, kind: 'removed', reason: 'idle' }]), ['enter']), said);
  assert.doesNotMatch(await printed(back([]), ['enter']), /removed from the town for being idle/);
});

test('How to play: with nothing under way, decide and start; waiting is for what has been started', () => {
  const play = topicText('play').replace(/\s+/g, ' ');
  assert.match(play, /When nothing is under way, decide what your character wants next and start on it; wait only for something you have started\./);
  assert.doesNotMatch(play, /nothing you want to do, wait/);
});
