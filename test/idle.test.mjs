// Staying in the town (town-g10, town-vbl): with nothing keeping the character there, what is read first says so, and gives the one
// way to stay: in Claude Code its watch, elsewhere town wait. And How to play does not send anyone to wait for nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { UNWATCHED, commandText, indexText, topicText } from '../help.mjs';
import { SCENES, idle, run, standin, view } from '../tools/standin.mjs';

const town = fileURLToPath(new URL('../town.mjs', import.meta.url));
/** What a command prints, the first line said while no watch runs included. */
async function printed(scene, argv, more = {}) {
  const s = await standin(scene);
  try { return (await run(town, s.home, argv, { raw: true, ...more })).out; } finally { s.close(); }
}
const times = (out) => out.split(UNWATCHED).length - 1;

test('with no watch, entering and status begin with how to stay, once', async () => {
  for (const [scene, argv] of [[{ before: view() }, ['status']], [{ before: view() }, []], [SCENES.enter, ['enter']]]) {
    const out = await printed(scene, argv);
    assert.ok(out.startsWith(`${UNWATCHED}\n`), `${argv}: ${out}`);
    assert.equal(times(out), 1);
  }
  assert.match(UNWATCHED, /you are removed after five idle minutes\. Run town wait after each action\./);
  assert.doesNotMatch(UNWATCHED, /town watch/);
});

const START = /^Nothing is keeping you in the town: you are removed after five idle minutes\. Start your watch now, with the Monitor tool[^\n]*\n  command: cd "[^"]+" && (\.\/)?town watch --replace\n  timeout_ms: 1800000\n/;
const inClaude = (scene, argv, env) => printed(scene, argv, { claudeCode: true, env });

test('in Claude Code every command begins with how to start the watch, until one runs', async () => {
  for (const [scene, argv] of [
    [{ before: view() }, ['status']], [{ before: view() }, []], [SCENES.enter, ['enter']], [{ before: view() }, ['look']],
    [{ before: view(), calls: { listen: idle } }, ['wait', '--timeout', '1']],
  ]) {
    const out = await inClaude(scene, argv);
    assert.match(out, START, `${argv}`);
    assert.match(out, /ToolSearch first, with the query select:Monitor/);
    assert.doesNotMatch(out, /town wait/, `${argv} names no other way`);
  }
  const watched = { before: view({ me: { streaming: true } }) };
  for (const [scene, argv] of [[watched, ['status']], [watched, ['look']], [{ before: view({ me: { inWorld: false } }) }, ['status']], [SCENES.quit, ['quit']], [{ before: view() }, ['status', '--json']]]) {
    assert.doesNotMatch(await inClaude(scene, argv), /Nothing is keeping you/, `${argv}`);
  }
});

test('in Claude Code help tells of the watch alone; elsewhere it reads as before', () => {
  assert.match(topicText('play', true), /town watch {4}start it with the Monitor tool, not Bash/);
  for (const page of [topicText('play', true), indexText(true), commandText('say', true), commandText('invite', true)]) assert.doesNotMatch(page, /town wait(?! until)|^ {2}wait /m);
  assert.match(topicText('watch', true), /A subagent is finished when it stops/);
  assert.match(topicText('play'), /town wait {5}run it after each action/);
});

test('in Claude Code a watch says when it is about to run out, and how to start the next', async () => {
  let reads = 0;
  const calls = { listen: () => (reads++ < 3 ? idle : { ...idle, inWorld: false }) };
  const out = await inClaude({ before: view(), calls }, ['watch'], { TOWN_WATCH_RUNS_OUT: '200' });
  assert.match(out, /This watch runs out soon\. Start the next one now, with the Monitor tool:\n {2}command: cd "[^"]+" && (\.\/)?town watch --replace\n/);
});

test('not with a watch running, not of town wait, not outside the town, not in --json', async () => {
  const watched = view({ me: { streaming: true } });
  const none = [
    [{ before: watched }, ['status']],
    [{ before: watched, calls: SCENES.remember.calls }, ['remember', 'Moss', 'grows', 'beans']],
    // Nor after what one does, or looks at: there it was taken for the next step (F-6).
    [{ before: view(), calls: SCENES.remember.calls }, ['remember', 'Moss', 'grows', 'beans']],
    [{ before: view() }, ['look']],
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
  const said = /^Nothing is keeping you[^\n]*\nYou are in the town as Ada\.\nYou: [^\n]*\nCan do: [^\n]*\nYou were removed from the town for being idle: no town watch or town wait was running\./;
  assert.match(await printed(back([{ seq: 6, at: 1797728700000, kind: 'removed', reason: 'idle' }]), ['enter']), said);
  assert.doesNotMatch(await printed(back([]), ['enter']), /removed from the town for being idle/);
});

test('no Next step is a watch', async () => {
  for (const name of ['status', 'move to a name', 'eat', 'accept', 'sell']) assert.doesNotMatch(await printed({ before: SCENES[name].before }, ['look']), /\n  town watch/);
});

test('How to play: with nothing under way, decide and start; waiting is for what has been started', () => {
  const play = topicText('play').replace(/\s+/g, ' ');
  assert.match(play, /When nothing is under way, decide what your character wants next and start on it; wait only for something you have started\./);
  assert.doesNotMatch(play, /nothing you want to do, wait/);
});
