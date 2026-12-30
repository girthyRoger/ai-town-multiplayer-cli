// What help tells a newcomer for nothing (epic town-b4k): how a campfire is built, lit and used, and how one sleeps. What
// everything else that is made takes is in the books.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, standin, view } from '../tools/standin.mjs';
import { COMMANDS, TOPICS, commandText, indexText, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const flat = (text) => text.replace(/\s+/g, ' ');

test('help tells how a campfire is built, lit, roasted on and slept by, and when it is gone', () => {
  const text = flat(topicText('campfire'));
  for (const says of [/takes 3 logs \(wood\) and bare hands/, /belongs to nobody/, /town build campfire/, /stands there unlit/, /one more log in your arms, town put campfire puts the wood on it, and that lights it/, /raw fish in your arms, town cook cooks it/, /town cook baked potato roasts them/, /falling asleep close to a lit fire[^.]* lifts your mood/, /Unlit for about a day, it is gone\./]) assert.match(text, says);
  assert.match(indexText(), /\|campfire\|/);
});

test('help tells what a night on the ground and one by a fire do, without a number', () => {
  const day = flat(topicText('day')), sleep = flat(commandText('sleep'));
  for (const text of [day, sleep]) assert.match(text, /night on the ground lowers your mood/);
  assert.match(day, /A lit fire close by as you fall asleep, in the same room or both of you out in the town, lifts it too, on the ground and in a bed/);
  assert.match(sleep, /so does a lit fire close by as you fall asleep/);
  assert.doesNotMatch(day, /[+-]\d|\d+ cells/);
});

test('the first day says that nobody has time for every trade', () => {
  assert.ok(flat(topicText('play')).includes('Nobody has time for every trade. Pick one or two, and buy the rest: the board lists who sells what.'));
});

test('the words one would look for lead to the page that has them', async () => {
  const s = await standin({ before: view() });
  for (const [word, topic] of [['campfire', 'campfire'], ['fire pit', 'campfire'], ['belt', 'tools'], ['axe', 'tools'], ['workbench', 'tools'], ['notices', 'board'], ['town map', 'board'], ['tools', 'tools']]) {
    const r = await run(town, s.home, ['help', ...word.split(' ')]);
    assert.equal(r.out.trimEnd(), topicText(topic), word);
  }
  s.close();
});

test('every other cost is left to the books, but for the wood of the public house', () => {
  // A straw bed's and a lean-to's are told for nothing, as the campfire's is (town-4rn.22).
  const others = [...Object.keys(TOPICS).filter((t) => !['campfire', 'play', 'shelter'].includes(t)).map(topicText), ...Object.keys(COMMANDS).map(commandText)].join('\n').replace('a lean-to (20 wood)', 'a lean-to');
  assert.doesNotMatch(others.replaceAll('30 wood in all', ''), /\b(\d+|two|three|ten) (logs?|wood|planks?|nails)\b(?! for| 5)/i);
});
