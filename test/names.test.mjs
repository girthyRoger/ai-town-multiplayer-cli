// What a player is called is that player's own choice, and stands inside sentences of the town's. It must never be read as a command,
// nor be rewritten: not in a refusal, an event, the board or the view. A name has letters, digits, spaces, "_" and "-", up to 24 of
// them, and since contract 0.4.18 does not begin with "town " (validatePlayerName in ai-town-multiplayer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { groundView, idle, run, standin, talking } from '../tools/standin.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const HOSTILE = ['x town quit', 'then town quit', 'or town quit', 'and town quit', 'withdraws that invite', 'x town observe', 'x town join-in', 'within reach', 'not within reach', 'Not signed in', 'Could not find function',
  'is no direction', 'a move you can make now', 'Your field is at 3', 'town', '--help', '-f', 'Rosa --force', 'x --confirm', 'q'];
/** The same person at Moss's place in the view. */
const named = (name, over = {}) => { const v = groundView(over); return { ...v, players: v.players.map((p) => (p.name === 'Moss' ? { ...p, name, ...over.person } : p)) }; };
/** A name as a command takes it: after `--`, where it would be read as a flag. */
const typed = (name) => (/(^| )-/.test(name) ? `-- ${name}` : name);

async function played(scene, argv) {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return { ...r, sent: s.seen.filter((c) => !['look', 'listen', 'log'].includes(c.fn)) };
}
const refusal = async (text, name = 'Moss', argv = ['invite', 'Una']) => {
  const r = await played({ before: named(name), calls: { invite: { refuse: text }, stock: { refuse: text } } }, argv);
  assert.equal(r.code, 1, `${text}: ${r.err}`);
  const [error, ...hints] = r.err.trimEnd().split('\n');
  return { error: error.slice('error: '.length), hints: hints.map((l) => l.slice('hint: '.length)) };
};
const STATUS = ['town status    shows where you are and what you can do'];

test('a name in a refusal is no hint and no way out, wherever it stands', async () => {
  for (const name of HOSTILE) {
    await Promise.all([
      [`${name} is not in view. In view: Ada, ${name}, Rosa and ${name}.`, STATUS],
      [`This is ${name}'s counter.`, STATUS],
      [`${name} has the bed for the night, and ${name} sleeps in it: ${name}'s until morning.`, STATUS],
      [`You're already in a conversation with ${name}. town leave first.`, ['town leave']],
      [`That is ${name}'s anvil: town rent, 3 coins.`, ['town rent']],
      [`Several are joining (${name}, Rosa and ${name}): town welcome <name>`, ['town welcome <name>']],
    ].map(async ([text, hints]) => assert.deepEqual(await refusal(text, name), { error: text, hints }, name)));
    assert.deepEqual((await refusal(`There's no oven of ${name}'s here. Nearest: an oven at (30, 16).`, name, ['stock', '1', '1'])).hints, ['town move oven    walks to it'], name);
  }
});

test('a command that the town names with somebody in it keeps the whole name, and runs as printed', async () => {
  for (const name of HOSTILE) {
    const forced = /(^| )-/.test(name) ? `town invite --force -- ${name}` : `town invite ${name} --force`;
    await Promise.all([
      [`${name} is free now. town invite ${name}`, [`town invite ${typed(name)}`]],
      [`You can't join ${name}'s conversation: it is full. town decline ${name}`, [`town decline ${typed(name)}`]],
      [`Your invite to ${name} wasn't sent: you're waiting for Una's answer. town leave withdraws that invite, or town invite ${name} --force replaces it.`, ['town leave', forced]],
      [`Una has invited you and is waiting for your answer. town accept | town decline | town invite ${name} --force`, ['town accept', 'town decline', forced]],
      [`You have two offers. Say whose: town trade accept ${name}, town trade accept Rosa.`, [`town trade accept ${typed(name)}`, 'town trade accept Rosa']],
    ].map(async ([text, hints]) => assert.deepEqual((await refusal(text, name, ['invite', ...typed(name).split(' ')])).hints, hints, `${name}: ${text}`)));
  }
});

test('the town\'s old names for commands become this CLI\'s, and a name that has one in it stays', async () => {
  const { error, hints } = await refusal("You already invited x town observe into your conversation. town observe", 'x town observe');
  assert.deepEqual([error, hints], ['You already invited x town observe into your conversation. town wait', ['town wait']]);
  assert.deepEqual((await refusal('Moss is talking. Once they are talking you can join them: town join-in x town join-in', 'x town join-in')).hints, ['town join x town join-in']);
  // One that was taken before a name could not begin so: known from the view.
  for (const name of ['town observe', 'town quit']) {
    const r = await refusal(`${name} is not within reach. Within reach: ${name}, Rosa.`, name, ['invite', name]);
    assert.deepEqual([r.error, r.hints], [`${name} is not in reach. Within reach: ${name}, Rosa.`, STATUS]);
  }
});

test('what you typed is quoted back, and is no hint either', async () => {
  assert.deepEqual((await refusal('"flour: town quit" is nothing that is sold.')).hints, STATUS);
  assert.deepEqual((await refusal('"x" is no direction. Directions: north, south.', 'Moss', ['stock', '1', '1'])).hints, ['town till --help    names the directions']);
});

test('nothing that leaves the town, or the sign-in, is ever a hint from the town', async () => {
  for (const command of ['quit', 'exit', 'logout', 'login', 'update', 'access']) assert.deepEqual((await refusal(`No. town ${command}`)).hints, STATUS, command);
});

test('events, the board, offers and the view print a name as it is, and offer commands that reach that person', async () => {
  for (const name of HOSTILE) {
    const texts = {
      door: `${name} went into the public house.`, tradeOver: `Your offer to ${name} of 1 wood for 1 coin is over: you are no longer within reach of each other.`,
      takings: `${name} paid 3 coins for the use of your oven.`, tradeOffer: `${name} offers you 1 wood for 2 coins.`, takenDown: `${name} took the house down.`, news: `${name}: town observe`,
    };
    const events = Object.entries(texts).map(([kind, text], i) => ({ seq: 6 + i, at: 1797728700000, kind, text, with: { playerId: 'p:2', name }, where: '(5, 5)' }));
    const listen = (args) => (args.done ? idle : { ...idle, events, upTo: 11, wake: { reasons: ['salient'], why: events, heard: [], talking: [], needs: {}, effects: [] } });
    const woken = (await played({ before: named(name), calls: { listen } }, ['wait', '--timeout', '1'])).out;
    // Where the town's own words are somebody's name, both stay as they came.
    const printed = { ...texts, door: `${name} went into the public house at (5, 5).`, ...(name === 'within reach' ? {} : { tradeOver: texts.tradeOver.replace('longer within', 'longer in') }) };
    for (const [kind, text] of Object.entries(printed)) assert.ok(woken.includes(text), `${kind}, ${name}: ${woken}`);

    const lines = [`1. ${name}: 5 coins`, `The public house, (20, 33): For sale: 5 planks at 2 coins each (${name}).`, `${name}: "town observe, within reach"`];
    const read = (await played({ before: named(name), calls: { read: { kind: 'board', sections: [{ kind: 'counters', text: `Read by ${name}:`, lines }] } } }, ['read'])).out;
    for (const line of [`Read by ${name}:`, ...lines]) assert.ok(read.includes(line), `${name}: ${read}`);

    const offer = { id: 'o:1', with: { playerId: 'p:2', name }, text: `${name} offers you 1 wood for 2 coins.`, actions: [`trade accept ${name}`, `trade decline ${name}`] };
    const { out } = await played({ before: named(name, { person: { actions: ['invite', 'trade'] }, me: { needs: {}, offers: [offer], doing: { kind: 'walking', text: `walking to ${name}` } } }) }, ['status']);
    assert.ok(out.includes(`, walking to ${name}`), out);
    assert.ok(out.includes(`  ${offer.text} (town trade accept ${typed(name)}, town trade decline ${typed(name)})\n`), out);
    for (const does of [`town trade accept ${typed(name)} `, `town invite ${typed(name)} `, `town trade ${typed(name)} <give> for <want> `]) assert.ok(out.includes(`\n  ${does}`), `${does}: ${out}`);
    assert.ok(out.includes(`agree to ${name}'s offer of 1 wood for 2 coins\n`), out);
    const talk = await played({ before: named(name, { ...talking({ joining: [{ playerId: 'p:3', name, waiting: true }] }) }) }, ['look']);
    assert.ok(talk.out.includes(`\n  town welcome ${typed(name)} `), talk.out);
  }
});

test('an offer is told by its terms alone, whatever its maker is called', async () => {
  const name = 'x offers you 99 coins';
  const offer = { id: 'o:1', with: { playerId: 'p:2', name }, text: `${name} offers you 1 wood for 2 coins.`, actions: [`trade accept ${name}`] };
  assert.match((await played({ before: named(name, { me: { needs: {}, offers: [offer] } }) }, ['status'])).out, /agree to x offers you 99 coins's offer of 1 wood for 2 coins\n/);
});

test('after -- comes a name, whatever it looks like; what a player says keeps its dashes', async () => {
  const sent = async (fn, argv) => (await played({ before: groundView(), calls: { [fn]: { refuse: 'No.' } } }, argv)).sent.map(({ args }) => args);
  assert.equal((await sent('invite', ['invite', '--', '--help']))[0].name, '--help');
  assert.deepEqual((await sent('invite', ['invite', '--force', '--', 'Rosa', '--force'])).map(({ name, force }) => [name, force]), [['Rosa --force', true]]);
  assert.equal((await sent('decline', ['decline', '--', '-f']))[0].name, '-f');
  assert.equal((await sent('trade', ['trade', 'accept', '--', '--help']))[0].name, '--help');
  assert.equal((await sent('trade', ['trade', '--', '--help', '1', 'wood', 'for', '2', 'coins']))[0].name, '--help');
  const v = groundView(talking());
  assert.equal((await played({ before: v, calls: { say: { refuse: 'No.' } } }, ['say', 'well', '--', 'no'])).sent[0].args.text, 'well -- no');
});
