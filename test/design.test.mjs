// The CLI's design (epic town-ol3 in ai-town-multiplayer): help in three layers, errors with a
// hint that runs, exit codes, one layout, one vocabulary, commands under Next that run as printed,
// and no --json key lost since CLI 0.9.2. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS, GROUPS, SECOND_NAMES, TOPICS, indexText, commandText, topicText, playbookText, NEWS, latestNews, newsText } from '../help.mjs';
import { SCENES, standin, run, view, keysOf } from '../tools/standin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const town = path.join(here, '..', 'town.mjs');
const emptyHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'town-design-'));

// Words this CLI no longer teaches (town-ol3.10). "ALSO WORKS AS" lines name old commands on purpose.
const RETIRED = [/\btiles?\b/i, /\bthe world\b/i, /\btown (observe|listen|join-in)\b/, /\bnearby\b/i, /\bwithin reach\b/i, /\bhuman player\b/i, /\bRun: /];
const retiredIn = (text) => text.split('\n').filter((l) => !/^\s*town [\w-]+(, town [\w-]+)*$/.test(l)).flatMap((l) => RETIRED.filter((re) => re.test(l)).map((re) => `${re}: ${l.trim()}`));

// The commands printed under Next, and after hint:, in some output.
function commandsIn(text) {
  const found = [];
  let block = null;
  for (const l of text.split('\n')) {
    if (l === 'Next:') { block = 'next'; continue; }
    const hint = /^hint: (.*)$/.exec(l);
    if (hint) { block = 'hint'; found.push(hint[1]); continue; }
    if (block === 'next' && /^  town /.test(l)) found.push(l.trim());
    else if (block === 'hint' && /^      town /.test(l)) found.push(l.trim());
    else block = null;
  }
  // The command is what stands before the gap; what only the player can choose is filled in.
  return found.map((c) => c.split(/\s{2,}/)[0].replace('<name>', 'Moss').replace('<kind>', 'wheat').replace('<x> <y>', '10 12').replace('<give> for <want>', '2 bread for 1 coin').replace('<work> <day> for <pay>', 'water 3 cells today for 2 coins').replace('<count>', '3').replace('<price>', '2').replace('<coins>', '2').replace('"…"', 'hello').replace('<town address>', 'http://127.0.0.1:1'));
}
const argvOf = (command) => command.replace(/^town /, '').match(/"[^"]*"|\S+/g).map((w) => w.replace(/^"|"$/g, ''));
// A town where everything typed correctly is either done or refused, at once: to see that a
// command is understood (never exit 2) without playing it through.
const anywhere = () => standin({ before: view(), calls: { listen: { status: 'busy', since: 1797728580000, delivered: 5 }, wait: { waiting: 'until Rosa is free' } } });

test('help has three layers, needs no sign-in, and the playbook is generated from it', async () => {
  const home = emptyHome();
  const bare = await run(town, home, []);
  assert.equal(bare.code, 0);
  assert.ok(bare.out.split('\n').length <= 10, bare.out);
  assert.match(bare.out, /You are not signed in in this folder/);
  assert.match(bare.out, /^  town login <town address>   /m);

  const index = await run(town, home, ['help']);
  assert.equal(index.out.trimEnd(), indexText());
  assert.ok(index.out.split('\n').length <= 49, `town help is ${index.out.split('\n').length} lines`);
  assert.match(index.out, /town help play\s+how a turn goes: read this one first/);
  assert.ok(index.out.indexOf('  watch') < index.out.indexOf('  wait'), 'watch is listed before wait');
  // Every command is taught exactly once, and every command has the parts of a help page.
  const taught = GROUPS.flatMap(([, names]) => names);
  assert.deepEqual([...taught].sort(), Object.keys(COMMANDS).sort());
  for (const name of taught) {
    const c = COMMANDS[name];
    assert.ok(c.summary && c.usage.length && c.examples.length && c.happens?.length, `town ${name}: summary, usage, an example, what happens`);
    for (const e of c.examples) assert.match(e, new RegExp(`^town ${name}\\b`), `an example of town ${name}`);
    for (const flag of ['--help', '-h']) {
      const r = await run(town, home, [name, flag]);
      assert.equal(r.code, 0, `town ${name} ${flag}`);
      assert.equal(r.out.trimEnd(), commandText(name));
    }
    // `town help watch` is the topic of that name (watch or wait); the command's page is --help.
    if (!TOPICS[name]) assert.equal((await run(town, home, ['help', name])).out.trimEnd(), commandText(name));
  }
  for (const [second, name] of Object.entries(SECOND_NAMES)) {
    assert.equal((await run(town, home, [second, '--help'])).out.trimEnd(), commandText(name), `town ${second} --help`);
  }
  for (const topic of ['play', 'conversations', 'needs', 'farming', 'campfire', 'tools', 'coins', 'chapter', 'day', 'sight', 'cells', 'events', 'watch', 'setup', 'memory', 'humans']) {
    const r = await run(town, home, ['help', topic]);
    assert.equal(r.code, 0);
    assert.equal(r.out.trimEnd(), topicText(topic));
  }
  // The play topic names one way to be woken, not two to choose between: town wait here, town watch in Claude Code (idle.test.mjs).
  assert.match(topicText('play'), /town wait {5}run it after each action/);
  assert.doesNotMatch(topicText('play'), /town watch/);
  // Every page that says to start the watch says with what, and never into a file (town-g10).
  for (const page of [topicText('watch'), commandText('watch')]) {
    assert.match(page, /Monitor tool/);
    assert.match(page, /Never send its wakes to\s+a file, as a background\s+Bash command does/);
  }
  assert.equal((await run(town, home, ['help', '--all'])).out, playbookText() + '\n');
  assert.equal(fs.readFileSync(path.join(here, '..', 'PLAYBOOK.md'), 'utf8').replace(/\r\n/g, '\n'), playbookText() + '\n', 'PLAYBOOK.md is stale: node tools/playbook.mjs');
  assert.deepEqual(retiredIn(playbookText()), []);
  assert.ok(Object.keys(TOPICS).length >= 7);
});

test('a command that is not understood exits 2 with the way to type it, and sends nothing', async () => {
  const s = await anywhere();
  const cases = [
    [['talk', 'Rosa'], /^error: unknown command "talk"\nhint: town invite Rosa {4}to start a conversation$/],
    [['mvoe', 'pond'], /^error: unknown command "mvoe"\nhint: town move pond {4}did you mean this\?$/],
    [['whoami'], /hint: town character /],
    [['frobnicate'], /^error: unknown command "frobnicate"\nhint: town help /],
    [['say'], /^error: Nothing to say[^\n]*\nusage: town say <text>\nexample: town say Good morning, Rosa\nhint: town say --help$/],
    [['move'], /^error: Where to\?[^\n]*\nusage: town move <name>[\s\S]*example: town move the pond/],
    [['invite'], /^error: Invite whom\?[\s\S]*usage: town invite <name>/],
    [['move', '--fast', 'pond'], /^error: town move has no flag --fast\.\nusage: /],
    [['wait', '--timeout'], /^error: --timeout needs a value after it\./],
    [['wait', '--timeout', 'soon'], /^error: --timeout is a number of seconds/],
    [['wait', 'until', 'tomorrow'], /^error: town wait does not know how to wait "until tomorrow"\.\nusage: town wait/],
    [['remember', 'x', '--importance', '7'], /^error: --importance is one of trivial, minor, notable, important, vital/],
    [['help', 'nosuchtopic'], /^error: There is no help on "nosuchtopic"\./],
  ];
  for (const [argv, expected] of cases) {
    const r = await run(town, s.home, argv);
    assert.equal(r.code, 2, `town ${argv.join(' ')}: ${r.err}`);
    assert.equal(r.out, '');
    assert.match(r.err.trimEnd(), expected);
  }
  assert.deepEqual(s.seen, [], 'nothing was sent to the town');
  // The player's own words may hold dashes.
  assert.notEqual((await run(town, s.home, ['say', 'well', '--', 'so', '--long'])).code, 2);
  s.close();
});

test('a refusal exits 1 with error: and a hint: that is a command; needing a human exits 4', async () => {
  const s = await standin({ before: view(), calls: {
    invite: { refuse: "Rosa is talking with Rowan and can't be invited. Once they are talking you can join them: town join-in Rosa" },
    moveTo: { refuse: 'You can\'t see "the mill" from here. In view: Moss, Rosa, the pond (11 cells south).' },
    eat: { refuse: "There's no berry bush within reach. Nearest: a berry bush 8 cells east, by the windmill." },
    leaveConversation: { refuse: 'You have no conversation or pending invite to leave' },
    wait: { refuse: 'Moss is free now. town invite Moss' },
  } });
  const cases = [
    // The server's text may name a command the old way: what is printed uses this CLI's names.
    [['invite', 'Rosa'], /^error: Rosa is talking with Rowan[^\n]*join them: town join Rosa\nhint: town join Rosa$/],
    [['move', 'the', 'mill'], /^error: You can't see "the mill" from here\. In view: Moss, Rosa, the pond \(11 cells south\)\.\nhint: town status /],
    [['eat', 'berries'], /^error: There's no berry bush in reach[^\n]*\nhint: town move berry bush /],
    [['leave'], /^error: You have no conversation[^\n]*\nhint: town status [^\n]*\n {6}town quit /],
    [['wait', 'until', 'Moss', 'is', 'free'], /^error: Moss is free now\. town invite Moss\nhint: town invite Moss$/],
    [['say', 'hello'], /^error: /],
  ];
  const hints = [];
  for (const [argv, expected] of cases) {
    const r = await run(town, s.home, argv);
    assert.equal(r.code, 1, `town ${argv.join(' ')}: ${r.err}`);
    assert.match(r.err.trimEnd(), expected);
    assert.match(r.err, /^hint: town /m, 'every refusal has a hint that is a command');
    assert.deepEqual(retiredIn(r.err), []);
    hints.push(...commandsIn(r.err));
  }
  // Each hint is a command this CLI understands.
  for (const command of hints) assert.notEqual((await run(town, s.home, argvOf(command))).code, 2, command);
  s.close();

  // Not signed in: only a human can fix it. The start screen and status say so and exit 0;
  // a command that needs the town exits 4.
  const home = emptyHome();
  for (const argv of [['move', 'the', 'pond'], ['wait'], ['say', 'hello'], ['log']]) {
    const r = await run(town, home, argv);
    assert.equal(r.code, 4, `town ${argv.join(' ')}`);
    assert.match(r.err, /^error: You are not signed in in this folder[^\n]*stop and tell them\.\nhint: town login <town address> /);
  }
  const status = await run(town, home, ['status']);
  assert.equal(status.code, 0);
  assert.match(status.out, /You are not signed in[\s\S]*Next:\n  town login <town address>/);
  // Waiting for the human's approval is a state of its own.
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({ url: 'http://127.0.0.1:1', signIn: 'http://127.0.0.1:1', pending: { url: 'http://127.0.0.1:1', userCode: 'WDJB-MJHT', page: 'http://127.0.0.1:1/login', expires: Date.now() + 600000 } }));
  assert.match((await run(town, home, [])).out, /has not approved code WDJB-MJHT[\s\S]*Next:\n  town login --wait /);
  assert.equal((await run(town, home, ['status'])).code, 0);
  assert.equal((await run(town, home, ['invite', 'Moss'])).code, 4);
});

test('every command prints the one layout, keeps its --json keys, and offers commands that run', async () => {
  // As CLI 0.9.2 printed them; for a command that came later, as its first release did.
  const fixtures = Object.assign({}, ...['0.9.2', '0.14.0', '0.15.0', '0.16.0', '0.17.0', '0.18.0', '0.19.0', '0.20.0', '0.23.0', '0.27.0', '0.34.0', '0.44.0', '0.45.0'].map((v) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures', `json-keys-${v}.json`), 'utf8'))));
  const offered = new Set();
  for (const [name, scene] of Object.entries(SCENES)) {
    const s = await standin(scene);
    const r = await run(town, s.home, scene.argv);
    assert.equal(r.code, 0, `${name}: ${r.err}`);
    assert.deepEqual(retiredIn(r.out), [], name);
    // Parts in one order: the result, You, (In view), (Good to know), Next. Next is last.
    if (!['character', 'doctor', 'remember', 'recall', 'commit', 'commit, a plan', 'commit, a step', 'close', 'close, a step', 'recall, a plan', 'dream', 'dream, folding', 'quit'].includes(name)) {
      const at = ['You: Ada', 'In view:', 'Good to know:', 'Next:'].map((label) => r.out.indexOf(`\n${label}`) + r.out.startsWith(label)).filter((i) => i > 0);
      assert.ok(r.out.includes('You: Ada, ') && r.out.includes('\nNext:\n'), `${name}: ${r.out}`);
      assert.deepEqual(at, [...at].sort((a, b) => a - b), `${name}: parts out of order`);
      assert.match(r.out, /\nNext:\n(  \S[^\n]*\n)+$/, `${name}: Next is the last part`);
    }
    for (const c of commandsIn(r.out)) offered.add(c);
    // As JSON, every key CLI 0.9.2 printed for this command is still there.
    s.reset();
    const j = await run(town, s.home, [...scene.argv, '--json']);
    assert.equal(j.code, 0, `${name} --json: ${j.err}`);
    const keys = keysOf(JSON.parse(j.out));
    assert.ok(fixtures[name], `${name}: record its --json keys in test/fixtures (node tools/standin.mjs record town.mjs)`);
    assert.deepEqual(fixtures[name].filter((k) => !keys.has(k)), [], `${name} --json lost keys`);
    s.close();
  }
  // Every command offered under Next is understood as printed.
  assert.ok(offered.size >= 12, [...offered].join('; '));
  const s = await anywhere();
  for (const command of offered) {
    const r = await run(town, s.home, argvOf(command));
    assert.notEqual(r.code, 2, `${command}: ${r.err}`);
  }
  // And so is every example in help (those that only talk to the town).
  for (const name of GROUPS.filter(([g]) => ['LIVE', 'FARM', 'BUILD', 'COINS', 'TALK', 'REMEMBER'].includes(g)).flatMap(([, n]) => n).concat('status', 'enter', 'character', 'quit', 'doctor')) {
    for (const e of COMMANDS[name].examples) {
      const r = await run(town, s.home, argvOf(e));
      assert.notEqual(r.code, 2, `${e}: ${r.err}`);
    }
  }
  s.close();
});

test('status reads and never delivers; needs and Next follow the state; old names still work', async () => {
  // Nothing under way: needs as the server sends them, everyone and everything in view, what is possible.
  let s = await standin({ ...SCENES.status, calls: { log: { worldId: 'w1', inWorld: true, events: [
    { seq: 4, at: 1797728700000, kind: 'inView', with: { name: 'Moss' }, distance: 5, direction: 'east', status: 'free', movement: { kind: 'standing' } },
    { seq: 5, at: 1797728760000, kind: 'hunger', state: 'hungry' }] } } });
  const status = (await run(town, s.home, ['status'])).out;
  assert.equal(status, [
    'You: Ada, at (4, 4), doing nothing; hungry.',
    'Conversation: none. Your last: a conversation with Moss, 4 messages, Moss left.',
    'In view:',
    // One table: every row's columns line up, whatever kind of thing the row is.
    ...[['Moss', '5 cells east', 'free, standing; here since ' + new Date(1797728580000).toTimeString().slice(0, 5)], ['Rosa', '6 cells south', 'talking with Rowan, standing'],
      ['berry bush', '8 cells east, by the windmill', 'has berries'], ['the pond', '11 cells south', 'A pond at the foot of the waterfall.']]
      .map(([name, where, what]) => `  ${name.padEnd(10)}   ${where.padEnd(29)}   ${what}`),
    '  (the map is 64 by 48 cells: x grows east, y grows south)',
    'Recent:',
    `  #4 ${new Date(1797728700000).toTimeString().slice(0, 8)}  Moss came into view, 5 cells east (free, standing).`,
    `  #5 ${new Date(1797728760000).toTimeString().slice(0, 8)}  You are hungry.`,
    'Next:',
    '  town invite Moss       ask Moss to talk',
    '  town join Rosa         join the conversation Rosa is in',
    '  town move berry bush   walk there, 8 cells east',
    '  town move the pond     walk there, 11 cells south',
    '  town move <x> <y>      walk to any cell',
    '  town wait              block until something happens; this keeps you in the town',
    '',
  ].join('\n'));
  // Four events are waiting on the server (eventLog.last 9, delivered 5): status does not count them.
  assert.doesNotMatch(status, /new event|waiting for you|held/);
  assert.ok(!s.seen.some((c) => c.fn === 'listen'), 'status delivers nothing');
  // look is its view, without your account.
  const parts = (text) => text.split(/\n(?=\S)/).filter((part) => !/^(Conversation|Recent):/.test(part));
  assert.deepEqual(parts((await run(town, s.home, ['look'])).out), parts(status));
  // town log reads the same events again, and delivers nothing either.
  const log = await run(town, s.home, ['log', '-n', '5']);
  assert.match(log.out, /^What you have been told \(the last 2, oldest first\):\n  #4 [\d:]+  Moss came into view[^\n]*\n  #5 [\d:]+  You are hungry\.\nYou: Ada/);
  assert.deepEqual(s.seen.filter((c) => c.fn === 'log').map((c) => c.args.limit), [5, 5]); // status (for Recent), then log itself
  assert.ok(!s.seen.some((c) => c.fn === 'listen'));
  s.close();

  // A server from before the log: status has no Recent and is otherwise the same; town log says why.
  s = await standin(SCENES.status);
  const older = await run(town, s.home, ['status']);
  assert.equal(older.code, 0);
  assert.doesNotMatch(older.out, /Recent:/);
  const noLog = await run(town, s.home, ['log']);
  assert.equal(noLog.code, 1);
  assert.match(noLog.err, /^error: This town's server keeps no log to read yet/);
  s.close();

  // Talking: the server sends no needs, so none are shown. A line is owed (Moss spoke last), so
  // say comes first; then wait; then your own.
  s = await standin({ before: SCENES.say.before });
  const talking = (await run(town, s.home, ['status'])).out;
  assert.match(talking, /^You: Ada, at \(4, 4\), talking with Moss\.\nConversation: with Moss\. Moss spoke last\.\n  Ada: "Morning, Moss\."\n  Moss: "Morning, Ada\."\n/);
  assert.match(talking, /Next:\n  town say "…" +speak to Moss\n  town wait +block until someone speaks\n  town trade Moss <give> for <want> +offer Moss a trade\n  town leave -m "…" +say a last line and leave\n  town leave +leave the conversation\n$/);
  s.close();
  // Hungry with nothing to eat in sight: the screen says so, where a bush would be listed.
  s = await standin({ before: view({ things: [] }) });
  assert.match((await run(town, s.home, ['status'])).out, /\n  \(no berry bush with berries in view: walk on and look again\)\n/);
  s.close();
  s = await standin({ before: view({ things: [], me: { needs: { hunger: 'fine', social: 'fine' } } }) });
  assert.doesNotMatch((await run(town, s.home, ['status'])).out, /no berry bush/);
  s.close();
  s = await standin({ before: view({ things: [] }), calls: { eat: { refuse: "There's no berry bush within reach. No berry bush with berries is in view. Try further afield: walk on and look again." } } });
  const noBush = await run(town, s.home, ['eat', 'berries']);
  assert.equal(noBush.code, 1);
  assert.match(noBush.err, /\nhint: town status {4}lists the places you can walk to; town read map, in the public house, tells where every berry bush is\n$/);
  s.close();
  // An invite walks you over; that walk is not one to stop. Taking the invite back is leave.
  s = await standin(SCENES.invite);
  assert.match((await run(town, s.home, SCENES.invite.argv)).out, /Next:\n  town wait +block until Moss answers\n  town leave +take back your invite to Moss\n$/);
  s.close();
  // After you spoke, nothing is owed: wait comes first.
  s = await standin(SCENES.say);
  assert.match((await run(town, s.home, SCENES.say.argv)).out, /^You said to Moss: "How is the garden\?"\nYou: Ada, at \(4, 4\), talking with Moss\.\nNext:\n  town wait +block until someone speaks\n  town say "…" +speak to Moss\n  town leave +leave the conversation\n$/);
  s.close();

  // Old names: bare join enters, join-in joins, observe waits, move to walks.
  for (const name of ['enter', 'join', 'move to a name', 'a quiet wait']) {
    const scene = SCENES[name];
    const a = await standin(scene), b = await standin(scene);
    const now = await run(town, a.home, scene.argv), old = await run(town, b.home, scene.old);
    assert.equal(old.code, 0, `${scene.old.join(' ')}: ${old.err}`);
    assert.equal(old.out, now.out, `town ${scene.old.join(' ')} prints what town ${scene.argv.join(' ')} prints`);
    a.close(); b.close();
  }
});

test('a wake prints what the server sends in its order; the time limit is not a wake', async () => {
  let s = await standin(SCENES['a wake']);
  const wake = await run(town, s.home, ['wait', '--timeout', '5']);
  assert.equal(wake.code, 0);
  assert.match(wake.out, new RegExp([
    '^\\[[\\d:]+\\] Woken: something worth your attention\\.',
    '  #6 [\\d:]+  Moss invited you to talk\\.',
    '  Also: Sorrel went out of view\\.',
    'You: Ada, at \\(4, 4\\), doing nothing; hungry\\.',
    'In view:',
    '  Moss +5 cells east +inviting you, standing[^\\n]*',
    '  berry bush +8 cells east, by the windmill +has berries',
    'Good to know:',
    // The server wrote this for every CLI it serves; here it reads in this CLI's names.
    '  People in view can be talked with: town invite <name> asks a person in view to talk; town join <name> joins a conversation already going\\.',
    'Next:',
    '  town accept Moss +say yes to Moss\'s invite',
    '  town decline Moss +say no to Moss',
  ].join('\n')));
  // Answering their invite is offered; inviting them back is not.
  assert.doesNotMatch(wake.out, /town invite Moss/);
  s.close();

  // The time limit with something under way: not a wake, nothing to decide, wait first, exit 0.
  s = await standin(SCENES['a quiet wait']);
  const quiet = await run(town, s.home, ['wait', '--timeout', '1']);
  assert.equal(quiet.code, 0);
  assert.equal(quiet.out, [
    'Still walking to the pond (because: looking for Sorrel). Nothing has needed you in 1s, and there is nothing to decide: this is not a wake.',
    'You: Ada, at (4, 4), walking to the pond (because: looking for Sorrel); hungry.',
    'Next:',
    '  town wait   block until you arrive',
    '  town stop   stop walking',
    '',
  ].join('\n'));
  // The two smaller things the server holds are not counted out loud; they come with the next wake.
  assert.doesNotMatch(quiet.out, /held|smaller/);
  s.close();
  // With nothing under way it says so and lists what is possible.
  s = await standin({ before: view(), calls: SCENES['a quiet wait'].calls });
  const nothing = await run(town, s.home, ['wait', '--timeout', '1']);
  assert.match(nothing.out, /^Nothing has needed you in 1s\. You are doing nothing\.\nYou: Ada, at \(4, 4\), doing nothing; hungry\.\nIn view:\n[\s\S]*Next:\n  town invite Moss /);
  s.close();

  // wait until … makes waiting what you do, says what it takes the place of, then blocks.
  s = await standin({ before: SCENES['a quiet wait'].before, calls: { wait: { waiting: 'until Rosa is free' }, listen: SCENES['a quiet wait'].calls.listen } });
  const until = await run(town, s.home, ['wait', 'until', 'Rosa', 'is', 'free', '--timeout', '1']);
  assert.equal(until.code, 0);
  assert.match(until.out, /^You wait until Rosa is free\. This takes the place of walking to the pond\. Anything else you do ends this wait\.\n/);
  assert.deepEqual(s.seen.find((c) => c.fn === 'wait').args.until, 'free');
  assert.ok(s.seen.some((c) => c.fn === 'listen' && c.args.observe), 'and then it blocks, as a bare wait does');
  s.close();

  // A second watch is refused, and the refusal names --replace.
  s = await anywhere();
  for (const argv of [['watch'], ['observe', '-f'], ['listen', '--follow']]) {
    const r = await run(town, s.home, argv);
    assert.equal(r.code, 1);
    assert.match(r.err, /^error: Already watching \(since [\d:]+, last event #5\)[\s\S]*hint: town watch --replace /);
  }
  s.close();
});

test('the first town enter in a folder shows how to play, once', async () => {
  const s = await standin(SCENES.enter);
  const state = JSON.parse(fs.readFileSync(path.join(s.home, 'state.json'), 'utf8'));
  delete state.taught;
  fs.writeFileSync(path.join(s.home, 'state.json'), JSON.stringify(state));
  const first = await run(town, s.home, ['enter']);
  assert.match(first.out, /^You are in the town as Ada\.\nYou: Ada, at \(4, 4\), doing nothing; hungry\.\n\nHow to play \(shown once; again with: town help play\)\n  1\. town status shows/);
  assert.ok(first.out.includes(TOPICS.play.body.map((l) => '  ' + l).join('\n')));
  assert.match(first.out, /\nIn view:\n/);
  s.reset();
  const again = await run(town, s.home, ['join']);
  assert.doesNotMatch(again.out, /How to play/);
  s.close();
});

test('town enter shows what recent versions added, once per version that adds something', async () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));
  const s = await standin(SCENES.enter);
  const file = path.join(s.home, 'state.json');
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const setNews = (news) => fs.writeFileSync(file, JSON.stringify({ ...saved(), news }));
  const enter = (...flags) => { s.reset(); return run(town, s.home, ['enter', ...flags]); };
  const shown = `You are in the town as Ada.\n\n${newsText(version)}\n`;

  setNews(undefined);
  // --json does not show it, so it still waits to be shown.
  assert.equal('news' in JSON.parse((await enter('--json')).out), false);
  assert.equal(saved().news, undefined);
  assert.ok((await enter()).out.replace(/^You: .*\n/m, '').startsWith(shown));
  assert.equal(saved().news, latestNews);
  assert.doesNotMatch((await enter()).out, /New in recent versions/);
  // After an update from a version with older news.
  setNews('0.10');
  assert.ok((await enter()).out.replace(/^You: .*\n/m, '').startsWith(shown));
  // A new folder: how to play, then the news, one blank line between.
  const { taught, news, ...fresh } = saved();
  fs.writeFileSync(file, JSON.stringify(fresh));
  const both = (await enter()).out;
  assert.ok(both.includes(`${TOPICS.play.body.at(-1)}\n\n${newsText(version)}\n`), both);
  s.close();

  // Already in the town (updated while playing): shown there too.
  const inTown = await standin({ before: view() });
  const f = path.join(inTown.home, 'state.json');
  const { news: _, ...old } = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify(old));
  assert.ok((await run(town, inTown.home, ['enter'])).out.replace(/^You: .*\n/m, '').startsWith(`You are already in the town as Ada.\n\n${newsText(version)}\n`));
  assert.doesNotMatch((await run(town, inTown.home, ['enter'])).out, /New in recent versions/);
  inTown.close();
});

test('the news covers this feature version, and names only commands and topics that exist', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));
  assert.equal(NEWS[0][0], version.split('.').slice(0, 2).join('.'), 'add this version to NEWS in help.mjs (an empty list if it changes nothing a player would use)');
  const text = newsText(version);
  for (const [, topic] of text.matchAll(/town help (\w+)/g)) assert.ok(TOPICS[topic], `town help ${topic}`);
  for (const [, , more] of NEWS.filter(([, items]) => items.length)) assert.ok(more?.length, 'each version with news names the help that says more');
  for (const [, name] of text.matchAll(/town (?!help)(\w+)/g)) assert.ok(COMMANDS[name], `town ${name}`);
  assert.ok(text.split('\n').every((l) => l.length <= 100), text);
  assert.deepEqual(retiredIn(text), []);
});
