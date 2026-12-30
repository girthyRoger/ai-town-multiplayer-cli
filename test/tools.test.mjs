// Tools (epic town-p59): made at a workbench, hung on the belt, taken off it, dropped, taken, stored and traded, told as they
// wear and as they break. The town's words and rules are the server's (convex/aiTown/belt.ts, convex/api/tools.ts in
// ai-town-multiplayer); here is what the CLI sends for what is typed, and how it lays out the answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, groundView, idle, run, standin, view, workbench } from '../tools/standin.mjs';
import { COMMANDS, TOPICS, topicText } from '../help.mjs';

const town = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'town.mjs');
const AXE = { kind: 'wooden axe', told: '1 wooden axe' }, WORN = { ...AXE, wear: 'nearly worn out' }, HOE = { kind: 'wooden hoe', told: '1 wooden hoe' };
const held = (tool) => ({ ...tool, count: 1 });

/** One command in a scene: { code, out, err }, and what it sent in `sent` ({ fn, args }, without the sign-in). */
async function played(scene, argv = scene.argv) {
  const s = await standin(scene);
  const r = await run(town, s.home, argv);
  s.close();
  return { ...r, sent: s.seen.filter((c) => c.fn !== 'look' && c.fn !== 'listen').map(({ fn, args: { token, contract, ...args } }) => ({ fn, args })) };
}
const first = (r) => r.out.split('\n')[0];

test('town make names the tool and how many, and prints what the town says', async () => {
  const made = await played(SCENES.make);
  assert.equal(made.code, 0, made.err);
  assert.deepEqual(made.sent, [{ fn: 'make', args: { what: 'wooden axe', count: 3 } }]);
  assert.match(made.out, /^You begin to make 2 wooden axes: what you carry is enough for 2\.\nYou: Ada, at \(4, 4\), toolmaking, carrying 1 wood\.\nNext:\n  town wait +block until you stop toolmaking\n/);
  assert.match(made.out, /\n  town stop +stop toolmaking\n/);
  assert.deepEqual((await played(SCENES.make, ['make', 'wooden', 'axe', '--because', 'the old one broke'])).sent[0].args, { what: 'wooden axe', because: 'the old one broke' });
  const already = await played({ ...SCENES.make, calls: { make: { tool: 'wooden axe', count: 2, told: '2 wooden axes', already: true, text: 'You are making a wooden axe already.' } } });
  assert.equal(first(already), 'You are making a wooden axe already.');
  // Which can be made is the server's to say, so nothing is refused here but an empty name.
  const none = await played(SCENES.make, ['make']);
  assert.equal(none.code, 2);
  assert.deepEqual(none.sent, []);
  const far = await played({ before: groundView(), calls: { make: { refuse: "There's no workbench within reach. Nearest: a workbench at (30, 16)." } } }, ['make', 'wooden', 'axe']);
  assert.equal(far.code, 1);
  assert.match(far.err, /^error: There's no workbench in reach\. Nearest: a workbench at \(30, 16\)\.\nhint: town move workbench /);
});

test('a tool goes on the belt and off it by its name, in the town\'s words', async () => {
  const on = await played(SCENES.equip);
  assert.deepEqual(on.sent, [{ fn: 'equip', args: { tool: 'wooden axe' } }]);
  assert.match(on.out, /^The wooden axe is on your belt\.\nYou: Ada, at \(4, 4\), doing nothing, on your belt: 1 wooden axe\.\n/);
  const off = await played(SCENES.unequip);
  assert.deepEqual(off.sent, [{ fn: 'unequip', args: { tool: 'wooden axe' } }]);
  assert.match(off.out, /^The wooden axe is off your belt, and in your arms\.\nYou: Ada, at \(4, 4\), doing nothing, carrying 1 wooden axe\.\n/);
  // In the arms, it can be hung on the belt; with two there already it can't.
  assert.match(off.out, /\n  town equip wooden axe +hang it on your belt\n/);
  const full = await played({ before: view({ me: { carrying: held(AXE), belt: [AXE, HOE] } }) }, ['status']);
  assert.doesNotMatch(full.out, /town equip/);
  // With --swap, the one that comes off is named.
  const swap = await played(SCENES['equip, a swap']);
  assert.deepEqual(swap.sent, [{ fn: 'equip', args: { tool: 'copper pickaxe', swap: 'wooden axe' } }]);
  assert.match(swap.out, /^The copper pickaxe is on your belt\. The wooden axe is in your arms now\.\n/);
  assert.deepEqual((await played(SCENES['equip, a swap'], ['equip', '--swap=wooden axe', '--', 'copper', 'pickaxe'])).sent, swap.sent);
  // A refusal that names the commands has them as hints, whole.
  const which = await played({ ...SCENES['equip, a swap'], calls: { equip: { refuse: 'Your belt is full: a wooden axe and a wooden hoe. To swap it for one on your belt: town equip copper pickaxe --swap wooden axe, or town equip copper pickaxe --swap wooden hoe.' } } }, ['equip', 'copper', 'pickaxe']);
  assert.match(which.err, /\nhint: town equip copper pickaxe --swap wooden axe\n +town equip copper pickaxe --swap wooden hoe\n/);
  const nothing = await played(SCENES['equip, a swap'], ['equip', 'copper', 'pickaxe', '--swap']);
  assert.deepEqual([nothing.code, nothing.sent], [2, []]);
  const either = await played({ before: view({ me: { carrying: { ...held(AXE), actions: ['equip wooden axe --swap mallet'] }, belt: [HOE, HOE] } }) }, ['status']);
  assert.match(either.out, /\n  town equip wooden axe --swap mallet +hang it on your belt; the mallet goes into your arms\n/);
  const stored = await played({ ...SCENES.store, calls: { store: { kind: 'chest', items: [{ kind: 'wheat', count: 4 }, { kind: 'mallet', count: 1, told: '1 mallet', actions: ['equip mallet --swap wooden axe', 'equip mallet --swap wooden hoe'] }] } } });
  assert.match(stored.out, /^Your store in the chest: wheat 4, 1 mallet\.\nTo use a tool from there:\n  town equip mallet --swap wooden axe   hang it on your belt; the wooden axe goes into the store\n/);
  for (const command of ['equip', 'unequip']) {
    const none = await played(SCENES[command], [command]);
    assert.equal(none.code, 2);
    assert.deepEqual(none.sent, []);
    const no = await played({ ...SCENES[command], calls: { [command]: { refuse: 'Your belt is full: a wooden axe and a wooden hoe.' } } });
    assert.match(no.err, /^error: Your belt is full: a wooden axe and a wooden hoe\.\n/);
  }
});

test('your belt is told with the word for its wear and never a number, and another\'s with the names alone', async () => {
  const me = { needs: {}, carrying: { kind: 'wood', count: 2, told: '2 wood' }, belt: [WORN, HOE] };
  const { players } = groundView();
  const scene = { before: groundView({ players: [{ ...players[0], belt: ['wooden hoe', 'wooden axe'], trade: 'farmer' }, players[1]], me }) };
  for (const command of ['status', 'look']) {
    const { out } = await played(scene, [command]);
    assert.match(out, /^You: Ada, at \(4, 4\), doing nothing, carrying 2 wood, on your belt: 1 wooden axe \(nearly worn out\) and 1 wooden hoe\.\n/);
    assert.match(out, /\n  Moss +\(9, 4\) +free, standing, with a wooden hoe and a wooden axe on their belt; a farmer;/);
    assert.match(out, /\n  Rosa +\(4, 10\) +talking with Rowan, standing\n/);
  }
  const character = { ...SCENES.character.calls.character, carrying: null };
  const told = async (belt) => (await played({ before: view(), calls: { character: { ...character, ...(belt ? { belt } : {}) } } }, ['character'])).out;
  assert.match(await told([WORN, HOE]), /\nCarrying: nothing\nBelt: 1 wooden axe \(nearly worn out\) and 1 wooden hoe\n/);
  assert.match(await told([]), /\nBelt: nothing\n/);
  assert.doesNotMatch(await told(), /[Bb]elt/);
});

test('a workbench offers what can be made there, and a tool on the ground says how worn it is', async () => {
  const lies = { id: 'stack:4,5', kind: 'wooden hoe', count: 1, told: '1 wooden hoe', wear: 'nearly worn out', state: 'on the ground', where: '(4, 5)', inReach: true, actions: ['grab'] };
  const { out } = await played({ before: groundView({ things: [workbench(['make wooden axe', 'make wooden rod']), lies] }) }, ['status']);
  assert.match(out, /\n  workbench +\(4, 3\) +in reach \(town make wooden axe, town make wooden rod\)\n/);
  assert.match(out, /\n  wooden hoe +\(4, 5\) +1 wooden hoe on the ground, nearly worn out, in reach \(town grab wooden hoe\)\n/);
  assert.match(out, /\n  town make wooden axe +make a wooden axe of what you carry\n/);
  assert.match(out, /\n  town grab wooden hoe +take the wooden hoe\n/);
  const far = await played({ before: groundView({ things: [{ ...workbench(), where: '(4, 12)', inReach: undefined }] }) }, ['status']);
  assert.match(far.out, /\n  town move workbench +walk there, \(4, 12\)\n/);
});

test('a tool is dropped by its name, from the belt, and so is what the arms hold', async () => {
  const r = await played(SCENES['drop, a tool']);
  assert.deepEqual(r.sent, [{ fn: 'drop', args: { tool: 'wooden axe' } }]);
  assert.equal(first(r), 'The wooden axe is off your belt, and on the ground.');
  const wheat = await played({ before: view(), calls: { drop: { kind: 'wheat', put: 5, onTile: 5, holding: { kind: 'wheat', count: 7 } } } }, ['drop', 'wheat', '5']);
  assert.deepEqual(wheat.sent, [{ fn: 'drop', args: { tool: 'wheat', count: 5 } }]);
  assert.equal(first(wheat), 'You put down 5 wheat where you stand. You still carry 7 wheat.');
  assert.deepEqual((await played({ before: view(), calls: { drop: { kind: 'wheat', put: 5, onTile: 5, holding: null } } }, ['put', 'down', 'wooden', 'axe'])).sent[0].args, { tool: 'wooden axe' });
  // A server from before belts takes no name: it is told as it always was.
  const older = await played({ before: view(), calls: { drop: { extra: 'tool' } } }, ['drop', 'wheat', '5']);
  assert.equal(older.code, 2);
  assert.match(older.err, /^error: town drop takes only how many \("wheat" is not a number\): it puts down what you carry\.\nusage: [\s\S]*\nhint: town drop 5\n$/);
});

test('a tool that is taken goes on the belt, wherever it comes from', async () => {
  const grab = await played(SCENES['grab, a tool']);
  assert.deepEqual(grab.sent, [{ fn: 'grab', args: { kind: 'wooden axe' } }]);
  assert.equal(first(grab), 'You took 1 wooden axe; none is left there. The wooden axe is on your belt.');
  // The arms are as they were, empty or not; and a tool for which there is no place on the belt is in them.
  const out = await played(SCENES['withdraw, a tool']);
  assert.equal(first(out), 'You took 1 wooden axe out of your store in the chest. It now has 2 wooden axes (1 nearly worn out) of 5. The wooden axe is on your belt.');
  const arms = await played({ ...SCENES['withdraw, a tool'], calls: { withdraw: { ...SCENES['withdraw, a tool'].calls.withdraw, holding: held(WORN), belt: undefined, text: undefined } } });
  assert.match(first(arms), / You carry 1 wooden axe \(nearly worn out\)\.$/);
});

test('a tool is offered as any goods are, by names of two and three words, and told as worn', async () => {
  const r = await played(SCENES['trade, a tool']);
  assert.equal(first(r), 'You offer Moss 1 nearly worn out wooden axe for 2 coins.');
  const [coins] = [[{ what: 'coins', count: 2 }]];
  for (const [typed, give] of [['1 wooden axe', { what: 'wooden axe', count: 1 }], ['wooden axe 1', { what: 'wooden axe', count: 1 }], ['mallet 1', { what: 'mallet', count: 1 }], ['copper watering can 1', { what: 'copper watering can', count: 1 }], ['iron knives 2', { what: 'iron knives', count: 2 }], ['bread 2', { what: 'bread', count: 2 }]]) {
    assert.deepEqual((await played(SCENES['trade, a tool'], ['trade', 'Moss', ...typed.split(' '), 'for', '2', 'coins'])).sent[0].args, { what: 'offer', name: 'Moss', give: [give], want: coins }, typed);
  }
  const text = "Your offer to Moss of 1 wooden axe for 2 coins came to nothing: your wooden axe is nearly worn out.";
  const worn = await told([{ kind: 'tradeOver', with: { name: 'Moss' }, mine: true, how: 'failed', text }]);
  assert.match(worn, new RegExp(text));
});

/** What `town wait` prints of events. */
async function told(events, more = []) {
  const all = events.map((e, i) => ({ seq: i + 6, at: 1797728700000, wakes: true, ...e }));
  const listen = (args) => (args.done ? idle : { ...idle, events: all, upTo: 5 + all.length, wake: { reasons: ['salient'], why: all, more, heard: [], talking: [], needs: {} } });
  return (await played({ before: view(), calls: { listen } }, ['wait', '--timeout', '1'])).out;
}
const linesOf = (out) => out.split('\n').filter((l) => /^  #\d+ /.test(l)).map((l) => l.replace(/^  #\d+ \S+  /, ''));

test('a tool that wears out, one that breaks, the end of the work, and a death with a belt are told in the town\'s words', async () => {
  const events = [
    { kind: 'toolWorn', tool: 'wooden axe', text: 'Your wooden axe is nearly worn out.' },
    { kind: 'toolBroke', tool: 'copper axe', scrap: { kind: 'copper scrap', count: 1 }, text: 'Your copper axe is worn out, and broke. 1 copper scrap is left of it, on the ground where you are.' },
    { kind: 'worked', doing: 'toolmaking', thing: 'workbench', count: 1, reason: 'done', text: 'You made 1 wooden axe. It is on your belt.' },
    { kind: 'died', belt: ['wooden axe'], position: { x: 1, y: 2 }, text: 'You starved: you had no health left, and you died. What was on your belt lies there: a wooden axe. You are in the town again, at (1, 2).' },
  ];
  assert.deepEqual(linesOf(await told(events)), events.map((e) => e.text));
  assert.deepEqual(linesOf(await told(events.slice(0, 3).map(({ text, ...e }) => e))), ['Your wooden axe is nearly worn out.', 'Your copper axe is worn out, and broke.', 'What you worked at has ended.']);
  // Counted past what a wake names, each has words of its own.
  assert.match(await told([events[0]], ['toolWorn', 'toolBroke', 'worked'].map((kind) => ({ kind, names: [], others: 0 }))), /\n  Also: a tool of yours is nearly worn out; a tool of yours broke; your work ended\.\n/);
});

test('a server from before tools: the new commands say that it has none, and nothing else has changed', async () => {
  for (const argv of [['make', 'wooden', 'axe'], ['equip', 'wooden', 'axe'], ['unequip', 'wooden', 'axe'], ['notice', 'Hello']]) {
    const r = await played({ before: view() }, argv);
    assert.equal(r.code, 3, `${argv.join(' ')}: ${r.err}`);
    assert.match(r.err, /^error: This town's server does not have this yet/);
  }
  assert.doesNotMatch((await played({ before: view() }, ['status'])).out, /belt/);
});

test('help says how tools work, and leaves what they cost to the books', () => {
  const text = topicText('tools');
  for (const says of [/two tools/, /town equip/, /town unequip/, /faster/, /wears/, /breaks/, /book/, /bare\s+hands/]) assert.match(text, says);
  const pages = [text, ...['make', 'equip', 'unequip'].map((c) => JSON.stringify(COMMANDS[c]))].join('\n');
  assert.doesNotMatch(pages, /\d+ (wood|logs?|copper|iron)\b|%|times as fast|\blogs?\b/, 'no cost, no number of its speed or its wear');
  assert.ok(TOPICS.tools.summary);
});

test('status and look tell what each of your tools does, in the town\'s words, and an older town\'s silence prints nothing', async () => {
  const me = { needs: {}, carrying: { ...held(AXE), does: 'cuts down trees 25% faster than bare hands' }, belt: [{ ...HOE, does: 'tills soil 25% faster than bare hands' }] };
  for (const command of ['status', 'look']) {
    const { out } = await played({ before: groundView({ me }) }, [command]);
    assert.match(out, /\nYour tools, which work only on your belt:\n  wooden hoe, on your belt: tills soil 25% faster than bare hands\n  wooden axe, in your arms: cuts down trees 25% faster than bare hands\n/);
    assert.doesNotMatch((await played({ before: groundView({ me: { needs: {}, belt: [HOE] } }) }, [command])).out, /Your tools/);
  }
});
