// A stand-in town server for tests, and a set of scenes to run commands in (test/design.test.mjs).
// Each scene says what `look` shows before and after the command's own call, and what that call
// returns, so one command can run to its end without a real town. `node tools/standin.mjs record
// <town.mjs>` runs every scene's command with --json through the CLI given and prints the keys of
// what it printed: that is how test/fixtures/json-keys-0.9.2.json was recorded from CLI 0.9.2.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MOSS = { playerId: 'p:2', name: 'Moss', description: 'A quiet gardener.', position: { x: 9, y: 4 }, distance: 5, direction: 'east', status: 'free', movement: { kind: 'standing' }, actions: ['invite'], hereSince: 1797728580000 };
const ROSA = { playerId: 'p:3', name: 'Rosa', description: 'Keeps the mill.', position: { x: 4, y: 10 }, distance: 6, direction: 'south', status: 'talking', withName: 'Rowan', movement: { kind: 'standing' }, actions: ['join-in'] };
const BUSH = { id: 'bush:1', kind: 'berry bush', state: 'berries', distance: 8, direction: 'east', near: { id: 'mill', name: 'the east windmill' }, actions: ['eat berries'] };
const POND = { name: 'the pond', kind: 'open water', description: 'A pond at the foot of the waterfall.', distance: 11, direction: 'south', nearest: { x: 4, y: 15 } };
const withMoss = { playerId: 'p:2', name: 'Moss' };
const line = (author, authorName, text, time) => ({ author, authorName, text, time });

// Feelings as the server words them (contract 0.4.7, convex/aiTown/mood.ts there).
const felt = (id, cause, effect, lasts) => ({ id, cause, effect, lasts, text: `${cause[0].toUpperCase()}${cause.slice(1)}: ${effect}, ${lasts}.` });
export const FEELINGS = {
  sleptOnGround: felt('sleptOnGround', 'slept on the ground', 'lowers your mood a lot', 'for about a day'),
  lonely: felt('lonely', 'lonely', 'lowers your mood somewhat', 'while you are lonely'),
  ateBread: felt('ateBread', 'ate a bread', 'lifts your mood somewhat', 'for a few hours'),
};
const ATE = 'You ate a bread: it lifts your mood somewhat.';

/** What `look` returns: someone doing nothing at (4, 4), Moss, Rosa, a berry bush and the pond in view. */
export function view(over = {}) {
  return {
    serverTime: Date.now(),
    map: { width: 64, height: 48 },
    vision: { players: 12 },
    players: [MOSS, ROSA], places: [POND], things: [BUSH],
    conversation: null, invites: [], myInvite: null, left: [], endings: [], lastConversation: null,
    eventLog: { last: 9, delivered: 5, following: false },
    ...over,
    me: { name: 'Ada', inWorld: true, playerId: 'p:1', position: { x: 4, y: 4 }, moving: false, doing: { kind: 'nothing', text: 'doing nothing' }, needs: { hunger: 'hungry', social: 'fine' }, ...over.me },
  };
}
export const talking = (over = {}) => ({
  conversation: { id: 'c:1', state: 'talking', role: 'inviter', with: withMoss, messages: [line('p:1', 'Ada', 'Morning, Moss.', 10), line('p:2', 'Moss', 'Morning, Ada.', 20)], startedAt: Date.now() - 60000, ...over },
  players: [{ ...MOSS, distance: 1, status: 'talking', withName: 'you', actions: [] }, { ...ROSA, actions: [] }], // the server offers no joining while you are in a conversation
  me: { doing: { kind: 'talking', text: 'talking with Moss' }, needs: {} },
});
const idle = { status: 'ok', cursor: 5, events: [], upTo: 5, more: false, held: 0, worldId: 'w1', inWorld: true };
const invited = { seq: 6, at: 1797728700000, kind: 'invited', conversationId: 'c:2', with: withMoss };

// Scenes: `argv` as typed today, `old` as typed with CLI 0.9.2 (when the name changed), `before`
// and `after` for look, `calls` for what each function returns, `stdin` when the command reads it.
// The draughts table next to Ada, Moss on the other chair (town-7lw.1); and a game there (town-7lw.2).
const TABLE = { id: 'table:1', kind: 'draughts table', state: 'one chair free', sitters: ['Moss'], text: 'Moss is seated; one chair is free', freeChairs: 1, distance: 1, direction: 'south', actions: ['sit'] };
const atTable = (me = {}) => ({ things: [{ ...TABLE, state: 'taken', sitters: ['you', 'Moss'], text: 'you and Moss are seated', freeChairs: 0, actions: [] }],
  me: { seated: true, doing: me.draughts ? { kind: 'playing', text: 'playing draughts with Moss' } : { kind: 'sitting', text: 'sitting at the draughts table' }, ...me } });
const draughtsGame = (over = {}) => ({ with: withMoss, colour: 'red', yourTurn: true, board: `${'r'.repeat(12)}........${'b'.repeat(12)}`, moves: 0, pieces: { you: 12, them: 12 }, quiet: 0,
  legal: [{ move: '9-13', captures: 0 }, { move: '9-14', captures: 0 }], ...over });

// What the town pays at the stand, and how many of each it buys a day (convex/aiTown/buyers.ts there).
const BUYS = { wheat: { price: 1, limit: 20 }, flour: { price: 2, limit: 15 }, bread: { price: 5, limit: 10 } };
/** The stand next to Ada, as look shows it in reach: `wants` replaces how many of a kind it still buys. */
export const stand = (actions = [], wants = {}) => ({ id: 'stand:1', kind: 'stand', distance: 1, direction: 'south', nearest: { x: 4, y: 5 }, near: { id: 'copse', name: 'the copse' }, cells: [[4, 5]],
  buys: Object.entries(BUYS).map(([kind, { price, limit }]) => ({ kind, price, wants: wants[kind] ?? limit })), actions });

export const SCENES = {
  status: { argv: ['status'], old: ['look'], before: view({ lastConversation: { id: 'c:0', with: withMoss, members: [withMoss], reached: 'talking', role: 'inviter', reason: 'left', by: 'them', byName: 'Moss', numMessages: 4 } }) },
  who: { argv: ['who'], before: view() },
  character: { argv: ['character'], before: view(), calls: { character: { name: 'Ada', startedAt: 1797000000000, description: 'A baker.', timeInTown: 720000, inWorld: true, hunger: { state: 'hungry' }, social: { state: 'fine' }, doing: { kind: 'nothing', text: 'doing nothing' } } } },
  doctor: { argv: ['doctor'], old: ['status'], before: view() },
  enter: { argv: ['enter'], old: ['join'], before: view({ me: { inWorld: false } }), after: view(), calls: { join: null } },
  quit: { argv: ['quit'], before: view(), after: view({ me: { inWorld: false } }), calls: { leaveWorld: null } },
  'move to a name': { argv: ['move', 'the', 'pond'], old: ['move', 'to', 'the', 'pond'], before: view(), after: view({ me: { moving: true, destination: { x: 4, y: 14 }, doing: { kind: 'walking', text: 'walking to the pond' } } }),
    calls: { moveTo: { destination: { x: 4, y: 14 }, name: 'the pond', kind: 'place', gap: 0 } } },
  'move to a cell': { argv: ['move', '10', '12'], before: view(), after: view({ me: { moving: true, destination: { x: 10, y: 12 }, doing: { kind: 'walking', text: 'walking to (10, 12)' } } }),
    calls: { move: { reachable: true, destination: { x: 10, y: 12 } } } },
  stop: { argv: ['stop'], before: view({ me: { moving: true, destination: { x: 10, y: 12 }, doing: { kind: 'walking', text: 'walking to (10, 12)' } } }), after: view(), calls: { stop: null } },
  eat: { argv: ['eat', 'berries'], old: ['eat'], before: view({ things: [{ ...BUSH, distance: 1 }] }), after: view({ things: [{ ...BUSH, distance: 1, eatenBy: 'you' }], me: { eating: { thingId: 'bush:1', kind: 'berry bush' }, doing: { kind: 'eating', text: 'eating at a berry bush' } } }),
    calls: { eat: { kind: 'berry bush', thingId: 'bush:1' } } },
  invite: { argv: ['invite', 'Moss'], before: view(), after: view({ myInvite: { id: 'c:1', with: withMoss, at: 1 }, me: { moving: true, doing: { kind: 'inviting', text: "waiting for Moss's answer" } } }),
    calls: { invite: { name: 'Moss', playerId: 'p:2' }, listen: idle } },
  accept: { argv: ['accept'], before: view({ invites: [{ id: 'c:2', with: withMoss, at: 1 }] }),
    after: view({ conversation: { id: 'c:2', state: 'accepted', role: 'invitee', with: withMoss, messages: [] }, me: { doing: { kind: 'meeting', text: 'walking over to talk with Moss' }, needs: {} } }),
    calls: { accept: { id: 'c:2', name: 'Moss' }, listen: idle } },
  decline: { argv: ['decline'], before: view({ invites: [{ id: 'c:2', with: withMoss, at: 1 }] }), after: view(), calls: { decline: { id: 'c:2', name: 'Moss' }, listen: idle } },
  say: { argv: ['say', 'How', 'is', 'the', 'garden?'], before: view(talking()),
    after: () => view(talking({ messages: [line('p:1', 'Ada', 'Morning, Moss.', 10), line('p:2', 'Moss', 'Morning, Ada.', 20), line('p:1', 'Ada', 'How is the garden?', 30)] })),
    calls: { say: null, listen: idle } },
  leave: { argv: ['leave'], before: view(talking()), after: view(), calls: { leaveConversation: null, listen: idle } },
  welcome: { argv: ['welcome'], before: view(talking({ joining: [{ name: 'Sorrel', waiting: true }] })), after: view(talking()), calls: { welcome: { name: 'Sorrel', arrived: true }, listen: idle } },
  join: { argv: ['join', 'Rosa'], old: ['join-in', 'Rosa'], before: view(), after: view({ me: { doing: { kind: 'joining', text: 'walking over to join Rosa and Rowan' } } }),
    calls: { joinIn: { members: ['Rosa', 'Rowan'] }, listen: idle } },
  'a quiet wait': { argv: ['wait', '--timeout', '1'], old: ['observe', '--timeout', '1'], before: view({ me: { moving: true, destination: { x: 4, y: 14 }, doing: { kind: 'walking', text: 'walking to the pond', because: 'looking for Sorrel' } } }), calls: { listen: { ...idle, held: 2 } } },
  'a wake': { argv: ['wait', '--timeout', '1'], old: ['observe', '--timeout', '1'], before: view({ invites: [{ id: 'c:2', with: withMoss, at: 1 }], players: [{ ...MOSS, status: 'invited', role: 'inviter', withName: 'you', actions: ['invite'] }] }),
    calls: { listen: (args) => (args.done ? idle : { ...idle, events: [{ ...invited, wakes: true }], upTo: 6,
      wake: { reasons: ['salient'], why: [invited], more: [{ kind: 'outOfView', names: ['Sorrel'], others: 0 }], heard: [], talking: [], needs: { hunger: 'hungry', social: 'fine' }, effects: ['People in view can be talked with: town invite <name> asks a person in view to talk; town join-in <name> joins a conversation already going.'] } }) } },
  remember: { argv: ['remember', 'Moss', 'grows', 'beans'], before: view(), calls: { remember: { text: 'Moss grows beans', importance: 'notable', place: null, people: ['Moss'] } } },
  recall: { argv: ['recall'], before: view(), calls: { recall: { by: 'all', memories: [{ text: 'Moss grows beans', importance: 'notable', inTownAgoMs: 60000, keptAt: 1797728700000, place: null, people: ['Moss'] }] } } },
  sit: { argv: ['sit'], before: view({ things: [TABLE] }), after: view(atTable()), calls: { sit: { already: false, with: ['Moss'] } } },
  'draughts, asking': { argv: ['draughts', 'Moss'], before: view({ things: [TABLE] }), after: view(atTable({ draughtsAsk: { by: 'you', to: 'Moss' } })), calls: { draughts: { did: 'asked', with: 'Moss' }, listen: idle } },
  'draughts, moving': { argv: ['draughts', '9', '14'], before: view(atTable({ draughts: draughtsGame() })), after: view(atTable({ draughts: draughtsGame({ moves: 1, yourTurn: false, legal: undefined }) })),
    calls: { draughts: { did: 'moved', with: 'Moss', move: '9-14', captures: 0, moves: 1 }, listen: idle } },
  sell: { argv: ['sell', '2'], before: view({ things: [stand(['sell'])], me: { coins: 0, carrying: { kind: 'bread', count: 3, freshness: 'fresh' } } }),
    after: view({ things: [stand(['sell'], { bread: 8 })], me: { coins: 10, carrying: { kind: 'bread', count: 1, freshness: 'fresh' } } }),
    calls: { sell: { kind: 'bread', sold: 2, to: 'stand', paid: 10, coins: 10, holding: { kind: 'bread', count: 1, freshness: 'fresh' } } } },
  'draughts, on your turn': { argv: ['draughts'], before: view({ ...atTable({ draughts: draughtsGame() }), invites: [{ id: 'c:2', with: withMoss, at: 1 }] }) },
};

/**
 * A small farm to play through, from ripe wheat to eating a bread (epic town-ryd): a scene that
 * keeps what its commands change. Ada stands at (4, 4) beside a field, with a windmill, a barrel and
 * an oven in view, and the stand further on (`stand: null`: none). What the stand has bought is of one
 * `day`, as on the server, so the next day it buys afresh. It answers and refuses in the server's words (convex/town.ts there), walks at
 * once, and ends work at the next `listen`. `over` replaces any of what it starts with.
 */
export function farm(over = {}) {
  const s = {
    at: { x: 4, y: 4 }, carrying: null, doing: null, hunger: 'hungry', mood: 'neutral', feelings: [], barrel: 5, oven: { flour: 0, water: 0 }, stacks: [], coins: 0, stand: [18, 8], day: 1, bought: { day: 1 },
    plots: [[3, 3, 'ripe'], [4, 3, 'ripe'], [5, 3, 'ripe'], [6, 3, 'growing']].map(([x, y, state]) => ({ x, y, state, crop: 'wheat' })), ...over,
  };
  let seq = 5;
  const no = (refuse) => ({ refuse });
  const off = (x, y) => Math.hypot(x - s.at.x, y - s.at.y);
  const near = (x, y) => Math.abs(x - s.at.x) <= 1 && Math.abs(y - s.at.y) <= 1;
  const way = (x, y) => [['north', '', 'south'][Math.sign(y - s.at.y) + 1], ['west', '', 'east'][Math.sign(x - s.at.x) + 1]].filter(Boolean).join('-') || null;
  const LIMIT = { wheat: 25, flour: 25, bread: 5, water: 2 };
  const room = (kind) => (s.carrying && s.carrying.kind !== kind ? 0 : LIMIT[kind] - (s.carrying?.count ?? 0));
  const take = (kind, n) => { s.carrying = { kind, count: (s.carrying?.count ?? 0) + n, ...(kind === 'bread' ? { freshness: 'fresh' } : {}) }; };
  const give = (n) => { s.carrying = n < s.carrying.count ? { ...s.carrying, count: s.carrying.count - n } : null; };
  const inOven = () => (s.doing === 'baking' ? 'baking' : s.oven.flour && s.oven.water ? 'ready to bake' : s.oven.flour ? 'has flour, no water' : s.oven.water ? 'has water, no flour' : 'empty');
  const inBarrel = () => ['empty', 'some water', 'half full', 'nearly full', 'full'][s.barrel >= 25 ? 4 : s.barrel >= 20 ? 3 : s.barrel >= 10 ? 2 : s.barrel ? 1 : 0];
  const ripe = () => s.plots.filter((p) => p.state === 'ripe' && near(p.x, p.y));
  const SPOTS = { windmill: [10, 4], barrel: [14, 4], oven: [14, 8], ...(s.stand ? { stand: s.stand } : {}) };
  const at = (kind) => !!SPOTS[kind] && near(...SPOTS[kind]);
  const boughtToday = (kind) => (s.bought.day === s.day ? s.bought[kind] ?? 0 : 0);
  const wants = (kind) => Math.max(0, BUYS[kind].limit - boughtToday(kind));
  // Why a sale at the stand is refused, in the order the server checks; null when it is not.
  const cantSell = (count) => (!s.carrying ? "You're not carrying anything."
    : !BUYS[s.carrying.kind] ? `The town does not buy ${s.carrying.kind}.`
    : s.carrying.freshness === 'stale' ? `The town does not buy stale ${s.carrying.kind}.`
    : count > s.carrying.count ? `You're carrying only ${s.carrying.count} ${s.carrying.kind}.`
    : !wants(s.carrying.kind) ? `The town has bought all the ${s.carrying.kind} it wants today.` : null);
  const thing = (id, kind, [x, y], place, own) => ({ id, kind, ...own, distance: Math.round(off(x, y) * 100) / 100, direction: way(x, y), nearest: { x, y }, near: place, cells: own.cells ?? [[x, y]] });
  const things = () => {
    const c = s.carrying?.kind;
    const mill = { id: 'mill', name: 'the east windmill' }, bakery = { id: 'bakery', name: 'the bakery' };
    const p = [...s.plots].sort((a, b) => off(a.x, a.y) - off(b.x, b.y))[0];
    const states = Object.fromEntries(['bare', 'growing over', 'sown', 'growing', 'ripe'].map((w) => [w, s.plots.filter((q) => q.state === w).length]).filter(([, n]) => n));
    const both = c === 'water' && at('barrel') && at('oven');
    const put = (kind) => (at(kind) && (c === 'water' || (c === 'flour' && kind === 'oven')) ? [both ? `put ${kind}` : 'put'] : []);
    return [
      ...(p ? [thing(`soil:${p.x},${p.y}`, 'tilled soil', [p.x, p.y], mill, { state: 'tilled', tiles: s.plots.length, states, plots: s.plots, cells: s.plots.map((q) => [q.x, q.y]),
        actions: [...(!c && s.plots.some((q) => q.state === 'bare' && near(q.x, q.y)) ? ['plant'] : []), ...(ripe().length && room('wheat') ? ['harvest'] : [])] })] : []),
      ...s.stacks.map((k) => thing(`stack:${k.x},${k.y}`, k.kind, [k.x, k.y], mill, { state: 'on the ground', count: k.count, ...(k.kind === 'bread' ? { freshness: 'fresh' } : {}),
        actions: near(k.x, k.y) ? [...(room(k.kind) ? ['grab'] : []), ...(k.kind === 'bread' ? ['eat bread'] : [])] : [] })),
      thing('windmill:east', 'windmill', SPOTS.windmill, mill, { actions: at('windmill') && c === 'wheat' ? ['mill'] : [] }),
      thing('barrel:1', 'barrel', SPOTS.barrel, bakery, { state: inBarrel(), actions: [...(at('barrel') && s.barrel && room('water') ? ['grab'] : []), ...put('barrel')] }),
      thing('oven:1', 'oven', SPOTS.oven, bakery, { state: inOven(), actions: [...put('oven'), ...(at('oven') && inOven() === 'ready to bake' && room('bread') ? ['bake'] : [])] }),
      ...(s.stand ? [thing('stand:1', 'stand', s.stand, bakery, { ...(at('stand') ? { buys: Object.entries(BUYS).map(([kind, { price }]) => ({ kind, price, wants: wants(kind) })) } : {}),
        actions: at('stand') && !cantSell() ? ['sell'] : [] })] : []),
    ].sort((a, b) => a.distance - b.distance);
  };
  const seen = () => view({ players: [], places: [], things: things(), me: { position: s.at, needs: { hunger: s.hunger, social: 'fine', energy: 'fine', mood: s.mood }, feelings: s.feelings, coins: s.coins,
    ...(s.carrying ? { carrying: { ...s.carrying, ...(s.carrying.kind === 'bread' ? { actions: ['eat bread'] } : {}) } } : {}),
    ...(s.doing === 'eating' ? { eating: { kind: 'bread' } } : {}), doing: s.doing ? { kind: s.doing, text: s.doing === 'eating' ? 'eating bread' : s.doing } : { kind: 'nothing', text: 'doing nothing' } } });
  const nearest = (kind) => { const t = things().find((x) => x.kind === kind); return ` Nearest: ${kind === 'windmill' ? 'the east windmill' : `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`} ${Math.round(t.distance)} cells ${t.direction}${kind === 'windmill' ? '' : `, by ${t.near.name}`}.`; };
  // What each kind of work leaves when it ends, and the event that tells it.
  const END = {
    harvesting: () => { const r = ripe(); r.forEach((p) => { p.state = 'bare'; delete p.crop; }); take('wheat', r.length * 2); return { kind: 'harvested', crop: 'wheat', tiles: r.length, gained: r.length * 2, reason: 'done', text: `You harvested ${r.length} tiles: ${r.length * 2} wheat. No ripe wheat is left within reach.` }; },
    milling: () => { const n = s.carrying.count; s.carrying = { kind: 'flour', count: n }; return { kind: 'milled', count: n, reason: 'done', text: `You milled ${n} wheat into ${n} flour.` }; },
    baking: () => { const n = Math.min(s.oven.flour, s.oven.water, room('bread')); s.oven.flour -= n; s.oven.water -= n; take('bread', n); return { kind: 'baked', count: n, reason: 'noWater', text: `You baked ${n} bread. The water ran out.` }; },
    eating: () => { give(1); s.hunger = 'fine'; s.mood = 'content'; s.feelings = [FEELINGS.ateBread]; return { kind: 'ateBread', reason: 'full', state: 'fine', text: `You ate a bread, and you are full. ${ATE}`, moodText: ATE, feelingText: ATE }; },
  };
  const calls = {
    log: { worldId: 'w1', inWorld: true, events: [] },
    moveTo: ({ target }) => {
      const t = things().find((x) => x.kind === target);
      if (!t) return no(`You can't see ${SPOTS[target] || target === 'stand' ? (target === 'oven' ? 'an' : 'a') : 'any'} ${target} from here.`);
      if (!near(t.nearest.x, t.nearest.y)) s.at = { x: t.nearest.x + Math.sign(s.at.x - t.nearest.x), y: t.nearest.y + Math.sign(s.at.y - t.nearest.y) };
      return { kind: 'thing', name: `a ${target}`, thingId: t.id, destination: s.at, gap: 1, stranded: false, already: false };
    },
    harvest: () => (!ripe().length ? no("There's no ripe wheat within reach, and none in view.") : (s.doing = 'harvesting', { tiles: ripe().length, already: false })),
    mill: () => (!at('windmill') ? no(`There's no windmill within reach.${nearest('windmill')}`) : s.carrying?.kind !== 'wheat' ? no("You're not carrying any wheat.") : (s.doing = 'milling', { count: s.carrying.count, already: false })),
    grab: ({ kind = 'water', count }) => {
      const stack = s.stacks.find((k) => k.kind === kind && near(k.x, k.y));
      if (kind !== 'water' && !stack) return no(`There's no ${kind} within reach, and none in view.`);
      if (s.carrying && s.carrying.kind !== kind) return no(`You're carrying ${s.carrying.count} ${s.carrying.kind}, and you can carry only one kind of thing at a time. town drop puts it down.`);
      if (stack) { const n = Math.min(count ?? stack.count, stack.count, room(kind)); stack.count -= n; take(kind, n); s.stacks = s.stacks.filter((k) => k.count); return { kind, taken: n, left: stack.count, holding: s.carrying }; }
      if (!at('barrel') || !s.barrel) return no("There's no water within reach, and none in view.");
      const n = Math.min(count ?? 2, s.barrel, room('water')); s.barrel -= n; take('water', n);
      return { kind, taken: n, holding: s.carrying, from: 'barrel', state: inBarrel() };
    },
    drop: ({ count }) => {
      if (!s.carrying) return no("You're not carrying anything.");
      const { kind } = s.carrying, n = count ?? s.carrying.count;
      if (kind === 'water') { const all = s.carrying.count; s.carrying = null; return { kind, put: all, onTile: 0, holding: null, spilled: true, text: `You tipped out ${all} water: it is gone.` }; }
      if (n > s.carrying.count) return no(`You're carrying only ${s.carrying.count} ${kind}.`);
      const here = s.stacks.find((k) => k.x === s.at.x && k.y === s.at.y) ?? (s.stacks.push({ kind, count: 0, ...s.at }), s.stacks[s.stacks.length - 1]);
      here.count += n; give(n);
      return { kind, put: n, onTile: here.count, holding: s.carrying };
    },
    put: ({ kind }) => {
      if (!s.carrying) return no("You're not carrying anything.");
      const what = s.carrying.kind, takes = ['barrel', 'oven'].filter((k) => at(k) && (what === 'water' || (what === 'flour' && k === 'oven')) && (!kind || k === kind));
      if (!takes.length) return no(`There's nothing that takes ${what} within reach. town drop ${what === 'water' ? 'tips it out' : 'puts it down'}.`);
      if (takes.length > 1) return no('More than one thing within reach takes water. Say which: town put barrel, town put oven.');
      const n = s.carrying.count; give(n);
      if (takes[0] === 'barrel') s.barrel += n; else s.oven[what] += n;
      return { kind: what, put: n, into: takes[0], state: takes[0] === 'barrel' ? inBarrel() : inOven(), holding: null };
    },
    sell: ({ count }) => {
      if (count !== undefined && !(Number.isInteger(count) && count >= 1)) return no('Give a whole number of at least 1, or none for all of it.');
      if (!at('stand')) return no(`There's nothing that buys within reach${s.stand ? `.${nearest('stand')}` : ', and nothing in view.'}`);
      const why = cantSell(count);
      if (why) return no(why);
      const { kind } = s.carrying, offered = count ?? s.carrying.count, sold = Math.min(offered, wants(kind)), paid = sold * BUYS[kind].price, unsold = offered - sold;
      s.bought = { ...(s.bought.day === s.day ? s.bought : { day: s.day }), [kind]: boughtToday(kind) + sold };
      s.coins += paid; give(sold);
      return { kind, sold, to: 'stand', paid, coins: s.coins, holding: s.carrying, ...(unsold ? { unsold, text: `The town wanted only ${sold} more ${kind} today. The other ${unsold} you still carry.` } : {}) };
    },
    bake: ({ count }) => (!at('oven') ? no(`There's no oven within reach.${nearest('oven')}`)
      : inOven() !== 'ready to bake' ? no(`This oven has no ${s.oven.flour ? 'water' : s.oven.water ? 'flour' : 'flour and no water'} in it.`)
      : s.carrying && s.carrying.kind !== 'bread' ? no(`You're carrying ${s.carrying.count} ${s.carrying.kind}, and what you bake goes into your arms, which hold only one kind of thing at a time. town drop puts it down.`)
      : (s.doing = 'baking', { count: count ?? null, already: false })),
    eat: ({ food }) => {
      const bread = s.carrying?.kind === 'bread';
      if (food !== 'bread') return no(bread ? `${food ? `You can't eat "${food}"` : 'Say what to eat'}. What works here: town eat bread.` : "There's nothing to eat within reach, and none in view.");
      if (!bread) return no("You carry no bread, and there's none within reach or in view.");
      s.doing = 'eating'; return { kind: 'bread', already: false };
    },
    listen: (args) => {
      if (args.done || !s.doing) return { ...idle, cursor: seq, upTo: seq };
      const mood = s.mood;
      const event = { seq: ++seq, at: Date.now(), wakes: true, ...END[s.doing]() };
      s.doing = null;
      // A change of mood's word is an event of its own, after the one that tells what happened.
      const felt = s.mood === mood ? [] : [{ seq: ++seq, at: Date.now(), wakes: false, kind: 'mood', state: s.mood, text: `You ate a bread. You feel ${s.mood}.` }];
      return { ...idle, events: [event, ...felt], upTo: seq, wake: { reasons: ['activityEnded'], why: [event, ...felt], more: [], heard: [], talking: [], needs: { hunger: s.hunger, social: 'fine', energy: 'fine', mood: s.mood } } };
    },
  };
  return { before: seen, calls, state: s };
}

/**
 * A stand-in server playing `scene`: look is `before` until the command's own call, then `after`.
 * `served`: the contracts of an older server, which refuses a CLI that needs a later one, and has no
 * function that came since (`lacks`).
 */
export async function standin(scene) {
  let acted = false;
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { args } = JSON.parse(body || '{}');
    const fn = req.url.split('/api/run/town/')[1];
    seen.push({ fn, args });
    const reply = (value) => res.end(JSON.stringify({ status: 'success', value }));
    if (scene.served) {
      if (fn === 'version') return reply({ compatible: false, update: 'server', contracts: scene.served, server: { version: '0.13.1', build: 'test' }, signIn: null });
      res.statusCode = 400;
      if (scene.lacks?.includes(fn)) return res.end(JSON.stringify({ status: 'error', errorMessage: `Could not find public function for 'town:${fn}'` }));
      return res.end(JSON.stringify({ status: 'error', errorMessage: 'Uncaught ConvexError', errorData: { code: 'CONTRACT_UNSUPPORTED', update: 'server', served: scene.served } }));
    }
    if (fn === 'look') {
      const v = acted && scene.after ? scene.after : scene.before;
      return reply(typeof v === 'function' ? v() : v);
    }
    if (fn === 'heartbeat') return reply(null);
    if (fn === 'version') return reply({ compatible: true, contracts: ['0.4.9'], server: { version: '0.11.0', build: 'test' }, signIn: null });
    const calls = scene.calls || {};
    if (!(fn in calls)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ status: 'error', errorMessage: `Could not find public function for 'town:${fn}'` }));
    }
    const value = typeof calls[fn] === 'function' ? calls[fn](args) : calls[fn];
    // { refuse: '<text>' }: the town says no, as a ConvexError does (or its data, when an object).
    if (value?.refuse) { res.statusCode = 400; return res.end(JSON.stringify({ status: 'error', errorMessage: 'Uncaught ConvexError', errorData: value.refuse })); }
    if (fn !== 'listen' && fn !== 'log') acted = true;
    reply(value);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // A test that fails before it closes its town must not keep the test run from ending.
  server.unref();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-standin-'));
  const url = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url, signIn: url, character: 'Ada', owner: 'ada@local.invalid', taught: true, accessToken: `tat_${'a'.repeat(64)}`,
    refreshToken: `trt_${'b'.repeat(64)}`, accessExpires: Date.now() + 3600_000, renewedAt: Date.now(),
  }));
  return { url, home, seen, reset: () => { acted = false; }, close: () => { server.close(); fs.rmSync(home, { recursive: true, force: true }); } };
}

/** Run a CLI in a folder: { code, out, err }. */
export function run(town, home, argv, { stdin } = {}) {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [town, ...argv],
      { env: { ...process.env, TOWN_HOME: home, TOWN_CONFIG_DIR: path.join(home, 'cfg'), TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '', TOWN_RELEASES_URL: 'http://127.0.0.1:1/releases' } },
      (e, out, err) => resolve({ code: e ? e.code ?? 1 : 0, out, err }));
    child.stdin.end(stdin ?? '');
  });
}

// The keys of a JSON value, as paths ("look.me.position.x"); array items share one path ("events[]").
export function keysOf(value, prefix = '', found = new Set()) {
  if (Array.isArray(value)) { for (const v of value) keysOf(v, `${prefix}[]`, found); return found; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { const p = prefix ? `${prefix}.${k}` : k; found.add(p); keysOf(v, p, found); }
  }
  return found;
}

// node tools/standin.mjs record <path to a town.mjs>: the keys each scene's command prints with --json.
if (process.argv[2] === 'record' && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const town = path.resolve(process.argv[3]);
  const recorded = {};
  for (const [name, scene] of Object.entries(SCENES)) {
    const s = await standin(scene);
    const r = await run(town, s.home, [...(scene.old ?? scene.argv), '--json']);
    s.close();
    try { recorded[name] = [...keysOf(JSON.parse(r.out))].sort(); } catch { recorded[name] = { failed: (r.err || r.out).trim().split('\n')[0] }; }
  }
  console.log(JSON.stringify(recorded, null, 1));
}
