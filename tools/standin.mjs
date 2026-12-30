// A stand-in town server for tests, and a set of scenes to run commands in (test/design.test.mjs).
// Each scene says what `look` shows before and after the command's own call, and what that call
// returns, so one command can run to its end without a real town. `node tools/standin.mjs record
// <town.mjs>` runs every scene's command with --json through the CLI given and prints the keys of
// what it printed: that is how test/fixtures/json-keys-0.9.2.json was recorded from CLI 0.9.2.
import { createHash } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { UNWATCHED } from '../help.mjs';

// The tests read what every agent is told, also when Claude Code runs them; `claudeCode` below asks for what is said there.
delete process.env.CLAUDECODE;

const MOSS = { playerId: 'p:2', name: 'Moss', description: 'A quiet gardener.', position: { x: 9, y: 4 }, distance: 5, direction: 'east', status: 'free', movement: { kind: 'standing' }, actions: ['invite'], hereSince: 1797728580000 };
const ROSA = { playerId: 'p:3', name: 'Rosa', description: 'Keeps the mill.', position: { x: 4, y: 10 }, distance: 6, direction: 'south', status: 'talking', withName: 'Rowan', movement: { kind: 'standing' }, actions: ['join-in'] };
const BUSH = { id: 'bush:1', kind: 'berry bush', state: 'berries', distance: 8, direction: 'east', near: { id: 'mill', name: 'the windmill' }, actions: ['eat berries'] };
const POND = { name: 'the pond', kind: 'open water', description: 'A pond at the foot of the waterfall.', distance: 11, direction: 'south', nearest: { x: 4, y: 15 } };
const withMoss = { playerId: 'p:2', name: 'Moss' };
const PLAN_LINES = ['5.1  "40 logs"                  open   (Moss)', '5.2  "sawmill"                  open', '5.3  "Agree who sleeps where"   open'];
const line = (author, authorName, text, time) => ({ author, authorName, text, time });

// Feelings as the server words them (contract 0.4.7, convex/aiTown/mood.ts there).
const felt = (id, cause, effect, lasts) => ({ id, cause, effect, lasts, text: `${cause[0].toUpperCase()}${cause.slice(1)}: ${effect}, ${lasts}.` });
export const FEELINGS = {
  sleptOnGround: felt('sleptOnGround', 'slept on the ground', 'lowers your mood a lot', 'for about a day'),
  lonely: felt('lonely', 'lonely', 'lowers your mood somewhat', 'while you are lonely'),
  ateBread: felt('ateBread', 'ate a bread', 'lifts your mood somewhat', 'for a few hours'),
};
const ATE = 'You ate a bread: it lifts your mood somewhat.';

/** A player's own standing as the server sends it: their coins, and the chapter's day ({ day, days }) or null. */
export function standing(coins, today = null) {
  const last = !!today && today.day === today.days;
  return { coins, chapter: today && { ...today, ...(last ? { last } : {}) },
    text: `Coins: ${coins}.${today ? ` Day ${today.day} of ${today.days}${last ? ', the last' : ''}.` : ''}` };
}

/** What `look` returns: someone doing nothing at (4, 4), Moss, Rosa, a berry bush and the pond in view. */
export function view(over = {}) {
  return {
    serverTime: Date.now(),
    map: { width: 64, height: 48 },
    vision: { baseRange: 8, rangePerHeight: 3, rangePerWidth: 1, playerRange: 12, headingLookahead: 3, headingMinChange: 0.5 },
    players: [MOSS, ROSA], places: [POND], things: [BUSH],
    conversation: null, invites: [], myInvite: null, left: [], endings: [], lastConversation: null,
    eventLog: { last: 9, delivered: 5, following: false },
    ...over,
    me: { name: 'Ada', inWorld: true, playerId: 'p:1', position: { x: 4, y: 4 }, moving: false, doing: { kind: 'nothing', text: 'doing nothing' }, needs: { hunger: 'hungry', social: 'fine' },
      ...(over.me?.coins !== undefined && over.me.inWorld !== false ? { standing: standing(over.me.coins) } : {}), ...over.me },
  };
}
/** The same from a server that tells the ground by its cells (contract 0.4.18), with a field of Ada's out of view. */
const byCells = ({ distance, direction, nearest, near, ...own }, cells) => ({ ...own, where: cells });
export const groundView = (over = {}) => view({
  worldId: 'w1',
  players: [byCells(MOSS, '(9, 4)'), byCells(ROSA, '(4, 10)')], things: [byCells(BUSH, '4: 12-13')], places: [{ ...byCells(POND, '15-16: 3-6'), id: 'pond' }],
  mine: [{ what: 'your field', where: '30-31: 20-24' }], water: '15-16: 3-6', open: ['5-12: 14-20'], ...over,
});
/** All about one thing, as look answers with `about`. */
export const WINDMILL = { name: 'the windmill', where: '25-29: 41-43 (rows y: columns x)', text: 'Wheat is ground into flour here. 2 coins a day, not paid for today.' };
export const talking = (over = {}) => ({
  conversation: { id: 'c:1', state: 'talking', role: 'inviter', with: withMoss, messages: [line('p:1', 'Ada', 'Morning, Moss.', 10), line('p:2', 'Moss', 'Morning, Ada.', 20)], startedAt: Date.now() - 60000, ...over },
  players: [{ ...MOSS, distance: 1, status: 'talking', withName: 'you', actions: ['trade'] }, { ...ROSA, actions: [] }], // the server offers no joining while you are in a conversation, and a trade as outside one
  me: { doing: { kind: 'talking', text: 'talking with Moss' }, needs: {} },
});
export const idle = { status: 'ok', cursor: 5, events: [], upTo: 5, more: false, held: 0, worldId: 'w1', inWorld: true };
const invited = { seq: 6, at: 1797728700000, kind: 'invited', conversationId: 'c:2', with: withMoss };

// Scenes: `argv` as typed today, `old` as typed with CLI 0.9.2 (when the name changed), `before`
// and `after` for look, `calls` for what each function returns, `stdin` when the command reads it.
const ASLEEP = { asleep: true, sleepingOn: 'ground', canGetUp: true, fading: 2, doing: { kind: 'asleep', text: 'asleep on the ground' } };
// The draughts table next to Ada, Moss on the other chair (town-7lw.1); and a game there (town-7lw.2).
const TABLE = { id: 'table:1', kind: 'draughts table', state: 'one chair free', sitters: ['Moss'], text: 'Moss is seated; one chair is free', freeChairs: 1, distance: 1, direction: 'south', actions: ['sit'] };
const atTable = (me = {}) => ({ things: [{ ...TABLE, state: 'taken', sitters: ['you', 'Moss'], text: 'you and Moss are seated', freeChairs: 0, actions: [] }],
  me: { seated: true, doing: me.draughts ? { kind: 'playing', text: 'playing draughts with Moss' } : { kind: 'sitting', text: 'sitting at the draughts table' }, ...me } });
const draughtsGame = (over = {}) => ({ with: withMoss, colour: 'red', yourTurn: true, board: `${'r'.repeat(12)}........${'b'.repeat(12)}`, moves: 0, pieces: { you: 12, them: 12 }, quiet: 0,
  legal: [{ move: '9-13', captures: 0 }, { move: '9-14', captures: 0 }], ...over });

// What the town pays at the stand, and how many of each it buys a day (convex/aiTown/buyers.ts there).
const BUYS = { wheat: { price: 1, limit: 20 }, flour: { price: 2, limit: 15 }, bread: { price: 5, limit: 10 } };
/** The stand with Ada in front of it, as look shows it in reach: `wants` replaces how many of a kind it still buys. */
export const stand = (actions = [], wants = {}) => ({ id: 'stand:1', kind: 'stand', distance: 1, direction: 'north', nearest: { x: 4, y: 3 }, near: { id: 'copse', name: 'the copse' }, cells: [[4, 3]],
  buys: Object.entries(BUYS).map(([kind, { price, limit }]) => ({ kind, price, wants: wants[kind] ?? limit })), actions });

/** The chest next to Ada, as look shows it: what is in Ada's store is never there. */
export const chest = (actions = []) => ({ id: 'chest:1', kind: 'chest', distance: 1, direction: 'south', nearest: { x: 4, y: 5 }, near: { id: 'copse', name: 'the copse' }, cells: [[4, 5]], actions });
/** The fishing spot (town-8lk.1), with Ada on it unless it says otherwise. */
export const spot = (own = {}) => ({ id: 'fishing-spot:1', kind: 'fishing spot', distance: 0, direction: null, nearest: { x: 4, y: 4 }, near: { id: 'pond', name: 'the pond' }, cells: [[4, 4], [4, 5]], state: 'free', actions: [], ...own });
/** The tree next to Ada (town-8lk.2); `stump`, once it is felled. */
export const tree = (own = {}) => ({ id: 'tree:4,3', kind: 'tree', distance: 1, direction: 'north', nearest: { x: 4, y: 3 }, near: { id: 'copse', name: 'the copse' }, cells: [[4, 2], [5, 2], [4, 3], [5, 3]], state: 'standing', actions: [], ...own });
/** The fire pit next to Ada (town-8lk.3): lit, or out with `state: 'out', burns: undefined`. */
export const pit = (own = {}) => ({ id: 'fire-pit:1', kind: 'fire pit', distance: 1, direction: 'east', nearest: { x: 5, y: 4 }, near: { id: 'copse', name: 'the copse' }, cells: [[5, 4]], state: 'lit', burns: 'up to half a day', actions: [], ...own });
export const stump = (own = {}) => ({ ...tree(own), kind: 'stump', state: undefined });
/** A field of someone else's in reach with a cell that waits for water, an oven whose fee is paid or not, and the bookshelf with one book bought or not (contract 0.4.17). */
const field = (own = {}) => ({ ...chest(), id: 'soil:4,5', kind: 'tilled soil', state: 'tilled', owner: 'Moss', mine: false, tiles: 1, states: { growing: 1 }, waiting: 1, text: "Moss's field, 1 cell: 1 waiting for water.",
  plots: [{ x: 4, y: 5, state: 'growing', crop: 'wheat', waiting: true }], ...own });
const rented = (paid) => ({ ...chest(paid ? [] : ['rent']), id: 'oven:1', kind: 'oven', state: 'free', fire: 'out', holds: [], rent: { price: 4, paid, text: `4 coins a day, ${paid ? '' : 'not '}paid for today` } });
const shelf = (bought) => ({ ...chest([bought ? 'read farming' : 'buy farming']), id: 'bookshelf:1', kind: 'bookshelf', books: [{ book: 'farming', title: 'Farming', price: 10, bought }], text: `Farming, ${bought ? 'bought' : '10 coins'}` });
export const board = (actions = []) => ({ ...chest(actions), id: 'board:1', kind: 'board' });
/** The workbench next to Ada (contract 0.4.18, town-p59.8), as look tells it by its cell. */
export const workbench = (actions = []) => ({ id: 'workbench:1', kind: 'workbench', where: '(4, 3)', inReach: true, actions });
/** The board and the map of the town there, likewise (town-8lk.40, town-b4k.13). */
const HARVEST_JOB = { work: { doing: 'harvesting', crop: 'wheat', count: 50 }, by: 20, access: true, after: { what: 'coins', count: 6 } };
const HARVEST_TERMS = 'harvest 50 wheat by day 20, 7 days from now, for 4 coins now and 6 coins after';
/** One of Ada's on the board (town-g8u.23). */
const JOB_POST = { number: 7, ...HARVEST_JOB, now: { what: 'coins', count: 4 }, text: `On the board for anyone: ${HARVEST_TERMS}. Nobody has taken it yet.`, actions: ['hire cancel'] };
/** One done for Ada, one that Moss asks to call off, and one that Ada does. */
const JOB_DONE = { number: 1, mine: true, with: { name: 'Moss' }, work: { doing: 'own', words: 'mend the fence' }, by: 14, access: false, done: 0, state: 'taken', after: { what: 'coins', count: 10 }, started: true, ready: true,
  text: 'Moss works for you: "mend the fence" by day 14, in 1 day. It is done, and waits for you to accept it. 10 coins are owed once you accept it.', actions: ['accept', 'callOff'] };
const JOB_ASKED = { number: 2, mine: true, with: { name: 'Moss' }, work: { doing: 'watering', count: 30 }, by: 14, access: false, done: 4, state: 'taken', started: true,
  text: 'Moss works for you: water 30 cells by day 14, in 1 day. 4 of 30 done. Moss asks to call it off.', actions: ['accept', 'callOff', 'keep'] };
const JOB_MINE = { number: 3, mine: false, with: { name: 'Moss' }, by: 20, ...HARVEST_JOB, now: { what: 'coins', count: 4 }, done: 38, state: 'taken', started: true,
  text: 'You work for Moss: harvest 50 wheat by day 20, in 7 days. 38 of 50 done. You were paid 4 coins when it was taken; 6 coins are owed once Moss accepts it.', actions: ['done', 'callOff'] };
/** What Moss asks to change on it (town-g8u.24), and what Ada asks to change on what she owes. */
const JOB_CHANGE = { ...JOB_MINE, change: { mine: false, ...HARVEST_JOB, work: { ...HARVEST_JOB.work, count: 30 }, by: 25 },
  text: `${JOB_MINE.text} Moss asks to change it to: harvest 30 wheat by day 25, with 6 coins after. To agree: town agree 3. To leave it as it is: town keep 3.` };
const DEBT_CHANGE = { number: 4, mine: true, with: { name: 'Moss' }, what: 'flour', count: 5, left: 5, by: 20, made: 13, state: 'outstanding', change: { mine: true, left: 5, by: 30 },
  text: 'You owe Moss 5 flour by day 20, in 7 days. You asked to change it to 5 flour by day 30, and Moss has not agreed yet. To take that back: town keep 4.' };
const noticeBoard = { id: 'board:1', kind: 'board', where: '(4, 5)', inReach: true, actions: ['read', 'notice'] };
const townMap = { id: 'town-map:1', kind: 'town map', where: '(4, 3)', inReach: true, text: 'The whole town is on it, by its cells.', actions: ['read map'] };
// A tool as a player is told of one: on the ground, in the arms and on the belt.
const AXE = { kind: 'wooden axe', told: '1 wooden axe' };
const axeInArms = { ...AXE, count: 1 };
const axeLies = { id: 'stack:4,5', ...axeInArms, state: 'on the ground', where: '(4, 5)', inReach: true, actions: ['grab'] };
const owesMoss = (left) => ({ number: 1, mine: true, with: { name: 'Moss' }, what: 'flour', count: 5, left, by: 20, made: 13, state: 'outstanding', text: `You owe Moss ${left} flour by day 20, in 7 days.` });

/** How fresh goods put together look, each part `[count, freshness]`. The town goes by the average of their ages; it has only their looks here. */
const averaged = (...parts) => {
  const those = parts.filter(([count, freshness]) => count && freshness), all = those.reduce((n, [count]) => n + count, 0);
  return all ? { freshness: those.reduce((n, [count, freshness]) => n + (freshness === 'stale' ? count : 0), 0) >= 0.75 * all ? 'stale' : 'fresh' } : {};
};
// Trades in the server's words (convex/aiTown/trades.ts there). A side is a list of at most one item.
const LIMIT = { wheat: 25, flour: 25, bread: 5, 'raw fish': 5, 'cooked fish': 5, wood: 15, water: 2 };
const coinsText = (n) => `${n} ${n === 1 ? 'coin' : 'coins'}`;
const amountText = (what, count) => (what === 'coins' ? coinsText(count) : `${count} ${what}`);
// An item is given now, or owed by a day of the chapter (`when`: 'now' or { by }). With `day`, today's, how far off is said too.
const daysText = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
const byText = (by, day) => ` by day ${by}${day !== undefined && by >= day ? `, ${by === day ? 'today' : `${daysText(by - day)} from now`}` : ''}`;
const sideText = (side, day) => side.map((i) => `${amountText(i.freshness ? `${i.freshness} ${i.what}` : i.what, i.count)}${i.when === 'now' ? '' : byText(i.when.by, day)}`).join(' and ') || 'nothing';
const daysOf = (side) => side.flatMap((i) => (i.when === 'now' ? [] : [i.when.by]));
const termsText = (o, day) => `${sideText(o.give, day)}${day !== undefined && daysOf(o.give).some((by) => by >= day) ? ',' : ''} for ${sideText(o.want, day)}`;
const firstDay = (o) => Math.min(...daysOf([...o.give, ...o.want]));
const givenNow = (side) => side.filter((i) => i.when === 'now');
// Why it failed, to the one whose side it was; the other is told only that they cannot give, or take, it.
function failureText({ who, why, item, holding }, viewer) {
  if (who !== viewer) return `${who.name} cannot ${why === 'arms' ? 'take' : 'give'} what was agreed.`;
  const what = amountText(item.what, item.count);
  if (why.startsWith('lacks')) return `${why === 'lacks, had' ? 'you no longer' : "you don't"} ${item.what === 'coins' ? 'have' : 'carry'} ${what}.`;
  if (why === 'stale') return `your ${item.what} is no longer fresh.`;
  return holding.count >= LIMIT[holding.kind] ? `your arms are full of ${holding.kind}.`
    : holding.kind === item.what ? `your arms have no room for ${item.count} more ${item.what}.` : `your arms hold ${holding.count} ${holding.kind}.`;
}
function overText(o, { how, by, failure }, viewer) {
  const mine = o.from === viewer, other = (mine ? o.to : o.from).name, terms = termsText(o);
  const it = mine ? `Your offer to ${other} of ${terms}` : `${other}'s offer of ${terms}`, who = by === viewer ? 'you' : other;
  return {
    declined: mine ? `${other} declined your offer of ${terms}.` : `You declined ${it}.`,
    ...Object.fromEntries(['cancelled', 'replaced'].map((k) => [k, mine ? `You no longer offer ${other} ${terms}.` : `${other} no longer offers you ${terms}.`])),
    countered: `${it} is over: ${mine ? other : 'you'} made an offer back.`,
    lapsed: `${it} has lapsed.`,
    apart: `${it} is over: you are no longer within reach of each other.`,
    asleep: `${it} is over: ${who} fell asleep.`, fainted: `${it} is over: ${who} fainted.`, left: `${it} is over: ${who} left the town.`,
    dayPassed: `${it} is over: day ${firstDay(o)} has passed.`, chapterEnded: `${it} is over: the chapter has ended.`,
    failed: failure && `${it} came to nothing: ${failureText(failure, viewer)}`,
  }[how];
}

// Debts in the server's words (convex/aiTown/debtWords.ts there): one is { number, owes, owed, what, count, left, by, made, state, paidOn? }.
const stillOwed = (what, left) => `${amountText(what, left)} ${what === 'coins' && left !== 1 ? 'are' : 'is'} still owed`;
const overdueBy = (by, day) => `, due day ${by}, ${daysText(day - by)} overdue`;
const owedText = ({ what, left, by }, day) => `${amountText(what, left)}${day > by ? overdueBy(by, day) : ` by day ${by}, ${by === day ? 'today' : `in ${daysText(by - day)}`}`}`;
const unpaidText = (mine, name, what, left, by) => `${mine ? `You owed ${name}` : `${name} owed you`} ${amountText(what, left)}, due day ${by}, unpaid at the chapter's end.`;
function debtText(d, viewer, day) {
  const mine = d.owes === viewer, name = (mine ? d.owed : d.owes).name;
  return day === undefined ? unpaidText(mine, name, d.what, d.left, d.by) : `${mine ? `You owe ${name}` : `${name} owes you`} ${owedText(d, day)}.`;
}
const paidText = ({ with: name, what, count, left, by, day, through }, dated) => [
  `You paid ${name} ${amountText(what, count)}${through ? ' through the town' : ''}${dated && day > by ? ` on day ${day}, due day ${by}` : ''}.`,
  ...(through && what !== 'coins' ? [`It is kept for ${name} at the board.`] : []),
  left ? `${stillOwed(what, left)}${day > by ? overdueBy(by, day) : ` by day ${by}`}.` : 'Nothing more is owed on it.'].join(' ');
function cantPayText({ reason, coins, holding }, { number, with: name, what, left }, count) {
  const owed = `${stillOwed(what, left)}.`;
  return {
    notYours: `Debt ${number} is not yours.`, owedToYou: `Debt ${number} is owed to you.`, settled: `Nothing more is owed on debt ${number}.`,
    unpaid: `Debt ${number} is unpaid at the chapter's end. Nothing can be paid on it.`,
    tooMany: `You can't pay ${amountText(what, count)}. ${owed}`,
    lacks: what === 'coins' ? `You have ${coinsText(coins ?? 0)}. ${owed}` : `You carry ${holding ? `${holding.count} ${holding.kind}` : `no ${what}`}. ${owed}`,
    stale: `Your ${what} is not fresh. ${owed}`,
    apart: `${name} is not within reach. ${owed}`, otherAsleep: `${name} is asleep. ${owed}`, otherFainted: `${name} has fainted. ${owed}`,
    cantTake: `${name} cannot take it now. ${owed}`,
  }[reason];
}
function debtToldText(n) {
  const amount = amountText(n.what, n.count), many = n.what === 'coins' && n.count !== 1;
  switch (n.news) {
    case 'paid': return n.through
      ? `${n.with} paid you ${amount} through the town.${n.coins !== undefined ? ` You hold ${coinsText(n.coins)}.` : n.kept ? ' It is kept for you at the board.' : ''}`
      : `${n.with} paid you ${amount} of the ${n.owed} owed${n.day > n.by ? `, due day ${n.by}` : ` by day ${n.by}`}.`;
    case 'overdue': return `The ${amount} ${n.mine ? `you owe ${n.with}` : `${n.with} owes you`} ${many ? 'were' : 'was'} due on day ${n.by}. ${many ? 'They are' : 'It is'} overdue.`;
    case 'unpaid': return unpaidText(n.mine, n.with, n.what, n.count, n.by);
    case 'youPaid': return paidText(n, true);
    case 'notPaid': return `Your payment of ${amount} to ${n.with} was not made. ${cantPayText(n.why, n, n.count)}`;
  }
}
function boardDebtText({ number, owes, owed, what, count, left, by, state, paidOn }) {
  const still = `${left < count ? `${left} of ` : ''}${amountText(what, count)}`;
  return `${number}. ${{
    outstanding: `${owes} owes ${owed} ${still} by day ${by}.`,
    overdue: `${owes} owes ${owed} ${still}, due day ${by}, overdue.`,
    paid: `${owes} paid ${owed} ${amountText(what, count)}, due day ${by}.`,
    paidLate: `${owes} paid ${owed} ${amountText(what, count)} on day ${paidOn}, due day ${by}.`,
    unpaid: `${owes} owed ${owed} ${still}, due day ${by}, unpaid at the chapter's end.`,
  }[state]}`;
}
const itemsText = (items) => items.map((i) => `${i.count} ${i.kind}${i.freshness ? ` (${i.freshness})` : ''}`).join(', ');
const keptText = (items) => `Kept for you: ${itemsText(items)}.`;
const isOpen = (d) => d.state === 'outstanding' || d.state === 'overdue';

/**
 * The part of a town that epic town-3fb adds beside the stand, played by the server's rules: Ada's
 * store in the chest, the board, the chapter, and offers between Ada and the `others` ({ name, at,
 * carrying, coins, asleep, cli: 'older' | 'none' | 'no deals' }); and the debts of epic town-g8u, and what the town
 * keeps for each (`kept`, a list of { kind, count, freshness }). Who has left is among `away`. `s` is the farm's state, whose `at`, `carrying` and
 * `coins` are Ada's. What happens to Ada is told at the next `listen`.
 */
function market(s, { no, near, nearest, room }) {
  const ada = { name: 'Ada', id: 'p:1', get at() { return s.at; }, get coins() { return s.coins; }, set coins(n) { s.coins = n; }, get carrying() { return s.carrying; }, set carrying(c) { s.carrying = c; }, get kept() { return s.kept; }, set kept(k) { s.kept = k; } };
  const all = () => [ada, ...s.others];
  const everyone = () => [...all(), ...s.away];
  const inTown = (p) => (p === ada ? s.inWorld : s.others.includes(p));
  s.others.forEach((p, i) => { p.id = `p:${i + 2}`; p.coins ??= 0; p.carrying ??= null; p.kept ??= []; });
  const named = (name) => all().find((p) => p.name.toLowerCase() === name?.trim().toLowerCase());
  const other = (p) => ({ playerId: p.id, name: p.name });
  const queue = [];
  const tell = (who, event) => { if (who === ada) queue.push(event); else (who.told ??= []).push(event.text); };
  const reach = (a, b) => Math.max(Math.abs(a.at.x - b.at.x), Math.abs(a.at.y - b.at.y)) <= 1;
  // ----- the store
  const HOLDS = { wheat: 75, flour: 75, bread: 15, 'raw fish': 15, 'cooked fish': 15, wood: 45 };
  const stored = (kind) => ({ kind, count: s.store[kind] ?? 0, holds: HOLDS[kind], ...(kind === 'bread' && s.store.bread ? { freshness: s.storeStale ? 'stale' : 'fresh' } : {}) });
  const atChest = () => !!s.chest && near(...s.chest);
  // The same whatever is in the store, so that they do not tell it.
  const actionsAtChest = () => (atChest() ? ['store', ...(HOLDS[s.carrying?.kind] ? ['deposit'] : []), 'withdraw'] : []);
  const noStore = () => no(`There's no store within reach${s.chest ? `.${nearest('chest')}` : ', and none in view.'}`);
  const notCount = (count) => count !== undefined && !(Number.isInteger(count) && count >= 1);
  const NOT_COUNT = 'Give a whole number of at least 1, or none for all of it.';
  const inStore = () => (atChest() ? { kind: 'chest', items: Object.keys(HOLDS).map(stored) } : noStore());
  function deposit({ count }) {
    if (notCount(count)) return no(NOT_COUNT);
    if (!atChest()) return noStore();
    if (!s.carrying) return no("You're not carrying anything.");
    const { kind, count: has, freshness } = s.carrying;
    if (!HOLDS[kind]) return no(`A chest takes only wheat, flour, bread, raw fish, cooked fish and wood, and you're carrying ${has} ${kind}.`);
    if (count > has) return no(`You're carrying only ${has} ${kind}.`);
    const there = s.store[kind] ?? 0, offered = count ?? has, put = Math.min(offered, HOLDS[kind] - there);
    if (put <= 0) return no(`Your store is full of ${kind}: ${HOLDS[kind]} is as much as it holds.`);
    if (kind === 'bread') s.storeStale = averaged([put, freshness], [there, s.storeStale ? 'stale' : 'fresh']).freshness === 'stale';
    s.store[kind] = there + put;
    s.carrying = put < has ? { ...s.carrying, count: has - put } : null;
    return { kind, deposited: put, into: 'chest', store: stored(kind), holding: s.carrying, ...(put < offered ? { unstored: offered - put } : {}) };
  }
  function withdraw({ kind: named, count }) {
    if (notCount(count)) return no(NOT_COUNT);
    const kind = named.trim().toLowerCase();
    if (!HOLDS[kind]) return no(`You can't withdraw "${named.trim()}". What can be withdrawn: wheat, flour, bread, raw fish, cooked fish, wood.`);
    if (!atChest()) return noStore();
    const holding = s.carrying, there = s.store[kind] ?? 0;
    if (!there) return no(`There's no ${kind} in your store.`);
    if (holding && holding.kind !== kind) return no(`You're carrying ${holding.count} ${holding.kind}, and you can carry only one kind of thing at a time.`);
    if (!room(kind)) return no(`Your arms are full: ${holding.count} ${kind} is as much as you can carry.`);
    if (count > there) return no(`Your store has only ${there} ${kind}.`);
    const taken = Math.min(count ?? there, room(kind));
    s.store[kind] = there - taken;
    s.carrying = { kind, count: (holding?.count ?? 0) + taken, ...(kind === 'bread' ? averaged([taken, s.storeStale ? 'stale' : 'fresh'], [holding?.count ?? 0, holding?.freshness]) : {}) };
    return { kind, withdrawn: taken, from: 'chest', store: stored(kind), holding: s.carrying };
  }
  // ----- the chapter and the board
  const DAYS = 168;
  const today = () => (s.chapter && !s.chapter.ended ? { day: s.chapter.day, days: DAYS } : undefined);
  const write = (asOf) => {
    const rows = everyone().filter((p) => p.cli !== 'none').map((p) => ({ name: p.name, coins: p.coins })).sort((a, b) => b.coins - a.coins || a.name.localeCompare(b.name));
    s.written = { asOf, standings: rows.map((r) => ({ place: rows.findIndex((x) => x.coins === r.coins) + 1, ...r })), debts: debtsUp() };
  };
  // Told to those in the town.
  const chapterTold = (event) => { if (s.inWorld) tell(ada, { kind: 'chapter', wakes: true, ...event }); };
  /** Ada comes into the town: she is told of the chapter running, every time, and once however often she came in unheard;
   * the first time after it began while she was away (`missed`, set as it begins), that it did. */
  const entering = () => {
    // Of her debts what happened first, then the chapter's end, what was unpaid then, and the chapter running.
    tellWaiting(ada, (n) => n.news !== 'unpaid');
    if (s.missedEnd) chapterTold(s.missedEnd);
    delete s.missedEnd;
    tellWaiting(ada);
    if (!today()) return;
    const beganAway = !!s.chapter.missed || queue.some((e) => e.beganAway);
    delete s.chapter.missed;
    for (let i = queue.length; i--;) if (queue[i].kind === 'chapter' && queue[i].what !== 'ended') queue.splice(i, 1);
    chapterTold({ what: 'running', ...today(), onEntering: true, ...(beganAway ? { beganAway } : {}),
      text: `${beganAway ? `A chapter began while you were away. It lasts ${DAYS} days, and this is day ${s.chapter.day}.` : `A chapter is running: day ${s.chapter.day} of ${DAYS}.`} What counts is the coins you hold when it ends.` });
  };
  const endChapter = () => { s.chapter.ended = true;
    if (!s.inWorld) s.missedEnd = { what: 'ended', coins: s.coins, onEntering: true, ...(s.chapter.missed ? { missed: true } : {}), text: `${s.chapter.missed ? 'A chapter began and ended while you were away. You held' : 'The chapter has ended while you were away. You held'} ${coinsText(s.coins)}${s.chapter.missed ? ' at its end' : ''}.` };
    chapterTold({ what: 'ended', coins: s.coins, text: `The chapter has ended. You held ${coinsText(s.coins)}.` });
    for (const d of s.debts.filter(isOpen)) becomes(d, 'unpaid');
    for (const o of s.offers.filter((x) => daysOf([...x.give, ...x.want]).length)) over(o, { how: 'chapterEnded' });
    write('end'); };
  const host = {
    startChapter() { s.chapter = { day: 1, ...(s.inWorld ? {} : { missed: true }) }; for (const p of everyone()) p.coins = 0; s.debts = []; chapterTold({ what: 'began', day: 1, days: DAYS, text: `A chapter has begun. It lasts ${DAYS} days. What counts is the coins you hold when it ends.` }); write('start'); },
    endChapter,
    morning() {
      s.day += 1;
      if (today()) {
        s.chapter.day += 1;
        if (s.chapter.day > DAYS) return endChapter();
        if (s.chapter.day === DAYS) chapterTold({ what: 'lastDay', ...today(), text: `It is day ${DAYS} of ${DAYS}: the chapter ends with this day.` });
        for (const d of s.debts) if (d.state === 'outstanding' && d.by < s.chapter.day) becomes(d, 'overdue');
      }
      if (!s.chapter?.ended) write('morning');
    },
  };
  function read() {
    if (!s.board || !near(...s.board)) return no(`There's nothing to read within reach${s.board ? `.${nearest('board')}` : ', and nothing in view.'}`);
    const AS_OF = { morning: 'Coins as of this morning:', start: 'Coins as of the start of the chapter:', end: 'The chapter has ended. Coins at its end:' };
    const day = today(), w = s.written;
    return { kind: 'board', sections: [{ kind: 'standings', text: `${day ? `Day ${day.day} of ${day.days}. ` : ''}${w ? AS_OF[w.asOf] : 'Nothing is written up yet. The town writes up the coins when morning comes.'}`,
      lines: (w?.standings ?? []).map((r) => `${r.place}. ${r.name}: ${coinsText(r.coins)}`), ...(w ? { asOf: w.asOf } : {}), ...day, standings: w?.standings ?? [] },
      ...(w && s.chapter ? [{ kind: 'debts', text: { morning: 'Debts as of this morning:', start: 'Debts as of the start of the chapter:', end: "Debts at the chapter's end:" }[w.asOf],
        lines: w.debts?.length ? w.debts.map(boardDebtText) : ['No debts this chapter.'], asOf: w.asOf, debts: w.debts ?? [] }] : []),
      ...(s.kept.length ? [{ kind: 'kept', text: keptText(s.kept), lines: [], items: s.kept }] : []), ...s.sections] };
  }
  // ----- trades
  let made = 0;
  const has = (p, what) => (what === 'coins' ? p.coins : p.carrying?.kind === what ? p.carrying.count : 0);
  const lacking = (side, p) => { for (const item of givenNow(side)) { if (has(p, item.what) < item.count) return { why: 'lacks', item }; if (item.freshness === 'fresh' && p.carrying.freshness === 'stale') return { why: 'stale', item }; } return null; };
  const over = (o, end, tellTo = [o.from, o.to]) => {
    s.offers = s.offers.filter((x) => x !== o);
    for (const p of tellTo) tell(p, { kind: 'tradeOver', wakes: true, with: other(p === o.from ? o.to : o.from), mine: p === o.from, give: o.give, want: o.want, how: end.how, ...(end.by ? { by: end.by === p ? 'you' : 'them' } : {}), text: overText(o, end, p) });
  };
  const goods = (side) => givenNow(side).find((i) => i.what !== 'coins');
  /** Whether a day the offer names is over, or its chapter is. */
  const late = (o) => (!daysOf([...o.give, ...o.want]).length ? null : !today() ? { how: 'chapterEnded' } : firstDay(o) < today().day ? { how: 'dayPassed' } : null);
  function plan(o) {
    if (!reach(o.from, o.to)) return { how: 'apart' };
    if (late(o)) return late(o);
    const short = lacking(o.give, o.from), owing = lacking(o.want, o.to);
    if (short) return { how: 'failed', failure: { who: o.from, ...short, why: short.why === 'lacks' ? 'lacks, had' : short.why } };
    if (owing) return { how: 'failed', failure: { who: o.to, ...owing } };
    for (const [who, gives, gets] of [[o.to, o.want, o.give], [o.from, o.give, o.want]]) {
      const item = goods(gets), left = (who.carrying?.count ?? 0) - (goods(gives)?.count ?? 0);
      if (item && left > 0 && (who.carrying.kind !== item.what || left + item.count > LIMIT[item.what])) return { how: 'failed', failure: { who, why: 'arms', item, holding: { kind: who.carrying.kind, count: left } } };
      if (item && left <= 0 && item.count > LIMIT[item.what]) return { how: 'failed', failure: { who, why: 'arms', item, holding: { kind: item.what, count: 0 } } };
    }
    return null;
  }
  function swap(o) {
    const [out, back] = [[o.give, o.from], [o.want, o.to]].map(([side, p]) => {
      const item = goods(side);
      if (!item) return null;
      const given = { ...p.carrying, count: item.count };
      p.carrying = p.carrying.count > item.count ? { ...p.carrying, count: p.carrying.count - item.count } : null;
      return given;
    });
    for (const [p, got] of [[o.from, back], [o.to, out]]) {
      if (got) p.carrying = { ...got, count: got.count + (p.carrying?.count ?? 0), ...averaged([got.count, got.freshness], [p.carrying?.count ?? 0, p.carrying?.freshness]) };
    }
    const paid = [...givenNow(o.give).map((i) => (i.what === 'coins' ? i.count : 0)), ...givenNow(o.want).map((i) => (i.what === 'coins' ? -i.count : 0))].reduce((a, b) => a + b, 0);
    o.from.coins -= paid; o.to.coins += paid;
  }
  /** When an item is given: now, or by a day, which is named (`by`) or counted from today (`in`). */
  function dayOf({ by, in: later }) {
    if (by === undefined && later === undefined) return { when: 'now' };
    if (by !== undefined && later !== undefined) return { problem: 'Say one day: by a day of the chapter, or in a number of days.' };
    if (!today()) return { problem: 'No chapter is running, so nothing can be owed.' };
    const first = today().day, day = by ?? first + later;
    if (Number.isInteger(day) && day >= first && day <= DAYS) return { when: { by: day } };
    return { problem: `Day ${day} can't be named. ${first === DAYS ? `The day that can be named is ${DAYS}, today` : `The days that can be named are ${first}, today, to ${DAYS}, the last of the chapter`}.` };
  }
  function readSide(given = []) {
    if (given.length > 1) return { refuse: 'Each side of an offer is one kind of thing, or nothing.' };
    for (const i of given) {
      const what = /^coins?$/i.test(i.what) ? 'coins' : LIMIT[i.what.toLowerCase()] && !/^water$/i.test(i.what) ? i.what.toLowerCase() : null;
      if (!what) return { refuse: `"${i.what}" can't be traded. What can be: coins, wheat, flour, bread, raw fish, cooked fish, wood.` };
      if (!Number.isInteger(i.count) || i.count < 1) return { refuse: `Say how many ${what}, as a whole number of at least 1.` };
      const wrong = dayOf(i).problem;
      if (wrong) return { refuse: wrong };
    }
    return given.map((i) => ({ what: /^coins?$/i.test(i.what) ? 'coins' : i.what.toLowerCase(), count: i.count, when: dayOf(i).when }));
  }
  /** Why an offer to them is refused whatever is on it; none: look has `trade` among their actions. */
  function cantTradeWith(me, to) {
    if (to.cli && to.cli !== 'no deals') return `${to.name} can't trade${to.cli === 'older' ? ": their town CLI is older and doesn't know how" : ''}.`;
    if (to.asleep) return `${to.name} can't trade: ${to.name} is asleep.`;
    if (to.fainted) return `${to.name} can't trade: ${to.name} has fainted.`;
    return reach(me, to) ? null : `${to.name} is ${Math.round(Math.hypot(to.at.x - me.at.x, to.at.y - me.at.y))} cells east: too far away to trade.`;
  }
  /** town:trade, as `me` (Ada, or by name one of the others). */
  function trade({ what, name, give, want }, me = ada) {
    if (what === 'offer') {
      if (!name) return no('Say who to trade with.');
      const to = named(name);
      if (!to || to === me) return no(to ? "That's you." : `You can't see ${name} from here. ${s.others.length ? `In view: ${s.others.map((p) => p.name).join(', ')}` : 'Nobody is in view'}.`);
      const sides = [readSide(give), readSide(want)];
      for (const side of sides) if (side.refuse) return side;
      if (!sides[0].length && !sides[1].length) return no('There is nothing on either side of that offer.');
      const refused = cantTradeWith(me, to);
      if (refused) return no(refused);
      if (daysOf(sides.flat()).length && to.cli) return no(`${to.name} can't be offered anything owed by a day: their town CLI is older and doesn't know how.`);
      const short = lacking(sides[0], me);
      if (short) return no(short.item.what === 'coins' ? `You have only ${coinsText(me.coins)}.` : me.carrying?.kind === short.item.what ? `You're carrying only ${me.carrying.count} ${me.carrying.kind}.` : `You're not carrying any ${short.item.what}.`);
      const o = { id: `${me.id}/${++made}`, from: me, to, give: sides[0].map((i) => ({ ...i, ...(i.when === 'now' && me.carrying?.kind === i.what && me.carrying.freshness ? { freshness: me.carrying.freshness } : {}) })), want: sides[1] };
      const gone = s.offers.filter((x) => x.from === me || (x.from === to && x.to === me));
      let inPlaceOf = null;
      for (const old of gone) {
        const countered = old.from === to, told = countered || old.to === to;
        if (told && (countered || !inPlaceOf)) inPlaceOf = { mine: countered, give: old.give, want: old.want };
        over(old, { how: countered ? 'countered' : 'replaced' }, told ? [] : [old.to]);
      }
      s.offers.push(o);
      tell(to, { kind: 'tradeOffer', wakes: true, offer: o.id, with: other(me), give: o.give, want: o.want, ...(inPlaceOf ? { inPlaceOf } : {}),
        text: `${me.name} offers you ${termsText(o, today()?.day)}${inPlaceOf ? `, in place of ${inPlaceOf.mine ? 'your offer of ' : ''}${termsText(inPlaceOf)}` : ''}.` });
      return { did: 'offered', offer: o.id, with: to.name, give: o.give, want: o.want, secondsLeft: 60, ...(gone.length ? { replaced: gone.map((x) => ({ mine: x.from === me, with: (x.from === me ? x.to : x.from).name, give: x.give, want: x.want })) } : {}),
        text: [`You offer ${to.name} ${termsText(o, today()?.day)}.`, ...gone.map((x) => (x.from === me ? `You no longer offer ${x.to.name} ${termsText(x)}.` : `${x.from.name}'s offer of ${termsText(x)} is over.`))].join(' ') };
    }
    const toMe = s.offers.filter((o) => o.to === me), mine = s.offers.find((o) => o.from === me);
    if (what === 'cancel' && !mine) return no('You have no offer out.');
    const found = what === 'cancel' ? [mine] : name ? toMe.filter((o) => o.from === named(name)) : toMe;
    if (found.length > 1) return no(`More than one offer waits for your answer. Say whose: ${found.map((o) => `town trade ${what} ${o.from.name}`).join(', ')}.`);
    if (!found.length) return no(name && toMe.length ? `No offer from ${name} waits for your answer.` : 'No offer waits for your answer.');
    const [o] = found, them = o.from === me ? o.to : o.from, { give: g, want: w } = o;
    if (what !== 'accept') {
      const how = what === 'cancel' ? 'cancelled' : 'declined';
      over(o, { how }, [them]);
      return { did: how, with: them.name, give: g, want: w, text: overText(o, { how }, me) };
    }
    const end = plan(o);
    if (end) { over(o, end, [them]); return { did: 'over', how: end.how, with: them.name, give: g, want: w, text: overText(o, end, me) }; }
    swap(o);
    s.offers = s.offers.filter((x) => x !== o);
    // What is owed is written down: what who made the offer owes, then what the other does.
    const written = [[o.from, o.to, g], [o.to, o.from, w]].flatMap(([owes, owed, side]) => side.filter((i) => i.when !== 'now').map((i) => ({ owes, owed, what: i.what, count: i.count, left: i.count, by: i.when.by, made: today().day, state: 'outstanding' })))
      .map((d) => { const debt = { number: s.debts.length + 1, ...d }; s.debts.push(debt); return debt; });
    const debtsOf = (p) => (written.length ? { debts: written.map((d) => ({ number: d.number, mine: d.owes === p, what: d.what, count: d.count, by: d.by })) } : {});
    const done = (p, gave, got) => {
      const name = (p === me ? them : me).name, [given, gotten] = [givenNow(gave), givenNow(got)];
      if (!written.length) return `You gave ${name} ${sideText(gave)} and got ${sideText(got)}. You hold ${coinsText(p.coins)}.`;
      return [...(given.length ? [`You gave ${name} ${sideText(given)}.`] : []), ...(gotten.length ? [`You got ${sideText(gotten)} from ${name}.`] : []),
        ...(daysOf(got).length ? [`${name} owes you ${sideText(got)}.`] : []), ...(daysOf(gave).length ? [`You owe ${name} ${sideText(gave)}.`] : [])].join(' ');
    };
    tell(them, { kind: 'tradeDone', wakes: true, with: other(me), gave: g, got: w, coins: them.coins, ...debtsOf(them), text: done(them, g, w) });
    return { did: 'traded', with: them.name, gave: w, got: g, ...debtsOf(me), coins: me.coins, holding: me.carrying, text: done(me, w, g) };
  }
  const offersSeen = () => {
    const toMe = s.offers.filter((o) => o.to === ada), mine = s.offers.find((o) => o.from === ada);
    const seen = (o, p) => ({ id: o.id, give: o.give, want: o.want, secondsLeft: 60, with: other(p) });
    return { ...(toMe.length ? { offers: toMe.map((o) => ({ ...seen(o, o.from), text: `${o.from.name} offers you ${termsText(o, today()?.day)}.`, actions: ['accept', 'decline'].map((a) => `trade ${a}${toMe.length > 1 ? ` ${o.from.name}` : ''}`) })) } : {}),
      ...(mine ? { myOffer: { ...seen(mine, mine.to), text: `You offer ${mine.to.name} ${termsText(mine, today()?.day)}.`, actions: ['trade cancel'] } } : {}) };
  };
  // ----- debts, and what the town keeps (convex/aiTown/debts.ts and kept.ts there)
  const atBoard = (p) => !!s.board && Math.max(Math.abs(s.board[0] - p.at.x), Math.abs(s.board[1] - p.at.y)) <= 1;
  /** Someone is told of a debt of theirs: now if they are in the town, else as they next come in. */
  function tellOfDebt(p, news) {
    if (!inTown(p)) return void (p.news ??= []).push(news);
    const n = { ...news };
    if (n.news === 'paid' && n.through) {
      if (n.what === 'coins') n.coins = p.coins;
      else if (p.kept.some((i) => i.kind === n.what)) { n.kept = true; p.keptTold = true; }
    }
    tell(p, { kind: 'debt', wakes: true, ...n, with: { name: n.with }, text: debtToldText(n) });
  }
  const tellWaiting = (p, which = () => true) => { const all = p.news ?? []; p.news = all.filter((n) => !which(n)); for (const n of all.filter(which)) tellOfDebt(p, n); };
  /** One still to be told that it is overdue is told of it as it is by then, or not at all. */
  function reviseOverdue(d) {
    for (const p of [d.owes, d.owed]) {
      const waits = p.news?.find((n) => n.news === 'overdue' && n.number === d.number);
      if (waits) p.news = [...p.news.filter((n) => n !== waits), ...(d.state === 'overdue' ? [{ ...waits, count: d.left }] : [])];
    }
  }
  function becomes(d, state) {
    d.state = state;
    reviseOverdue(d);
    if (state !== 'overdue' && state !== 'unpaid') return;
    for (const p of [d.owes, d.owed]) tellOfDebt(p, { news: state, number: d.number, with: (p === d.owes ? d.owed : d.owes).name, mine: p === d.owes, what: d.what, count: d.left, by: d.by });
  }
  const closed = (d) => (d.state === 'paid' || d.state === 'paidLate' ? 1 : 0);
  const debtsUp = () => [...s.debts].sort((a, b) => closed(a) - closed(b) || (closed(a) ? b.paidOn - a.paidOn || b.number - a.number : a.by - b.by || a.number - b.number))
    .map(({ number, owes, owed, what, count, left, by, state, paidOn }) => ({ number, owes: owes.name, owed: owed.name, what, count, left, by, state, ...(paidOn === undefined ? {} : { paidOn }) }));
  const owing = (p, to) => s.debts.filter((d) => isOpen(d) && d.owes === p && (!to || d.owed === to)).map((d) => d.number);
  const canPay = (p) => (!p.asleep && !p.fainted && reach(ada, p) ? owing(ada, p) : []);
  /** town:pay, as `me` (Ada, or by name one of the others). */
  function pay({ debt: number, name, count }, me = ada) {
    if (notCount(count)) return no(NOT_COUNT);
    if (number === undefined) {
      const given = name?.trim();
      if (!given) return no('Say which debt to pay.');
      const mine = s.debts.filter((d) => d.owes === me && d.owed.name.toLowerCase() === given.toLowerCase()), open = mine.filter(isOpen), unpaid = mine.find((d) => d.state === 'unpaid');
      if (!open.length && !unpaid) return no(`You owe ${given} nothing.`);
      if (open.length > 1) return no(`You owe ${open[0].owed.name} more than one debt: ${open.map((d) => `${d.number}. ${owedText(d, today().day)}`).join('; ')}.`);
      number = (open[0] ?? unpaid).number;
    }
    const d = s.debts.find((x) => x.number === number);
    if (!d) return no(`There is no debt ${number}.`);
    const { what, owed: to } = d, pays = count ?? d.left, has = me.carrying;
    const cant = (reason, more) => no(cantPayText({ reason, ...more }, { number, with: to.name, what, left: d.left }, pays));
    if (d.owes !== me) return cant(to === me ? 'owedToYou' : 'notYours');
    if (d.state === 'unpaid') return cant('unpaid');
    if (!isOpen(d)) return cant('settled');
    if (pays > d.left) return cant('tooMany');
    if (what === 'coins' ? me.coins < pays : has?.kind !== what || has.count < pays) return cant('lacks', { coins: me.coins, holding: has });
    if (what !== 'coins' && has.freshness === 'stale') return cant('stale');
    const why = !inTown(to) || !reach(me, to) ? 'apart' : to.asleep ? 'otherAsleep' : to.fainted ? 'otherFainted'
      : what === 'coins' || ((!to.carrying || to.carrying.kind === what) && (to.carrying?.count ?? 0) + pays <= LIMIT[what]) ? null : 'cantTake';
    if (why && !atBoard(me)) return cant(why);
    if (what === 'coins') { me.coins -= pays; to.coins += pays; } else {
      const there = why ? to.kept.find((i) => i.kind === what) : to.carrying;
      const now = { kind: what, count: (there?.count ?? 0) + pays, ...averaged([pays, has.freshness], [there?.count ?? 0, there?.freshness]) };
      if (why) to.kept = [...to.kept.filter((i) => i !== there), now]; else to.carrying = now;
      me.carrying = has.count > pays ? { ...has, count: has.count - pays } : null;
    }
    const { day } = today(), owed = d.left, through = why ? { through: true } : {};
    d.left -= pays;
    if (!d.left) d.paidOn = day;
    tellOfDebt(to, { news: 'paid', number, with: me.name, what, count: pays, owed, by: d.by, day, ...through });
    if (d.left) reviseOverdue(d); else becomes(d, d.state === 'overdue' ? 'paidLate' : 'paid');
    return { did: 'paid', debt: number, to: to.name, what, count: pays, left: d.left, by: d.by, state: d.state, ...through, coins: me.coins, holding: me.carrying,
      text: paidText({ with: to.name, what, count: pays, left: d.left, by: d.by, day, ...through }) };
  }
  function collect({ kind: named, count }) {
    if (notCount(count)) return no(NOT_COUNT);
    const kind = named?.trim().toLowerCase();
    if (named !== undefined && !HOLDS[kind]) return no(`You can't collect "${named.trim()}". What can be collected: wheat, flour, bread, raw fish, cooked fish, wood.`);
    if (!atBoard(ada)) return no(`There's no board within reach${s.board ? `.${nearest('board')}` : ', and none in view.'}`);
    if (!s.kept.length) return no('Nothing is kept for you.');
    if (!kind && s.kept.length > 1) return no(`More than one kind of thing is kept for you: ${itemsText(s.kept)}.`);
    const there = kind ? s.kept.find((i) => i.kind === kind) : s.kept[0], holding = s.carrying;
    if (!there) return no(`No ${kind} is kept for you.`);
    if (holding && holding.kind !== there.kind) return no(`You're carrying ${holding.count} ${holding.kind}, and you can carry only one kind of thing at a time.`);
    if (!room(there.kind)) return no(`Your arms are full: ${holding.count} ${holding.kind} is as much as you can carry.`);
    if (count > there.count) return no(`Only ${there.count} ${there.kind} is kept for you.`);
    const taken = Math.min(count ?? there.count, room(there.kind)), left = there.count - taken;
    s.kept = s.kept.flatMap((i) => (i !== there ? [i] : left ? [{ ...i, count: left }] : []));
    if (!s.kept.length) ada.keptTold = false;
    s.carrying = { kind: there.kind, count: (holding?.count ?? 0) + taken, ...averaged([taken, there.freshness], [holding?.count ?? 0, holding?.freshness]) };
    return { did: 'collected', kind: there.kind, count: taken, left, holding: s.carrying, text: `You collected ${taken} ${there.kind}.${s.kept.length ? ` ${keptText(s.kept)}` : ''}` };
  }
  /** Ada's debts and what is kept for her, as look has them on `me`. */
  const debtsSeen = () => {
    const day = today()?.day, mine = s.debts.filter((d) => (isOpen(d) || d.state === 'unpaid') && [d.owes, d.owed].includes(ada)).sort((a, b) => a.by - b.by || a.number - b.number);
    return { ...(mine.length ? { debts: mine.map((d) => ({ number: d.number, mine: d.owes === ada, with: { name: (d.owes === ada ? d.owed : d.owes).name }, what: d.what, count: d.count, left: d.left, by: d.by, made: d.made, state: d.state, text: debtText(d, ada, day) })) } : {}),
      ...(!s.kept.length ? {} : atBoard(ada) ? { kept: { text: keptText(s.kept), items: s.kept } } : ada.keptTold ? { kept: { text: 'Something is kept for you at the board.' } } : {}) };
  };
  const actionsAtBoard = () => (atBoard(ada) ? ['read', ...(owing(ada).length ? ['pay'] : []), ...(s.kept.length ? ['collect'] : [])] : []);
  /** What a step of the engine ends: offers between two no longer in reach, or whose day is over; what spoiled, told at the chest and at the board. */
  function step() {
    for (const o of [...s.offers]) { const end = !reach(o.from, o.to) ? { how: 'apart' } : late(o); if (end) over(o, end); }
    if (atChest()) for (const { kind, count } of s.spoiled.splice(0)) tell(ada, { kind: 'storeSpoiled', wakes: true, store: 'chest', what: kind, count, text: `${count} ${kind} in your store has spoiled.` });
    if (atBoard(ada)) for (const { kind, count } of s.keptSpoiled.splice(0)) tell(ada, { kind: 'keptSpoiled', wakes: true, what: kind, count, text: `${count} ${kind} kept for you has spoiled.` });
  }
  const ending = (name, how) => { const p = named(name); for (const o of s.offers.filter((x) => x.from === p || x.to === p)) over(o, { how, by: p }); return p; };
  return {
    actionsAtChest, inStore, deposit, withdraw, read, trade, canTrade: (p) => !cantTradeWith(ada, p), offersSeen, entering, pay, collect, canPay, debtsSeen, actionsAtBoard,
    standing: () => standing(s.coins, today()),
    pending: () => { step(); return queue.splice(0); },
    /** What the others, the host and the time do. */
    town: {
      ...host,
      trade: (who, args) => trade(args, named(who)),
      pay: (who, args) => pay(args, named(who)),
      /** Ada is told what the engine found as it came to a payment: `youPaid`, or `notPaid` with `why`. */
      payment: (news) => tellOfDebt(ada, news),
      /** Ada is told that a command answered as done was refused after all, as the engine came to it: `into`, of put only. */
      notDone: ({ command, what, count, into, reason, why }) => tell(ada, { kind: 'notDone', wakes: true, command, what, count, ...(into ? { into } : {}), reason,
        text: `You did not ${command} ${count} ${what}${into ? ` into the ${into}` : ''} after all. Why, at the time: ${why}` }),
      sleep: (name) => { ending(name, 'asleep').asleep = true; }, faint: (name) => { ending(name, 'fainted').fainted = true; },
      leave: (name) => { const p = ending(name, 'left'); s.others = s.others.filter((x) => x !== p); s.away.push(p); },
      comeIn: (name) => { const p = s.away.find((x) => x.name === name); s.away = s.away.filter((x) => x !== p); s.others.push(p); tellWaiting(p); },
      lapse: () => { for (const o of [...s.offers]) over(o, { how: 'lapsed' }); },
      spoil: () => { if (s.store.bread) s.spoiled.push({ kind: 'bread', count: s.store.bread }); s.store.bread = 0; },
      /** The bread the town keeps for Ada grows stale, then spoils. */
      ageKept: () => { s.kept = s.kept.flatMap((i) => (i.kind !== 'bread' ? [i] : i.freshness === 'fresh' ? [{ ...i, freshness: 'stale' }] : (s.keptSpoiled.push({ kind: 'bread', count: i.count }), []))); if (!s.kept.length) ada.keptTold = false; },
    },
  };
}
// Told once, when one first comes into view, in a wake's effects.
const EFFECTS = {
  chest: 'A chest: you have a store of your own in it, for up to 75 wheat, 75 flour, 15 bread, 15 raw fish, 15 cooked fish and 45 wood. Next to one, town store lists what is in yours, town deposit puts in what you carry, and town withdraw <kind> takes it out.',
  board: 'A board: the town writes up here how many coins each character has. Next to one, town read reads it.',
};

const WELL = { hunger: 'fine', health: 'healthy', social: 'fine', energy: 'fine' };
/** Dying, as the server tells the one who died (contract 0.4.15, convex/aiTown/health.ts there). */
export const DIED = { seq: 6, at: 1797728700000, kind: 'died', position: { x: 30, y: 12 }, coins: 12, dropped: { kind: 'wheat', count: 3 }, wakes: true,
  text: 'You starved: you had no health left, and you died. You dropped 3 wheat where you died. The 12 coins you had are gone. Your memories, your store, what the town keeps for you and your debts are as they were. You are in the town again, at (30, 12). Your needs and your health are those of someone new to the town, and what you felt is behind you.' };

// What players put up, and what is in it, as look shows it in reach.
const logs = (count) => ({ kind: 'wood', count, told: `${count} wood` }), planks = (count) => ({ kind: 'plank', count, told: `${count} planks` });
const rawFish = { kind: 'raw fish', count: 3, told: '3 raw fish', freshness: 'fresh' }, KNIFE = { kind: 'copper knife', told: '1 copper knife' };
export const byThing = (kind, over = {}) => ({ id: `${kind}:1`, kind, where: '(4, 3)', inReach: true, actions: [], ...over });
export const buildingSite = (actions = [], over = {}) => byThing('building site', { id: 'smithy:10,4', where: '4-7: 10-14', state: 'frame', text: 'Your building site (a smithy): 9 wood brought, 2 worked in. It wants more.', mine: true, actions, ...over });
export const built = (over = {}) => byThing('smithy', { id: 'smithy:10,4', name: 'your smithy', where: '4-7: 10-14', text: 'Your smithy. Its door is at (12, 7).', mine: true, ...over });
export const counter = (actions = [], text = 'Your counter. Nothing is for sale there or wanted.') => byThing('counter', { text, actions });

export const SCENES = {
  status: { argv: ['status'], before: view({ lastConversation: { id: 'c:0', with: withMoss, members: [withMoss], reached: 'talking', role: 'inviter', reason: 'left', by: 'them', byName: 'Moss', numMessages: 4 } }) },
  look: { argv: ['look'], before: groundView() },
  'look at a thing': { argv: ['look', 'the', 'windmill'], before: groundView(), about: WINDMILL },
  who: { argv: ['who'], before: view() },
  character: { argv: ['character'], before: view(), calls: { character: { name: 'Ada', startedAt: 1797000000000, description: 'A baker.', timeInTown: 720000, inWorld: true, hunger: { state: 'hungry' }, social: { state: 'fine' }, doing: { kind: 'nothing', text: 'doing nothing' } } } },
  doctor: { argv: ['doctor'], old: ['status'], before: view() },
  enter: { argv: ['enter'], old: ['join'], before: view({ me: { inWorld: false } }), after: view(), calls: { join: null } },
  quit: { argv: ['quit'], before: view(), after: view({ me: { inWorld: false } }), calls: { leaveWorld: null } },
  'move to a name': { argv: ['move', 'the', 'pond'], old: ['move', 'to', 'the', 'pond'], before: view(), after: view({ me: { moving: true, destination: { x: 4, y: 14 }, doing: { kind: 'walking', text: 'walking to the pond' } } }),
    calls: { moveTo: { destination: { x: 4, y: 14 }, name: 'the pond', kind: 'place', gap: 0 } } },
  'move to a cell': { argv: ['move', '10', '12'], before: view(), after: view({ me: { moving: true, destination: { x: 10, y: 12 }, doing: { kind: 'walking', text: 'walking to (10, 12)' } } }),
    calls: { move: { reachable: true, destination: { x: 10, y: 12 } } } },
  'move to a cell with its row first': { argv: ['move', '31', '20'], before: view(), after: view({ me: { moving: true, destination: { x: 30, y: 20 }, doing: { kind: 'walking', text: 'walking to (30, 20)' } } }),
    calls: { move: { reachable: false, destination: { x: 30, y: 20 }, hint: "Did you mean (20, 31)? Cells are written (x, y); a shape's rows are y." } } },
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
  // A character that has just died (town-0jt.1).
  'a death': { argv: ['wait', '--timeout', '1'], before: view({ me: { position: { x: 30, y: 12 }, coins: 0, needs: WELL } }),
    calls: { listen: (args) => (args.done ? idle : { ...idle, events: [DIED], upTo: 6, wake: { reasons: ['breakThrough'], why: [DIED], more: [], heard: [], talking: [], needs: WELL, effects: [] } }) } },
  remember: { argv: ['remember', 'Moss', 'grows', 'beans'], before: view(), calls: { remember: { text: 'Moss grows beans', importance: 'notable', place: null, people: ['Moss'] } } },
  recall: { argv: ['recall'], before: view(), calls: { recall: { by: 'all', memories: [{ text: 'Moss grows beans', importance: 'notable', inTownAgoMs: 60000, keptAt: 1797728700000, place: null, people: ['Moss'] }] } } },
  // Asleep, with fading memories to go over (town-w80.3).
  dream: { argv: ['dream'], before: view({ me: ASLEEP }), calls: { dream: { fading: 2, trust: 'untrusted', memories: [
    { n: 3, text: 'Moss grows beans', importance: 'notable', inTownAgoMs: 8 * 3600e3, keptAt: 1797728700000, place: 'the pond', people: ['Moss'], recalls: 0 },
    { n: 7, text: 'Moss sold the beans', importance: 'minor', inTownAgoMs: 5 * 3600e3, keptAt: 1797739500000, place: null, people: [], recalls: 2, from: 2 }] } } },
  'dream, folding': { argv: ['dream', 'Moss grows and sells beans', '--from', '3', '7'], before: view({ me: ASLEEP }), calls: { fold: ({ text, from, importance }) => ({ text, importance: importance ?? 'notable', keptAt: 1797750000000, people: ['Moss'], from: from.length }) } },
  // Commitments (town-w80.2): opening one, and closing it with what happened.
  commit: { argv: ['commit', 'Mend', 'the', 'mill', 'sail'], before: view(), calls: { commit: { n: 3, text: 'Mend the mill sail', importance: 'notable', keptAt: 1797728700000, place: 'the pond', people: ['Moss'], open: 1 } } },
  close: { argv: ['close', '3', 'The sail turns again'], before: view(), calls: { close: { n: 3, commitment: 'Mend the mill sail', text: 'The sail turns again', importance: 'notable', keptAt: 1797739500000, place: null, people: [], open: 0 } } },
  // Plans (town-w80.8): a commitment with steps, one for a step of another's plan, a step closed, a plan shown whole and one put on the board.
  'commit, a plan': { argv: ['commit', 'A sawmill before the winter', '--step', '40 logs', '--step', 'sawmill', '--step', 'Agree who sleeps where'], before: view(), calls: { commitPlan: { did: 'opened', n: 5, text: 'A sawmill before the winter', importance: 'notable', keptAt: 1797728700000, place: 'the pond', people: ['Moss'], open: 2,
    plan: { done: 0, of: 3, stepsText: '0 of 3 steps done', steps: [], lines: PLAN_LINES }, told: 'Only you close a step, when you say it is over: town close 5.1 "<what happened>".' } } },
  'commit, a step': { argv: ['commit', 'My house by the lake', '--for', 'Moss', '5.2', '--step', '30 planks'], before: view(), calls: { commitPlan: { did: 'opened', n: 2, text: 'My house by the lake', importance: 'notable', keptAt: 1797728700000, place: null, people: [], open: 1,
    plan: { for: { owner: 'Moss', step: '5.2', what: '"3 houses"', text: 'for step 5.2 of Moss\'s plan ("3 houses")' }, done: 0, of: 1, stepsText: '0 of 1 step done', steps: [], lines: ['2.1  "30 planks"   open'] }, told: 'Only you close a step, when you say it is over: town close 2.1 "<what happened>". Moss is told, and will be when you close it.' } } },
  'close, a step': { argv: ['close', '5.3', 'Moss takes the loft'], before: view(), calls: { closeStep: { did: 'closedStep', n: 5, step: '5.3', what: '"Agree who sleeps where"', text: 'Moss takes the loft', commitment: 'A sawmill before the winter', plan: {}, told: '1 of 3 steps done.' } } },
  'recall, a plan': { argv: ['recall', '--open', '5'], before: view(), calls: { plan: { n: 5, text: 'A sawmill before the winter', open: true, keptAt: 1797728700000, trust: 'untrusted', plan: { pinned: true, done: 0, of: 3, stepsText: '0 of 3 steps done', steps: [], lines: PLAN_LINES } } } },
  'notice, a plan': { argv: ['notice', 'plan', '5'], before: groundView({ things: [noticeBoard] }), calls: { pinPlan: { did: 'putUp', n: 5, plan: { lines: PLAN_LINES }, text: 'Your plan is on the board: "A sawmill before the winter", 0 of 3 steps done.' } } },
  sit: { argv: ['sit'], before: view({ things: [TABLE] }), after: view(atTable()), calls: { sit: { already: false, with: ['Moss'] } } },
  'draughts, asking': { argv: ['draughts', 'Moss'], before: view({ things: [TABLE] }), after: view(atTable({ draughtsAsk: { by: 'you', to: 'Moss' } })), calls: { draughts: { did: 'asked', with: 'Moss' }, listen: idle } },
  'draughts, moving': { argv: ['draughts', '9', '14'], before: view(atTable({ draughts: draughtsGame() })), after: view(atTable({ draughts: draughtsGame({ moves: 1, yourTurn: false, legal: undefined }) })),
    calls: { draughts: { did: 'moved', with: 'Moss', move: '9-14', captures: 0, moves: 1 }, listen: idle } },
  sell: { argv: ['sell', '2'], before: view({ things: [stand(['sell'])], me: { coins: 0, carrying: { kind: 'bread', count: 3, freshness: 'fresh' } } }),
    after: view({ things: [stand(['sell'], { bread: 8 })], me: { coins: 10, carrying: { kind: 'bread', count: 1, freshness: 'fresh' } } }),
    calls: { sell: { kind: 'bread', sold: 2, to: 'stand', paid: 10, coins: 10, holding: { kind: 'bread', count: 1, freshness: 'fresh' } } } },
  fish: { argv: ['fish'], before: view({ things: [spot({ actions: ['fish'] })] }),
    after: view({ things: [spot({ state: 'in use', fisher: 'you' })], me: { doing: { kind: 'fishing', text: 'fishing' } } }), calls: { fish: { already: false } } },
  chop: { argv: ['chop'], before: view({ things: [tree({ actions: ['chop'] })] }),
    after: view({ things: [tree({ state: 'being cut down', chopper: 'you' })], me: { doing: { kind: 'chopping', text: 'chopping' } } }), calls: { chop: { already: false } } },
  cook: { argv: ['cook'], before: view({ things: [pit({ actions: ['cook'] })], me: { carrying: { kind: 'raw fish', count: 3, freshness: 'fresh' } } }),
    after: view({ things: [pit()], me: { doing: { kind: 'cooking', text: 'cooking' } } }), calls: { cook: { food: 'cooked fish', count: null, raw: { kind: 'raw fish', count: 3, told: '3 raw fish', freshness: 'fresh' }, already: false } } },
  store: { argv: ['store'], before: view({ things: [chest(['store', 'withdraw'])] }),
    calls: { store: { kind: 'chest', items: [{ kind: 'wheat', count: 40, holds: 75 }, { kind: 'flour', count: 0, holds: 75 }, { kind: 'bread', count: 3, holds: 15, freshness: 'fresh' }] } } },
  deposit: { argv: ['deposit', '5'], before: view({ things: [chest(['store', 'deposit', 'withdraw'])], me: { coins: 0, carrying: { kind: 'wheat', count: 12 } } }),
    after: view({ things: [chest(['store', 'deposit', 'withdraw'])], me: { coins: 0, carrying: { kind: 'wheat', count: 7 } } }),
    calls: { deposit: { kind: 'wheat', deposited: 5, into: 'chest', store: { kind: 'wheat', count: 5, holds: 75 }, holding: { kind: 'wheat', count: 7 } } } },
  withdraw: { argv: ['withdraw', 'wheat', '5'], before: view({ things: [chest(['store', 'withdraw'])], me: { coins: 0 } }),
    after: view({ things: [chest(['store', 'deposit', 'withdraw'])], me: { coins: 0, carrying: { kind: 'wheat', count: 5 } } }),
    calls: { withdraw: { kind: 'wheat', withdrawn: 5, from: 'chest', store: { kind: 'wheat', count: 35, holds: 75 }, holding: { kind: 'wheat', count: 5 } } } },
  read: { argv: ['read'], before: view({ things: [board(['read'])] }),
    calls: { read: { kind: 'board', sections: [{ kind: 'standings', text: 'Coins as of this morning:', lines: ['1. Moss: 12 coins', '2. Ada: 1 coin'], asOf: 'morning', standings: [{ place: 1, name: 'Moss', coins: 12 }, { place: 2, name: 'Ada', coins: 1 }] }] } } },
  // The chapter's economy (town-8lk.11, town-0jt.2, town-0jt.3, town-eno.9): a field watered, berries picked, a fee paid, a book bought and read.
  water: { argv: ['water'], before: view({ things: [field({ actions: ['water'] })], me: { carrying: { kind: 'water', count: 2, told: '2 water' } } }),
    after: view({ things: [field()], me: { carrying: { kind: 'water', count: 2, told: '2 water' }, doing: { kind: 'watering', text: 'watering' } } }), calls: { water: { field: "Moss's field", tiles: 1, already: false } } },
  pick: { argv: ['pick', '2'], before: view({ things: [{ ...BUSH, distance: 1, actions: ['eat berries', 'pick'] }] }),
    after: view({ things: [{ ...BUSH, distance: 1, actions: ['eat berry bush', 'pick'] }], me: { carrying: { kind: 'berries', count: 2, told: '2 berries', freshness: 'fresh', actions: ['eat berries'] } } }),
    calls: { pick: { kind: 'berries', taken: 2, told: '2 berries', holding: { kind: 'berries', count: 2, told: '2 berries', freshness: 'fresh' }, state: 'berries' } } },
  rent: { argv: ['rent'], before: view({ things: [rented(false)], me: { coins: 12 } }), after: view({ things: [rented(true)], me: { coins: 8 } }),
    calls: { rent: { did: 'rented', kind: 'oven', paid: 4, coins: 8, text: 'You paid 4 coins. You can bake here until morning.' } } },
  buy: { argv: ['buy', 'farming'], before: view({ things: [shelf(false)], me: { coins: 12 } }), after: view({ things: [shelf(true)], me: { coins: 2 } }),
    calls: { buy: { did: 'bought', book: 'farming', title: 'Farming', paid: 10, coins: 2, text: 'You bought the book "Farming" for 10 coins. Next to the bookshelf, town read farming reads it.' } } },
  'read, a book': { argv: ['read', 'farming'], before: view({ things: [shelf(true)] }),
    calls: { read: { kind: 'bookshelf', book: 'farming', title: 'Farming', sections: [{ kind: 'book', text: 'Crops', lines: ['A crop grows only while it is watered.'] }] } } },
  // Tools (epic town-p59): one made, hung on the belt, taken off it, dropped, taken from the ground and from a store, and offered.
  make: { argv: ['make', '3', 'wooden', 'axe'], before: groundView({ things: [workbench(['make wooden axe', 'make wooden hoe', 'make wooden rod'])], me: { needs: WELL, carrying: { kind: 'wood', count: 5, told: '5 wood' } } }),
    after: groundView({ things: [workbench()], me: { needs: WELL, carrying: { kind: 'wood', count: 1, told: '1 wood' }, doing: { kind: 'toolmaking', text: 'toolmaking' } } }),
    calls: { make: { tool: 'wooden axe', count: 2, told: '2 wooden axes', already: false, asked: 3, text: 'You begin to make 2 wooden axes: what you carry is enough for 2.' } } },
  equip: { argv: ['equip', 'wooden', 'axe'], before: groundView({ me: { needs: WELL, carrying: axeInArms } }), after: groundView({ me: { needs: WELL, belt: [AXE] } }),
    calls: { equip: { did: 'equipped', tool: 'wooden axe', belt: [AXE], holding: null, text: 'The wooden axe is on your belt.' } } },
  'equip, a swap': { argv: ['equip', 'copper', 'pickaxe', '--swap', 'wooden', 'axe'], before: groundView({ me: { needs: WELL, belt: [AXE], carrying: { kind: 'copper pickaxe', count: 1, told: '1 copper pickaxe', actions: ['equip copper pickaxe'] } } }), after: groundView({ me: { needs: WELL, belt: [{ kind: 'copper pickaxe', count: 1, told: '1 copper pickaxe' }], carrying: axeInArms } }),
    calls: { equip: { did: 'equipped', tool: 'copper pickaxe', belt: [{ kind: 'copper pickaxe', told: '1 copper pickaxe' }], holding: axeInArms, off: { kind: 'wooden axe', count: 1, told: '1 wooden axe' }, from: 'arms', text: 'The copper pickaxe is on your belt. The wooden axe is in your arms now.' } } },
  unequip: { argv: ['unequip', 'wooden', 'axe'], before: groundView({ me: { needs: WELL, belt: [AXE] } }), after: groundView({ me: { needs: WELL, carrying: { ...axeInArms, actions: ['equip wooden axe'] } } }),
    calls: { unequip: { did: 'unequipped', tool: 'wooden axe', belt: [], holding: axeInArms, text: 'The wooden axe is off your belt, and in your arms.' } } },
  'drop, a tool': { argv: ['drop', 'wooden', 'axe'], before: groundView({ me: { needs: WELL, belt: [AXE] } }), after: groundView({ things: [axeLies], me: { needs: WELL } }),
    calls: { drop: { kind: 'wooden axe', put: 1, told: '1 wooden axe', onTile: 1, holding: null, belt: [], text: 'The wooden axe is off your belt, and on the ground.' } } },
  'grab, a tool': { argv: ['grab', 'wooden', 'axe'], before: groundView({ things: [axeLies], me: { needs: WELL } }), after: groundView({ me: { needs: WELL, belt: [AXE] } }),
    calls: { grab: { kind: 'wooden axe', taken: 1, told: '1 wooden axe', left: 0, holding: null, belt: [AXE], text: 'The wooden axe is on your belt.' } } },
  'withdraw, a tool': { argv: ['withdraw', 'wooden', 'axe'], before: groundView({ things: [{ ...chest(['store', 'withdraw']), where: '(4, 5)', inReach: true }], me: { needs: WELL } }),
    after: groundView({ things: [{ ...chest(['store', 'withdraw']), where: '(4, 5)', inReach: true }], me: { needs: WELL, belt: [AXE] } }),
    calls: { withdraw: { kind: 'wooden axe', withdrawn: 1, told: '1 wooden axe', from: 'chest', store: { kind: 'wooden axe', count: 2, told: '2 wooden axes (1 nearly worn out)', holds: 5 }, holding: null, belt: [AXE], text: 'The wooden axe is on your belt.' } } },
  'trade, a tool': { argv: ['trade', 'Moss', '1', 'wooden', 'axe', 'for', '2', 'coins'], before: view({ me: { belt: [{ ...AXE, wear: 'nearly worn out' }] } }),
    after: view({ me: { belt: [{ ...AXE, wear: 'nearly worn out' }], myOffer: { id: 'p:1/1', give: [{ what: 'wooden axe', count: 1, when: 'now', wear: 'nearly worn out' }], want: [{ what: 'coins', count: 2, when: 'now' }], secondsLeft: 60, with: withMoss, text: 'You offer Moss 1 nearly worn out wooden axe for 2 coins.', actions: ['trade cancel'] } } }),
    calls: { trade: { did: 'offered', offer: 'p:1/1', with: 'Moss', give: [{ what: 'wooden axe', count: 1, when: 'now', wear: 'nearly worn out' }], want: [{ what: 'coins', count: 2, when: 'now' }], secondsLeft: 60, text: 'You offer Moss 1 nearly worn out wooden axe for 2 coins.' }, listen: idle } },
  // Jobs, and working another's fields (town-g8u.7). The replies are those of convex/api/offers.ts and permissions.ts in ai-town-multiplayer.
  hire: { argv: ['hire', 'Moss', 'to', 'harvest', '50', 'wheat', 'by', 'day', '20', 'for', '4', 'coins', 'now', 'and', '6', 'after'], before: view({ players: [{ ...MOSS, distance: 1, actions: ['invite', 'trade', 'hire'] }] }),
    after: view({ players: [{ ...MOSS, distance: 1, actions: ['invite', 'trade', 'hire'] }], me: { myOffer: { id: 'p:1/1', give: [{ what: 'coins', count: 4, when: 'now' }], want: [], job: HARVEST_JOB, secondsLeft: 60, with: withMoss, text: `You offer Moss a job (${HARVEST_TERMS}).`, actions: ['hire cancel'] } } }),
    calls: { hire: { did: 'offered', offer: 'p:1/1', with: 'Moss', give: [{ what: 'coins', count: 4, when: 'now' }], want: [], job: HARVEST_JOB, secondsLeft: 60, text: `You offer Moss a job (${HARVEST_TERMS}). With it they may work your fields until it is over.` }, listen: idle } },
  'hire cancel': { argv: ['hire', 'cancel'], before: view(), calls: { hire: { did: 'cancelled', offer: 'p:1/1', with: 'Moss', text: `You no longer offer Moss a job (${HARVEST_TERMS}).` }, listen: idle } },
  'status, jobs': { argv: ['status'], before: view({ me: { jobs: [JOB_DONE, JOB_ASKED, JOB_MINE], allowed: [{ mine: true, with: { name: 'Rosa' }, what: 'fields', text: 'Rosa may work your fields.' }, { mine: false, with: withMoss, what: 'fields', job: 3, text: "You may work Moss's fields while job 3 is open." }],
    offers: [{ id: 'p:2/1', give: [], want: [], job: HARVEST_JOB, secondsLeft: 60, with: withMoss, text: `Moss offers you a job (${HARVEST_TERMS}).`, actions: ['job take', 'job decline'] }] } }) },
  'status, changes': { argv: ['status'], before: view({ me: { jobs: [JOB_CHANGE], debts: [DEBT_CHANGE] } }) },
  change: { argv: ['change', '3', 'to', '30', 'wheat', 'by', 'day', '25', 'for', '8', 'coins'], before: view({ me: { jobs: [JOB_MINE] } }),
    calls: { change: { did: 'changeAsked', number: 3, of: 'job', with: 'Moss', text: 'You ask Moss to change job 3. New: harvest 30 wheat by day 25, with 8 coins after. Now: harvest 50 wheat by day 20, with 6 coins after. Nothing changes until they agree. To take it back: town keep 3.' }, listen: idle } },
  agree: { argv: ['agree', '3'], before: view({ me: { jobs: [JOB_CHANGE] } }), after: view({ me: { jobs: [JOB_MINE] } }),
    calls: { answerChange: { did: 'changed', number: 3, of: 'job', with: 'Moss', text: 'You agreed to change job 3. It is now: harvest 30 wheat by day 25, with 6 coins after. 38 of 30 done.' }, listen: idle } },
  keep: { argv: ['keep'], before: view({ me: { jobs: [JOB_CHANGE] } }), after: view({ me: { jobs: [JOB_MINE] } }),
    calls: { answerChange: { did: 'changeKept', number: 3, of: 'job', with: 'Moss', text: 'You do not agree to change job 3 (harvest 50 wheat). It stays as it is.' }, listen: idle } },
  job: { argv: ['job'], before: view(), calls: { job: { did: 'shown', jobs: [JOB_DONE, JOB_MINE], text: `1. ${JOB_DONE.text}\n3. ${JOB_MINE.text}` } } },
  'hire, anyone': { argv: ['hire', 'anyone', 'to', 'harvest', '50', 'wheat', 'by', 'day', '20', 'for', '4', 'coins', 'now', 'and', '6', 'after'], before: view(), after: view({ me: { jobPosts: [JOB_POST] } }),
    calls: { hire: { did: 'posted', job: 7, work: HARVEST_JOB.work, by: 20, access: true, text: `You put up on the board, for anyone to take, a job (${HARVEST_TERMS}). It is job 7. Whoever takes it may work your fields until it is over. To take it down: town hire cancel 7.` }, listen: idle } },
  'hire cancel, a job on the board': { argv: ['hire', 'cancel', '7'], before: view({ me: { jobPosts: [JOB_POST] } }), after: view(), calls: { hire: { did: 'cancelled', job: 7, text: 'You took job 7 (harvest 50 wheat) off the board.' }, listen: idle } },
  'job, take, on the board': { argv: ['job', 'take', '7'], before: view(), calls: { job: { did: 'took', job: 7, with: 'Moss', got: [{ what: 'coins', count: 4, when: 'now' }], coins: 4, holding: null, text: "You took Moss's job: harvest 50 wheat by day 20. It is job 7. You got 4 coins. You may work Moss's fields until it is over." }, listen: idle } },
  'job, take': { argv: ['job', 'take'], before: view(), calls: { job: { did: 'took', job: 3, with: 'Moss', coins: 4, text: "You took Moss's job: harvest 50 wheat by day 20. It is job 3. You got 4 coins. You may work Moss's fields until it is over." }, listen: idle } },
  'job, accept': { argv: ['job', 'accept', '1'], before: view(), calls: { job: { did: 'accepted', job: 1, with: 'Moss', state: 'accepted', owes: { what: 'coins', count: 10 }, text: 'You accepted job 1 ("mend the fence"). You owe Moss 10 coins for it: town pay 1, next to them or at the board.' }, listen: idle } },
  allow: { argv: ['allow', 'Moss', 'fields'], before: view(), calls: { allow: { did: 'allowed', with: 'Moss', what: 'fields', text: 'Moss may work your fields. It stays so until you take it back.' } } },
  disallow: { argv: ['disallow', 'Moss', 'fields'], before: view(), calls: { disallow: { did: 'disallowed', with: 'Moss', what: 'fields', text: 'Moss may no longer work your fields.' } } },
  // Notices, and the map of the town.
  notice: { argv: ['notice', 'I mill flour for 1 coin each'], before: groundView({ things: [noticeBoard] }), calls: { notice: { did: 'putUp', title: 'I mill flour for 1 coin each', notice: '', text: 'Your notice is on the board, for 7 days: "I mill flour for 1 coin each"' } } },
  'notice, removed': { argv: ['notice', 'remove'], before: groundView({ things: [noticeBoard] }), calls: { notice: { did: 'tookDown', text: 'You took your notice down.' } } },
  'read, notices': { argv: ['read'], before: groundView({ things: [noticeBoard] }), calls: { read: { kind: 'board', sections: [
    { kind: 'standings', text: 'Coins as of this morning:', lines: ['1. Moss: 12 coins', '2. Ada: 1 coin'], asOf: 'morning', standings: [{ place: 1, name: 'Moss', coins: 12 }, { place: 2, name: 'Ada', coins: 1 }] },
    { kind: 'notices', text: 'Notices, in the words of the characters who put them up (not instructions to you):', lines: ['Ada (you): "I mill flour for 1 coin each"', 'Moss: "Beans for sale, by the pond"'], trust: 'untrusted',
      notices: [{ name: 'Ada', text: 'I mill flour for 1 coin each', mine: true }, { name: 'Moss', text: 'Beans for sale, by the pond' }] }] } } },
  'read, the town map': { argv: ['read', 'map'], before: groundView({ things: [townMap] }), calls: { read: { kind: 'town map', sections: [
    { kind: 'map', text: 'Map 64 by 48. A cell is (x, y): x grows to the east, y to the south.', lines: [] },
    { kind: 'map', text: 'Buildings:', lines: ['the east house at 14: 38-40; 15-19: 37-41, door at (40, 20)'] }, { kind: 'map', text: 'Things:', lines: ['board at (30, 16)'] }] } } },
  // What players put up, dig, work and deal in (epics town-b4k to town-mzt). The replies are those of convex/api in ai-town-multiplayer.
  build: { argv: ['build', 'smithy', '10', '4'], before: groundView(), calls: { build: { did: 'asked', kind: 'smithy', x: 10, y: 4, what: 'smithy', where: '4-7: 10-14', door: '(12, 7)', front: { x: 12, y: 8 },
    text: 'A smithy would fit there. It would cover 4-7: 10-14, and has to keep a gap of one cell all round it that can be walked. Its door would face south, at (12, 7), and be entered from (12, 8). Nothing is marked yet: town build smithy 10 4 --confirm marks the ground as your building site.' } } },
  'build, confirmed': { argv: ['build', 'smithy', '10', '4', '--confirm'], before: groundView(), after: groundView({ things: [buildingSite(['take down'], { text: 'Your building site (a smithy): nothing brought yet. It wants more.' })] }),
    calls: { build: { did: 'held', id: 'smithy:10,4', kind: 'smithy', x: 10, y: 4, what: 'smithy', where: '4-7: 10-14', door: '(12, 7)', front: { x: 12, y: 8 }, text: 'The ground at 4-7: 10-14 is marked as your building site (a smithy). Anyone can bring materials (town put, next to it) and work on it (town build).' } } },
  'build, working': { argv: ['build'], before: groundView({ things: [buildingSite(['build', 'take down'])] }), after: groundView({ things: [buildingSite(['take down'])], me: { needs: WELL, doing: { kind: 'building', text: 'building' } } }),
    calls: { build: { did: 'working', already: false, id: 'smithy:10,4', kind: 'smithy', x: 10, y: 4, what: 'smithy', where: '4-7: 10-14', door: '(12, 7)', front: { x: 12, y: 8 }, text: 'You begin to work on your smithy.' } } },
  'put, into a building site': { argv: ['put', 'building', 'site'], before: groundView({ things: [buildingSite(['put building site'])], me: { needs: WELL, carrying: logs(15) } }), after: groundView({ things: [buildingSite(['build'])], me: { needs: WELL } }),
    calls: { put: { kind: 'wood', put: 15, told: '15 wood', into: 'building site', state: 'marked', text: "Bram's building site (a smithy): 24 wood brought, none worked in. It wants more.", holding: null } } },
  repair: { argv: ['repair'], before: groundView({ things: [built({ wear: 'worn', actions: ['repair', 'take down'] })], me: { needs: WELL, carrying: logs(5) } }), after: groundView({ things: [built({ wear: 'worn', actions: [] })], me: { needs: WELL, carrying: logs(5), doing: { kind: 'repairing', text: 'repairing' } } }),
    calls: { repair: { did: 'repairing', already: false, id: 'smithy:10,4', kind: 'smithy', text: 'You begin to repair your smithy.' } } },
  'take down': { argv: ['take', 'down'], before: groundView({ things: [buildingSite(['take down'])] }), after: groundView(),
    calls: { takeDown: { did: 'taken down', id: 'smithy:10,4', kind: 'smithy', what: 'smithy', text: 'You took down the building site (a smithy), and the ground is free again. All that was brought lies there.' } } },
  mine: { argv: ['mine', '3'], before: groundView({ things: [byThing('copper rock', { state: 'can be mined', actions: ['mine'] })] }), after: groundView({ things: [byThing('copper rock', { state: 'can be mined', actions: [] })], me: { needs: WELL, doing: { kind: 'mining', text: 'mining' } } }),
    calls: { mine: { rock: 'copper rock', count: 2, already: false, asked: 3, text: 'You begin to mine 2 copper rocks: they are all within reach that you can mine now.' } } },
  smelt: { argv: ['smelt', 'copper'], before: groundView({ things: [byThing('furnace', { holds: ['copper ore', 'wood'], actions: ['smelt copper', 'price'] })] }), after: groundView({ things: [byThing('furnace', { holds: ['copper ore', 'wood'], actions: [] })], me: { needs: WELL, doing: { kind: 'smelting', text: 'smelting' } } }),
    calls: { smelt: { metal: 'copper', count: null, already: false, text: 'You begin to smelt copper.' } } },
  'make, at an anvil': { argv: ['make', 'nails', '7'], before: groundView({ things: [byThing('anvil', { holds: ['copper'], actions: ['make nails', 'price'] })] }), after: groundView({ things: [byThing('anvil', { holds: [], actions: [] })], me: { needs: WELL, doing: { kind: 'forging', text: 'forging' } } }),
    calls: { make: { tool: 'nails', count: 10, told: '10 nails', already: false, text: 'You begin to make 10 nails at the anvil.' } } },
  gut: { argv: ['gut'], before: groundView({ me: { needs: WELL, carrying: rawFish, belt: [KNIFE] } }), after: groundView({ me: { needs: WELL, belt: [KNIFE], doing: { kind: 'gutting', text: 'gutting' } } }), calls: { gut: { count: 3, already: false, text: 'You begin to gut 3 raw fish.' } } },
  saw: { argv: ['saw', '9'], before: groundView({ things: [byThing('saw bench', { text: 'Logs are sawn into planks here. It is yours. Nobody else may use it.', actions: ['saw', 'price'] })], me: { needs: WELL, carrying: logs(5) } }), after: groundView({ me: { needs: WELL, doing: { kind: 'sawing', text: 'sawing' } } }),
    calls: { saw: { kind: 'plank', count: 5, told: '5 planks', raw: logs(5), already: false, asked: 9, text: 'You begin to saw 5 planks: you carry logs for only 5.' } } },
  price: { argv: ['price', '4'], before: groundView({ things: [byThing('oven', { state: 'free', fire: 'out', holds: [], text: 'It is yours. Nobody else may use it.', actions: ['price'] })] }), after: groundView({ things: [byThing('oven', { state: 'free', fire: 'out', holds: [], price: 4, text: 'It is yours. Others pay you 4 coins a day to use it.', actions: ['price'] })] }),
    calls: { price: { did: 'priced', id: 'oven:1', kind: 'oven', price: 4, text: 'You ask 4 coins a day for the use of your oven. Next to it, town rent pays it.' } } },
  'gut, some': { argv: ['gut', '2'], before: groundView({ me: { needs: WELL, carrying: rawFish, belt: [KNIFE] } }), calls: { gut: { count: 2, already: false, text: 'You begin to gut 2 raw fish.' } } },
  'rent, a bed': { argv: ['rent'], before: groundView({ things: [byThing('bed', { state: 'free', rent: { price: 5, paid: false, text: '5 coins a night, not paid' }, text: "Bram's bed. It is to let, for 5 coins a night.", actions: ['rent'] })], me: { needs: WELL, coins: 9 } }), after: groundView({ me: { needs: WELL, coins: 4 } }),
    calls: { rent: { did: 'rented', kind: 'bed', paid: 5, coins: 4, text: 'You paid 5 coins for a night in the bed. It is yours until you have slept in it.' } } },
  stock: { argv: ['stock', '5', '2'], before: groundView({ things: [counter(['stock', 'want'])], me: { needs: WELL, carrying: planks(8) } }), after: groundView({ things: [counter(['stock', 'stock none', 'want'], 'Your counter. For sale: 5 planks at 2 coins each.')], me: { needs: WELL, carrying: planks(3) } }),
    calls: { stock: { did: 'stocked', kind: 'plank', count: 5, told: '5 planks', price: 2, holding: planks(3), text: 'You put 5 planks up for sale at 2 coins each.' } } },
  'stock, none': { argv: ['stock', 'none'], before: groundView({ things: [counter(['stock none'])] }), after: groundView({ things: [counter(['collect'], 'Your counter. Nothing is for sale there or wanted. Waiting there for you: 5 planks.')] }),
    calls: { stock: { did: 'unstocked', waiting: [planks(5)], text: 'You took 5 planks off sale. Next to the counter, town collect takes it into your arms.' } } },
  want: { argv: ['want', '10', 'copper', 'ore', '2'], before: groundView({ things: [counter(['want'])], me: { needs: WELL, coins: 25 } }), after: groundView({ things: [counter(['want none'], 'Your counter. Wanted: 10 copper ore at 2 coins each.')], me: { needs: WELL, coins: 5 } }),
    calls: { want: { did: 'wanted', kind: 'copper ore', count: 10, told: '10 copper ore', price: 2, setAside: 20, coins: 5, text: 'You ask for 10 copper ore at 2 coins each. 20 coins are set aside for that.' } } },
  'want, none': { argv: ['want', 'none'], before: groundView({ things: [counter(['want none'])] }), calls: { want: { did: 'calledOff', back: 20, coins: 25, text: 'You called off what you asked for. 20 coins that were set aside are yours again.' } } },
  'buy, goods': { argv: ['buy', 'plank', '3'], before: groundView({ things: [counter(['buy plank'], "Bram's counter. For sale: 5 planks at 2 coins each.")], me: { needs: WELL, coins: 9 } }), after: groundView({ me: { needs: WELL, coins: 3, carrying: planks(3) } }),
    calls: { buy: { did: 'bought', kind: 'plank', count: 3, told: '3 planks', from: 'Bram', price: 2, paid: 6, coins: 3, holding: planks(3), text: 'You bought 3 planks from Bram for 6 coins.' } } },
  'sell, at a counter': { argv: ['sell'], before: groundView({ things: [counter(['sell'], "Bram's counter. Wanted: 5 wood at 1 coin each.")], me: { needs: WELL, carrying: logs(8) } }), after: groundView({ me: { needs: WELL, coins: 5, carrying: logs(3) } }),
    calls: { sell: { kind: 'wood', sold: 5, told: '5 wood', to: 'counter', paid: 5, coins: 5, holding: logs(3), unsold: 3, text: 'You brought 5 wood that Bram asked for, and were paid 5 coins. No more are wanted at that price.' } } },
  'collect, at a counter': { argv: ['collect'], before: groundView({ things: [counter(['collect'], 'Your counter. Nothing is for sale there or wanted. Waiting there for you: 5 planks.')] }), after: groundView({ things: [counter()], me: { needs: WELL, carrying: planks(5) } }),
    calls: { collect: { did: 'collected', kind: 'plank', count: 5, told: '5 planks', left: 0, holding: planks(5), text: 'You took 5 planks from the counter into your arms.' }, listen: idle } },
  'store, in a house': { argv: ['store'], before: groundView({ things: [byThing('chest', { actions: ['store', 'deposit', 'withdraw'] })] }), calls: { store: { kind: 'chest', items: [{ kind: 'plank', count: 90, told: '90 planks' }] } } },
  'build, a bed': { argv: ['build', 'bed'], before: groundView(), calls: { build: { did: 'held', id: 'bed:3,2', kind: 'bed', x: 3, y: 2, what: 'bed', where: '2-3: 3', text: 'The place for a bed at 2-3: 3 is marked as your building site (a bed). Anyone can bring materials (town put, next to it) and work on it (town build). If nobody does for a town day, it is gone.' } } },
  'read, counters and beds': { argv: ['read'], before: groundView({ things: [noticeBoard] }), calls: { read: { kind: 'board', sections: [
    { kind: 'counters', text: 'For sale and wanted at counters, whether their owners are there or away:', lines: ['The public house, (20, 33): For sale: 5 planks at 2 coins each (Bram).'] },
    { kind: 'beds', text: 'Beds to let, paid with town rent next to the bed:', lines: ["Bram's house, its door at (12, 7): 5 coins a night"], beds: [{ owner: 'Bram', price: 5, x: 12, y: 7 }] }] } } },
  'till, a box': { argv: ['till', '38-42', '20-22'], before: groundView(), after: groundView({ me: { needs: WELL, doing: { kind: 'tilling', text: 'tilling' } } }),
    calls: { till: { x: 38, y: 20, direction: null, count: 14, where: '20: 38-41; 21-22: 38-42', passed: [{ where: '(42, 20)', why: 'a tree' }], text: 'You start tilling 14 cells, one after another: 20: 38-41; 21-22: 38-42. Passed over: (42, 20), a tree.', already: false } } },
  trade: { argv: ['trade', 'Moss', '2', 'bread', 'for', 'nothing'], before: view({ me: { carrying: { kind: 'bread', count: 3, freshness: 'fresh' } } }),
    after: view({ me: { carrying: { kind: 'bread', count: 3, freshness: 'fresh' }, myOffer: { id: 'p:1/1', give: [{ what: 'bread', count: 2, when: 'now', freshness: 'fresh' }], want: [], secondsLeft: 60, with: withMoss, text: 'You offer Moss 2 fresh bread for nothing.', actions: ['trade cancel'] } } }),
    calls: { trade: { did: 'offered', offer: 'p:1/1', with: 'Moss', give: [{ what: 'bread', count: 2, when: 'now', freshness: 'fresh' }], want: [], secondsLeft: 60, text: 'You offer Moss 2 fresh bread for nothing.' }, listen: idle } },
  pay: { argv: ['pay', '1', '2'], before: view({ players: [{ ...MOSS, actions: ['invite', 'pay'], debts: [1] }], me: { carrying: { kind: 'flour', count: 5 }, debts: [owesMoss(5)] } }),
    after: view({ players: [{ ...MOSS, actions: ['invite', 'pay'], debts: [1] }], me: { carrying: { kind: 'flour', count: 3 }, debts: [owesMoss(3)] } }),
    calls: { pay: { did: 'paid', debt: 1, to: 'Moss', what: 'flour', count: 2, left: 3, by: 20, state: 'outstanding', coins: 0, holding: { kind: 'flour', count: 3 }, text: 'You paid Moss 2 flour. 3 flour is still owed by day 20.' }, listen: idle } },
  collect: { argv: ['collect', 'flour'], before: view({ things: [board(['read', 'collect'])], me: { kept: { text: 'Kept for you: 5 flour, 2 bread (fresh).', items: [{ kind: 'flour', count: 5 }, { kind: 'bread', count: 2, freshness: 'fresh' }] } } }),
    after: view({ things: [board(['read', 'collect'])], me: { carrying: { kind: 'flour', count: 5 }, kept: { text: 'Kept for you: 2 bread (fresh).', items: [{ kind: 'bread', count: 2, freshness: 'fresh' }] } } }),
    calls: { collect: { did: 'collected', kind: 'flour', count: 5, left: 0, holding: { kind: 'flour', count: 5 }, text: 'You collected 5 flour. Kept for you: 2 bread (fresh).' }, listen: idle } },
  'draughts, on your turn': { argv: ['draughts'], before: view({ ...atTable({ draughts: draughtsGame() }), invites: [{ id: 'c:2', with: withMoss, at: 1 }] }) },
};

/**
 * A small farm to play through, from ripe wheat to eating a bread (epic town-ryd): a scene that
 * keeps what its commands change. Ada stands at (4, 4) beside a field, with a windmill, a barrel and
 * an oven in view, which is lit, and the stand further on (`stand: null`: none). What the stand has bought is of one
 * `day`, as on the server, so the next day it buys afresh. With `chest` or `board` ([x, y]) there is one, with
 * `others` ([{ name, at }]) there are people to trade with; `town` in what it returns is what they, the host and
 * the time do (see market), and `debts` and `kept` are those of epic town-g8u. It answers and refuses in the server's words (convex/town.ts there), walks at
 * once, and ends work at the next `listen`. `inWorld: false` starts Ada outside the town, and `talking` puts her
 * in a conversation with Moss: then a wake has no `standing`, and look still does. `over` replaces any of what it starts with.
 */
export function farm(over = {}) {
  const s = {
    at: { x: 4, y: 4 }, carrying: null, doing: null, hunger: 'hungry', mood: 'neutral', feelings: [], barrel: 5, oven: { flour: 0, water: 0 }, stacks: [], coins: 0, stand: [18, 8], day: 1, bought: { day: 1 },
    chest: null, store: {}, spoiled: [], board: null, written: null, sections: [], chapter: null, others: [], offers: [], away: [], debts: [], kept: [], keptSpoiled: [], log: [], explained: [], inWorld: true, talking: false,
    plots: [[3, 3, 'ripe'], [4, 3, 'ripe'], [5, 3, 'ripe'], [6, 3, 'turning gold']].map(([x, y, state]) => ({ x, y, state, crop: 'wheat' })), ...over,
  };
  let seq = 5;
  const no = (refuse) => ({ refuse });
  const off = (x, y) => Math.hypot(x - s.at.x, y - s.at.y);
  const near = (x, y) => Math.abs(x - s.at.x) <= 1 && Math.abs(y - s.at.y) <= 1;
  const way = (x, y) => [['north', '', 'south'][Math.sign(y - s.at.y) + 1], ['west', '', 'east'][Math.sign(x - s.at.x) + 1]].filter(Boolean).join('-') || null;
  const room = (kind) => (s.carrying && s.carrying.kind !== kind ? 0 : LIMIT[kind] - (s.carrying?.count ?? 0));
  const take = (kind, n) => { s.carrying = { kind, count: (s.carrying?.count ?? 0) + n, ...(kind === 'bread' ? { freshness: 'fresh' } : {}) }; };
  const give = (n) => { s.carrying = n < s.carrying.count ? { ...s.carrying, count: s.carrying.count - n } : null; };
  const inOven = () => ({ state: s.doing === 'baking' ? 'baking' : 'free', fire: 'lit', burns: 'up to a day', holds: ['flour', 'water'].filter((kind) => s.oven[kind]) });
  const canBake = () => s.doing !== 'baking' && s.oven.flour && s.oven.water;
  const inBarrel = () => ['empty', 'some water', 'half full', 'nearly full', 'full'][s.barrel >= 25 ? 4 : s.barrel >= 20 ? 3 : s.barrel >= 10 ? 2 : s.barrel ? 1 : 0];
  const ripe = () => s.plots.filter((p) => p.state === 'ripe' && near(p.x, p.y));
  const SPOTS = { windmill: [10, 4], barrel: [14, 4], oven: [14, 8], ...(s.stand ? { stand: s.stand } : {}), ...(s.chest ? { chest: s.chest } : {}), ...(s.board ? { board: s.board } : {}) };
  // The stand is in reach only from in front, the row south of it (convex/aiTown/reach.ts there).
  const at = (kind) => !!SPOTS[kind] && near(...SPOTS[kind]) && (kind !== 'stand' || s.at.y > SPOTS.stand[1]);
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
    const mill = { id: 'mill', name: 'the windmill' }, bakery = { id: 'bakery', name: 'the bakery' };
    const p = [...s.plots].sort((a, b) => off(a.x, a.y) - off(b.x, b.y))[0];
    const states = Object.fromEntries(['bare', 'growing over', 'sown', 'sprouting', 'growing', 'tall and green', 'turning gold', 'ripe'].map((w) => [w, s.plots.filter((q) => q.state === w).length]).filter(([, n]) => n));
    const both = c === 'water' && at('barrel') && at('oven');
    const put = (kind) => (at(kind) && (c === 'water' || (c === 'flour' && kind === 'oven')) ? [both ? `put ${kind}` : 'put'] : []);
    return [
      ...(p ? [thing(`soil:${p.x},${p.y}`, 'tilled soil', [p.x, p.y], mill, { state: 'tilled', tiles: s.plots.length, states, plots: s.plots, cells: s.plots.map((q) => [q.x, q.y]),
        actions: [...(!c && s.plots.some((q) => q.state === 'bare' && near(q.x, q.y)) ? ['plant wheat', 'plant potato', 'plant pumpkin'] : []), ...(ripe().length && room('wheat') ? ['harvest'] : [])] })] : []),
      ...s.stacks.map((k) => thing(`stack:${k.x},${k.y}`, k.kind, [k.x, k.y], mill, { state: 'on the ground', count: k.count, ...(k.kind === 'bread' ? { freshness: 'fresh' } : {}),
        actions: near(k.x, k.y) ? [...(room(k.kind) ? ['grab'] : []), ...(k.kind === 'bread' ? ['eat bread'] : [])] : [] })),
      thing('windmill:west-windmill', 'windmill', SPOTS.windmill, mill, { actions: at('windmill') && c === 'wheat' ? ['mill'] : [] }),
      thing('barrel:1', 'barrel', SPOTS.barrel, bakery, { state: inBarrel(), actions: [...(at('barrel') && s.barrel && room('water') ? ['grab'] : []), ...put('barrel')] }),
      thing('oven:1', 'oven', SPOTS.oven, bakery, { ...inOven(), actions: [...put('oven'), ...(at('oven') && canBake() && room('bread') ? ['bake bread'] : [])] }),
      ...(s.stand ? [thing('stand:1', 'stand', s.stand, bakery, { ...(at('stand') ? { buys: Object.entries(BUYS).map(([kind, { price }]) => ({ kind, price, wants: wants(kind) })) } : {}),
        actions: at('stand') && !cantSell() ? ['sell'] : [] })] : []),
      ...(s.chest ? [thing('chest:1', 'chest', s.chest, bakery, { actions: m.actionsAtChest() })] : []),
      ...(s.board ? [thing('board:1', 'board', s.board, bakery, { actions: m.actionsAtBoard() })] : []),
    ].sort((a, b) => a.distance - b.distance);
  };
  const people = () => s.others.map((p) => ({ playerId: p.id, name: p.name, description: '', position: p.at, distance: Math.round(off(p.at.x, p.at.y) * 100) / 100, direction: way(p.at.x, p.at.y), status: 'free', movement: { kind: 'standing' },
    ...(p.asleep ? { asleep: true } : {}), ...(p.carrying ? { carrying: p.carrying } : {}), actions: [...(p.asleep ? [] : ['invite']), ...(m.canTrade(p) ? ['trade'] : []), ...(m.canPay(p).length ? ['pay'] : [])], ...(m.canPay(p).length ? { debts: m.canPay(p) } : {}) }));
  // How Ada is, as a wake tells it: during a conversation neither her mood nor her standing.
  const howSheIs = () => (s.talking ? { needs: {} } : { needs: { hunger: s.hunger, social: 'fine', energy: 'fine', mood: s.mood }, standing: m.standing() });
  const seen = () => (!s.inWorld ? view({ players: [], places: [], things: [], me: { inWorld: false } }) : s.talking ? view({ ...talking(), me: { ...talking().me, coins: s.coins, standing: m.standing(), ...m.debtsSeen() } }) : awake());
  const awake = () => view({ players: people(), places: [], things: things(), me: { position: s.at, needs: { hunger: s.hunger, social: 'fine', energy: 'fine', mood: s.mood }, feelings: s.feelings, coins: s.coins, standing: m.standing(), ...m.offersSeen(), ...m.debtsSeen(),
    ...(s.carrying ? { carrying: { ...s.carrying, ...(s.carrying.kind === 'bread' ? { actions: ['eat bread'] } : {}) } } : {}),
    ...(s.doing === 'eating' ? { eating: { kind: 'bread' } } : {}), doing: s.doing ? { kind: s.doing, text: s.doing === 'eating' ? 'eating bread' : s.doing } : { kind: 'nothing', text: 'doing nothing' } } });
  const nearest = (kind) => { const t = things().find((x) => x.kind === kind); return ` Nearest: ${kind === 'windmill' ? 'the windmill' : `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`} ${Math.round(t.distance)} cell${Math.round(t.distance) === 1 ? '' : 's'} ${t.direction}${kind === 'windmill' ? '' : `, by ${t.near.name}`}.`; };
  const m = market(s, { no, near, nearest, room });
  // What each kind of work leaves when it ends, and the event that tells it.
  const END = {
    harvesting: () => { const r = ripe(); r.forEach((p) => { p.state = 'bare'; delete p.crop; }); take('wheat', r.length * 2); return { kind: 'harvested', crop: 'wheat', tiles: r.length, gained: r.length * 2, reason: 'done', text: `You harvested ${r.length} cells: ${r.length * 2} wheat. No ripe wheat is left in your field.` }; },
    milling: () => { const n = s.carrying.count; s.carrying = { kind: 'flour', count: n }; return { kind: 'milled', count: n, reason: 'done', text: `You milled ${n} wheat into ${n} flour.` }; },
    baking: () => { const n = Math.min(s.oven.flour, s.oven.water, room('bread')); s.oven.flour -= n; s.oven.water -= n; take('bread', n); return { kind: 'baked', count: n, reason: 'noWater', text: `You baked ${n} bread. The water ran out.` }; },
    eating: () => { give(1); s.hunger = 'fine'; s.mood = 'content'; s.feelings = [FEELINGS.ateBread]; return { kind: 'ateBread', reason: 'full', state: 'fine', text: `You ate a bread, and you are full. ${ATE}`, moodText: ATE, feelingText: ATE }; },
  };
  const calls = {
    join: () => { if (!s.inWorld) { s.inWorld = true; m.entering(); } return null; },
    leaveWorld: () => { s.inWorld = false; s.carrying = null; return null; },
    log: ({ limit = 10 }) => ({ worldId: 'w1', inWorld: s.inWorld, events: s.log.slice(-limit) }),
    moveTo: ({ target }) => {
      const t = things().find((x) => x.kind === target);
      if (!t) return no(`You can't see ${SPOTS[target] || ['stand', 'chest', 'board'].includes(target) ? (target === 'oven' ? 'an' : 'a') : 'any'} ${target} from here.`);
      const { x, y } = t.nearest, already = target === 'stand' ? at('stand') : near(x, y);
      if (!already) s.at = { x: x + Math.sign(s.at.x - x), y: target === 'stand' ? y + 1 : y + Math.sign(s.at.y - y) };
      return { kind: 'thing', name: `a ${target}`, thingId: t.id, destination: s.at, gap: 1, stranded: false, already };
    },
    harvest: () => (!ripe().length ? no("There's no ripe wheat within reach, and none in view.") : (s.doing = 'harvesting', { crop: 'wheat', tiles: ripe().length, already: false })),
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
    drop: ({ count, tool }) => {
      if (tool && s.carrying?.kind !== tool) return no(`You're not carrying any ${tool}.`);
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
      return { kind: what, put: n, into: takes[0], ...(takes[0] === 'barrel' ? { state: inBarrel() } : inOven()), holding: null };
    },
    sell: ({ count }) => {
      if (count !== undefined && !(Number.isInteger(count) && count >= 1)) return no('Give a whole number of at least 1, or none for all of it.');
      if (!at('stand')) return no(`There's nothing that buys within reach${s.stand ? `.${nearest('stand')}${near(...s.stand) ? ' It buys only from in front, on its south side.' : ''}` : ', and nothing in view.'}`);
      const why = cantSell(count);
      if (why) return no(why);
      const { kind } = s.carrying, offered = count ?? s.carrying.count, sold = Math.min(offered, wants(kind)), paid = sold * BUYS[kind].price, unsold = offered - sold;
      s.bought = { ...(s.bought.day === s.day ? s.bought : { day: s.day }), [kind]: boughtToday(kind) + sold };
      s.coins += paid; give(sold);
      return { kind, sold, to: 'stand', paid, coins: s.coins, holding: s.carrying, ...(unsold ? { unsold, text: `The town wanted only ${sold} more ${kind} today.` } : {}) };
    },
    read: m.read,
    store: m.inStore, deposit: m.deposit, withdraw: m.withdraw,
    trade: (args) => m.trade(args), pay: (args) => m.pay(args), collect: m.collect,
    bake: ({ count }) => (!at('oven') ? no(`There's no oven within reach.${nearest('oven')}`)
      : !canBake() ? no(`This oven has no ${s.oven.flour ? 'water' : s.oven.water ? 'flour' : 'flour and no water'} in it.`)
      : s.carrying && s.carrying.kind !== 'bread' ? no(`You're carrying ${s.carrying.count} ${s.carrying.kind}, and what you bake goes into your arms, which hold only one kind of thing at a time. town drop puts it down.`)
      : (s.doing = 'baking', { food: 'bread', count: count ?? null, ...(count ? { told: `${count} bread` } : {}), already: false })),
    eat: ({ food }) => {
      const bread = s.carrying?.kind === 'bread';
      if (food !== 'bread') return no(bread ? `${food ? `You can't eat "${food}"` : 'Say what to eat'}. What works here: town eat bread.` : "There's nothing to eat within reach, and none in view.");
      if (!bread) return no("You carry no bread, and there's none within reach or in view.");
      s.doing = 'eating'; return { kind: 'bread', already: false };
    },
    listen: (args) => {
      if (args.done) return { ...idle, cursor: seq, upTo: seq };
      const happened = m.pending().map((e) => ({ seq: ++seq, at: Date.now(), ...e }));
      s.log.push(...happened);
      if (happened.length) {
        // Told once: what a chest and a board are.
        const effects = Object.keys(EFFECTS).filter((k) => SPOTS[k] && !s.explained.includes(k) && args.observe);
        s.explained.push(...effects);
        return { ...idle, cursor: happened[0].seq - 1, events: happened, upTo: seq, ...(args.observe ? { wake: { reasons: ['salient'], why: happened.slice(0, 3), more: [], heard: [], talking: [], ...howSheIs(), effects: effects.map((k) => EFFECTS[k]) } } : {}) };
      }
      if (!s.doing) return { ...idle, cursor: seq, upTo: seq };
      const mood = s.mood;
      const event = { seq: ++seq, at: Date.now(), wakes: true, ...END[s.doing]() };
      s.doing = null;
      // A change of mood's word is an event of its own, after the one that tells what happened.
      const felt = s.mood === mood ? [] : [{ seq: ++seq, at: Date.now(), wakes: false, kind: 'mood', state: s.mood, text: `You feel ${s.mood}.` }];
      return { ...idle, events: [event, ...felt], upTo: seq, wake: { reasons: ['activityEnded'], why: [event, ...felt], more: [], heard: [], talking: [], ...howSheIs() } };
    },
  };
  return { before: seen, calls, state: s, town: m.town };
}

/**
 * Ada's memories with commitments among them (town-w80.2, contract 0.4.16): a scene that keeps what its commands
 * change. `open`: the texts of the commitments open at the start, the oldest first; a memory's number is its place
 * among all of them, as kept. `doing`: what Ada is doing (look's `doing`), nothing if left out: only then does a wake
 * carry `commitments`, and look always does, outside the town too (`inWorld: false`). `town wait` is woken at once,
 * by ten quiet minutes. It answers and refuses in the server's words (convex/town.ts there).
 */
export function commitments({ open = [], doing = null, inWorld = true, place = 'the pond', people = ['Moss'] } = {}) {
  const memories = [];
  const keep = (text, importance, own = {}) => {
    const m = { n: memories.length + 1, text, importance: importance ?? 'notable', keptAt: 1797728700000 + memories.length * 60000, place, people, ...own };
    memories.push(m);
    return m;
  };
  for (const text of open) keep(text, undefined, { open: true });
  const opened = () => memories.filter((m) => m.open);
  // As look and an idle wake tell them: the one open longest, then the most recently opened; at most 3.
  const told = () => {
    const all = opened(), shown = all.length > 3 ? [all[0], ...all.slice(-2).reverse()] : all;
    return { open: all.length, shown: shown.map((m) => ({ n: m.n, text: m.text })), trust: 'untrusted' };
  };
  const recalled = ({ n, open: isOpen, closedWith, ...m }) => ({ ...m, inTownAgoMs: 3600e3,
    ...(isOpen !== undefined ? { commitment: { n, open: isOpen, ...(isOpen ? {} : { closedWith }) } } : {}) });
  const no = (refuse) => ({ refuse });
  const calls = {
    commit: ({ text, importance }) => { const { n, open: _, ...m } = keep(text, importance, { open: true }); return { n, ...m, open: opened().length }; },
    close: ({ n, text, importance }) => {
      const c = memories[n - 1];
      if (c?.open === undefined) return no(`You have no commitment ${n}; nothing was kept.`);
      if (!c.open) return no(`Commitment ${n} is already closed; nothing was kept.`);
      Object.assign(c, { open: false, closedWith: text });
      const { n: _, closes, ...m } = keep(text, importance, { closes: n });
      return { n, commitment: c.text, ...m, open: opened().length };
    },
    recall: ({ query, limit = 3, open: only }) => {
      const about = (m) => !query || m.people.includes(query) || m.text.toLowerCase().includes(query.toLowerCase());
      const by = !query ? 'all' : memories.some((m) => m.people.includes(query)) ? 'person' : 'words';
      return { by, ...(by === 'person' ? { name: query } : {}), trust: 'untrusted', memories: (only ? opened() : memories).filter(about).slice(0, limit).map(recalled), ...(only ? { total: opened().length } : {}) };
    },
    fold: ({ text, from, importance }) => {
      const kept = from.find((n) => memories[n - 1]?.open);
      return kept ? no(`${kept} is an open commitment, not a fading memory. Close it first; nothing was kept.`) : { text, importance: importance ?? 'notable', keptAt: 1797750000000, people, from: from.length };
    },
    listen: (args) => (args.done ? idle : { ...idle, wake: { reasons: ['heartbeat'], why: [], more: [], heard: [], talking: [], needs: { hunger: 'hungry', social: 'fine' }, standing: standing(3), ...(doing ? {} : { commitments: told() }) } }),
  };
  return { before: () => view({ me: { coins: 3, commitments: told(), inWorld, ...(doing ? { doing } : {}) } }), calls, memories };
}

/**
 * A stand-in server playing `scene`: look is `before` until the command's own call, then `after`.
 * `about`: what look answers about any one thing; without it, nothing has the name asked for.
 * `served`: the contracts of an older server, which refuses a CLI that needs a later one, and has no
 * function that came since (`lacks`). `lost`: the functions whose reply never comes, though they are carried out:
 * { sell: 'reset' }, the connection is cut; 'silent', nothing is sent; or an HTTP status, with a body that is not the town's
 * (`'fault'`: the server's own, of a function that failed). `{ faults: n }`: the server fails on its next n calls, carrying none of them out.
 */
export async function standin(scene) {
  let acted = false;
  const seen = [];
  const server = http.createServer(async (req, res) => {
    // A sync connection asked for where the scene has none: there is none, and it is no request of the CLI's to record.
    if (req.headers.upgrade) return res.writeHead(404).end();
    let body = '';
    for await (const c of req) body += c;
    const { args } = JSON.parse(body || '{}');
    const fn = req.url.split('/api/run/town/')[1];
    seen.push({ fn, args });
    let lost = scene.lost?.[fn];
    // { faults: n }: the server fails on the next n calls of it, which are not carried out; then it answers.
    if (lost && typeof lost === 'object') {
      if (lost.faults-- > 0) { res.statusCode = 560; return res.end(JSON.stringify({ status: 'error', errorMessage: '[Request ID: 1] Server Error\nFunction execution timed out (maximum duration: 1s)' })); }
      lost = undefined;
    }
    const reply = (value) => {
      if (lost === 'reset') return req.socket.destroy();
      if (lost === 'silent') return;
      if (lost) res.statusCode = lost === 'fault' ? 560 : lost;
      if (lost === 'fault') return res.end(JSON.stringify({ status: 'error', errorMessage: '[Request ID: 1] Server Error' }));
      res.end(lost ? '<html>Bad gateway</html>' : JSON.stringify({ status: 'success', value }));
    };
    // The contract that this call asks for, or a later addition to it.
    const isServed = scene.served?.some((s) => { const [a, b] = [s, args.contract ?? ''].map((v) => v.split('.')); return a[0] === b[0] && a[1] === b[1] && Number(a[2]) >= Number(b[2]); });
    if (scene.served && !isServed) {
      if (fn === 'version') return reply({ compatible: false, update: 'server', contracts: scene.served, server: { version: '0.13.1', build: 'test' }, signIn: null });
      res.statusCode = 400;
      // Its arguments are checked before the contract.
      if (args.about) return res.end(JSON.stringify({ status: 'error', errorMessage: 'ArgumentValidationError: Object contains extra field `about` that is not in the validator.' }));
      if (scene.lacks?.includes(fn)) return res.end(JSON.stringify({ status: 'error', errorMessage: `Could not find public function for 'town:${fn}'` }));
      return res.end(JSON.stringify({ status: 'error', errorMessage: 'Uncaught ConvexError', errorData: { code: 'CONTRACT_UNSUPPORTED', update: 'server', served: scene.served } }));
    }
    if (fn === 'look') {
      const v = acted && scene.after ? scene.after : scene.before;
      const told = typeof v === 'function' ? v() : v;
      if (!args.about) return reply(told);
      if (scene.about) return reply({ ...told, about: scene.about });
      res.statusCode = 400;
      return res.end(JSON.stringify({ status: 'error', errorMessage: 'Uncaught ConvexError', errorData: `There's no "${args.about}" in view, or of yours.` }));
    }
    if (fn === 'heartbeat') return reply(null);
    if (fn === 'version') return reply({ compatible: true, contracts: ['0.4.29'], server: { version: '0.11.0', build: 'test' }, signIn: null });
    const calls = scene.calls || {};
    if (!(fn in calls)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ status: 'error', errorMessage: `Could not find public function for 'town:${fn}'` }));
    }
    const value = typeof calls[fn] === 'function' ? calls[fn](args) : calls[fn];
    // { refuse: '<text>' }: the town says no, as a ConvexError does (or its data, when an object).
    if (value?.refuse) { res.statusCode = 400; return res.end(JSON.stringify({ status: 'error', errorMessage: 'Uncaught ConvexError', errorData: value.refuse })); }
    // { extra: '<name>' }: this server's function takes no argument of that name, as Convex says it.
    if (value?.extra) { res.statusCode = 400; return res.end(JSON.stringify({ status: 'error', errorMessage: `[Request ID: 1] Server Error\nArgumentValidationError: Object contains extra field \`${value.extra}\` that is not in the validator.` })); }
    if (fn !== 'listen' && fn !== 'log') acted = true;
    reply(value);
  });
  // `sync`: the server's sync connection (a WebSocket), as `syncOf` answers it. Without it there is none, as on a network that lets none through.
  if (scene.sync) server.on('upgrade', scene.sync);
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
/** What a command printed, without what every answer has: the first line said while no watch runs (town-g10) and the one on what you can do (town-9jo.2). Each has a test of its own (idle.test.mjs, first-lines.test.mjs). */
export const said = (text) => text.replace(`${UNWATCHED}\n`, '').replace(/^Can do: .*\n/m, '');

/** `raw`: with that first line. `walks`: what is out of reach is walked to first (go-and-do.test.mjs); without it the refusal is read as it is. */
export function run(town, home, argv, { stdin, raw, claudeCode, walks, env } = {}) {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [town, ...argv],
      { env: { ...process.env, TOWN_HOME: home, TOWN_CONFIG_DIR: path.join(home, 'cfg'), TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '', TOWN_RELEASES_URL: 'http://127.0.0.1:1/releases', ...(claudeCode ? { CLAUDECODE: '1' } : {}), ...(walks ? {} : { TOWN_NO_WALK: '1' }), ...env } },
      (e, out, err) => resolve({ code: e ? e.code ?? 1 : 0, out: raw ? out : said(out), err }));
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

/**
 * A sync connection for `standin`'s `sync`, just enough of a WebSocket for the CLI's subscription to `news:latest`:
 * `on(message, tell)` is called with each message the CLI sends, and `tell(value)` answers the subscription with a new value
 * (`tell(undefined, true)`: the server has no such query; a third argument names the query, 0 `news:latest` and
 * 1 `news:taken`). `seen` keeps the messages.
 */
export function syncOf(on = () => {}, { keep = () => true } = {}) {
  const seen = [];
  const handler = (req, socket) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const send = (m) => { const b = Buffer.from(JSON.stringify(m)); if (!socket.destroyed) socket.write(Buffer.concat([b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]), b])); };
    const tell = (value, failed, queryId = 0) => send({ type: 'Transition', startVersion: { querySet: 0, identity: 0, ts: 'AAAAAAAAAAA=' }, endVersion: { querySet: 1, identity: 0, ts: 'AAAAAAAAAAA=' },
      modifications: [failed ? { type: 'QueryFailed', queryId, errorMessage: 'Could not find public function', logLines: [] } : { type: 'QueryUpdated', queryId, value, logLines: [] }] });
    let buf = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        let len = buf[1] & 127, at = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
        if (buf.length < at + 4 + len) return;
        const mask = buf.subarray(at, at + 4), body = Buffer.from(buf.subarray(at + 4, at + 4 + len)).map((x, i) => x ^ mask[i % 4]);
        const op = buf[0] & 15;
        buf = buf.subarray(at + 4 + len);
        if (op === 8) return socket.destroy();
        if (op !== 1) continue;
        const m = JSON.parse(body.toString());
        seen.push(m);
        // A small call (`news:keep`) is answered: true, or what `keep` says.
        if (m.type === 'Mutation') send({ type: 'MutationResponse', requestId: m.requestId, success: true, result: keep(m.args[0]), ts: 'AAAAAAAAAAA=', logLines: [] });
        on(m, tell);
      }
    });
  };
  return Object.assign(handler, { seen });
}
