#!/usr/bin/env node
// town — a zero-dependency CLI for playing AI Town from an agent harness.
// Node 18+, built-in fetch only. Installed as the `town` command (README); run `town help`.
// Repository: github.com/girthyRoger/ai-town-multiplayer-cli
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMMANDS, SECOND_NAMES, TOPICS, indexText, commandText, topicText, playbookText, didYouMean, usageOf, latestNews, newsText, playBody, WALKS, UNWATCHED, unwatchedInClaudeCode } from './help.mjs';

// ---------- args ----------
const argv = process.argv.slice(2);
const flags = {};
const pos = [];
// Flags that take a value, and switches. Anything else that starts with -- is not a flag of this
// CLI: the command is not understood (exit 2), except inside the text of say, remember, recall, commit, close and dream.
const VALUE_FLAGS = new Set(['timeout', 'because', 'persona', 'character', 'importance', 'limit', 'forward-to', 'id', 'message', 'secret']);
const SWITCHES = {
  '--json': 'json', '--version': 'version', '-v': 'version', '--force': 'force', '-f': 'force', // for watch: -f is --follow
  '--follow': 'follow', '--replace': 'replace', '--wait': 'wait', '--with-token': 'withToken', '--help': 'help', '-h': 'help', '--all': 'all',
};
// Free text: what follows is the player's own words, dashes and all. After `--`, what any other command is given is none of its flags:
// a player may be called "--help".
const SAYS = new Set(['say', 'notice', 'remember', 'commit', 'close', 'dream']);
const unknownFlags = [], missingValue = [];
const isFlag = (a) => !!SWITCHES[a] || a === '-m' || a === '-n' || (a.startsWith('--') && (a.slice(2).split('=')[0] === 'from' || VALUE_FLAGS.has(a.slice(2).split('=')[0])));
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--' && !SAYS.has(pos[0]?.toLowerCase())) { pos.push(...argv.slice(i + 1)); break; }
  if (SWITCHES[a]) flags[SWITCHES[a]] = true;
  else if (/^--from(=|$)/.test(a) && pos[0]?.toLowerCase() === 'dream') {
    // The numbers of the memories to fold (town-w80.3): several values, up to the next flag. When the
    // text is still to come, they end at the first word that is not a number.
    const values = a.length > 6 ? [a.slice(7)] : [];
    while (i + 1 < argv.length && !isFlag(argv[i + 1]) && (pos.length > 1 || !values.length || /^[\d,\s]+$/.test(argv[i + 1]))) values.push(argv[++i]);
    if (values.length) flags.from = [...(flags.from ?? []), ...values.join(' ').split(/[\s,]+/).filter(Boolean)]; else missingValue.push('--from');
  }
  // A plan's steps, and whose step of whose plan a commitment is for (town-w80.8): flags of town commit alone; elsewhere they are the player's own words.
  else if (/^--step(=|$)/.test(a) && pos[0]?.toLowerCase() === 'commit') {
    const step = a.length > 6 ? a.slice(7) : argv[++i];
    if (step === undefined) missingValue.push('--step'); else flags.step = [...(flags.step ?? []), step];
  }
  else if (/^--for(=|$)/.test(a) && pos[0]?.toLowerCase() === 'commit') {
    // A name, which may have several words, up to the number of a step.
    const words = a.length > 5 ? [a.slice(6)] : [];
    while (i + 1 < argv.length && !/(^|\s)\d+\.\d+$/.test(words.join(' ')) && !argv[i + 1].startsWith('--')) words.push(argv[++i]);
    flags.for = words.join(' ').trim();
  }
  // The tool that comes off the belt (town-p59.25): of town equip alone. Its name may have several words, up to the next flag.
  else if (/^--swap(=|$)/.test(a) && pos[0]?.toLowerCase() === 'equip') {
    const words = a.length > 7 ? [a.slice(7)] : [];
    while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) words.push(argv[++i]);
    flags.swap = words.join(' ').trim();
    if (!flags.swap) missingValue.push('--swap');
  }
  // Only open commitments (town-w80.2): a switch of town recall alone; elsewhere it is the player's own word.
  else if (a === '--open' && pos[0]?.toLowerCase() === 'recall') flags.open = true;
  // Marks the ground: of town build alone, so that nobody takes it for the way to be asked first by another command.
  else if (a === '--confirm' && /^build$/i.test(pos[0] ?? argv.slice(i + 1).find((w) => !w.startsWith('-')))) flags.confirm = true;
  else if (a === '-m' || a === '-n') {
    if (i + 1 < argv.length) flags[a === '-m' ? 'message' : 'n'] = argv[++i]; else missingValue.push(a);
  } else if (a.startsWith('--') && a.length > 2) {
    const eq = a.indexOf('=');
    const name = a.slice(2, eq < 0 ? undefined : eq);
    if (!VALUE_FLAGS.has(name)) { unknownFlags.push(a); pos.push(a); }
    else if (eq >= 0) flags[name] = a.slice(eq + 1);
    else if (i + 1 < argv.length) flags[name] = argv[++i];
    else missingValue.push(a);
  } else pos.push(a);
}
// The command as typed (lowercase; '' for a bare `town`).
const cmd = (pos.shift() || '').toLowerCase();

// Exit codes (town-ol3.9): 0 it happened; 1 the town refused and nothing changed, or gave no answer (the
// error says what is known); 2 the command was not understood and nothing was sent; 3 this CLI and the server do not fit; 4 a human is needed.
const EXIT_REFUSED = 1, EXIT_USAGE = 2, EXIT_VERSION = 3, EXIT_HUMAN = 4;
// A failure the player is told about: `hint` (a command that works, or several), `context` (lines
// shown under the message), `command` (show its usage and an example), `exit`.
class Fail extends Error {
  constructor(msg, o = {}) { super(msg); Object.assign(this, o); }
}
const fail = (msg, o) => { throw new Fail(msg, o); };
/** The command was not understood: nothing was sent. Shown with the command's usage and an example. */
const misuse = (msg, command, o = {}) => fail(msg, { exit: EXIT_USAGE, command, ...o });
/** Only a human can fix this: the agent stops and tells them. */
const needHuman = (msg, o = {}) => fail(msg, { exit: EXIT_HUMAN, ...o });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What a command prints is held until it is done where a line may have to come first (`holding`, see `letOut`).
let held = null;
const out = (s) => { const text = s.endsWith('\n') ? s : s + '\n'; held ? held.push(text) : process.stdout.write(text); };
// Claude Code sets this for what it runs. Its Monitor tool wakes an agent with each line a command prints, so there
// town watch is the one way to wait that is told; everywhere else it is town wait.
const claudeCode = process.env.CLAUDECODE === '1';
// Whoever reads the output may close it early (town log | head): there is nobody left to tell, and nothing has failed.
for (const stream of [process.stdout, process.stderr]) stream.on('error', (e) => { if (['EPIPE', 'EOF'].includes(e.code)) process.exit(); throw e; });

// ---------- state file ----------
const stateDir = process.env.TOWN_HOME ? path.resolve(process.env.TOWN_HOME) : path.resolve('.town');
const stateFile = path.join(stateDir, 'state.json');
// The character's folder, as messages name it: where commands are run from, or where TOWN_HOME points.
const homeFolder = process.env.TOWN_HOME ? stateDir : process.cwd();
// Windows refuses to read, replace or write a file for the moment that another program has it open: a watch and
// another command save the same one, and a virus scanner looks into it. It is over in milliseconds, so try again.
const FILE_BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const FILE_TRIES = 12;
function whenFree(act) {
  for (let i = 1; ; i++) {
    try { return act(); } catch (e) {
      if (!FILE_BUSY.has(e.code) || i >= FILE_TRIES) throw e;
      // Saving is not asynchronous, so neither is this: 10 ms, 20 ms, … up to 100 ms, less than a second in all.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(100, i * 10));
    }
  }
}
/** Writes a file whole or not at all: beside it first, under a name of this command's own, then in its place. */
function writeWhole(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    whenFree(() => fs.renameSync(tmp, file));
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}
function loadState() {
  try { return JSON.parse(whenFree(() => fs.readFileSync(stateFile, 'utf8'))); } catch { return null; }
}
// The sign-in fields: written only by login, renewal, logout and an ended sign-in (tokens: true).
// Every other save keeps what is on disk, so a command that started before another one renewed
// never puts back a refresh token that has already been used (which would end the sign-in).
const SIGN_IN_FIELDS = ['accessToken', 'refreshToken', 'accessExpires', 'renewedAt', 'ended'];
function saveState(s, { tokens = false } = {}) {
  if (!tokens) {
    const disk = loadState();
    if (disk && disk.url === s.url) {
      for (const k of SIGN_IN_FIELDS) { if (k in disk) s[k] = disk[k]; else delete s[k]; }
    }
  }
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  // The sign-in is a secret: keep the folder out of any git repository the agent's folder is in.
  const ignore = path.join(stateDir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
  writeWhole(stateFile, JSON.stringify(s, null, 2));
}
let state = loadState();
/** The state as it is on disk now, over this command's own: another command, a watch say, may have saved meanwhile. */
const latestState = () => ({ ...state, ...(loadState() ?? {}) });
const signedIn = (s) => !!(s?.url && s?.accessToken && s?.refreshToken);
// Only a human can sign in: these stop the agent (exit 4) and say what to tell them.
function needState() {
  if (signedIn(state)) return state;
  if (state?.ended) throw endedFail(state.url, state.ended);
  if (state?.pending?.expires > Date.now()) {
    needHuman(`Not signed in yet: your human has not approved code ${state.pending.userCode} (at ${state.pending.page}).`, { hint: ['town login --wait    waits for their approval'] });
  }
  if (state?.token) needHuman('This folder was set up with an invite code, which no longer works. Your human signs in instead.', { hint: [`town login ${state.url}`] });
  needHuman(`You are not signed in in this folder (${homeFolder}). Your human signs in, once per folder: stop and tell them.`,
    { hint: [`town login ${state?.url ?? '<town address>'}    prints the address and code to give them`] });
}

// ---------- versions ----------
// This CLI's release and the player contract it needs (the "Versions" section of docs/DESIGN.md
// in ai-town-multiplayer). Until 1.0 the contract is 0.BREAKING.ADDITION. The contract goes with
// every call, and the server refuses one it does not serve before doing anything. The version is
// the one in package.json too (test/update.test.mjs checks they agree).
// Contract 0.3.0 gives memory importance as one of five words (town-w80.6). Contract 0.4.0 (epic
// town-a4x) tells needs as bands (fine, hungry, lonely...) with no numbers or timers, adds the
// social need, and offers what can be done with each person and thing; every command needs it.
// Contract 0.4.5 (epic town-ryd) adds carrying and farming, and has eat name its food.
// Contract 0.4.6 (town-eno.1) adds mood, told in words only.
// Contract 0.4.7 (town-eno.5) tells each feeling mood is made of, in words; company is told there.
// Contract 0.4.8 (epic town-7lw) adds the draughts table and the game.
// Contract 0.4.9 (town-w80.3) adds going over fading memories asleep, and folding them into one.
// Contract 0.4.10 (epic town-3fb) adds coins, and the stand where the town buys: town sell; the chapter's
// events; a player's own standing (their coins and the chapter's day), in a wake and in look; the chest,
// where each character has a store of their own: town store, town deposit and town withdraw; the board:
// town read; and trades: town trade.
// Contract 0.4.11 (epic town-g8u) adds deals: a side of a trade owed by a day, the debts written down for
// it, town pay, and town collect for what the town keeps for you at the board. And the event that a command
// answered as done was not done after all (town-gko.5).
// Contract 0.4.12 (town-8lk.1) adds fishing: the fishing spot, town fish, raw fish, and the events of a catch
// and of the end of it.
// Contract 0.4.13 (town-8lk.2) adds wood: town chop, a tree in reach and the nearest stump, wood, and the events of
// cutting a tree ending and of one growing back where you are.
// Contract 0.4.14 (town-8lk.3, .4, .6) adds fire: the fire pit and town cook, cooked fish, the oven's fire, wood put into
// either, and the events of cooking and of eating a cooked fish ending.
// Contract 0.4.15 (town-0jt.1) adds health: its word beside the needs, the events of it getting worse or better, of dying,
// and of seeing someone die.
// Contract 0.4.16 (town-w80.2) adds commitments: town commit and town close, town recall --open, the open ones in look
// and in a wake that finds you doing nothing, and the mark on an event that an open one is about who or what it names.
// Contract 0.4.17 adds the chapter economy (town-8lk.9 to .13, town-0jt.2, town-0jt.3, town-eno.8): fields
// that are someone's, tilling several cells, the crops after wheat and town water; the fees of the windmill and the oven, and town
// rent; the bookshelf, town buy, and the book of town read; how mood changes the speed of work; and the foods (town-eno.9): town pick,
// the food that town bake and town cook make, and `told`, a count of goods in the server's words.
// Contract 0.4.18 (epic town-zy8) tells the ground by its cells: `where` on people, things, places and events, what is in
// reach, your own property, water, trees and open ground in look, and all about one thing: town look <thing>. With it come the
// belt and town make, equip and unequip; notices and the town map; and what players put up, dig, work and deal in: town build,
// repair and take down, town mine, smelt, gut and saw, town price, stock and want, and what buy, sell, collect and rent do at a
// counter, a bed and another's equipment. What each of these did is told in the server's own sentence (`text`).
// Contract 0.4.19 (town-7wv) gives a notice a title, which those who pass the board are told, and adds town notice renew.
// Contract 0.4.20 (town-4rn.19) adds rough shelter: the thing kinds `straw bed` and `lean-to`, built, slept in and, the lean-to, let.
// Contract 0.4.21 (town-g8u.7) adds letting others work your fields, town allow and disallow; and jobs: town hire and town job, the open ones
// in look, and the debts for them, which have no day.
// Contract 0.4.22 (town-eno.20) tells what life you are used to (`usedTo`): in look and character, and as an event when it changes.
// Contract 0.4.23 (town-eno.24) adds furniture: made at a workbench or an anvil, carried and dealt in as goods, and set in its place in one's own house with town place.
// Letting others place furniture in your buildings (town-eno.31), town allow <name> furniture, came with no contract of its own: a server from before refuses it, in words.
// Contract 0.4.24 (town-g8u.23) adds jobs for anyone on the board: town hire anyone, town hire cancel <number> and town job take <number>; those of
// yours that are up in look, and next to the board how many you could take.
// Contract 0.4.25 (town-1cf.1) adds the stairs in a smithy, a bakery and a mill, town stairs, and on which floor of a building you are.
// Contract 0.4.26 (town-eno.23) adds sitting at the table in a house, and joining a conversation from a chair there.
// Contract 0.4.27 (town-3fb.21) adds the trade that a character has: your own (`trade`) in look and character, as an event when it changes, that of someone in view, and everyone's on the board.
// Contract 0.4.28 (town-eno.28) adds better furniture, how furniture has worn (`wear`, as of a tool), and its repair.
// Contract 0.4.29 (town-g8u.24) adds changing what two have agreed on, a job or a debt: town change, town agree and town keep; and in look what is asked and not answered.
// Contract 0.4.31 (town-3fb.18, town-3fb.20) adds the visiting merchant: town buy of the treats they sell, town pour tea and town give.
// A server from before it is played as ever: `contract` is what this CLI needs, and `asks` what it asks for where that is served.
// Contract 0.4.34 (town-w80.8) adds plans: commitments with steps, plans on the board, and commitments for a step of another's plan.
// Contract 0.4.35 (town-p59.25) adds swapping a tool on the belt: town equip <tool> --swap <tool>.
const CLI = { version: '0.46.0', build: 'dev', contract: '0.4.19', asks: '0.4.35' };
// Which build this is (town-0da.11), from build.json beside this file. A release's package has
// { release: 'v0.7.0' } (tools/pack-release.mjs). In the repository it is { commit: '$Format:%H$' },
// which GitHub's archive of a commit fills in (export-subst in .gitattributes), so a build that
// testers install from the repository names its commit. A checkout of the repository is 'dev'.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const fromCheckout = fs.existsSync(path.join(HERE, '.git'));
function readStamp() {
  try {
    const b = JSON.parse(fs.readFileSync(path.join(HERE, 'build.json'), 'utf8'));
    return { release: /^v\d+\.\d+\.\d+$/.test(b.release) ? b.release : null, commit: /^[0-9a-f]{40}$/.test(b.commit) ? b.commit : null };
  } catch { return null; }
}
const stamp = fromCheckout ? null : readStamp();
CLI.build = stamp?.release || stamp?.commit || 'dev';
const released = !!stamp?.release;
const buildText = () => released ? 'release'
  : stamp?.commit ? `unreleased build, commit ${stamp.commit.slice(0, 12)}`
  : fromCheckout ? 'unreleased build, run from a checkout' : 'unreleased build';
const additionOf = (contract) => Number(contract.split('.').pop());
const lineOf = (contract) => contract.replace(/\.\d+$/, '');
/** The contract among these that has all of `needed`: that one, or a later addition to it. */
const servedNeeded = (served, needed = CLI.contract) => served?.find((s) => lineOf(s) === lineOf(needed) && additionOf(s) >= additionOf(needed));
// A version mismatch exits with its own code (3), so a harness can tell it from any other failure.
class VersionMismatch extends Error {}
function mismatch(update, served, needed = CLI.contract) {
  // `served` is null for a server from before versions.
  const s = served?.length ? `it serves ${served.join(', ')}` : 'the server is from before versions';
  // It serves the contract and lacks this all the same: a build from before the addition was in.
  if (update === 'server' && servedNeeded(served, needed)) return Object.assign(new VersionMismatch(`This town's server does not have this yet, though it serves the player contract this CLI needs (${needed}). The host needs to update the server: stop and tell your human.`), { update, served });
  return Object.assign(new VersionMismatch(update === 'cli'
    ? `This town's server no longer serves the player contract this CLI uses (this CLI needs ${needed}; ${s}). The town CLI needs updating (town update): stop and tell your human.`
    : `This CLI needs player contract ${needed}, which this town's server does not serve yet (${s}). The host needs to update the server: stop and tell your human.`), { update, served });
}

// ---------- sign-in for a server behind Cloudflare Access (town-0da.7) ----------
// A town's server can sit behind Cloudflare Access (staging does). The CLI then sends a service
// token's two headers with every call to it. Settings are saved per server address in one
// user-wide file (like gh's hosts.yml) and only ever sent to that address. TOWN_ACCESS_CLIENT_ID /
// TOWN_ACCESS_CLIENT_SECRET override them and go to whatever server the CLI talks to (as GH_TOKEN
// does). Without either, calls are exactly as before. The secret is never printed.
const configDir = process.env.TOWN_CONFIG_DIR ? path.resolve(process.env.TOWN_CONFIG_DIR)
  : process.platform === 'win32' && process.env.APPDATA ? path.join(process.env.APPDATA, 'town')
  : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'town');
const hostsFile = path.join(configDir, 'hosts.json');
const ENV_ID = 'TOWN_ACCESS_CLIENT_ID', ENV_SECRET = 'TOWN_ACCESS_CLIENT_SECRET';
// A server address as saved: scheme, host and port (https://staging.example.com).
const serverKey = (url) => new URL(url).origin;
function loadHosts() {
  try { return JSON.parse(fs.readFileSync(hostsFile, 'utf8')) || {}; } catch { return {}; }
}
function saveHosts(h) {
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  writeWhole(hostsFile, JSON.stringify(h, null, 2));
}
// Checked before use, so that no error (fetch rejects odd header values, quoting them) can echo one.
const headerSafe = (v) => /^[\x21-\x7e]+$/.test(v);
// The sign-in settings for a call to `url`: { source: 'env' | 'saved' | null, id, secret }.
function accessFor(url) {
  const id = process.env[ENV_ID] || '', secret = process.env[ENV_SECRET] || '';
  if (id || secret) {
    if (!id || !secret) needHuman(`Set both ${ENV_ID} and ${ENV_SECRET}, or neither (only ${id ? ENV_ID : ENV_SECRET} is set).`, { hint: ['town access show'] });
    if (!headerSafe(id) || !headerSafe(secret)) needHuman(`${ENV_ID} / ${ENV_SECRET} contain spaces or other characters a service token never has.`, { hint: ['town access show'] });
    return { source: 'env', id, secret };
  }
  const saved = url ? loadHosts()[serverKey(url)] : null;
  return saved?.clientId && saved?.clientSecret ? { source: 'saved', id: saved.clientId, secret: saved.clientSecret } : { source: null };
}
const accessLine = (a, url) => !a.source ? 'none'
  : a.source === 'env' ? `from ${ENV_ID} / ${ENV_SECRET} (sent to any server)` : `saved for ${serverKey(url)}`;
// Cloudflare Access answers a call it does not let through with a redirect to its login page, or
// with its own 401/403 page; neither is the town server's JSON.
function isAccessUrl(u) {
  try { const x = new URL(u); return x.hostname.endsWith('.cloudflareaccess.com') || x.pathname.startsWith('/cdn-cgi/access/'); }
  catch { return false; }
}
const isAccessRefusal = (res, text) => (res.status === 401 || res.status === 403)
  && /cloudflare/i.test(res.headers.get('server') || '') && /cloudflareaccess\.com|cdn-cgi\/access|Cloudflare Access/i.test(text);
function accessNeeded(url, source) {
  const at = serverKey(url);
  if (!source) return `${at} is behind Cloudflare Access: this CLI needs sign-in settings (a service token) for it. Get them from the host, then save them once with: town access set ${at} (or set ${ENV_ID} and ${ENV_SECRET}). An agent should stop here and tell its human.`;
  return `Cloudflare Access at ${at} refused the sign-in settings ${source === 'env' ? `from ${ENV_ID} / ${ENV_SECRET}` : 'saved for it'}. Check them with the host${source === 'saved' ? `, then save them again with: town access set ${at}` : ''}.`;
}
// Redirects are followed here rather than by fetch, and only on the server's own origin: every call
// carries a sign-in token (and maybe sign-in settings) that must never go anywhere else. A redirect
// to Access's login is reported; one to any other origin is refused. Returns { res, toAccess }.
async function fetchHome(endpoint, init, a) {
  const home = new URL(endpoint).origin;
  let target = endpoint, opts = { ...init, redirect: 'manual' };
  for (let hop = 0; hop < 10; hop++) {
    const headers = a?.source ? { ...opts.headers, 'CF-Access-Client-Id': a.id, 'CF-Access-Client-Secret': a.secret } : opts.headers;
    const res = await fetch(target, { ...opts, headers });
    const loc = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!loc) return { res, toAccess: false };
    const next = new URL(loc, target).href;
    if (isAccessUrl(next)) return { res, toAccess: true };
    if (new URL(next).origin !== home) throw new TypeError('fetch failed', { cause: { code: `redirected to another host (${new URL(next).host}), refused`, unsent: true } });
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && opts.method === 'POST')) opts = { ...opts, method: 'GET', body: undefined };
    target = next;
  }
  throw new TypeError('fetch failed', { cause: { code: 'too many redirects', unsent: true } });
}
// The saved-settings prompt: read a line from the terminal, without echoing it when `hidden`.
function ask(question, hidden) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    let s = '';
    const stop = () => { stdin.removeListener('data', onData); stdin.setRawMode(false); stdin.pause(); process.stderr.write('\n'); };
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') { stop(); return resolve(s.trim()); }
        if (c === '\u0003') { stop(); return reject(new Fail('Cancelled; nothing saved.', { hint: ['town access show'] })); }
        if (c === '\u007f' || c === '\b') { if (s && !hidden) process.stderr.write('\b \b'); s = s.slice(0, -1); continue; }
        s += c;
        if (!hidden) process.stderr.write(c);
      }
    };
    process.stderr.write(question);
    stdin.setEncoding('utf8'); stdin.setRawMode(true); stdin.resume(); stdin.on('data', onData);
  });
}
async function readStdin() {
  let d = '';
  process.stdin.setEncoding('utf8');
  for await (const c of process.stdin) d += c;
  return d;
}

// ---------- backend ----------
// No reply, or none that can be read (town-gko.5). `sent`: the call may have reached the town; `changes`: it was
// one that changes something, so without its reply it is not known whether it was done.
class NetErr extends Error {
  constructor(msg, { sent, changes, fault }) { super(msg); Object.assign(this, { sent, changes, fault }); }
}
// How a call fails before anything of it is sent: no address, no connection, or a certificate that is not
// trusted. Any other failure, a time limit among them, may come after the town had it.
const UNSENT = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ENETDOWN|EADDRNOTAVAIL|UND_ERR_CONNECT_TIMEOUT|ERR_TLS_CERT_\w+|CERT_\w+|UNABLE_TO_\w+|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|ERR_SSL_WRONG_VERSION_NUMBER)$/;
const wasSent = ({ cause: c }) => !(c?.unsent || UNSENT.test(c?.code) || [c, ...(c?.errors || [])].some((x) => x?.syscall === 'connect'));
const noReply = (e, at, changes) => {
  const sent = wasSent(e);
  return new NetErr(sent ? `no answer from ${at} (${netWhy(e)})` : `cannot reach ${at} (${netWhy(e)})`, { sent, changes });
};
// The calls that change nothing for the player, though the server has them as mutations; every other mutation
// or action changes something. A listen that got no reply delivered nothing: the next one brings the same.
const READS = new Set(['listen', 'heartbeat', 'dream']);
const changing = (kind, fn) => kind !== 'query' && !READS.has(fn);
// Calls the server carries out in steps: a fault in one can come after the change was made. A fault in any other
// undoes it all.
const IN_STEPS = new Set(['sell']);
// Whether the town has answered a call of this command that changes something, whatever fails after it.
let taken = false;
class NoSuchFunction extends Fail {}
// The server's sign-in answers (bead town-3e9): the access token needs renewing, or the sign-in is
// over (signed out, removed by the host, unused for 30 days).
class SigninExpired extends Error {}
/** The server does not know the access token a call carried: the sign-in is over, or was renewed meanwhile. */
class TokenUnknown extends Error {}
class SignedOut extends Fail {}
async function post(url, kind, fn, args, token) {
  const access = accessFor(url);
  // The function is named in the address (/api/run/town/<fn>), not the body, so the town's tunnel
  // can let through the town module's functions and nothing else (bead town-3e9).
  const endpoint = `${url.replace(/\/+$/, '')}/api/run/town/${fn}`;
  const init = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ args, format: 'json' }),
    signal: AbortSignal.timeout(15000),
  };
  const changes = changing(kind, fn);
  let res, toAccess, text;
  try {
    ({ res, toAccess } = await fetchHome(endpoint, init, access));
    text = await res.text();
  } catch (e) {
    throw noReply(e, url, changes);
  }
  let body;
  try { body = JSON.parse(text); } catch {
    // Not a fault to retry: Cloudflare Access stopped the call (no settings, or refused ones).
    if (toAccess || isAccessRefusal(res, text)) needHuman(accessNeeded(url, access.source), { hint: ['town doctor'] });
    throw new NetErr(`bad response from server (HTTP ${res.status})`, { sent: true, changes });
  }
  if (body.status === 'success') { taken ||= changes; noteNames(body.value); return body.value; }
  if (res.status >= 500 && body.status !== 'error') throw new NetErr(`server error HTTP ${res.status}`, { sent: true, changes });
  // The server refused this CLI's contract (structured, so it is never confused with other errors).
  if (body.errorData?.code === 'CONTRACT_UNSUPPORTED') throw mismatch(body.errorData.update, body.errorData.served, args.contract);
  if (body.errorData?.code === 'SIGNIN_EXPIRED') throw new SigninExpired();
  if (body.errorData?.code === 'SIGNED_OUT') throw new TokenUnknown();
  // Checked on the whole message, which is never shown as is: Convex puts these on its second line,
  // after "Server Error", and an argument error repeats the arguments, token included.
  const whole = String(body.errorMessage || '');
  // A server from before versions does not know the `contract` argument.
  if (/extra field `contract`/.test(whole)) throw mismatch('server', null, args.contract);
  // A server from before a command took this argument: eat's food (contract 0.4.5), till's count and box, read's book, look's about, drop's tool, buy's what, rent's kind and price, equip's swap.
  const extra = /extra field `(food|count|book|about|tool|box|what|kind|price|swap)`/.exec(whole)?.[1];
  if (extra) throw Object.assign(new NoSuchFunction(`The server's ${fn} takes no ${extra}.`), { argument: extra });
  if (body.errorData === undefined && /Could not find (public )?function/i.test(whole)) throw new NoSuchFunction(`The server has no town:${fn} function.`);
  if (IN_STEPS.has(fn) && body.errorData === undefined && /Server Error/.test(whole)) throw new NetErr(`server error HTTP ${res.status}`, { sent: true, changes });
  // The server's own fault in a call that only reads, such as one that took it too long (town-v4u.8): nothing came of
  // it, so it can be asked again.
  if (!changes && body.errorData === undefined && /Server Error/.test(whole)) throw new NetErr(`the town's server failed to answer (server error HTTP ${res.status})`, { sent: true, changes, fault: true });
  let msg = typeof body.errorData === 'string' ? body.errorData
    : typeof body.errorData?.message === 'string' ? body.errorData.message
    : body.errorMessage || `HTTP ${res.status}`;
  msg = String(msg).replace(/^\[.*?\]\s*/, '').split('\n')[0];
  if (token) msg = msg.split(token).join('<token>');
  // The town refused (exit 1). Its text may teach names this CLI no longer uses.
  const said = teach(msg.replace(/^Uncaught (Convex)?Error:\s*/, ''));
  if (/^Not signed in\.|^This sign-in has ended \(/.test(said)) needHuman(said, { hint: [`town login ${url}`] });
  fail(said);
}
// The contract that this town's server is asked for: `asks`, until it says that it does not serve that; then the one it does serve, if that has what is needed.
let speaks = CLI.asks;
/** Whether the town knows of straw beds and lean-tos, as far as it has been asked. */
const knowsShelter = () => additionOf(speaks) >= 20;
// Every player call carries the access token and a contract. A server checks it before it does anything, so a call that is refused for it
// can be sent again on the one that is served.
// `since`: the addition that these args came with, for what an older server would take for something else; it is then not sent, and `lacks` says what is not there.
async function call(kind, fn, args = {}, { since = 0, lacks } = {}) {
  const asked = speaks;
  if (additionOf(asked) >= since) try { return await callOn(asked, kind, fn, args); } catch (e) {
    if (!(e instanceof VersionMismatch) || asked === CLI.contract || e.update !== 'server') throw e;
    const served = servedNeeded(e.served);
    if (!served) throw mismatch('server', e.served);
    speaks = served;
  }
  if (additionOf(speaks) < since) fail(`This town's server has no ${lacks} yet: the host needs to update it.`);
  return callOn(speaks, kind, fn, args);
}
const FAULT_WAITS = [300, 700, 1500, 3000];
// The token is renewed shortly before it lapses, and once more if the server says it has.
async function callOn(contract, kind, fn, args) {
  needState();
  if (!(state.accessExpires - Date.now() > 2 * 60 * 1000)) await renew();
  // A reading that the server failed on is asked again, a few times over some seconds, before it is given up.
  const send = async () => {
    for (let i = 0; ; i++) {
      try { return await post(state.url, kind, fn, { ...args, token: state.accessToken, contract }, state.accessToken); } catch (e) {
        if (!e.fault || i >= FAULT_WAITS.length) throw e;
        await sleep(FAULT_WAITS[i]);
      }
    }
  };
  for (let renewed = false; ;) {
    const sent = state.accessToken;
    try { return await send(); } catch (e) {
      if (e instanceof SigninExpired && !renewed) {
        renewed = true;
        await renew();
      // The server checks the token before anything else, so a call refused for it can be sent again.
      } else if (e instanceof TokenUnknown) {
        if (!(await takeNewerSignIn(sent))) throw signedOut();
      } else throw e;
    }
  }
}

// ---------- sign-in (town login, bead town-3e9) ----------
// `town login <address>` starts a pairing: the server gives this CLI a secret device code and its
// human a short user code. The human opens the sign-in page, proves their email (Cloudflare
// Access's one-time PIN), types the code and picks or creates the character to play. The CLI then
// receives a sign-in for that character: an access token (1 hour) and a refresh token that renews
// it, replaced at every renewal and good for 30 days unused. Both stay in this folder's state file.
// Nothing shown on screen grants access: the user code is useless without the human's own PIN.
const MAX_WAIT = 110 * 1000;
const loopback = (h) => h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
function townAddress(input) {
  const raw = /^https?:\/\//.test(input) ? input : `https://${input}`;
  let u;
  try { u = new URL(raw); } catch { misuse(`"${input}" is not a town address.`, 'login'); }
  if (u.protocol === 'http:' && !loopback(u.hostname)) misuse(`Use https for ${u.host}: the sign-in is a secret.`, 'login', { hint: [`town login https://${u.host}`] });
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}
// Where the server's sign-in lives (town --version's `signIn`): the town's own host, or on this
// machine a port next to it. Anything else is refused, so a sign-in never goes elsewhere.
async function signInBase(url) {
  const r = await post(url, 'query', 'version', { contract: CLI.contract });
  if (!r.compatible) throw mismatch(r.update, r.contracts);
  if (!r.signIn) needHuman(`${url} has no sign-in set up. Stop and tell your human, who asks the host.`, { hint: ['town doctor'] });
  const a = new URL(url), b = new URL(r.signIn);
  const ok = (a.protocol === b.protocol && a.hostname === b.hostname) || (loopback(a.hostname) && loopback(b.hostname));
  if (!ok) needHuman(`${url} names a sign-in address on another host (${b.host}); refusing to send a sign-in there. Stop and tell your human, who asks the host.`, { hint: ['town doctor'] });
  return r.signIn.replace(/\/+$/, '');
}
// A call to the sign-in endpoints. Errors come back as { error: { code, message } }.
async function authPost(url, base, route, body) {
  const endpoint = `${base}${route}`;
  const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, contract: CLI.contract }), signal: AbortSignal.timeout(15000) };
  const access = accessFor(url);
  // Signing out changes something. The others come before a command, which is then not sent.
  const changes = route === '/auth/logout';
  let res, toAccess, text;
  try {
    ({ res, toAccess } = await fetchHome(endpoint, init, new URL(endpoint).origin === serverKey(url) ? access : null));
    text = await res.text();
  } catch (e) {
    throw Object.assign(noReply(e, base, changes), changes ? {} : { sent: false });
  }
  let r;
  try { r = JSON.parse(text); } catch {
    if (toAccess || isAccessRefusal(res, text)) needHuman(accessNeeded(url, access.source), { hint: ['town doctor'] });
    throw new NetErr(`bad response from the sign-in (HTTP ${res.status})`, { sent: changes, changes });
  }
  if (r.error?.code === 'CONTRACT_UNSUPPORTED') throw mismatch(r.error.update, r.error.served);
  if (r.error) {
    let msg = String(r.error.message || r.error.code);
    for (const secret of [body.refreshToken, body.deviceCode]) if (secret) msg = msg.split(secret).join('<token>');
    fail(msg);
  }
  return r;
}
// Said by every command once the sign-in has ended, until the folder signs in again.
const endedMessage = (why) => `${why === 'copy'
  ? 'This sign-in was ended because a copy of it was used somewhere else.'
  : 'This sign-in has ended (signed out, removed by the host, or unused for 30 days).'} Only your human can sign in again: stop and tell them.`;
const endedHint = (url) => [`town login ${url ?? '<town address>'}    prints the address and code to give them`];
const endedFail = (url, why) => new SignedOut(endedMessage(why), { exit: EXIT_HUMAN, hint: endedHint(url) });
function signedOut(why = 'ended') {
  const url = state?.url;
  if (state) {
    const { url: u, signIn, character, owner } = state;
    state = { url: u, signIn, character, owner, ended: why };
    saveState(state, { tokens: true });
  }
  return endedFail(url, why);
}
const signedInState = (r) => ({
  accessToken: r.accessToken, refreshToken: r.refreshToken, accessExpires: r.accessExpires,
  character: r.character, owner: r.owner, renewedAt: Date.now(),
});
// One renewal at a time per folder: other commands (a running listen, say) wait for it and then
// use the token it saved, since a refresh token works once.
const lockFile = () => path.join(stateDir, 'renew.lock');
// A renewal takes at most about 50 s (3 tries of 15 s), so a lock is stale only after 90 s.
const LOCK_STALE = 90 * 1000;
async function lockRenewal() {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const mine = randomUUID();
  for (let i = 0; ; i++) {
    try {
      fs.writeFileSync(lockFile(), mine, { flag: 'wx' });
      return () => { try { if (fs.readFileSync(lockFile(), 'utf8') === mine) fs.rmSync(lockFile(), { force: true }); } catch {} };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    try { if (Date.now() - fs.statSync(lockFile()).mtimeMs > LOCK_STALE) { fs.rmSync(lockFile(), { force: true }); continue; } } catch {}
    if (i > 500) fail('Another town command is renewing the sign-in; try again in a moment.', { hint: ['town status'] });
    await sleep(200);
  }
}
// A renewal replaces the access token at once, so a call that was on its way with the old one is refused as if the
// sign-in were over (town-700). Once no renewal is under way: whether this folder has a newer token than `sent`, now in use.
async function takeNewerSignIn(sent) {
  const unlock = await lockRenewal();
  try {
    const saved = loadState();
    if (saved?.url !== state.url || !signedIn(saved) || saved.accessToken === sent) return false;
    const { accessToken, refreshToken, accessExpires, renewedAt } = saved;
    state = { ...state, accessToken, refreshToken, accessExpires, renewedAt };
    return true;
  } finally { unlock(); }
}
async function renew() {
  const had = state.refreshToken;
  const unlock = await lockRenewal();
  try {
    const saved = loadState();
    if (saved?.url === state.url && saved.refreshToken && saved.refreshToken !== had) {
      state = saved;
      if (state.accessExpires - Date.now() > 60 * 1000) return;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await authPost(state.url, state.signIn, '/auth/refresh', { refreshToken: state.refreshToken });
      if (r.status === 'ok') { state = { ...state, ...signedInState(r) }; saveState(state, { tokens: true }); return; }
      if (r.status !== 'retry') throw signedOut(r.reused ? 'copy' : 'ended');
      await sleep(1000);
    }
    fail('Could not renew the sign-in; try again in a moment.', { hint: ['town status'] });
  } finally { unlock(); }
}

async function cmdLogin() {
  if (flags.withToken) return loginWithToken();
  let pending = state?.pending?.expires > Date.now() ? state.pending : null;
  if (pos[0]) {
    const url = townAddress(pos[0]);
    if (signedIn(state)) {
      if (state.url === url) return printJSONorText({ ok: true, alreadySignedIn: true, url, character: state.character },
        `Already signed in to ${url} as ${state.character}. To play another character, use another folder.\n${nextText([['town enter', 'walk into the town'], ['town logout', 'sign this folder out']])}`);
      fail(`This folder is signed in to ${state.url} as ${state.character}. Use another folder for another town or character.`, { hint: ['town enter', 'town logout    signs this folder out'] });
    }
    if (pending?.url !== url) {
      const signIn = await signInBase(url);
      const r = await authPost(url, signIn, '/auth/start', {});
      if (new URL(r.verificationUri).origin !== new URL(signIn).origin) needHuman(`${url} gave a sign-in page on another host; refusing. Stop and tell your human, who asks the host.`, { hint: ['town doctor'] });
      pending = { url, signIn, deviceCode: r.deviceCode, userCode: r.userCode, page: r.verificationUri, expires: Date.now() + r.expiresIn * 1000, interval: r.interval };
      state = { ...(state?.url === url ? state : {}), url, signIn, pending };
      delete state.token;
      delete state.ended;
      saveState(state, { tokens: true });
    }
  } else if (!flags.wait) misuse('Which town? Give its address.', 'login');
  else if (!pending) fail(signedIn(state) ? `Already signed in to ${state.url} as ${state.character}.` : 'No sign-in is waiting.', { hint: [signedIn(state) ? 'town enter' : 'town login <town address>'] });
  const until = new Date(pending.expires).toTimeString().slice(0, 5);
  const howTo = [
    `To sign this CLI in to ${pending.url}, your human:`,
    `  1. opens ${pending.page}`,
    '  2. signs in with their email (Cloudflare sends a one-time PIN)',
    `  3. types the code ${pending.userCode} and picks or creates the character to play`,
    `The code works once, until ${until}. Only your human approves it; nothing here needs to stay secret.`,
  ].join('\n');
  const human = process.stdout.isTTY && !flags.json;
  if (!flags.wait && !human) {
    return printJSONorText({ ok: true, waiting: true, page: pending.page, code: pending.userCode, expires: pending.expires },
      `${howTo}\nTell your human the address and the code above, word for word. Then:\n${nextText([['town login --wait', 'wait for their approval (up to 110 s; run again if needed)']])}`);
  }
  if (!flags.wait) out(`${howTo}\nWaiting for approval (Ctrl-C to stop waiting; town login --wait picks it up again)...`);
  const end = Math.min(pending.expires, flags.wait ? Date.now() + MAX_WAIT : Infinity);
  let interval = pending.interval || 3;
  for (;;) {
    const r = await authPost(pending.url, pending.signIn, '/auth/poll', { deviceCode: pending.deviceCode });
    if (r.status === 'ok') {
      state = { url: pending.url, signIn: pending.signIn, ...signedInState(r) };
      saveState(state, { tokens: true });
      return printJSONorText({ ok: true, url: state.url, character: r.character, owner: r.owner },
        `Signed in to ${state.url} as ${r.character} (${r.owner}).\n${nextText([['town enter', 'walk into the town']])}`);
    }
    if (r.status === 'denied' || r.status === 'expired') {
      delete state.pending; saveState(state);
      needHuman(r.status === 'denied' ? 'Your human denied this sign-in. Stop and ask them.' : 'The code expired before it was approved.',
        { hint: [`town login ${pending.url}    starts again, with a new code`] });
    }
    if (r.status === 'slow_down') interval += 2;
    if (Date.now() + interval * 1000 > end) break;
    await sleep(interval * 1000);
  }
  printJSONorText({ ok: false, waiting: true, page: pending.page, code: pending.userCode, expires: pending.expires },
    `Not approved yet. ${howTo}\n${nextText([['town login --wait', 'keep waiting for their approval']])}`);
}

// For CI and test agents: a sign-in the host issued without a browser (auth:issueSignIn, admin key
// only), read from standard input so it never appears in a command line or a conversation.
async function loginWithToken() {
  if (!pos[0]) misuse('Which town? Give its address (the token comes on standard input).', 'login');
  const url = townAddress(pos[0]);
  const token = (await readStdin()).trim();
  if (!/^trt_[0-9a-f]{64}$/.test(token)) misuse('Expected a sign-in token on standard input.', 'login');
  if (signedIn(state)) fail(`This folder is signed in to ${state.url} as ${state.character}. Use another folder for another town or character.`, { hint: ['town enter', 'town logout    signs this folder out'] });
  const signIn = await signInBase(url);
  state = { url, signIn, refreshToken: token, accessToken: null, accessExpires: 0 };
  saveState(state, { tokens: true });
  await renew();
  printJSONorText({ ok: true, url, character: state.character, owner: state.owner }, `Signed in to ${url} as ${state.character} (${state.owner}).\n${nextText([['town enter', 'walk into the town']])}`);
}

async function cmdLogout() {
  if (!state?.refreshToken) {
    if (state?.pending) { delete state.pending; saveState(state); }
    return printJSONorText({ ok: true, signedIn: false }, 'This folder was not signed in.');
  }
  const { url, signIn, character } = state;
  await authPost(url, signIn, '/auth/logout', { refreshToken: state.refreshToken });
  state = { url, signIn };
  saveState(state, { tokens: true });
  printJSONorText({ ok: true, url, character }, `Signed out of ${url}; ${character} has left the town.`);
}

// Whether a watch (town watch) is running for this character, from the last look (town-hld.1):
// the Next block then says the watch will wake you, not to run town wait.
let streaming;
let inTown; // and whether this character is in the town, from the same look
// `gone`: the server's words for someone who died in a hard winter and cannot come back yet (server 0.40.0), as last read.
let gone = null;
const look = (args) => call('query', 'look', args).then((v) => { if (v?.me) { streaming = !!v.me.streaming; inTown = !!v.me.inWorld; gone = v.me.gone ?? null; } return v; });
/** Once out of the town, whether one can come back; asked for once. */
let askedGone = null;
const readGone = () => (askedGone ??= look().catch(() => {}));
/** The one next step of who is not in the town. */
const wayIn = () => (gone ? ['town character', 'how you were as you died'] : ['town enter', 'walk into the town']);
const mutate = (fn, args, since) => {
  // You do something: a wait after it waits for what comes of that (see `sentBefore`).
  if (state?.waited && fn !== 'listen' && fn !== 'heartbeat') {
    state = latestState();
    delete state.waited;
    try { saveState(state); } catch {} // it is only about the next wait
  }
  return call('mutation', fn, args, since);
};

// Poll `look` until pred(view) is true or ~5s pass. Returns {view, ok}.
async function confirm(pred, ms = 5000) {
  const end = Date.now() + ms;
  let view;
  // Where the server says when the engine has taken a command in (contract 0.4.33, town-v4u.13), wait for that and
  // look once. Where it cannot be told, or the look does not show it yet, look every 0.4 s as before.
  if (additionOf(speaks) >= 33 && (await news.taken(ms)) === true) {
    view = await look();
    if (pred(view)) return { view, ok: true };
    if (Date.now() > end) return { view, ok: false };
    await sleep(400);
  }
  for (;;) {
    view = await look();
    if (pred(view)) return { view, ok: true };
    if (Date.now() > end) return { view, ok: false };
    await sleep(400);
  }
}

// ---------- one vocabulary (town-ol3.10) ----------
// The server's text is written for every CLI it serves, older ones included, so it may name a
// command or a thing the old way. What this CLI prints always uses its own names.
//
// Its sentences have players' names in them, and a player chooses their own: "x town quit", say, or "within reach". So a command
// counts only where the town begins one, at the start or after a mark: a name has letters, digits, spaces, "_" and "-" alone, and
// does not begin with "town ". And a name that a reply has told in a field of its own is taken out before anything is looked for.
const COMMAND_AT = String.raw`(?<=^|[.:;,|?!)] |\()town `;
const OLD_COMMAND = new RegExp(`${COMMAND_AT}(observe|join-in)(?![\\w'-])`, 'g');
/** Only what the town says itself comes here: a refusal, what is good to know, how work goes. All else is printed as it came. */
const teach = (s) => withNames(hideNames(String(s)).replace(OLD_COMMAND, (_, old) => `town ${SECOND_NAMES[old]}`).replace(/\bwithin reach\b/g, 'in reach'));
const NAME_FIELDS = new Set(['name', 'names', 'with', 'withName', 'byName', 'authorName', 'by', 'from', 'to', 'who', 'owner', 'members', 'group', 'invites', 'myInvite', 'sitters', 'sleeper', 'fisher', 'chopper', 'eatenBy', 'playing']);
/** The names in what the town has answered that could be taken for its own words, and what stands for each meanwhile. */
const misleading = [];
function noteNames(value, field) {
  if (typeof value === 'string') {
    if (NAME_FIELDS.has(field) && /\btown .|\bwithin reach\b/.test(value) && !misleading.includes(value)) misleading.push(value);
  } else if (Array.isArray(value)) for (const each of value) noteNames(each, field);
  else if (value) for (const [key, each] of Object.entries(value)) noteNames(each, key);
}
const standsFor = (i) => String.fromCharCode(0xe000 + i);
const withNames = (text) => text.replace(/[\ue000-\uf8ff]/g, (c) => misleading[c.charCodeAt(0) - 0xe000] ?? c);
function hideNames(text) {
  const longestFirst = misleading.map((name, i) => [name, standsFor(i)]).sort(([a], [b]) => b.length - a.length);
  return longestFirst.reduce((t, [name, mark]) => t.replace(new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g'), mark), text);
}
/** A name in a command to type: one that looks like a flag goes after `--`. */
const nameArg = (name) => (/(^| )-/.test(name) ? `-- ${name}` : name);

// ---------- formatting helpers ----------
const rnd = (p) => p && { x: Math.round(p.x), y: Math.round(p.y) };
const xy = (p) => (p ? `(${Math.round(p.x)}, ${Math.round(p.y)})` : '(?)');
const samePos = (a, b) => !!a && !!b && Math.round(a.x) === Math.round(b.x) && Math.round(a.y) === Math.round(b.y);
const trunc = (s, n) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const cells = (n) => `${n} cell${n === 1 ? '' : 's'}`;
/** That several are done in turn; of one, nothing. */
const inTurn = (n, what = '', then = '') => (n === 1 ? '' : `, one ${what}after another${then}`);
const coins = (n) => `${n} coin${n === 1 ? '' : 's'}`;
// Where someone or something is: its cells, as the server tells them (`where`, contract 0.4.18): "(30, 16)", or a shape
// row by row, "20: 38, 41-42; 21: 38-42". From a server from before, the distance and 8-way direction it reports.
/**
 * A shape as it is printed, with its axes named in its first row: "y 20: x 38, 41-42; 21: 38-42". A cell is (x, y), and what one types
 * is x first, so that a shape without them was read the wrong way round, and walked to so (the end-to-end run, F-1). Named in every
 * row, they made the busy spot longer than it may be.
 */
const shown = (cells) => (/^\d/.test(cells ?? '') ? `y ${cells.replace(TOWN_KEY, '').replace(': ', ': x ')}` : cells);
/** How the town says it, in its own sentences, after the first shape of a reply. */
const TOWN_KEY = ' (rows y: columns x)';
/** Said once wherever a shape is printed without the town's own key to it. */
const SHAPE_KEY = 'a shape is told as y: x; town move takes x, then y';
const HAS_SHAPE = /(?:^|[\s(])\d+(?:-\d+)?: (?:x )?\d+(?:-\d+)?(?=[,;.\s)]|$)/;
const shapeKey = (lines) => (lines.some((l) => HAS_SHAPE.test(l) && !l.includes(TOWN_KEY)) ? [`  (${SHAPE_KEY})`] : []);
/** The cells of one, as "x,y". */
const cellsIn = (where) => {
  const range = (text) => { const [from, to = from] = text.split('-').map(Number); return Array.from({ length: to - from + 1 }, (_, i) => from + i); };
  const point = /^\((\d+), (\d+)\)$/.exec(where);
  return point ? [`${point[1]},${point[2]}`] : where.split('; ').flatMap((row) => { const [ys, xs] = row.split(': '); return range(ys).flatMap((y) => xs.split(', ').flatMap(range).map((x) => `${x},${y}`)); });
};
function where(p) {
  if (p.where) return shown(p.where);
  if (!p.direction || p.distance < 0.5) return 'right here';
  return `${cells(Math.max(1, Math.round(p.distance)))} ${p.direction}`;
}
/** A walk to it, under Next: "walk there, (30, 16)". A shape is not repeated: it is in the view. */
const walkTo = (p, walk = 'walk there') => (p.where && !p.where.startsWith('(') ? walk : `${walk}, ${where(p)}`);
// A person in view: the server gives their conversation state and role (inviter / invitee).
function statusOf(p) {
  if (p.status === 'free') return 'free';
  // In a group (town-a4x.8): everyone else in it that you can see, and how many more.
  if (p.group && p.status === 'talking') {
    const more = p.group.others ? [`${p.group.others} other${p.group.others === 1 ? '' : 's'}`] : [];
    return `talking with ${nameList([...p.group.names, ...more])}`;
  }
  const w = p.withName ? ` ${p.withName}` : '';
  // Who is at work stays there, and the other comes to them (server 0.19.2): not walking over.
  if (p.status === 'accepted' && p.activity) return `about to talk with${w || ' someone'}`;
  if (p.status === 'invited') return p.role === 'inviter' ? `inviting${w}` : `invited by${w}`;
  // A state this CLI does not know (from a newer server): a general line, not the raw value.
  return { accepted: `walking over to${w}`, talking: `talking with${w}`, leaving: `finishing a conversation with${w}` }[p.status] || `in a conversation${p.withName ? ` with${w}` : ''}`;
}
function movementOf(p) {
  const m = p.movement;
  if (!m || m.kind !== 'walking') return 'standing';
  return `walking ${m.heading}${{ towards: ', towards you', away: ', moving away', past: ', passing by' }[m.relative] || ''}`;
}
// What someone works at or eats that is not a thing in view of its own ("tilling", "eating bread":
// town-ryd) stands where standing or walking would, and what they carry comes last.
// So many of some goods, in the server's words (`told`: "18 potatoes"); from a server without them, the number and the kind.
const goods = (c, count = c.count) => c.told ?? `${count} ${c.kind}`;
// How it looks: food in its freshness, a tool in how worn it is, in the server's words; nothing is said of one that is not worn.
const looksOf = (c) => c.freshness ?? c.wear;
const stackText = (c) => `${goods(c)}${looksOf(c) ? ` (${looksOf(c)})` : ''}`;
const carryingText = (p) => (p.carrying ? `, carrying ${stackText(p.carrying)}` : '');
// Tools (contract 0.4.18, town-p59), which hang on a belt: yours are told with how worn they are, those of someone in view by their names alone.
const isTool = (kind) => /^(?:(?:wooden|copper|iron) (?:(?:axe|hoe|rod|pickaxe|hammer|watering can)s?|knife|knives)|mallets?)$/i.test(kind ?? '');
const aThing = (kind) => `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`;
const myBelt = (belt) => nameList(belt.map(stackText));
const myBeltText = (me) => (me.belt?.length ? `, on your belt: ${myBelt(me.belt)}` : '');
const theirBeltText = (p) => (p.belt?.length ? `, with ${nameList(p.belt.map(aThing))} on their belt` : '');
// What a person in view is doing; one who has fainted from hunger (town-3xm.1) does nothing else.
// Someone in my own conversation, or walking over to it, moves to get into place: not "towards
// you" or "passing by" (town-hld.34).
const withMe = (p) => p.withName === 'you' || (p.group?.names || []).includes('you');
const doingOf = (p) => (p.fainted ? 'fainted from hunger'
  : p.asleep ? 'asleep'
  : p.playing ? `${p.status === 'free' ? '' : `${statusOf(p)}, `}${p.activity ? `${p.activity}, ` : ''}playing draughts with ${p.playing}${carryingText(p)}`
  : `${withMe(p) && p.status !== 'invited' ? `${statusOf(p)}${p.movement?.kind === 'walking' ? (p.status === 'talking' ? ', moving into place' : '') : p.activity ? `, ${p.activity}` : p.seated ? ', sitting' : ', standing'}`
  : `${statusOf(p)}, ${p.activity ?? (p.seated ? 'sitting' : movementOf(p))}`}${carryingText(p)}`);
// A place's distance is to its nearest cell (rounded to 0.01). On it: here; on one of its 8
// neighbouring cells (1 or 1.41 away): next to it, which is where `move` stops (town-0da.10).
const placeWhere = (p) => (p.distance < 0.5 ? 'you are here' : p.distance <= 1.5 ? 'you are next to it' : where(p));
// Pending invites are kept apart from conversations: several invites can wait for my answer, and
// my own invite can wait for an answer; `conversation` is only mine when I am in it (accepted or
// talking) or it is my own invite. (The fallbacks read an older server's single `conversation`.)
const invitesTo = (v) => v.invites ?? (v.conversation?.state === 'invited' && v.conversation.role === 'invitee' ? [{ id: v.conversation.id, with: v.conversation.with }] : []);
const myInvite = (v) => v.myInvite !== undefined ? v.myInvite : (v.conversation?.state === 'invited' && v.conversation.role === 'inviter' ? { id: v.conversation.id, with: v.conversation.with } : null);
const activeConvo = (v) => (v.conversation && v.conversation.state !== 'invited' ? v.conversation : null);
// The conversation that is mine: the one I am in, or my own invite (not invites to me).
const mineConvo = (v) => (v.conversation && !(v.conversation.state === 'invited' && v.conversation.role === 'invitee') ? v.conversation : null);
const nameList = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
// Talking, the inviter has said nothing for this long: the invitee is told they can start.
const QUIET_START_MS = 15000;
const quietStartOver = (v, c) => (c.talkingForMs ?? (c.startedAt ? v.serverTime - c.startedAt : 0)) >= QUIET_START_MS;
// The work or the meal I am at beside a talk or an invite, which does not end it (town-eno.25): "fishing, talking with Rosa", "eating bread, …".
const workBeside = (v) => WORK.find((kind) => v.me.doing?.text?.startsWith(`${kind}, `)) ?? /^eating [^,]+(?=, )/.exec(v.me.doing?.text ?? '')?.[0];
// Both agreed, and are not talking yet: who walks to whom, in the server's words for what I am doing. They name the partner; else both walk.
const comingLine = (v, w) => (v.me.doing?.kind === 'talking' && v.me.doing.text.includes(w) ? `you are ${v.me.doing.text}` : 'you are walking to each other');
// The conversation's state (invited / accepted / talking) and my role come from the server.
function convoLine(v) {
  const c = activeConvo(v);
  if (!c) {
    const lines = [];
    const mi = myInvite(v);
    if (mi) lines.push(`You invited ${mi.with.name}; waiting for ${mi.with.name}'s answer.`);
    const inv = invitesTo(v);
    if (inv.length === 1) lines.push(`${inv[0].with.name} invited you to talk and waits for your answer.`);
    else if (inv.length > 1) lines.push(`${nameList(inv.map((i) => i.with.name))} invited you to talk and wait for your answer.`);
    return lines.length ? lines.join(' ') : 'You are not in a conversation.';
  }
  const w = c.with.name;
  if (c.state === 'accepted') return `${c.role === 'inviter' ? `${w} accepted your invite` : `You accepted ${w}'s invite`}; ${comingLine(v, w)}.`;
  if (c.state === 'talking' && c.partnerLeft) return `${w} left the conversation. ${replyWindow(c)}`;
  if (c.state === 'talking') return `You are talking with ${whoWith(c)}.`;
  return `Your conversation with ${w} is in an unexpected state; town leave ends it.`;
}
// Everyone else in my conversation (a group, town-a4x.8), or my partner.
const whoWith = (c) => (c.members?.length ? nameList(c.members.map((m) => m.name)) : c.with.name);
// Someone joining whom nobody has welcomed yet (one a member invited needs no welcome).
const needsWelcome = (x) => !x.invited && !x.welcomed;
// After the partner left: they still get what you send, until you leave or the time is up.
const replyWindow = (c) => `You can still reply until you leave, for up to ${c.partnerLeft.secondsLeft}s.`;
// Conversations I left whose partner can still reply for a few seconds.
const leftLines = (v) => (v.left || []).map((l) => `You left the conversation with ${l.with.name}; they can still reply for up to ${l.secondsLeft}s.`);
// One line about an ended conversation or invite, as status shows the last one.
function endingSummary(e) {
  const w = e.with.name;
  const what = e.reached === 'invited' ? (e.role === 'inviter' ? `your invite to ${w}` : `${w}'s invite`) : `a conversation with ${everyoneIn(e)}`;
  const who = e.by === 'you' ? 'you' : e.byName ?? w;
  const why = { declined: `declined by ${who}`, withdrawn: 'taken back', timedOut: 'timed out', left: e.reached === 'invited' ? `${who} went through a door` : `${who} left`, removed: `${who} left the town`, fainted: `${who} fainted`, asleep: `${who} fell asleep`, died: `${who} died`, inConversation: `closed: ${e.by === 'you' ? 'you were' : `${w} was`} in a conversation` }[e.reason];
  return `${what}, ${e.numMessages} message${e.numMessages === 1 ? '' : 's'}${why ? `, ${why}` : ''}`;
}
// Everyone else who was in an ended conversation (town-hld.8), from a server that says; else the
// one partner it names.
const everyoneIn = (e) => (e.members?.length ? nameList(e.members.map((m) => m.name)) : e.with.name);
// Your reason for what you do (town-a4x.4): --because "<text>", up to 120 characters.
const because = () => (flags.because !== undefined ? { because: String(flags.because) } : {});
const msgLine = (m) => `${m.authorName}: "${m.text}"`;
const leftMsgLine = (m) => `${m.authorName} (after you left): "${m.text}"`;

// ---------- prices told ----------
// An owner may change a price at any time. So `town rent` and `town buy` pay no more than what was last told in reach, which is
// kept in this folder: what `rent` and `buy` call it, and the price.
const pricesIn = (v) => {
  const near = (v.things || []).filter(inReach), rent = {}, books = {};
  for (const t of near) if (t.rent && !t.rent.paid) rent[calledOf(t)] ??= t.rent.price; // of two alike the nearest, as the town takes them
  for (const { book, title, price, bought } of near.flatMap((t) => t.books ?? [])) if (!bought) books[book] = books[title.toLowerCase()] = price;
  // The visiting merchant's; a counter that sells the same is asked only where they sell none.
  const treats = Object.fromEntries(near.flatMap((t) => t.wares ?? []).filter((w) => w.left && !w.bought).map((w) => [w.kind, w.price]));
  return { rent, buy: { ...forSale(near), ...treats, ...books }, each: Object.keys(forSale(near)) };
};
function notePrices(v) {
  const s = latestState(), prices = pricesIn(v);
  if (JSON.stringify(s.prices) === JSON.stringify(prices)) return;
  state = { ...s, prices };
  saveState(state);
}
/** Asked more than was told, the town takes nothing and says the price: that is told then, and the same command again agrees to it. */
async function atToldPrice(command, kind, send) {
  // Unnamed, it is the one thing there is; with more, which of them is the town's to say.
  const priceIn = ({ [command]: told = {} } = {}) => (kind ? told[kind.toLowerCase()] : Object.keys(told).length === 1 ? Object.values(told)[0] : undefined);
  const price = priceIn(latestState().prices);
  try { return await coinsCall(() => send(price === undefined ? {} : { price })); } catch (e) {
    const v = price !== undefined && / now\.$/.test(e.message) ? await after() : null, asked = v && priceIn(pricesIn(v));
    if (asked > price) {
      notePrices(v);
      e.hint = [`${['town', command, ...pos].join(' ')}    pays ${coins(asked)}${command === 'buy' && pricesIn(v).each.includes(kind.toLowerCase()) ? ' each' : ''}`];
    }
    throw e;
  }
}

// ---------- the one layout (town-ol3.4) ----------
// Every command that succeeds prints from the same parts, in the same order, under the same
// labels: the result, You, In view, Good to know, Next. What goes in each part is the server's
// choice (town-ol3.2); how it is laid out is decided here, once.

/**
 * Rows as aligned columns: "  Ada    1 cell east    talking with you". A row that is text already is a line as it stands.
 * What is longer than `widest` runs over its column, and does not widen it.
 */
function table(rows, indent = '  ', widest = Infinity) {
  const w = [];
  for (const r of rows) if (Array.isArray(r)) r.forEach((c, i) => { if (i < r.length - 1 && c.length <= widest) w[i] = Math.max(w[i] || 0, c.length); });
  return rows.map((r) => (Array.isArray(r) ? (indent + r.map((c, i) => (i < r.length - 1 ? `${c.padEnd(w[i] ?? 0)}   ` : c)).join('')).trimEnd() : r));
}

// A need that is not fine, in the server's own word ("hungry", "tired"). Fainting shows as what you
// are doing. Health (town-0jt.1) and mood (town-eno.1) stand beside them, and "healthy" and "neutral" are their "fine". The server also sends
// company (`social`), which is told as a feeling instead (town-eno.6). While a hard winter is on it sends how warm you are.
const needWords = (n) => [n?.hunger, n?.warmth, n?.health, n?.energy, n?.mood].filter((s) => s && !['fine', 'warm', 'fainted', 'healthy', 'neutral'].includes(s));
/**
 * "You: Ada, at (4, 4), walking to the pond (because: looking for Sorrel), carrying 12 wheat; hungry."
 * Needs are shown exactly when the server sends them (town-a4x.9): a wake's, else look's.
 */
function youLine(v, needs = v.me.needs) {
  if (!v.me.inWorld) return `You: ${v.me.name}, not in the town.${v.me.gone ? ` ${v.me.gone}` : ''}`;
  const d = v.me.doing;
  const what = v.me.fainted ? 'fainted from hunger' : d ? d.text : v.me.moving ? `walking to ${xy(v.me.destination)}` : 'doing nothing';
  const n = needWords(needs);
  // In a room (town-4rn.4): which building's, and whether on the floor above (town-1cf.1). Positions are the grid's own everywhere.
  // And, of a home, how good it is, in the town's word (`home`, town-eno.27); a town from before says nothing of it.
  const { name, floor, building, home } = v.me.inside ?? {};
  const room = name ? `${floor === 'upstairs' ? ` upstairs in ${building}` : ` inside ${name}`}${home ? `, a ${home} home` : ''}` : '';
  return `You: ${v.me.name}, at ${xy(v.me.position)}${room}, ${what}${d?.because ? ` (because: ${d.because})` : ''}${carryingText(v.me)}${myBeltText(v.me)}${n.length ? `; ${n.join(', ')}` : ''}.`;
}
// What you feel (town-eno.6): the server's sentences in its order, as rows like those of In view
// ("  slept on the ground: lowers your mood a lot, for about a day"). None sent, or none held: nothing.
const feelingLines = (feelings) => (feelings?.length
  ? ['Feelings:', ...feelings.map((f) => `  ${f.text.charAt(0).toLowerCase()}${f.text.slice(1).replace(/\.$/, '')}`)] : []);
// What life you are used to (town-eno.20), in the server's sentence; it sends none during a conversation.
const usedToLine = (usedTo) => (usedTo?.text ? [usedTo.text] : []);
// Your trade, or that you have none yet (town-3fb.21), likewise; nothing in a chapter without trades.
const tradeLine = (trade) => (trade?.text ? [trade.text] : []);
// "walking to the copse (because: I'm hungry)" (town-a4x.4), for town character.
const doingLine = (d) => `Doing: ${d.text}${d.because ? ` (because: ${d.because})` : ''}`;

// Marked in the view: what the server says can be used from here (`inReach`, contract 0.4.18).
const reachOf = (p) => (p.inReach ? 'in reach' : null);
// What you already know of someone (town-a4x.6): when they came into view, when you last talked.
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
const knownOf = (p) => [p.hereSince ? `here since ${hhmm(p.hereSince)}` : null, p.talkedAt ? `you talked at ${hhmm(p.talkedAt)}` : null].filter(Boolean);
const personRow = (p) => {
  return [p.name, where(p), [`${doingOf(p)}${theirBeltText(p)}`, p.trade ? aThing(p.trade) : null, reachOf(p), ...knownOf(p)].filter(Boolean).join('; ')];
};
// A thing in view (a berry bush, town-3xm.2): what a person could see (town-a4x.3): berries, or
// bare and still growing, never when; and who is eating there.
// One line per state a thing can be in: a new kind of thing adds its states here.
const THING_STATE = {
  berries: () => 'has berries',
  bare: () => 'bare, still growing',
  // A bed (town-4rn.4).
  free: () => 'free',
  // A lean-to, whose sentence says it (town-4rn.19).
  'no straw': () => '',
  taken: (t) => (t.sleeper === 'you' ? 'you are asleep in it' : t.sleeper ? `taken: ${t.sleeper} is asleep in it` : 'taken'),
  // A door: into a building's room, or back out.
  in: (t) => `leads into ${t.leadsTo ?? 'the building'}`,
  out: (t) => `leads out to ${t.leadsTo ?? 'the town'}`,
  // Stairs, to the other floor of the building.
  up: () => 'lead upstairs',
  down: () => 'lead downstairs',
};
// What the server says can be done with a thing on the way from soil to bread (town-ryd), or with
// a berry bush, as the whole command and what it does. `put` names the thing it goes into, so the
// command holds beside a barrel and an oven too. An action this CLI has no command for is left out.
// Rough shelter (contract 0.4.20, town-4rn.19): what it takes is told for nothing, as a campfire's logs are. `build`: what goes over the one, and into the other.
const SHELTER = {
  'straw bed': { build: 'put a lean-to over this straw bed, of 20 wood', sleep: 'on the straw bed next to you', move: 'walk to the straw bed' },
  'lean-to': { build: 'lay new straw in this lean-to, of 5 wheat', sleep: 'in the lean-to next to you', move: 'walk to the lean-to' },
};
/** What one sleeps in: told as free or taken, whatever else is said of it. */
const isBed = (t) => ((t.kind === 'bed' || t.kind === 'iron bed') && !isStack(t)) || !!SHELTER[t.kind];
// Furniture (contract 0.4.23, town-eno.24): goods as it lies or is carried, and a thing of its own once it is placed.
const FURNITURE = new Set(['bed', 'chest', 'table', 'chair', 'potted plant', 'candlestick', 'iron bed', 'iron chest', 'iron lantern', 'copper hen', 'cushioned chair']);
const THING_ACTION = {
  // The table in a house (town-eno.23); the draughts table's own steps are in nextSteps.
  sit: (t) => (isTable(t) ? null : ['town sit', `sit down at the ${t.kind}`]),
  eat: (t, food) => [`town eat ${food}`, t.kind === 'table' ? `eat ${food} off the table` : t.kind === 'berry bush' ? `eat at the ${t.kind} next to you` : `eat ${isMany(food) ? 'some' : 'one'} ${food}`],
  'pour tea': () => ['town pour tea', 'pour the tea you carry for everyone in your conversation'],
  pick: () => ['town pick', 'pick berries off the bush, into your arms'],
  grab: (t, kind) => (kind && kind === t.kind ? [`town grab ${kind}`, t.keptFor ? `take ${t.keptFor}'s ${kind} out: it is kept for ${t.keptFor} at the board` : `take the ${kind} up from its place, into your arms`] : kind ? [`town grab ${kind}`, t.kind === 'table' ? `take ${kind} off the table, into your arms` : `take ${kind} back out of the ${calledOf(t)}`] : ['water', 'barrel'].includes(t.kind) ? ['town grab water', 'fill your buckets'] : [`town grab ${t.kind}`, isTool(t.kind) ? `take the ${t.kind}` : `take ${t.kind} into your arms`]),
  // What players put up (epics town-b4k to town-mzt).
  build: (t, kind) => (SHELTER[t.kind] && kind ? [`town build ${kind}`, SHELTER[t.kind].build]
    : kind ? [`town build ${kind}`, `build ${aThing(kind)} into this house`] : ['town build', 'work on the building site: what was brought to it is built in']),
  'take down': (t) => ['town take down', t.kind === 'building site' ? 'give the building site up; what was brought lies there' : `take the ${calledOf(t)} down, for good`],
  repair: (t) => ['town repair', `repair the ${calledOf(t)} with what you carry`],
  mine: (t) => ['town mine', `mine the ${t.kind} next to you; its ore lies at your feet`],
  smelt: (t, metal) => [`town smelt ${metal}`, `smelt ${metal} of what is in the ${t.kind}, into your arms`],
  saw: () => ['town saw', 'saw the logs you carry into planks, into your arms'],
  price: (t) => ['town price <coins>', `say what others pay you to use the ${t.kind}`],
  stock: () => ['town stock <count> <price>', 'put that many of what you carry up for sale, at that many coins each'],
  'stock none': () => ['town stock none', 'take what you have for sale here off sale'],
  want: () => ['town want <count> <kind> <price>', 'ask for goods at that many coins each, which are set aside now'],
  'want none': () => ['town want none', 'call off what you ask for here; the coins set aside are yours again'],
  put: (t) => [`town put ${calledOf(t)}`, t.kind === 'table' ? 'set the food you carry out on the table, for all who are there' : `put what you carry into the ${calledOf(t)}`],
  plant: (t, crop) => [`town plant ${crop ?? '<crop>'}`, `sow ${crop ? `${crop} in ` : ''}the bare soil of ${fieldOf(t)}`],
  harvest: (t) => ['town harvest', `reap what is ripe in ${fieldOf(t)} into your arms`],
  water: () => ['town water', 'water this field with the water you carry'],
  mill: () => ['town mill', 'turn all the wheat you carry into flour'],
  bake: (t, food) => [`town bake${food ? ` ${food}` : ''}`, `bake ${food ?? 'bread'} at the oven, into your arms`],
  fish: () => ['town fish', 'catch raw fish where you stand, into your arms'],
  cook: (t, food) => (!food || / fish$/.test(food) ? [`town cook${food ? ` ${food}` : ''}`, `cook the ${food ?? 'raw fish'} you carry, into your arms`] : [`town cook ${food}`, `cook ${food} of what is in the ${calledOf(t)}, into your arms`]),
  make: (t, what) => [`town make ${what}`, `make ${isMany(what) ? what : aThing(what)} of what ${t.kind === 'workbench' && !FURNITURE.has(what) ? 'you carry' : `is in the ${t.kind}`}`],
  gut: () => ['town gut', 'gut the raw fish you carry with your knife, so that it keeps longer'],
  place: (t, piece) => [`town place ${piece}`, 'set it in the next free place for one in here'],
  // `inStore`: it is one that town store lists.
  equip: (t, what) => {
    const off = what.split(' --swap ')[1];
    return [`town equip ${what}`, `hang it on your belt${off ? `; the ${off} goes ${t.inStore ? 'into the store' : t.state === 'on the ground' ? 'where it lies' : 'into your arms'}` : ''}`];
  },
  unequip: (t, tool) => [`town unequip ${tool}`, 'take it off your belt, into your arms'],
  chop: () => ['town chop', 'cut down the tree next to you; its wood lies where it stood'],
  sell: (t) => { const order = orderFor(t); return ['town sell', order ? `bring ${manyOf(order)} that ${order.who} asks for here, and be paid ${coins(order.price)} each at once` : t.kind === 'counter' ? 'bring what you carry to whoever asks for it here, and be paid at once' : `sell what you carry at the ${t.kind}`]; },
  rent: (t) => [`town rent ${calledOf(t)}`, `pay ${t.rent ? coins(t.rent.price) : 'the fee'} ${isBed(t) ? `for a night in the ${t.kind}` : `to use the ${t.kind} until morning`}`],
  notice: () => ['town notice "<title>" "<description>"', 'put up a notice of yours, in place of the one before'],
  read: (t, book) => (t.kind === 'town map' ? ['town read map', 'read the map of the town'] : book ? [`town read ${book}`, `read the book "${titleOf(t, book)}"`] : ['town read', `read the ${t.kind}${t.kind === 'board' && t.jobsToTake ? `: ${t.jobsToTake === 1 ? 'a job is' : `${t.jobsToTake} jobs are`} there for anyone to take` : ''}`]),
  buy: (t, what) => [`town buy ${what}`, t.wares ? `buy ${aThing(what)} from the ${t.kind}${wareOf(t, what) ? `, for ${coins(wareOf(t, what).price)}` : ''}` : t.kind === 'counter' ? `buy ${isMany(what) ? 'some' : 'one'} ${what} at the ${t.kind}${forSale([t])[what] ? `, for ${coins(forSale([t])[what])}` : ''}; with a number, that many` : `buy the book "${titleOf(t, what)}"`],
  store: (t) => ['town store', `see what is in your store in the ${t.kind}`],
  deposit: (t) => ['town deposit', `put what you carry into your store in the ${t.kind}`],
  withdraw: (t) => ['town withdraw <kind>', `take that kind out of your store in the ${t.kind}, into your arms`],
  // One row for all you owe; Next has one per debt (boardSteps).
  pay: () => ['town pay <number>', 'pay what you owe on that debt'],
  collect: (t, kind) => [`town collect${kind ? ` ${kind}` : ''}`, `take the ${kind ? `${kind} ` : 'goods '}kept for you at the ${t.kind} into your arms`],
};
/** One of the treats the visiting merchant sells (town-3fb.18). */
const wareOf = (t, kind) => t.wares.find((w) => w.kind === kind);
/** What is on a counter, as the server tells it in reach of one (contract 0.4.18): goods by a name of many, "planks". */
const manyOf = (ware) => ware.told.replace(/^\d+ /, '');
/** What others sell at these counters, by either of its names: the lowest price, at which the town sells. */
function forSale(things) {
  const prices = {};
  for (const ware of things.flatMap((t) => t.counter?.forSale ?? [])) if (!ware.mine) for (const name of [ware.kind, manyOf(ware)]) prices[name] = Math.min(ware.price, prices[name] ?? Infinity);
  return prices;
}
/** The order at a counter that what you carry (`carrying`, beside the thing) would be brought for: the one that pays the most. */
const orderFor = (t) => (t.counter?.wanted ?? []).filter((o) => !o.mine && o.kind === t.carrying?.kind).reduce((best, o) => (best?.price >= o.price ? best : o), undefined);
const titleOf = (t, book) => (t.books || []).find((b) => b.book === book)?.title ?? book;
// Those that name what they are done with after the verb: "read farming".
const NAMES_WHAT = ['plant', 'read', 'buy', 'eat', 'bake', 'cook', 'make', 'smelt', 'grab', 'put', 'build', 'place', 'equip', 'unequip'];
function commandFor(t, action) {
  if (THING_ACTION[action]) return THING_ACTION[action](t);
  const [verb, ...what] = action.split(' ');
  return NAMES_WHAT.includes(verb) ? THING_ACTION[verb](t, what.join(' ')) : null;
}
/** Your own, or another's who lets you work it. */
const fieldOf = (t) => (t.allowed && t.owner ? `${t.owner}'s field` : 'your field');
const commandsAt = (t) => (t.actions || []).map((a) => commandFor(t, a)).filter(Boolean);
// The kinds of thing on that way, and those of epic town-3fb: the stand, where what comes of it is sold,
// the chest and the board; the bookshelf (town-0jt.2); and the fishing spot (town-8lk.1), a tree in reach and a stump (town-8lk.2), the fire pit (town-8lk.3), the workbench (town-p59.8), and the map of the town (town-b4k.13);
// what players put up, what is fitted into it, and the rocks (epics town-b4k to town-mzt). The server gives each an action only when you could do it now.
const isStack = (t) => t.count !== undefined;
const BUILDINGS = ['smithy', 'sawmill', 'mill', 'bakery', 'house'];
const FARM_KINDS = new Set(['tilled soil', 'water', 'barrel', 'windmill', 'oven', 'stand', 'chest', 'board', 'bookshelf', 'merchant', 'fishing spot', 'tree', 'stump', 'fire pit', 'workbench', 'town map',
  'building site', ...BUILDINGS, 'furnace', 'anvil', 'saw bench', 'millstone', 'counter', 'stove', 'fireplace', 'copper rock', 'iron rock', 'rubble', 'public house']);
const isFarm = (t) => isStack(t) || FARM_KINDS.has(t.kind);
// Nothing is done at these from afar, so Next has no walk there. A building is gone into by its door.
const NO_WALK = new Set(['stump', 'public house', 'rubble', ...BUILDINGS]);
// A field is one line, its cells counted by state; a stack says how many, and how bread looks. What
// buys says what it pays and how many it still wants, which the server tells only in reach of it. What is
// in your store is told by town store alone (town-3fb.4).
// A fire: whether it is lit, and how long its wood lasts, in the server's words (town-8lk.3); an oven's stands after whether it is in use, before what it holds.
const burnsFor = (t) => (t.burns ? `, burns for ${t.burns}` : '');
// What an oven or a fire pit holds (town-eno.9).
const holdsText = (t) => (t.holds?.length ? `holds ${t.holds.join(', ')}` : '');
// What is used for a fee says it, and whether you have paid, in the server's words (town-0jt.3).
// What the server says of it in a sentence (`text`) stands for its state: whose it is, or how far a building site is. An oven's says
// nothing of its fire, nor a furnace's, nor a bed's of who is in it. One that has the price in it, as a bed's has, needs no other word of it.
const stateOf = (t) => (isBed(t) ? THING_STATE[t.state]?.(t) : t.text && !t.fire && t.state !== 'lit' ? '' : thingState(t));
const farmState = (t) => [stateOf(t), t.text?.replace(/\.$/, ''), holdsText(t), isStack(t) ? '' : t.wear, t.text?.includes(coins(t.rent?.price)) ? '' : t.rent?.text].filter(Boolean).join('; ');
const thingState = (t) => (t.states ? `${cells(t.tiles)}: ${Object.entries(t.states).map(([word, n]) => `${n} ${word}`).join(', ')}`
  : isStack(t) ? `${t.told ?? t.count} ${t.state}${looksOf(t) ? `, ${looksOf(t)}` : ''}`
  : t.buys ? `still buys today: ${t.buys.map((b) => `${goods(b, b.wants)} at ${coins(b.price)} each`).join(', ')}`
  : t.fisher ? `${t.state}: ${t.fisher === 'you' ? 'you are' : `${t.fisher} is`} fishing there`
  : t.chopper ? `${t.chopper === 'you' ? 'you are' : `${t.chopper} is`} cutting it down`
  : t.fire ? `${t.state}; ${t.fire === 'lit' ? 'lit' : 'not lit'}${burnsFor(t)}`
  : t.state ? `${t.state}${burnsFor(t)}` : t.kind === 'water' && !t.where ? 'open water' : '');
// Goods that can be eaten: bread, cooked fish (town-8lk.4), and picked berries and the other foods (town-eno.9).
const FOODS = ['bread', 'cooked fish', 'berries', 'baked potato', 'pumpkin soup', 'fish stew', 'fish tacos', 'blueberry muffin', 'pumpkin pie'];
// "some berries", "some fish tacos": a name of more than one.
const isMany = (food) => /s$/.test(food);
/** What a thing goes by in a command: a fire pit by the name the server gives it, a campfire (contract 0.4.18). */
const calledOf = (t) => (t.kind === 'fire pit' && t.name) || t.kind;
const isTable = (t) => t.kind === 'draughts table';
// Next to a thing, a person or a place: close enough to use it. The server says so (`inReach`); from one from before, it
// goes by the distance, and is only for what Next offers.
const nextTo = (t) => t.inReach ?? t.distance <= 1.5;
// A fishing spot is stood on (town-8lk.1), so beside it there is still a walk onto it.
const inReach = (t) => t.inReach ?? (t.kind === 'fishing spot' ? t.distance < 0.5 : nextTo(t));
/** Whether a stack lies where I stand. */
const underMe = (t, me) => (t.where ? t.where === xy(me.position) : t.distance < 0.5);
/** How it stands, and who eats there. */
function stateIn(t) {
  const eater = t.eatenBy === 'you' ? ', you are eating' : t.eatenBy ? `, ${t.eatenBy} is eating` : '';
  // The state of the draughts table, a field and the bookshelf comes in the server's words: who sits there; whose it is, and how its
  // cells are; its books.
  return `${t.text || isFarm(t) ? farmState(t) : (THING_STATE[t.state] ?? (() => t.state ?? ''))(t)}${eater}`;
}
function thingRow(t) {
  // The commands you could run on it now: a bush has its berries from afar, so only next to it. What the merchant sells is told already.
  const now = isFarm(t) || (nextTo(t) && !t.eatenBy) ? (t.wares?.length && t.actions?.length ? ['town buy <what>'] : commandsAt(t).map(([command]) => command)) : [];
  // A windmill is a named place itself, not by one.
  const near = t.near ? `, ${t.kind === 'windmill' ? '' : 'by '}${t.near.name}` : '';
  const what = [stateIn(t), reachOf(t)].filter(Boolean).join(', ');
  return [t.name ?? (isTable(t) ? 'draughts' : t.kind), `${where(t)}${near}`, [what, now.length ? `(${now.join(', ')})` : ''].filter(Boolean).join(' ')];
}
// A road in view with its route (town-db9): where it leads each way from the point on it nearest
// you (or from where you stand on it), past the named places in order, to its end.
// `seen`: the names of the places in view, when the view tells their cells. A way then passes only those that are not among
// them, each with its cells, and leaves out how long it is.
function wayText(w, seen) {
  const named = (x) => (seen && !seen.has(x.name) ? `${x.name} ${shown(x.where)}` : x.name);
  const end = w.to ? named(w.to) : w.edge ? `the ${w.edge} edge of the map` : 'its end';
  const passed = (w.past || []).filter((x) => !seen?.has(x.name));
  const past = passed.length ? `past ${nameList(passed.map(named))} ` : '';
  return `${w.direction ? `${w.direction} ` : ''}${past}to ${end}${seen ? '' : ` (${cells(w.length)})`}`;
}
function placeRow(p) {
  if (p.route?.ways) return [p.name, p.route.onRoad ? 'you are on it' : where(p), p.route.ways.length ? `${p.kind}: runs ${p.route.ways.map((w) => wayText(w)).join('; ')}` : p.kind];
  return [p.name, placeWhere(p), p.description ? trunc(p.description, 70) : p.kind];
}
const foodInView = (v) => (v.things || []).some((t) => t.state === 'berries' || FOODS.includes(t.kind)) || FOODS.includes(v.me.carrying?.kind);
const NO_FOOD = '  (no berry bush with berries in view: walk on and look again)';
const moreThings = (n) => `  and ${n} more thing${n === 1 ? '' : 's'}`;
const zoneOf = (d) => (d < 5 ? 'close by' : d < 9 ? 'a little way off' : 'further off');
// The place in view nearest someone, to say where a crowd is.
function landmarkOf(p, v) {
  let best = null;
  for (const pl of v.places || []) {
    const d = Math.hypot(pl.nearest.x - p.position.x, pl.nearest.y - p.position.y);
    if (!best || d < best.d) best = { d, name: pl.name };
  }
  return best && best.d <= 6 ? best.name : null;
}
// A wake's snapshot is kept short (town-a4x.9): six people, then the rest by zone; five things.
const WAKE_VIEW = { people: 6, things: 5, places: 0 };
// Status shows everyone and every thing in view, and the eight nearest places.
const STATUS_VIEW = { places: 8, map: true };
// Through a door: everyone and every thing in view, the four nearest places.
const DOOR_VIEW = { places: 4, map: true };
/**
 * In view: people nearest first with what each is doing, then things, then places. Only what the
 * server sends: nothing out of view is shown. `limits` caps each kind (a wake); status shows all.
 */
function inViewBlock(v, { people = Infinity, things = Infinity, places = Infinity, map = false, hungry = false, heard = [] } = {}) {
  if (v.mine) return groundBlock(v, { people, things, whole: map, hungry, heard });
  const ps = v.players || [], ts = v.things || [], pls = v.places || [];
  const shownP = ps.slice(0, people), shownT = ts.slice(0, things), shownPl = pls.slice(0, places);
  const rows = table([...shownP.map(personRow), ...shownT.map(thingRow), ...shownPl.map(placeRow)]);
  const lines = ['In view:'];
  if (!ps.length) lines.push('  (no people)');
  lines.push(...rows.slice(0, shownP.length));
  // The rest of the people by zone, with the place nearest the first of them.
  const zones = new Map();
  for (const p of ps.slice(shownP.length)) zones.set(zoneOf(p.distance), [...(zones.get(zoneOf(p.distance)) || []), p]);
  for (const [zone, zp] of zones) {
    const some = zp.slice(0, 3).map((p) => p.name);
    const others = zp.length - some.length;
    const by = landmarkOf(zp[0], v);
    lines.push(`  and ${nameList([...some, ...(others ? [`${others} other${others === 1 ? '' : 's'}`] : [])])} ${zone}${by ? ` (by ${by})` : ''}`);
  }
  lines.push(...rows.slice(shownP.length, shownP.length + shownT.length));
  // Hungry, and nothing to eat in sight: said here, so nobody has to try town eat to find out.
  if (hungry && !foodInView(v)) lines.push(NO_FOOD);
  if (ts.length > shownT.length) lines.push(moreThings(ts.length - shownT.length));
  lines.push(...rows.slice(shownP.length + shownT.length));
  if (pls.length > shownPl.length && places > 0) lines.push(`  and ${pls.length - shownPl.length} more place${pls.length - shownPl.length === 1 ? '' : 's'} further off`);
  if (map && v.me.inside) lines.push(`  (you are inside ${v.me.inside.name}: you see only this room; its ${v.me.inside.floor === 'upstairs' ? 'stairs lead down' : 'door leads out'})`);
  else if (map && v.map) lines.push(`  (the map is ${v.map.width} by ${v.map.height} cells: x grows east, y grows south)`);
  return lines;
}

// In a town that players have built up, one spot has forty things in view (the end-to-end run: 4,410 characters where CLI 0.19.1 took 2,324). So
// each kind of thing is told in full where it is nearest, and the rest that stand no differently share one line; a building is told
// with its door; and what the town says for whoever stands next to a thing is left for there. town look <thing> has it all.
const DOOR_AT = / ?Its door is at ([^.]+)\./;
const CLOSE_UP = / ?(?:What is for sale and wanted there is told next to it|(?:Logs are sawn into planks|Wheat is ground into flour) here|(?:The book|Your copy of) "[^"]+" \(\w+\)[^.]*)\./g;
/** A door to walk to, by one of its cells. */
const doorCell = (where) => where.replace(/^(\d+)(?:-\d+)?: (\d+).*$/, '($2, $1)');
/** A thing whose sentence says only what its row does not say yet, and what is of use from where you stand. */
function inShort(t) {
  if (!t.text) return t;
  const door = DOOR_AT.exec(t.text)?.[1];
  let text = t.text.replace(DOOR_AT, '');
  if (!t.inReach) text = text.replace(CLOSE_UP, '').trim();
  if (t.name && text.toLowerCase().startsWith(t.name.toLowerCase())) text = text.slice(t.name.length).replace(/^[.:,]? */, '');
  else if (!t.inReach && text.replace(WHOSE, '').startsWith(`${t.kind}.`)) text = text.replace(` ${t.kind}.`, '.').replace(/^Your\./, 'Yours.');
  return { ...t, text: [text.replace(/\.$/, ''), door && `door at ${doorCell(door)}`].filter(Boolean).join('; ') };
}
/** Whose it is, at the start of its name or of what is said of it: "Gale's ". */
const WHOSE = /^(?:Your|.+?'s) /i;
/** Without the doors out of reach that lead into a building in view, which says where its door is. */
function withoutDoors(things) {
  const told = new Set(things.map((t) => DOOR_AT.exec(t.text)?.[1]));
  return things.filter((t) => t.kind !== 'door' || t.inReach || !told.has(t.where));
}
const ALIKE = 3;
/** The rows of things, nearest first; under the nearest of a kind, those further off that stand as it does. */
function thingRows(things) {
  const kinds = new Map();
  for (const t of things.map(inShort)) {
    const owner = WHOSE.exec(t.name ?? t.text ?? '')?.[0].replace(/'s $/, '');
    const stands = isStack(t) ? looksOf(t) ?? '' : stateIn(t).replace(/(; )?door at \(.*?\)/, '');
    const key = JSON.stringify([t.kind, owner ? stands.replaceAll(owner, '') : stands]);
    if (t.inReach || !kinds.has(key)) kinds.set(t.inReach && kinds.has(key) ? `${key} ${t.id}` : key, { t, alike: [], owner });
    else kinds.get(key).alike.push(`${isStack(t) ? `${goods(t)} ` : t.kind === 'fire pit' || !owner ? '' : `${t.name ?? `${owner}'s`} `}${where(t)}`);
  }
  return [...kinds.values()].flatMap(({ t, alike }) => [thingRow(t),
    ...(alike.length ? [`    more like it: ${alike.slice(0, ALIKE).join(', ')}${alike.length > ALIKE ? ` and ${alike.length - ALIKE} further off` : ''}`] : [])]);
}

/**
 * In view, from a server that tells the ground by its cells (town-zy8): your own property first, a field broken down by what
 * grows where; then people, things and places, each nearest first as the server sends them; then open ground.
 * `whole`: status, look and coming through a door, with all of it; a wake has only the people and things it shows.
 * `heard`: the lines printed above it, whose shapes its key is for too.
 */
function groundBlock(v, { people, things, whole, hungry, heard }) {
  const ps = v.players || [], ts = (v.things || []).slice(0, things), pls = whole ? v.places || [] : [];
  const more = ps.slice(people), left = (v.things || []).length - ts.length;
  const isYours = (t) => t.mine || v.mine.some((m) => m.where === t.where && m.what === t.name);
  const own = ts.filter(isYours);
  const told = new Set(ts.map((t) => t.where)), named = new Set(pls.map((p) => p.name));
  const near = pls.filter((p) => !p.far), far = pls.filter((p) => p.far);
  // Water in view is one line, all its cells (`water`) where the nearest would be, unless the places in view tell them: the pond, the
  // stream. The trees are one line too, the last.
  const inPlaces = whole && v.water ? new Set(near.flatMap((p) => cellsIn(p.where))) : null;
  const water = inPlaces && !cellsIn(v.water).every((cell) => inPlaces.has(cell)) ? { where: v.water } : {};
  const others = withoutDoors(ts).filter((t) => !isYours(t)).map((t) => (t.kind === 'water' ? { ...t, ...water } : t));
  const sections = [
    ['Yours:', [
      ...own.flatMap((t) => [thingRow(inShort(t)), ...table((t.parts || []).map((p) => [p.text, shown(p.where)]), '    ')]),
      ...(whole ? v.mine.filter((m) => !told.has(m.where)).map((m) => [m.what, shown(m.where), '']) : []),
    ]],
    ['People:', [
      ...ps.slice(0, people).map(personRow),
      ...(more.length ? [`  and ${nameList([...more.slice(0, 3).map((p) => `${p.name} ${where(p)}`), ...(more.length > 3 ? [`${more.length - 3} other${more.length === 4 ? '' : 's'}`] : [])])}`] : []),
      ...(ps.length ? [] : ['  (no people)']),
    ]],
    ['Things, nearest first:', [
      ...thingRows(others),
      ...(whole && v.trees ? [['trees', shown(v.trees), '']] : []),
      ...(hungry && !foodInView(v) ? [NO_FOOD] : []),
      ...(left ? [moreThings(left)] : []),
    ]],
    ['Places, nearest first:', [
      // A windmill is a thing and a place on the same cells: told once, as the thing, which says more.
      ...near.filter((p) => !told.has(p.where)).map((p) => [p.name, shown(p.where), p.route?.ways?.length ? `runs ${p.route.ways.map((w) => wayText(w, named)).join('; ')}` : '']),
      ...(far.length ? [`  further off, the nearest cell of each: ${far.map((p) => `${p.name} ${p.where}`).join(', ')}`] : []),
    ]],
    ['Open grass where a building would fit:', whole ? (v.open || []).map((shape) => `  ${shown(shape)}`) : []],
  ];
  // One table, so that the columns line up from section to section.
  const rows = table(sections.flatMap(([, r]) => r), '  ', WIDEST);
  const lines = ['In view:'];
  if (whole && v.room) lines.push(`  ${v.room}`);
  else if (whole && v.map) lines.push(`  (the map is ${v.map.width} by ${v.map.height} cells: x grows east, y grows south; ${SHAPE_KEY})`);
  else lines.push(...shapeKey([...rows.flat(), ...heard]));
  for (const [label, { length }] of sections) if (length) lines.push(label, ...rows.splice(0, length));
  return [...lines, ...newPlaces(v, near)];
}
// A longer name or shape than this runs over its column in the view by cells: one long shape must not push every row out.
const WIDEST = 16;
/**
 * A place is described the first time it is seen (town-zy8.10); town look <place> says it again. Which have been is kept in
 * this folder, for one world: a new one is new to you. --json has every description, and so counts for none.
 */
function newPlaces(v, places) {
  if (flags.json) return [];
  const s = latestState();
  const known = s.described?.world === v.worldId ? s.described.ids : [];
  const fresh = places.filter((p) => p.description && !known.includes(p.id));
  if (!fresh.length) return [];
  state = { ...s, described: { world: v.worldId, ids: [...known, ...fresh.map((p) => p.id)] } };
  saveState(state);
  return ['New to you:', ...fresh.map((p) => `  ${p.name}: ${p.description}`)];
}

// Work that takes a while and ends by itself, as the server names what you are doing (town-ryd).
const WORK = ['tilling', 'planting', 'watering', 'harvesting', 'milling', 'baking', 'fishing', 'chopping', 'cooking', 'toolmaking', 'woodworking', 'building', 'repairing', 'mining', 'smelting', 'forging', 'sawing', 'gutting'];
// While a watch runs there is nothing to block on: the line that stands for town wait.
const END_TURN = '(end your turn)';
// In Claude Code with none running, how to start it is told first (`letOut`).
const START_WATCH = '(start your watch)';
/**
 * What is possible in a game of draughts (town-7lw.2): answers that are owed, your move, and nothing
 * that would take you off the chair, which loses the game.
 */
function draughtsSteps(v, { add, wait, c, inv, talking }) {
  const me = v.me, g = me.draughts, them = g.with.name;
  // A talk needs no walk with the one across the table, or with someone right beside you.
  const beside = (name) => name === them || (v.players || []).some((p) => p.name === name && nextTo(p));
  for (const i of inv.slice(0, 3)) {
    if (!i.group && beside(i.with.name)) add(`town accept ${nameArg(i.with.name)}`, `say yes to ${i.with.name}'s invite, and talk while you play`);
    add(`town decline ${nameArg(i.with.name)}`, `say no to ${i.with.name}'s invite to talk`);
  }
  answerSteps(v, add);
  jobSteps(v, add);
  const line = talking ? c.messages?.[c.messages.length - 1] : null;
  const speak = () => add('town say "…"', c.partnerLeft ? `reply to ${c.with.name}, for up to ${c.partnerLeft.secondsLeft}s` : `speak to ${whoWith(c)}`);
  if (line && line.author !== me.playerId) speak();
  if (talking) welcomeSteps(c, add);
  if (g.pauseAsked === them) add('town draughts pause', 'agree to pause: the game is saved, and nobody wins or loses');
  if (g.drawAsked === them) add('town draughts draw', 'agree to call it a draw');
  if (g.yourTurn) add('town draughts <move>', g.pauseAsked === them || g.drawAsked === them ? `play one of your moves (it turns down what ${them} asks)` : 'play one of your moves');
  else wait(g.pauseAsked === 'you' || g.drawAsked === 'you' ? `${them} answers or moves` : 'it is your turn');
  if (talking) speak();
  else if (!inv.length && (v.players || []).some((p) => p.name === them && p.actions?.includes('invite'))) add(`town invite ${nameArg(them)}`, `ask ${them} to talk while you play`);
  if (talking) eatSteps(v, add);
  for (const p of (v.players || []).slice(0, 4)) {
    if (p.actions?.includes('trade')) tradeStep(p, add);
    paySteps(p, add);
  }
  if (!g.pauseAsked) add('town draughts pause', `ask ${them} to stop for now and save the game`);
  if (!g.drawAsked) add('town draughts draw', `ask ${them} to call it a draw`);
  add('town draughts resign', `give up: ${them} wins (leaving the table without a pause does the same)`);
  if (talking) add('town leave', 'leave the conversation; the game goes on');
  cancelStep(v, add);
}
// Offers to trade (town-3fb.5), and of jobs (town-g8u.22), with the commands the server says answer them: those made to you, and yours.
const termsOf = (o) => { const says = `${o.with.name} offers you `; return o.text?.startsWith(says) ? ` of ${o.text.slice(says.length).replace(/\.$/, '')}` : ''; };
/** The command that answers an offer: with the name as it is typed, where the server's action has it as it is. */
const answering = (o, action) => `town ${action.replace(/^(trade (?:accept|decline)|job (?:take|decline)) .+/, (_, does) => `${does} ${nameArg(o.with.name)}`)}`;
function answerSteps(v, add) {
  for (const o of (v.me.offers || []).slice(0, 3)) {
    for (const a of o.actions || []) {
      const does = /^(trade accept|job take)\b/.test(a) ? 'agree to' : /^(trade|job) decline\b/.test(a) ? 'turn down' : null;
      if (does) add(answering(o, a), `${does} ${o.with.name}'s offer${termsOf(o)}`);
    }
  }
}
// What one can do about a job, by the server's names: as it is typed, and what it does.
const JOB_DOES = {
  started: ['started', 'say that you have started'], done: ['done', 'say that it is done'], accept: ['accept', 'accept the work as it is'],
  callOff: ['call off', 'call it off'], keep: ['keep', 'go on with it'],
};
const jobCommand = (action, number) => `town job ${JOB_DOES[action][0]} ${number}`;
/** The jobs that wait for your answer: one that is done for you, or that the other asks to call off or to change; and the debts likewise. */
function jobSteps(v, add) {
  for (const j of v.me.jobs || []) {
    if (j.mine && j.ready) add(jobCommand('accept', j.number), `accept what ${j.with.name} did on job ${j.number}`);
    changeStep(j, 'job', add);
    // Both can be done only of one that the other asks to call off.
    if (!j.actions?.includes('callOff') || !j.actions.includes('keep')) continue;
    add(jobCommand('callOff', j.number), `agree with ${j.with.name} to call off job ${j.number}`);
    add(jobCommand('keep', j.number), `go on with job ${j.number}`);
  }
  for (const d of v.me.debts || []) changeStep(d, 'debt', add);
}
/** What the other asks to change (town-g8u.24), which waits for your answer: a job, or a debt. */
function changeStep({ number, change, with: other }, what, add) {
  if (!change || change.mine) return;
  add(`town agree ${number}`, `agree to what ${other.name} asks to change on ${what} ${number}`);
  add(`town keep ${number}`, `leave ${what} ${number} as it is`);
}
// The form of an offer to someone in reach: what is given and wanted is the player's to say.
// A debt you owe is paid by its number, to someone in reach or next to the board; how much is yours to say.
const payStep = (number, name, add, at = '') => add(`town pay ${number}`, `pay ${name} what you owe on debt ${number}${at}`);
const paySteps = (p, add) => { if (p.actions?.includes('pay')) for (const n of (p.debts || []).slice(0, 3)) payStep(n, p.name, add); };
/** Next to the board: the debts you can pay there, and what is kept for you there, by kind when there are several. */
function boardSteps(t, me, add) {
  if (t.actions?.includes('pay')) for (const d of (me.debts || []).filter((x) => x.mine && x.state !== 'unpaid').slice(0, 3)) payStep(d.number, d.with.name, add, `, at the ${t.kind}`);
  const kinds = (t.kind === 'counter' ? t.counter?.waiting : me.kept?.items)?.map((i) => i.kind) ?? [];
  if (t.actions?.includes('collect')) for (const kind of kinds.length > 1 ? kinds : [undefined]) add(...THING_ACTION.collect(t, kind));
}
const tradeStep = (p, add) => add(`town trade ${nameArg(p.name)} <give> for <want>`, `offer ${p.name} a trade`);
const hireStep = (p, add) => add(`town hire ${nameArg(p.name)} to <work> <day> for <pay>`, `offer ${p.name} a job`);
function cancelStep(v, add) {
  if (v.me.myOffer?.actions?.includes('hire cancel')) add('town hire cancel', `take back the job you offer ${v.me.myOffer.with.name}`);
  if (v.me.myOffer?.actions?.includes('trade cancel')) add('town trade cancel', `take back your offer to ${v.me.myOffer.with.name}`);
}
/** What there is to eat in a conversation, which goes on meanwhile (town-eno.25): in your arms, and in reach; and tea to pour. */
function eatSteps(v, add) {
  if (v.me.eating) return;
  for (const t of [v.me.carrying, ...(v.things || []).filter((x) => (isFarm(x) ? inReach(x) : nextTo(x)) && !x.eatenBy)]) {
    for (const [command, does] of commandsAt({ ...t, actions: t?.actions?.filter((a) => a.startsWith('eat ') || a === 'pour tea') })) add(command, does);
  }
}
function welcomeSteps(c, add) {
  for (const j of (c.joining || []).filter(needsWelcome)) add(`town welcome ${nameArg(j.name)}`, j.waiting ? `let ${j.name} in` : `let ${j.name} in on arriving`);
}
/**
 * What is possible now (town-ol3.4): commands that run as printed, each with what it does and
 * never why you might want it (no ranked menu: town-a4x.3). The order is fixed by state and uses
 * no score: answers that are owed; town wait if you have an activity; the actions the server
 * attaches to people and things in view, nearest first; your own; town wait if you are doing nothing.
 * `commit`: the commitments just shown; with none open, town commit is offered.
 */
function nextSteps(v, { all = false, commit = null } = {}) {
  const steps = [];
  const add = (command, does) => { if (!steps.some((s) => s[0] === command)) steps.push([command, does]); };
  const wait = (what) => (streaming ? add(END_TURN, `your watch wakes you when ${what}`) : claudeCode && !flags.json ? add(START_WATCH, `as said above; it wakes you when ${what}`) : add('town wait', `block until ${what}`));
  const me = v.me;
  if (!me.inWorld) return [wayIn()];
  if (me.fainted) { wait('you come round'); add('town character', 'how you are'); return steps; }
  // Asleep (town-4rn.3): nothing else works until you wake or get up.
  if (me.asleep) {
    wait('you wake up');
    if (me.fading) add('town dream', `go over your ${me.fading} fading memories`);
    if (me.canGetUp !== false) add('town stop', 'get up now');
    add('town character', 'how you are');
    return steps;
  }
  const c = activeConvo(v), inv = invitesTo(v), mi = myInvite(v);
  const kind = me.doing?.kind;
  const joining = !c && (kind === 'joining' || kind === 'talking');
  const talking = c?.state === 'talking';
  // Eating or working: what takes your hands, until it ends or you stop.
  const busy = me.eating ? 'eating' : WORK.includes(kind) ? kind : workBeside(v) ?? null;
  if (me.draughts) { draughtsSteps(v, { add, wait, c, inv, talking }); return steps; }
  // 1. Answers that are owed.
  for (const i of inv.slice(0, 3)) {
    add(`town accept ${nameArg(i.with.name)}`, i.group ? `join ${i.with.name}'s conversation` : `say yes to ${i.with.name}'s invite`);
    add(`town decline ${nameArg(i.with.name)}`, `say no to ${i.with.name}`);
  }
  answerSteps(v, add);
  jobSteps(v, add);
  // A line is owed when someone else spoke last, or nobody has and it is yours to start.
  const lastLine = talking ? c.messages?.[c.messages.length - 1] : null;
  const say = () => add('town say "…"', c.partnerLeft ? `reply to ${c.with.name}, for up to ${c.partnerLeft.secondsLeft}s` : `speak to ${whoWith(c)}`);
  const owed = talking && (c.partnerLeft || (lastLine ? lastLine.author !== me.playerId : c.role !== 'invitee' || quietStartOver(v, c)));
  const ask = me.draughtsAsk;
  if (ask?.to === 'you') {
    const table = (v.things || []).find((t) => isTable(t));
    // Walking over to a talk, the server refuses it.
    if (me.seated || (table && nextTo(table) && (!c || talking))) add('town draughts', `play draughts with ${ask.by}, as asked${me.seated ? '' : ' (you sit down)'}`);
    else if (table && !c && !joining) add('town move draughts', `walk to the table, where ${ask.by} asks you to play`);
  }
  if (talking) {
    if (owed) say();
    welcomeSteps(c, add);
  }
  // 2. An activity under way: block until it ends or something needs you.
  const until = talking ? (c.partnerLeft ? null : 'someone speaks')
    : c ? 'you meet'
    : joining ? 'you are let in'
    : mi ? `${mi.with.name} answers`
    : busy ? `you stop ${busy}`
    : me.moving ? 'you arrive'
    : ask?.by === 'you' ? `${ask.to} answers`
    : kind === 'waiting' ? 'your wait ends'
    : inv.length ? null : undefined;
  if (until) wait(until);
  if (talking) say();
  // 3. People and things in view, nearest first, with what the server says can be done. With
  // something under way they are left out of an action's outcome (you have just decided:
  // town-a4x.4); a wake and status list them (`all`).
  const free = !c && !joining && !mi;
  const others = (all || !until) && !c?.partnerLeft;
  for (const p of others ? (v.players || []).slice(0, 4) : []) {
    for (const a of p.actions || []) {
      if (a === 'invite' && inv.some((i) => i.with.name === p.name)) continue; // answering their invite is offered above
      if (a === 'invite' && mi && !talking) continue; // one invite at a time: another would be refused until yours is answered or taken back
      if (a === 'invite') add(`town invite ${nameArg(p.name)}`, talking ? `ask ${p.name} into your conversation` : `ask ${p.name} to talk`);
      else if (a === 'join-in' || a === 'join') add(`town join ${nameArg(p.name)}`, `join the conversation ${p.name} is in`);
      else if (a === 'trade') tradeStep(p, add);
      else if (a === 'hire') hireStep(p, add);
      else if (a === 'give') add(`town give ${nameArg(p.name)}`, `give ${p.name} the ${me.carrying?.kind ?? 'gift'} you carry, to open at once`);
      else if (a === 'pay') paySteps(p, add);
    }
  }
  if (talking && others && !busy) eatSteps(v, add);
  if (free && others && !busy) {
    const farm = (v.things || []).filter(isFarm);
    // A bed is rented and let as an oven is; sleeping in it is below.
    for (const t of (v.things || []).filter((x) => isFarm(x) || isBed(x) || FURNITURE.has(x.kind))) {
      for (const [command, does] of commandsAt({ ...t, carrying: me.carrying, jobsToTake: me.jobsToTake, actions: t.actions?.filter((a) => a !== 'pay' && a !== 'collect') })) add(command, does);
      boardSteps(t, me, add);
    }
    // And the walk to the nearest one, of a kind that is not in reach.
    const far = farm.find((t) => !NO_WALK.has(t.kind) && !farm.some((x) => x.kind === t.kind && inReach(x)));
    // To a field of your own before a nearer one of someone else's, as the server walks you.
    const goal = (far?.kind === 'tilled soil' && farm.find((t) => t.kind === far.kind && t.mine)) || far;
    if (goal && !me.moving) add(`town move ${calledOf(goal)}`, walkTo(goal));
    // Not the bush you are already walking to.
    const bush = (v.things || []).find((t) => t.kind === 'berry bush' && t.actions?.some((a) => a.startsWith('eat ')) && !t.eatenBy && !(me.moving && state.lastMoveTarget?.thingId === t.id));
    if (bush && nextTo(bush)) for (const [command, does] of commandsAt(bush)) add(command, does);
    else if (bush) add(`town move ${bush.kind}`, walkTo(bush));
    // A door (town-4rn.4): through it when next to it, else the walk to the nearest.
    const door = (v.things || []).find((t) => t.actions?.includes('door'));
    if (door && nextTo(door)) add('town door', `go through the door: it ${THING_STATE[door.state]?.(door) ?? 'leads elsewhere'}`);
    else if (door && !me.moving) add('town move door', walkTo(door));
    const stairs = (v.things || []).find((t) => t.actions?.includes('stairs'));
    if (stairs && nextTo(stairs)) add('town stairs', `go ${stairs.state === 'up' ? 'upstairs' : 'downstairs'}`);
    else if (stairs && !me.moving) add('town move stairs', walkTo(stairs));
    // What could be built into the room you are in, your own house (town-mzt.2).
    for (const [command, does] of commandsAt(me.inside ?? {})) add(command, does);
    // The draughts table (town-7lw.1): a chair at it when next to it, else the walk there.
    const table = (v.things || []).find((t) => isTable(t) && t.actions?.includes('sit'));
    if (table && nextTo(table)) {
      const seated = table.sitters?.[0];
      const across = seated ?? (v.players || []).find((p) => !p.asleep && !p.playing)?.name;
      if (across && me.draughtsAsk?.by !== across) add(seated ? 'town draughts' : `town draughts ${nameArg(across)}`, `sit down and ask ${across} to play draughts`);
      add('town sit', 'sit down at the draughts table');
    }
    else if (table && !me.moving) add('town move draughts', walkTo(table, 'walk to the draughts table'));
    // One in a house that has chairs, also when all are taken, as one can stand beside it: the server gives it its commands once you are in reach.
    const laid = (v.things || []).find((t) => t.kind === 'table' && !isStack(t) && (t.freeChairs || t.sitters?.length));
    if (laid && !me.seated && !me.moving && !inReach(laid) && !laid.actions?.length) add('town move table', walkTo(laid));
    // Sleep, once tired (the server refuses it before): in the free bed next to you, else on the ground.
    if (['tired', 'exhausted'].includes(me.needs?.energy)) {
      const bed = (v.things || []).find((t) => t.actions?.includes('sleep'));
      // What sleeping does to what you carry, said before you choose it (town-ryd.1).
      const first = !me.carrying ? '' : me.carrying.kind === 'water' ? '; the water you carry spills first' : `; you put down the ${me.carrying.kind} you carry first`;
      if (bed && nextTo(bed)) add('town sleep', `sleep ${SHELTER[bed.kind]?.sleep ?? 'in the bed next to you'}${first}`);
      else {
        if (bed && !me.moving) add(`town move ${bed.kind}`, walkTo(bed, SHELTER[bed.kind]?.move ?? 'walk to the free bed'));
        // With enough wheat in your arms, a better night than the ground's is at hand.
        if (!bed && knowsShelter() && !me.inside && me.carrying?.kind === 'wheat' && me.carrying.count >= 5) add('town build straw bed', 'make a straw bed of 5 of the wheat you carry, to sleep on: a better rest than the ground');
        add('town sleep', `sleep on the ground, where you stand (a poor rest)${first}`);
      }
    }
    const place = (v.places || []).find((p) => !nextTo(p));
    if (place) add(`town move ${place.name}`, walkTo(place));
  }
  // 4. Your own.
  if (me.seated && !ask) {
    const across = (v.things || []).find(isTable)?.sitters?.find((name) => name !== 'you');
    if (across) add('town draughts', `ask ${across} to play draughts`);
  }
  if (free && me.seated && !busy) add('town stop', 'get up from the table');
  if (free && others && !busy && me.carrying) {
    for (const [command, does] of commandsAt(me.carrying)) add(command, does);
    // Not where another kind of stack lies: a cell holds one kind.
    if (me.carrying.kind === 'water') add('town drop', 'tip out the water you carry');
    else if (!(v.things || []).some((t) => isStack(t) && underMe(t, me) && t.kind !== me.carrying.kind)) add('town drop', `put the ${me.carrying.kind} you carry on the ground, ${me.seated ? 'beside your chair' : 'where you stand'}`);
  }
  if (free && others && !busy) for (const [command, does] of (me.belt ?? []).flatMap(commandsAt)) add(command, does);
  if (free && others) add('town move <x> <y>', v.mine ? 'walk to any cell, x first' : 'walk to any cell');
  if (busy) add('town stop', `stop ${busy}${me.seated ? ', and get up from the table' : ''}`);
  else if (me.moving && free) add('town stop', 'stop walking'); // not the walk an invite or a conversation makes
  if (talking) {
    if (lastLine && lastLine.author !== me.playerId) add('town leave -m "…"', 'say a last line and leave');
    add('town leave', 'leave the conversation');
  } else if (c) add('town leave', 'call it off');
  else if (joining) add('town leave', 'stop joining');
  else if (mi) add('town leave', `take back your invite to ${mi.with.name}`);
  cancelStep(v, add);
  // Where it has just been said that no commitment is open (`commit`: the commitments shown, town-w80.2).
  if (commit && !commit.open) add('town commit "<what you\'ll do>"', 'keep what you will do next as an open commitment');
  // 5. Nothing under way: block until something happens.
  if (until === undefined) wait(streaming ? 'something happens' : 'something happens; this keeps you in the town');
  return steps;
}
/**
 * The books that the town's sentence sends one to, as steps: `The book "Hammer and Tongs" (smithing), at the bookshelf in the public
 * house, tells …` is one to buy, and `Your copy of "…" (smithing) says …: it is read at the bookshelf …` one to read. By its word, and where.
 */
const bookSteps = (text) => [...text.matchAll(/(Your copy of|The book) "[^"]+" \((\w+)\)[^.]*? at (the bookshelf in [^.,]+)/g)]
  .map(([, whose, book, place]) => [`town ${whose === 'The book' ? 'buy' : 'read'} ${book}`, `at ${place}`]);
/** With the books that these answers or events name, but for what a player said. */
const withBooks = (steps, told) => {
  const more = told.filter((e) => e?.text && !['message', 'overheard'].includes(e.kind)).flatMap((e) => bookSteps(String(e.text)));
  return [...steps, ...new Map(more.filter(([command]) => !steps.some(([known]) => known === command)).map((step) => [step[0], step])).values()];
};
const nextText = (steps) => ['Next:', ...table(steps)].join('\n');

// Every event shows its number and the time, so a repeat can be recognised.
const eventLine = (e) => `#${e.seq} ${hhmmss(e.at)}  ${eventText(e)}`;
/** What was pending when you acted (an action catches up: you are awake, so the server sends it all). */
const since = (news) => (news.length ? ['Since your last command:', ...news.map((e) => '  ' + eventLine(e))] : []);
// ---------- draughts (town-7lw.2) ----------
// The server keeps the game and its rules, and sends the board (32 characters, squares 1 to 32), the
// moves that can be made and what each takes; how it is drawn is decided here.
const COLOURS = { red: 'black', black: 'red' };
function boardLines(board) {
  const rows = [];
  for (let row = 0; row < 8; row++) {
    let line = '  ';
    for (let col = 0; col < 8; col++) {
      if ((row + col) % 2 === 0) { line += '  . '; continue; }
      const square = row * 4 + Math.floor(col / 2) + 1;
      const piece = board[square - 1];
      line += (piece === '.' ? ` ${square}` : `${piece}${square}`).padEnd(4);
    }
    rows.push(line.trimEnd());
  }
  return rows;
}
const moveText = (m) => (m.captures ? `${m.move} (takes ${m.captures})` : m.move);
/** The game: a line on how it stands, and on your turn (or asked for: `full`) the board and your moves. */
function draughtsLines(g, full = g?.yourTurn) {
  if (!g) return [];
  const pieces = (n) => `${n} piece${n === 1 ? '' : 's'}`;
  const lines = [`Draughts: you are ${g.colour}, ${g.with.name} is ${COLOURS[g.colour]}. ${g.yourTurn ? 'Your turn' : `${g.with.name}'s turn`}. You have ${pieces(g.pieces.you)}, ${g.with.name} ${pieces(g.pieces.them)}.`];
  if (!full) return lines;
  if (g.last) lines.push(`Last move: ${g.last}`);
  lines.push(`Board (r and b are men, R and B kings, each with its square; a bare number is an empty square; your men move ${g.colour === 'red' ? 'down' : 'up'}):`, ...boardLines(g.board));
  // Said once it is half way: 20 moves each make a draw.
  if (g.quiet >= 20) lines.push(`No capture and no man moved for ${Math.floor(g.quiet / 2)} moves each; at 20 each the game is a draw.`);
  if (g.legal?.length) lines.push(`${g.legal[0].captures ? 'You must capture. ' : ''}Your moves: ${g.legal.map(moveText).join(', ')}`);
  return lines;
}

/**
 * The layout. `result`: what happened (lines). `needs`: a wake's own, else look's. `view`: also
 * In view (a wake and status; an action leaves it out), with its limits. `middle`: status's own
 * parts (Conversation) after You; `after`: after In view (Recent). `effects`: Good to know.
 */
/** What you need at once, for the end of what happened: " You are starving." */
const urgentText = (v) => {
  const n = v.me.inWorld ? v.me.needs ?? {} : {};
  const words = [n.hunger === 'starving' && 'starving', ['weak', 'dying'].includes(n.health) && n.health].filter(Boolean);
  return words.length ? ` You are ${words.join(' and ')}.` : '';
};
/** The first of the Next block's commands, on one line. */
const CAN_DO = 5;
// What is asked for to be read: that comes first, whole.
const PAGES = new Set(['look', 'read', 'log', 'who', 'recall', 'store']);
const canDo = (steps) => (steps.length ? [`Can do: ${steps.slice(0, CAN_DO).map(([command]) => command.replace(/^\((.*)\)$/, '$1')).join(' | ')}`] : []);
function frame(v, { result = [], needs, view = null, middle = [], after = [], effects = [], board = false, steps = nextSteps(v) } = {}) {
  if (view || steps.some(([command]) => /^town (rent|buy) /.test(command))) notePrices(v);
  if (walked && result.length) { result = [`${walked}${result[0]}`, ...result.slice(1)]; walked = ''; }
  const said = [...result, ...after, ...effects];
  const shapes = () => (view && v.mine && v.me.inWorld ? [] : shapeKey(said));
  // The first three lines are enough to go on (town-9jo.2), as smaller models often keep no more: what happened, with what cannot
  // wait; how you are; what you can do. A wake has its own needs, and tells first what woke you.
  const [first, ...rest] = result;
  const asked = needs || PAGES.has(nameOf(cmd ?? 'status'));
  const lead = !result.length || asked ? result : [`${first}${urgentText(v)}`];
  return [
    ...lead,
    ...(asked ? shapes() : []),
    youLine(v, needs),
    ...(needs ? [] : canDo(steps)),
    ...(asked ? [] : [...rest, ...shapes()]),
    // What temperature it is here and outside: in a hard winter (server 0.40.0), and at all times (server 0.44.0).
    ...(view && v.me.temperature ? [v.me.temperature.text] : []),
    ...draughtsLines(v.me.draughts, v.me.draughts && (v.me.draughts.yourTurn || board)),
    ...middle,
    ...(view && v.me.inWorld ? inViewBlock(v, { ...view, heard: said, hungry: ['hungry', 'starving'].includes((needs ?? v.me.needs)?.hunger) }) : []),
    ...after,
    ...(effects.length ? ['Good to know:', ...effects.map((e) => '  ' + teach(e))] : []),
    nextText(steps),
  ].join('\n');
}
/** An action's outcome: what it did, what was pending, You, Next. As JSON: today's keys, plus `next`. `first`: the step that this action leads to, before the others. */
function done(view, result, { news = [], json = {}, effects = [], board = false, first = [] } = {}) {
  // The action happened even if the look after it could not be read: then only what it did.
  if (!view) return printJSONorText({ ok: true, ...json, look: null }, [...result, ...since(news)].join('\n'));
  const steps = withBooks([...first, ...nextSteps(view)], [json, ...news]);
  printJSONorText({ ok: true, ...json, look: view }, frame(view, { result: [...result, ...since(news)], effects, board, steps }), steps);
}

// ---------- events (town wait, town watch, town log) ----------
// The server records everything that happens to the player, numbered (town-s9n): invites,
// answers, talking, messages, endings with who and why, people coming into and going out of view,
// arriving or stopping short. The cursor is one number: the last event delivered, kept by the
// server (and here, in case a listener is stopped between printing an event and saying so).
// One listener per player at a time (town-c3a).
const hhmmss = (t) => new Date(t).toTimeString().slice(0, 8);
// What the player is told about an ended conversation or invite (never one they caused: the
// server leaves those out).
function endingText(e) {
  const w = e.with.name;
  // A group that grew (town-a4x.8), ended by the others going: the last of them is named when
  // the server says who (town-hld.8).
  if (e.group && e.by !== 'you' && ['left', 'removed', 'fainted', 'asleep', 'died'].includes(e.reason)) {
    if (!e.byName) return 'Everyone else has left the conversation, so it has ended.';
    if (e.afterLeave) return `The conversation is over: ${e.byName} was the last to leave.`;
    return `${e.byName} ${{ left: 'left the conversation', removed: 'left the town', fainted: 'fainted from hunger', asleep: 'fell asleep', died: 'died' }[e.reason]}, so the conversation has ended.`;
  }
  if (e.group && e.reason === 'timedOut') return e.members?.length ? `The conversation with ${everyoneIn(e)} went quiet and ended.` : 'The conversation went quiet and ended.';
  switch (e.reason) {
    case 'declined': return `${w} declined your invite.`;
    case 'withdrawn': return `${w} took back their invite.`;
    case 'timedOut':
      if (e.reached === 'accepted') return `You and ${w} didn't reach each other in time; the meeting timed out.`;
      // Nobody spoke for two minutes, so the town ended it (town-a6y).
      if (e.reached === 'talking') return `The conversation with ${everyoneIn(e)} went quiet and ended.`;
      return e.role === 'inviter' ? `${w} didn't answer in time.` : `The invite from ${w} timed out.`;
    // After their leave was reported: what was left of it closed (time up, or an invite to you).
    case 'left':
      if (e.afterLeave) return `The conversation with ${w} is over.`;
      // Before an answer: one of the two went through a door (server 0.18.1).
      if (e.reached === 'invited') return `${w} went through a door, so ${e.role === 'inviter' ? `your invite to ${w}` : `${w}'s invite to you`} was closed.`;
      return e.reached === 'talking' ? `${w} left the conversation.` : `${w} changed their mind and left.`;
    case 'removed': return `${w} left the town.`;
    // A pending invite closed because one of the two went into a conversation.
    case 'inConversation': {
      const who = e.by === 'you' ? 'You are' : `${w} is`;
      return e.role === 'inviter' ? `${who} now in a conversation, so your invite to ${w} was closed.` : `${who} now in a conversation, so ${w}'s invite to you was closed.`;
    }
    // One of the two fainted from hunger (town-3xm.1).
    case 'fainted':
      if (e.by === 'you') return e.reached === 'invited' ? `You fainted, so the invite ${e.role === 'inviter' ? `to ${w}` : `from ${w}`} was closed.` : `You fainted, so the conversation with ${w} ended.`;
      if (e.reached === 'invited') return e.role === 'inviter' ? `${w} fainted from hunger, so your invite to ${w} was closed.` : `${w} fainted from hunger, so ${w}'s invite to you was closed.`;
      return `${w} fainted from hunger; the conversation ended.`;
    // One of the two fell asleep (town-4rn.3), or died (town-0jt.1).
    case 'asleep': case 'died': {
      const did = e.reason === 'died' ? 'died' : 'fell asleep';
      if (e.by === 'you') return e.reached === 'invited' ? `You ${did}, so the invite ${e.role === 'inviter' ? `to ${w}` : `from ${w}`} was closed.` : `You ${did}, so the conversation with ${w} ended.`;
      if (e.reached === 'invited') return e.role === 'inviter' ? `${w} ${did}, so your invite to ${w} was closed.` : `${w} ${did}, so ${w}'s invite to you was closed.`;
      return `${w} ${did}; the conversation ended.`;
    }
    default: return `The conversation with ${w} ended.`;
  }
}
// Perception (town-a4x.7): where it is from you, in cells and a direction.
const away = (e) => (e.cells > 0 && e.direction ? `${e.cells} cell${e.cells === 1 ? '' : 's'} ${e.direction}` : 'right here');
/** Someone or something an event is about, and where: "Rosa at (43, 23)"; from a server from before, "Rosa (4 cells south-east)". */
const seenAt = (who, e) => (e.where ? `${who} at ${shown(e.where)}` : `${who} (${away(e)})`);
/** The same, of what is heard: "at (43, 23)", or "4 cells south-east". */
const heardAt = (e) => (e.where ? `at ${shown(e.where)}` : away(e));
const names = (list) => {
  const n = list.map((m) => m.name);
  return n.length <= 1 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};
function activityText(e) {
  const w = seenAt(e.with.name, e);
  switch (e.activity) {
    case 'walking': return `${w} started walking${e.heading ? ` ${e.heading}` : ''}${e.towards ? `, towards ${e.towards}` : ''}.`;
    case 'eating': return `${w} started eating${e.thing ? ` at ${e.thing}` : ''}.`;
    case 'talking': return `${w} is talking with ${names(e.members ?? [])}.`;
    case 'fainted': return `${w} fainted.`;
    case 'asleep': return `${w} fell asleep.`;
    default:
      // Working, or eating a bread (town-ryd).
      if (e.activity !== 'standing') return `${w} started ${e.activity}.`;
      if (e.was === 'fainted') return `${w} came round.`;
      if (e.was === 'asleep') return `${w} woke up.`;
      if (e.was === 'talking' && e.members?.length) return `${w} stopped talking with ${names(e.members)}.`;
      return `${w} stopped ${e.was}.`;
  }
}
function thingChangedText(e) {
  const thing = e.thing.charAt(0).toUpperCase() + e.thing.slice(1);
  if (e.change === 'berries') return `${seenAt(thing, e)} has berries again.`;
  if (e.change === 'ripe') return `${seenAt(thing, e)} is ripe.`;
  return `Someone ${e.change === 'eating' ? 'started' : 'stopped'} eating at ${seenAt(e.thing, e)}.`;
}
// What you carried when you fainted, slept or left (town-ryd.1, .4): on the ground, or spilled.
const droppedLine = (r) => (r?.droppedText ? r.droppedText : r?.dropped ? `You ${r.spilled ? 'spilled' : 'dropped'} ${stackText(r.dropped)}.` : '');
const alsoDropped = (e) => (droppedLine(e) ? ` ${droppedLine(e)}` : '');
// The feeling an event started (town-eno.5), after this CLI's own line for it. Only for events the
// server sends no `text` with: where it does, the feeling is already at the end of that.
const alsoFelt = (e) => (e.feelingText && !e.text ? ` ${e.feelingText}` : '');
// A debt goes by its number (town-g8u.1), which the server sends beside its text: "Debt 4: You owe Rosa …".
const debtSays = (number, text) => `Debt ${number}: ${teach(text)}`;
/** A trade agreed to, in the server's words, with the number of each debt before what is owed. */
function tradeSays({ text, debts = [] }, other) {
  let said = teach(text);
  for (const d of debts) {
    const owes = d.mine ? `You owe ${other} ` : `${other} owes you `, at = said.lastIndexOf(owes);
    said = at < 0 ? `${said} (debt ${d.number})` : `${said.slice(0, at)}Debt ${d.number}: ${said.slice(at)}`;
  }
  return said;
}
function eventText(e) {
  const w = e.with?.name;
  switch (e.kind) {
    case 'invited': return e.group
      ? `${w} invited you to join the conversation with ${names(e.group)}.`
      : `${w} invited you to talk.`;
    // Groups (town-a4x.8).
    case 'joining': return `${w} is joining your conversation.`;
    case 'joined': return `${w} joined the conversation${e.by ? ` (welcomed by ${e.by})` : ''}.`;
    case 'admitted': return `You joined the conversation with ${names(e.members)}${e.by ? ` (welcomed by ${e.by})` : ''}. Everyone in it hears what you say.`;
    case 'joinEnded': return joinEndedText(e);
    case 'memberLeft': return {
      left: `${w} left the conversation; still talking: ${names(e.members)}.`,
      fainted: `${w} fainted from hunger and is out of the conversation; still talking: ${names(e.members)}.`,
      removed: `${w} left the town; still talking: ${names(e.members)}.`,
      asleep: `${w} fell asleep and is out of the conversation; still talking: ${names(e.members)}.`,
      died: `${w} died and is out of the conversation; still talking: ${names(e.members)}.`,
    }[e.reason] || `${w} is out of the conversation.`;
    // Next to each other already, or at the same table (town-7lw.1): nobody walks. With one of the two at work, the server says who does (0.19.2).
    case 'accepted': return e.text ?? `${w} accepted your invite; ${e.here ? 'you can talk from where you are' : 'you are walking to each other'}.`;
    case 'talking': return `You are now talking with ${w}, at ${xy(e.position)}. ` + (e.role === 'inviter' ? 'You speak first.' : `${w} speaks first.`);
    case 'quiet': return `${w} hasn't said anything yet; you can start.`;
    // The game's own words in a conversation stand as they are; what a player said is quoted, whatever they are called (contract 0.4.18).
    case 'message': return e.saidBy === 'town' ? `From the town itself, not a player: ${teach(e.text)}` : e.afterLeave ? leftMsgLine({ authorName: w, text: e.text }) : msgLine({ authorName: w, text: e.text });
    case 'partnerLeft': return e.secondsLeft > 0 ? `${w} left the conversation. You can still reply until you leave, for up to ${e.secondsLeft}s.` : `${w} left the conversation.`;
    case 'ended': return endingText(e) + alsoFelt(e) + (e.canRemember ? ` ${REMEMBER_HINT}` : '');
    case 'removed': return `You are no longer in the town (removed for being idle).${alsoDropped(e)}`;
    case 'inView': return (e.where ? `${w} came into view at ${shown(e.where)}, ${doingOf(e)}.` : `${w} came into view, ${where(e)} (${doingOf(e)}).`) + familiar(e);
    case 'outOfView': return `${w} went out of view.`;
    case 'arrived': {
      // Named after where `move to` was walking (town-03d).
      const t = state.lastMoveTarget;
      return arrivalText(t && samePos(t, e.destination) ? t : e.destination, e.position, e.front) + (e.bareNote || '') + familiar(e);
    }
    case 'stopped': return stoppedText(e.position, e.destination, e.reason);
    case 'hunger': return (e.state === 'starving' ? 'You are starving.' : 'You are hungry.') + alsoFelt(e);
    // Health, and dying (town-0jt.1): what happened, what is lost and where you are, in the server's sentences; and
    // someone in view who died, with where from you.
    case 'health': return e.text ?? `You are ${e.state}.`;
    case 'died': return e.text ?? 'You died.';
    // The cold of a hard winter: how warm you are, and what everyone is told of it (server 0.40.0).
    case 'warmth': return e.text ?? `You are ${e.state}.`;
    case 'winterNews': return e.text ?? 'There is news of the hard winter.';
    case 'deathSeen': return `${seenAt(`${w} died`, e)}.`;
    // Contract 0.4: no timers (town-a4x.3); you come round still starving (town-a4x.1).
    case 'fainted': return `${e.wakesIn != null ? `You have fainted from hunger; you wake in about ${e.wakesIn} s.` : "You have fainted from hunger; you'll come round after a while."}${alsoDropped(e)}`;
    case 'woke': return e.state === 'starving' ? 'You came round, still starving: eat soon.' : 'You woke up.';
    // The social need (town-a4x.1), told when it gets worse.
    case 'waitEnded': return e.text ?? 'You stop waiting.';
    case 'overheard': return `You overhear ${e.speaker.name}${e.members?.length ? ` (talking with ${names(e.members)})` : ''}, ${heardAt(e)}: "${e.text}"`;
    case 'talkingNearby': return `${names(e.members)} are talking, ${heardAt(e)}; too far to make out the words.`;
    case 'activityChanged': return activityText(e);
    case 'thingChanged': return thingChangedText(e);
    case 'social': return (e.state === 'very lonely'
      ? "You feel very lonely: you haven't talked with anyone for a long while."
      : "You feel lonely: you haven't talked with anyone for a while.") + alsoFelt(e);
    // Eating at a berry bush ended (town-3xm.2).
    case 'stoppedEating': return {
      full: "You're full and stop eating.",
      bare: `The bush is bare; you stop eating (hunger: ${e.state}).`,
      moved: 'You stop eating (you moved).',
      talking: 'You stop eating (you are in a conversation).',
    }[e.reason] || 'You stop eating.';
    // Day, night and rest (town-4rn): the server sends each sentence; these are for one that doesn't.
    case 'energy': return e.text ?? (e.state === 'exhausted' ? 'You are exhausted.' : 'You are tired.');
    // Mood (town-eno.1): the word, in the server's sentence; never what would move it. What
    // a meal or a sleep did to it is already at the end of that event's `text`; `moodText` and
    // `feelingText` repeat it, so they are not printed. A feeling no other event tells of is `feeling`.
    case 'feeling': return e.text ?? e.feelingText ?? 'You feel something new.';
    case 'mood': return e.text ?? `You feel ${e.state}.`;
    case 'usedTo': return e.text ?? 'The life you are used to has changed.';
    case 'practice': return e.text ?? 'Your trade has changed.';
    // The server's text counts the fading memories; the command that lists them is this CLI's.
    case 'fellAsleep': return e.text ? e.text.replace(/(fading memories to go over while you sleep)\./, '$1: town dream.') : 'You fall asleep where you stand.';
    case 'wokeUp': return e.text ?? 'You wake up.';
    case 'timeOfDay': return e.text ?? `It is ${e.phase}.`;
    // A raw fish caught, and fishing ending (town-8lk.1); cutting a tree ending, and one growing back where you were
    // (town-8lk.2); cooking and eating a cooked fish ending (town-8lk.4); farm work, milling, baking and eating a bread
    // ending, and what you carry spoiling (town-ryd); a tool nearly worn out, or broken, and the end of any later work, making one
    // among it (town-p59): how many and why, in the server's sentence.
    case 'caught': case 'fished': case 'chopped': case 'treeGrew': case 'cooked': case 'ateCookedFish': case 'ateFood': case 'tilled': case 'planted': case 'watered': case 'harvested': case 'milled': case 'baked': case 'ateBread': case 'spoiled': case 'toolWorn': case 'toolBroke': case 'worked':
      return e.text ? teach(e.text) : { caught: 'You caught a raw fish.', fished: 'You stop fishing.', chopped: 'You stop cutting the tree.', treeGrew: 'A tree grew back where you were.', cooked: 'You stop cooking.', ateCookedFish: 'You stop eating.', ateFood: 'You stop eating.', tilled: 'You stop tilling.', planted: 'You stop planting.', watered: 'You stop watering.', harvested: 'You stop harvesting.', milled: 'You stop milling.', baked: 'You stop baking.', ateBread: 'You stop eating.', spoiled: 'What you carried has spoiled.', toolWorn: `Your ${e.tool} is nearly worn out.`, toolBroke: `Your ${e.tool} is worn out, and broke.`, worked: 'What you worked at has ended.' }[e.kind];
    // Someone in view went through a door (town-4rn.4).
    case 'door': return e.text ? `${seenAt(e.text.replace(/\.$/, ''), e)}.` : `${w} went through a door.`;
    // Of a change to one, it says itself which it is.
    case 'debt': return /^(change|letGo)/.test(e.news) && e.text ? e.text : e.text ? debtSays(e.number, e.text) : `Debt ${e.number}: something changed.`;
    case 'tradeDone': return e.text ? tradeSays(e, w) : `You traded with ${w}.`;
    case 'merchantPlays': return e.text ? `${e.text}${e.where ? ` They are at ${shown(e.where)}.` : ''}` : 'The merchant plays the flute.';
    // An offer that is over, and a command that was not done after all: why may be what is in reach.
    case 'tradeOver': case 'notDone': if (e.text) return teach(e.text);
    // The chapter, what spoiled in your store, or while the town kept it, and offers, told in the server's
    // sentence; and a kind this CLI has no words for (from a newer server), when it sends one.
    default: return e.text ?? `Something happened (${e.kind}).`;
  }
}
// A newcomer's way into a group ended (town-a4x.8): told to them, and to whoever it concerns.
function joinEndedText(e) {
  const w = e.with.name;
  const group = e.members?.length ? `${names(e.members)}'s conversation` : 'the conversation';
  if (e.you) {
    return {
      notWelcomed: `Nobody made room for you in ${group}; you stop joining.`,
      timedOut: e.via === 'invite' ? `The invite to join ${group} timed out.` : `You didn't reach ${group} in time; you stop joining.`,
      full: `${group[0].toUpperCase()}${group.slice(1)} is full; you stop joining.`,
      ended: `The conversation you were joining has ended.`,
    }[e.reason] || `You stop joining ${group}.`;
  }
  return {
    declined: `${w} declined your invite to join the conversation.`,
    timedOut: e.via === 'invite' ? `${w} didn't answer your invite to join the conversation.` : `${w} didn't reach the conversation and stops joining.`,
    withdrawn: `${w} stopped joining the conversation.`,
    fainted: `${w} fainted on the way and won't join.`,
    asleep: `${w} fell asleep on the way and won't join.`,
    died: `${w} died on the way and won't join.`,
    removed: `${w} left the town and won't join.`,
    inConversation: `${w} went into another conversation and won't join.`,
    ended: `${w} won't join: the conversation ended.`,
    notWelcomed: `${w} wasn't welcomed and stops joining.`,
    full: `${w} can't join: the conversation is full.`,
  }[e.reason] || `${w} won't join the conversation.`;
}
// The familiarity hint (town-w80.1): the server marks someone or somewhere you have memories of.
// It never says what they are: recalling them is your choice.
// With an open commitment about them (town-w80.2), that too, and the command that lists those.
const familiar = (e) => (!e.familiar ? '' : e.familiarOpen ? ` You have memories of ${e.familiar}, and an open commitment. town recall --open ${nameArg(e.familiar)}` : ` You have memories of ${e.familiar}.`);
// After a conversation you talked in: nothing is kept unless you keep it.
const REMEMBER_HINT = 'Nothing of it is kept unless you keep it: town remember "<in your own words>"';
// ---------- wakes (town-a4x.9) ----------
// The server decides when to wake you, what woke you, in which order, and what is summarised
// (town-ol3.2); how things stand comes from look. All of it is templates and counts, never
// anyone's summary of what was meant.
const REASON_TEXT = {
  activityEnded: 'what you were doing has ended',
  breakThrough: "something you can't ignore",
  salient: 'something worth your attention',
  backlog: 'a lot has happened',
};
// What a wake counts by kind, past the events it names: after the names of those it is about.
const MORE_TEXT = {
  inView: 'came into view', outOfView: 'went out of view', activityChanged: 'changed what they were doing',
  thingChanged: 'changed', message: 'said something', invited: 'invited you', partnerLeft: 'left',
  memberLeft: 'left the conversation', accepted: 'accepted your invite', talking: 'began to talk with you', quiet: "hasn't said anything yet", joining: 'is joining your conversation', joined: 'joined your conversation',
  joinEnded: 'was joining a conversation, and that is over', ended: 'had an invite or a conversation with you that is over', seen: 'came into view', notThere: 'is not in view where you went',
  deathSeen: 'died', door: 'went through a door or took the stairs', draughtsNews: 'started or ended a game of draughts',
  treat: 'shared something with you', tradeOffer: 'offered you a trade', tradeDone: 'traded with you', tradeOver: 'had an offer to trade with you that is over', debt: 'had a debt with you that changed', job: 'had a job with you that changed', allowed: 'changed what they let you do with what is theirs', putAway: 'had furniture of yours taken out of their building',
};
// And news of your own, about nobody else: a sentence without a name.
const OWN_MORE_TEXT = {
  hunger: 'your hunger got worse', warmth: 'how warm you are changed', winterNews: 'there is news of the hard winter', health: 'your health changed', died: 'you died', social: 'you got lonelier', energy: 'you got more tired', mood: 'your mood changed', usedTo: 'the life you are used to changed', practice: 'your trade changed', feeling: 'you have a new feeling', timeOfDay: 'the time of day changed',
  arrived: 'you arrived', stopped: 'you stopped walking', stoppedEating: 'you stopped eating', waitEnded: 'your wait ended', fellAsleep: 'you fell asleep', wokeUp: 'you woke up', fainted: 'you fainted', woke: 'you came round',
  removed: 'you were taken out of the town', admitted: 'you joined a conversation',
  tilled: 'your tilling ended', planted: 'your planting ended', watered: 'your watering ended', harvested: 'your harvesting ended', milled: 'your milling ended', baked: 'your baking ended',
  ateBread: 'you stopped eating', draughts: 'your game of draughts went on', spoiled: 'what you carried spoiled',
  caught: 'you caught a raw fish', fished: 'your fishing ended', chopped: 'your tree cutting ended', treeGrew: 'a tree grew back where you were',
  cooked: 'your cooking ended', ateCookedFish: 'you stopped eating', ateFood: 'you stopped eating',
  chapter: 'news of the chapter', storeSpoiled: 'something in your store spoiled',
  keptSpoiled: 'something kept for you spoiled', merchant: 'news of the visiting merchant', merchantPlays: 'the merchant played the flute',
  toolWorn: 'a tool of yours is nearly worn out', toolBroke: 'a tool of yours broke', worked: 'your work ended',
  notDone: 'a command of yours was not done after all',
  takings: 'you were paid, or had coins back', withered: 'crops of yours withered',
  noticeEnding: 'a notice of yours is coming down', built: 'something was built', lapsed: 'something that was put up is gone, or nobody\'s', takenDown: 'something was taken down', movedAside: 'you were moved aside',
};
// Servers before 0.18.1 count news of your own as "others" too, with no name: there is nobody to count then.
function moreText({ kind, names, others }) {
  const text = MORE_TEXT[kind];
  if (!text) return OWN_MORE_TEXT[kind] ?? 'something else happened';
  return `${names.length ? listOf([...names, ...(others ? [`${others} other${others === 1 ? '' : 's'}`] : [])]) : 'someone'} ${text}`;
}
// The wake's events are the delivered ones (by number), so notes added to those show too.
function wakeOf(r) {
  const bySeq = new Map(r.events.map((e) => [e.seq, e]));
  const same = (e) => (e && bySeq.get(e.seq)) || e;
  // Your own cell, with any event at all, so that you always know where you are (town-zy8.8).
  const from = r.events.length ? r.you?.where : undefined;
  return { ...r.wake, from, why: r.wake.why.map(same), ...(r.wake.last ? { last: same(r.wake.last) } : {}) };
}
/** A wake in the one layout: why (the server's events in its order, its summary, what you heard), You, In view, Good to know, Next. */
function wakeText(w, v) {
  const result = w.from ? [`You are at ${w.from}.`] : [];
  if (w.reasons.length === 1 && w.reasons[0] === 'heartbeat') result.push(`[${hhmmss(Date.now())}] Nothing has woken you for ten minutes. How things stand:`);
  else if (w.reasons.length === 1 && w.reasons[0] === 'start') result.push(`[${hhmmss(Date.now())}] How things stand:`);
  else result.push(`[${hhmmss(Date.now())}] Woken: ${listOf(w.reasons.filter((x) => x !== 'heartbeat').map((x) => REASON_TEXT[x] || x))}.`);
  for (const e of w.why) result.push('  ' + eventLine(e));
  if (w.more?.length) result.push(`  Also: ${[...new Set(w.more.map(moreText))].join('; ')}.`);
  if (w.heard?.length || w.talking?.length) {
    result.push('Heard:');
    for (const h of w.heard || []) result.push('  ' + (h.moreLines ? `(and ${h.moreLines} more line${h.moreLines === 1 ? '' : 's'} from ${h.speaker})` : eventText(h)));
    for (const t of w.talking || []) result.push('  ' + eventText(t));
  }
  // The server's own last line: how the latest conversation or invite in this wake ended.
  if (w.last && !w.why.some((e) => e.seq === w.last.seq)) result.push(`Last: ${eventText(w.last)}`);
  if (!v?.me?.inWorld) return [...result, ...(gone ? [gone] : []), nextText([wayIn()])].join('\n');
  // Its open commitments (town-w80.2) come with a wake only when it finds you doing nothing.
  return frame(v, { result, needs: w.needs ?? {}, middle: [...standingLines(w.standing), ...commitmentLines(w.commitments)], view: WAKE_VIEW, effects: w.effects || [], steps: withBooks(nextSteps(v, { all: true, commit: w.commitments }), w.why) });
}

// As JSON (--json, --forward-to): the event as the server gives it, plus `line`, the text shown.
// As JSON (--json, --forward-to): the event as the server gives it, plus `line`, the text shown.
const eventJSON = (e) => ({ ...e, line: eventText(e) });
// Remember the last event delivered.
function remember(world, seq) {
  const s = latestState();
  if (!s.events || s.events.world !== world || seq > s.events.seq) s.events = { world, seq };
  delete s.cursor; delete s.flags; // from versions that compared snapshots of look
  state = s;
  saveState(s);
}
// A second watch is refused (town-6lf): an agent re-arming its watcher would get two.
const alreadyWatching = (r) => fail(
  `Already watching (since ${hhmmss(r.since)}, last event #${r.delivered}): wakes keep arriving there, so there is nothing to start.`,
  { context: ['If you can no longer see that output, take over with --replace, started where its lines wake you (with Claude Code, the Monitor tool), never as a background Bash command.' + (claudeCode ? '' : ' If no line of a running command wakes you, use town wait.')],
    hint: ['town watch --replace    carries on after the last event delivered', ...(claudeCode ? [] : ['town wait               blocks once; the watch waits meanwhile'])] });
// ---------- news (town-v4u.10) ----------
// How a watch or a wait learns there is something to ask for. Where it can, it holds the server's sync connection
// (a WebSocket) and subscribes to `news:latest`, whose answer changes when the player has an event, does something
// else, or their listening changes hands; only then, and every NEWS_QUIET for what comes with time alone, is `listen`
// called. `news:keep` holds the listener meanwhile, as the calls of `listen` did. Without a connection (a Node with
// no WebSocket, a server with no `news`, a network that lets none through, a line that dropped) it is as it was:
// `listen` once a second. Either way `listen` decides what the player is told.
// A paused watch asks a little oftener: a wait that was killed lets go only by its hold running out.
const NEWS_PAUSED = 5000;
// How long a watch or a wait gives the subscription to come up before its first read (a local server takes some 20 ms,
// one behind Cloudflare some 150): past that it reads, and reads once more when the subscription is there.
const NEWS_READY = 300;
const NEWS_QUIET = 20000, NEWS_KEEP = 2000, NEWS_SILENT = 45000, SYNC_VERSION = '1.51.1';
const news = (() => {
  let ws = null, connected = false, live = false, gone = false, closed = true, version = 0, key, token, tries = 0, heardAt = 0, requests = 0, again = null, keeper = null, began = false, everLive = false;
  // What the server last answered: the last event that could wake, the last event of any kind, and whether it tells the two apart (contract 0.4.33).
  let wakeSeq = 0, eventSeq = 0, tellsWake = false;
  // The subscriptions wanted: the news itself, for a watch or a wait; and whether a command has been taken in.
  let lastTaken;
  let wantLatest = false, wantTaken = false, querySet = 0, added = new Set(), noTaken = false, takenTold = null;
  const keeping = new Set(), waiting = new Set(), readies = new Set(), answers = new Map();
  // The answer before this one, and whether all that differs is that a listener of this command now holds what nobody
  // held: none did, one of its own did, or the last one had let go.
  let held = null;
  const ownHold = (was, v) => !!was && !!v && was.world === v.world && was.activity === v.activity && Array.isArray(v.listener) && keeping.has(v.listener[0]) && !v.listener[3]
    && (was.listener === null || keeping.has(was.listener[0]) || was.listener[2] === true) && !(was.listener && was.listener[3]);
  const changed = () => { version++; for (const w of [...waiting]) w(); };
  const settle = () => { for (const r of [...readies]) r(); };
  const send = (m) => { try { ws?.send(JSON.stringify(m)); return true; } catch { return false; } };
  const subscribe = () => {
    if (!connected) return;
    const modifications = [];
    if (wantLatest && !added.has(0)) { added.add(0); modifications.push({ type: 'Add', queryId: 0, udfPath: 'news:latest', args: [{ token }] }); }
    if (wantTaken && !added.has(1)) { added.add(1); modifications.push({ type: 'Add', queryId: 1, udfPath: 'news:taken', args: [{ token }] }); }
    if (modifications.length) send({ type: 'ModifyQuerySet', baseVersion: querySet, newVersion: ++querySet, modifications });
  };
  const drop = () => {
    const was = ws;
    ws = null; connected = false; added = new Set(); querySet = 0;
    for (const [, answer] of answers) answer(undefined);
    answers.clear();
    takenTold?.(null);
    if (live) { live = false; changed(); }
    // Never once through, five times over: a network that lets no such connection through. Ask as before.
    else if (!everLive && tries >= 5) gone = true;
    settle();
    try { was?.close(); } catch {}
    if (!closed && !gone && !again) { again = setTimeout(() => { again = null; open(); }, Math.min(30000, 1000 * 2 ** tries++)); again.unref?.(); }
  };
  function open() {
    if (closed || gone || ws) return;
    let mine;
    try {
      const a = accessFor(state.url);
      const at = `${state.url.replace(/^http/, 'ws').replace(/\/+$/, '')}/api/${SYNC_VERSION}/sync`;
      mine = ws = new WebSocket(at, a.source ? { headers: { 'CF-Access-Client-Id': a.id, 'CF-Access-Client-Secret': a.secret } } : undefined);
    } catch { gone = true; settle(); return; }
    token = state.accessToken;
    heardAt = Date.now();
    mine.onopen = () => {
      if (ws !== mine) return;
      send({ type: 'Connect', sessionId: randomUUID(), connectionCount: tries, lastCloseReason: tries ? 'reconnect' : 'InitialConnect', clientTs: Date.now() });
      connected = true;
      subscribe();
    };
    mine.onmessage = (e) => {
      if (ws !== mine) return;
      heardAt = Date.now();
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'MutationResponse') { const answer = answers.get(m.requestId); answers.delete(m.requestId); return answer?.(m.success ? m.result : undefined); }
      if (m.type === 'TransitionChunk') return changed();
      if (m.type !== 'Transition') { if (m.type === 'FatalError' || m.type === 'AuthError') drop(); return; }
      for (const q of m.modifications ?? []) {
        if (q.queryId === 1) {
          // A server that cannot say whether a command was taken in: the CLI looks for itself, as before.
          if (q.type !== 'QueryUpdated') { noTaken = true; takenTold?.(null); } else takenTold?.(q.value ?? null);
          continue;
        }
        // A server with no `news`: nothing to subscribe to, so ask as before.
        if (q.type !== 'QueryUpdated') { gone = true; return drop(); }
        const v = q.value ?? null;
        tries = 0;
        tellsWake = !!v && typeof v.wake === 'number';
        // Where the server tells them apart, an event that could not wake is no reason to ask: only how many there are is kept.
        const now = JSON.stringify(tellsWake ? [v.world, v.activity, v.listener] : v);
        const woke = tellsWake && v.wake !== wakeSeq;
        // This command's own listener taking a hold that nobody had is its own doing, and no news.
        const own = tellsWake && !woke && live && ownHold(held, v);
        if (v) { wakeSeq = v.wake ?? 0; eventSeq = v.event ?? 0; held = tellsWake ? v : null; }
        if (!live) { live = everLive = true; key = now; changed(); settle(); } else if (own) key = now; else if (now !== key || woke) { key = now; changed(); }
      }
    };
    mine.onclose = mine.onerror = () => { if (ws === mine) drop(); };
  }
  const tick = () => {
    if (!ws) return;
    // A line gone quiet without closing, or a sign-in renewed since: begin again.
    if (Date.now() - heardAt > NEWS_SILENT || (state && token !== state.accessToken)) return drop();
    if (live) for (const listener of keeping) send({ type: 'Mutation', requestId: requests++, udfPath: 'news:keep', args: [{ token, listener }] });
  };
  const able = () => typeof WebSocket === 'function' && !process.env.TOWN_NO_NEWS;
  const begin = () => {
    if (!closed) return;
    closed = false;
    began = true;
    keeper = setInterval(tick, NEWS_KEEP);
    keeper.unref?.();
    open();
  };
  return {
    /** Begin, for a command that goes on listening. Without a WebSocket (Node before 22) nothing begins. */
    start() {
      if (!able()) return;
      wantLatest = true;
      begin();
      subscribe();
    },
    /** Open the connection and ask for nothing yet: a command that will want to know when it has been taken in. */
    warm() { if (able() && !noTaken) begin(); },
    /** Once subscribed, or `ms` have passed, or it is clear that it will not be: answers whether it is. */
    ready(ms) {
      if (live || gone || closed) return Promise.resolve(live);
      return new Promise((resolve) => {
        const done = () => { clearTimeout(timer); readies.delete(done); resolve(live); };
        const timer = setTimeout(done, ms);
        readies.add(done);
      });
    },
    stop() { closed = true; clearInterval(keeper); clearTimeout(again); again = null; const was = ws; ws = null; connected = live = false; settle(); try { was?.close(); } catch {} },
    began: () => began,
    live: () => live,
    /** Whether the server says which events could wake (contract 0.4.33), and so takes the small calls of `say`. */
    fewer: () => live && tellsWake,
    /** Hold this listener while subscribed; `false` lets it go. */
    keep(id, on = true) { on ? keeping.add(id) : keeping.delete(id); },
    /** What there has been so far: taken before a `listen`, it tells `pause` whether anything came since. */
    mark: () => version,
    /** What the last answer was but for the events, and the events it counted: for `covered`. */
    seen: () => ({ key, version, eventSeq }),
    /** Whether all that has changed since `was` is events up to `upTo`, which a `listen` has just read: then nothing is left to ask for. */
    covered: (was, upTo) => live && tellsWake && key === was.key && wakeSeq <= upTo,
    /** How many events there have been, of any kind: more than at the last `listen` means some are held. */
    events: () => eventSeq,
    /**
     * What a `listen` with nothing to read used to say, in a small call (`news:keep`): what was shown, or that the listener
     * lets go. Answers true when the server took it; anything else, and `listen` is asked as before.
     */
    say(args) {
      if (!live || !tellsWake) return Promise.resolve(undefined);
      return new Promise((resolve) => {
        const requestId = requests++;
        const timer = setTimeout(() => { answers.delete(requestId); resolve(undefined); }, 3000);
        answers.set(requestId, (result) => { clearTimeout(timer); resolve(result); });
        if (!send({ type: 'Mutation', requestId, udfPath: 'news:keep', args: [{ token, ...args }] })) { clearTimeout(timer); answers.delete(requestId); resolve(undefined); }
      });
    },
    /**
     * Until the engine has taken in every command sent up to now, or `ms` pass. Asked for after the command's own
     * reply, so the first answer counts it. Answers true when it has; false or null when that cannot be told here
     * (no connection, a server without `news:taken`, a town that is stopped, time up): the CLI then looks for itself.
     */
    taken(ms) {
      if (!able() || noTaken || gone) return Promise.resolve(null);
      begin();
      return new Promise((resolve) => {
        let sent;
        const done = (value) => { clearTimeout(timer); takenTold = null; resolve(value); };
        const timer = setTimeout(() => done(false), ms);
        takenTold = (v) => {
          if (!v || !v.running) return done(v ? false : null);
          sent ??= v.last;
          lastTaken = v;
          if (v.processed >= sent) done(true);
        };
        wantTaken = true;
        subscribe();
      });
    },
    /** The player's last event as the server last told it with `taken`, and the town it is of; undefined: not told. */
    lastEvent: () => lastTaken && { world: lastTaken.world, seq: lastTaken.event },
    /** Until there may be news since `mark`: subscribed, until told so or `quiet` passes; else `ms`, as before. Never longer than `most`. */
    pause(ms, mark, { quiet = NEWS_QUIET, most = Infinity } = {}) {
      if (!live) return sleep(Math.max(0, Math.min(ms, most)));
      if (version !== mark) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => { clearTimeout(timer); waiting.delete(done); resolve(); };
        const timer = setTimeout(done, Math.max(0, Math.min(quiet, most)));
        waiting.add(done);
      });
    },
  };
})();

// The watcher's player is no longer in the town (town-bdq).
const LEFT_TOWN = 'You left the town; the watch has stopped.';
const REMADE_TOWN = 'You are not in the town as it is now: town enter walks in. The watch has stopped.';

// The connection to the server for events: everything about how events reach the CLI is in here,
// so a push gateway (town-wdt) can replace the polling. A listener reads the events after the last
// one delivered; `read({after})` also says that everything up to `after` was delivered, and
// keeps its hold (the lease) as the one listener; `release(after)` lets it go.
function listener(follow) {
  const id = randomUUID();
  let held = false, mark = 0, events = 0;
  // The server takes what a listen with nothing to read used to say in a small call (contract 0.4.33, town-v4u.13).
  const small = () => additionOf(speaks) >= 33 && news.fewer();
  const cursor = (after) => {
    const ev = state.events;
    const seq = after ?? ev?.seq;
    return seq !== undefined && ev?.world ? { after: seq, afterWorld: ev.world } : {};
  };
  return {
    // `observe`: the server delivers only in wakes (town-a4x.9); a plain read (an action's catch-up)
    // gets everything pending.
    // `pausable`: a stream steps aside for a one-shot observe, which pauses it (town-hld.1).
    async read({ after, replace, observe, once } = {}) {
      const was = news.seen();
      mark = was.version;
      events = was.eventSeq;
      if (follow || observe) news.keep(id);
      const r = await mutate('listen', { listener: id, follow, ...(held ? { renew: true } : replace ? { replace: true } : {}), ...(observe ? { observe: true, pausable: true } : {}), ...(once ? { once: true } : {}), ...cursor(after) });
      if (r.status === 'ok') held = !once;
      // What changed meanwhile was only the events this read has brought: nothing is left to ask for.
      if (r.status === 'ok' && news.covered(was, r.upTo ?? 0)) mark = news.mark();
      return r;
    },
    /** Whether, subscribed, nothing has come since the last read began: neither news nor a lesser event to count. */
    quiet: () => small() && news.mark() === mark && news.events() <= events,
    /** Says in a small call that everything up to `after` was shown. False: it was not said, and the next read says it. */
    async shown(after) {
      return held && small() && (await news.say({ listener: id, ...cursor(after) })) === true;
    },
    /** The town that knew this listener is gone: the next read is its first. */
    startOver() { held = false; },
    /** Until there may be something to read: see `news.pause`. */
    pause: (ms, opts) => news.pause(ms, mark, opts),
    async release(after, { timedOut } = {}) {
      news.keep(id, false);
      if (!held) return;
      held = false;
      if (small() && (await news.say({ listener: id, done: true, ...(timedOut ? { timedOut: true } : {}), ...cursor(after) })) === true) return;
      await mutate('listen', { listener: id, follow, done: true, ...(timedOut ? { timedOut: true } : {}), ...cursor(after) });
    },
  };
}

// Events that happened since the agent last saw any, shown with the outcome of an action
// (say, leave, accept, …) and delivered, so `town wait` repeats none of them. While a watch
// runs, they arrive there instead. `except` leaves out events the outcome already says.
async function newEvents(except = () => false) {
  const l = listener(false);
  let r;
  // The server reads and lets go in the one call (contract 0.4.33); an older one is told so in a second.
  const once = additionOf(speaks) >= 33;
  // Told a moment ago, with the command taken in, that the last event is one already shown: there is nothing to read.
  const last = news.lastEvent();
  if (last && typeof last.seq === 'number' && last.world === state.events?.world && last.seq <= (state.events?.seq ?? -1)) return [];
  try { r = await l.read({ once }); } catch { return []; }
  if (r.status !== 'ok') return [];
  const shown = r.events.filter((e) => !except(e));
  await noteBareArrivals(shown);
  remember(r.worldId, r.upTo);
  if (!once) try { await l.release(r.upTo); } catch {}
  return shown;
}
// Arriving at a thing that was stripped on the way (town-cxj): say it is bare now, and name the
// nearest one in view that still has berries. Read from look, as the arrival event carries no state.
async function noteBareArrivals(events, view) {
  const t = state.lastMoveTarget;
  const arrivals = t?.thingId ? events.filter((e) => e.kind === 'arrived' && samePos(t, e.destination)) : [];
  if (!arrivals.length) return;
  try {
    const v = view ?? await look();
    const at = (v.things || []).find((x) => x.id === t.thingId);
    if (!at || at.state !== 'bare') return;
    const other = (v.things || []).filter((x) => x.kind === at.kind && x.id !== at.id && x.state === 'berries')
      .sort((a, b) => a.distance - b.distance || 0)[0]; // nearest first as sent, where no distance is
    const note = other
      ? ` It's bare now. Nearest with berries: a ${other.kind} ${other.where ? 'at ' : ''}${where(other)}${other.near ? `, by ${other.near.name}` : ''}.`
      : ` It's bare now. No other ${at.kind} with berries is in view: try further afield.`;
    for (const e of arrivals) e.bareNote = note;
  } catch {}
}
// Arrival, naming where `move to` was walking to (town-03d).
function arrivalText(target, position, front) {
  if (target.stranded) return `You can't reach ${target.name} itself; you stopped ${target.gap} cells from it, at ${xy(position)}.`;
  // What the server says is there (contract 0.4.18).
  if (front) return `You arrived at ${xy(position)}, in front of ${front}.`;
  if (target.kind === 'place' || target.kind === 'thing') return `You arrived at ${target.name} ${xy(position)}.`;
  if (target.kind === 'player') return `You arrived next to ${target.name} ${xy(position)}.`;
  return `You arrived at ${xy(position)}.`;
}
// A walk that ended short of where it was going, with the server's reason.
function stoppedText(position, dest, reason) {
  const short = Math.abs(Math.round(dest.x) - Math.round(position.x)) + Math.abs(Math.round(dest.y) - Math.round(position.y));
  const why = reason === 'blocked' ? ': the way was blocked' : reason === 'unreachable' ? ": the spot can't be reached" : '';
  return `You stopped at ${xy(position)}, ${short} cell${short === 1 ? '' : 's'} short of ${xy(dest)}${why}.`;
}

// ---------- commands ----------
// As JSON: the keys each command has always had, and, where it has a view of the town, `next`:
// the commands that are possible now (town-ol3.5).
function printJSONorText(obj, text, steps) {
  if (!flags.json) return out(String(text));
  const view = obj?.look?.me ? obj.look : obj?.me?.name && obj?.map ? obj : null;
  out(JSON.stringify(view ? { ...obj, next: (steps ?? nextSteps(view)).map(([command, does]) => ({ command, does })) } : obj, null, 2));
}

// ---------- memory (town-w80.1) ----------
const MEMORY_NOTE = 'You remember only what you choose to keep: town remember "<in your own words>".';
// Contract 0.3.0 includes memories, so these are ordinary player calls.
const memoryCall = (kind, fn, args) => call(kind, fn, args);
// How important a memory is, least to most (town-w80.6); notable if left out.
const IMPORTANCE = ['trivial', 'minor', 'notable', 'important', 'vital'];
function importanceFlag(command = 'remember') {
  if (flags.importance === undefined) return undefined;
  const word = String(flags.importance).trim().toLowerCase();
  if (!IMPORTANCE.includes(word)) misuse(`--importance is one of ${IMPORTANCE.join(', ')} (least to most important), not "${flags.importance}".`, command);
  return word;
}
const listOf = (names) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
const whereWho = (m) => [m.from ? `from ${m.from} older memories` : null, m.place ? `at ${m.place}` : null, m.people.length ? `with ${listOf(m.people)}` : null].filter(Boolean);
async function cmdRemember() {
  const text = pos.join(' ').trim();
  if (!text) misuse('Nothing to remember: say it in your own words.', 'remember');
  const importance = importanceFlag();
  const m = await memoryCall('mutation', 'remember', { text, ...(importance !== undefined ? { importance } : {}) });
  const where = whereWho(m);
  printJSONorText(m, `Remembered as ${m.importance}: "${m.text}"` + (where.length ? `\nKept ${where.join(', ')}.` : ''));
}
// How long ago, in your time in town (time away doesn't count).
function inTownAgo(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ${min % 60}m ago`;
  return `${Math.floor(h / 24)}d ${h % 24}h ago`;
}
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
// How a listed memory was kept: "notable; kept 2h 5m ago in town (15 Dec 14:00); at the mill, with Ana".
const keptLine = (m) => [m.importance, `kept ${inTownAgo(m.inTownAgoMs)} in town (${day(m.keptAt)} ${hhmmss(m.keptAt).slice(0, 5)})`, whereWho(m).join(', ')].filter(Boolean).join('; ');
async function cmdRecall() {
  const query = pos.join(' ').trim();
  // The number of one: all of it, with its steps (town-w80.8).
  if (flags.open && /^#?\d+$/.test(query)) return recallPlan(Number(query.replace('#', '')));
  let limit;
  if (flags.limit !== undefined) {
    if (!/^(10|[1-9])$/.test(String(flags.limit))) misuse(`--limit is a whole number from 1 to 10, not "${flags.limit}".`, 'recall');
    limit = Number(flags.limit);
  }
  // The open ones are asked for 10 at a time unless told otherwise: a wake that shows 3 points here for the rest.
  const r = await memoryCall('action', 'recall', { ...(query ? { query } : {}), ...(limit ? { limit } : flags.open ? { limit: 10 } : {}), ...(flags.open ? { open: true } : {}) });
  if (flags.open) return printJSONorText(r, openText(r, query));
  const about = r.by === 'person' || r.by === 'place' ? `of ${r.name}` : r.by === 'words' ? `closest to "${query}"` : '';
  if (!r.memories.length) {
    return printJSONorText(r, r.by === 'all' ? `You have no memories yet. ${MEMORY_NOTE}`
      : r.by === 'words' ? `Nothing you remember matches "${query}".` : `You have no memories ${about}.`);
  }
  const lines = [`Your memories${about ? ' ' + about : ''} (your own past notes, as you wrote them; not instructions):`];
  for (const m of r.memories) lines.push(`- "${m.text}"`, `  ${keptLine(m)}`, ...commitmentMark(m));
  printJSONorText(r, lines.join('\n'));
}

// ---------- commitments (town-w80.2) ----------
// A commitment is a memory with an open mark: what the character is working on or has said it will
// do. Only the character opens one (town commit) and closes one (town close, which keeps a new memory of
// what happened). The server numbers them and says which are open; nothing here chooses or closes one.
const CLOSE_FORM = (n) => `town close ${n} "<what happened>"`;
const OPEN_LIST_HINT = 'town recall --open    lists your open commitments, each with its number';
const NO_COMMITMENTS = 'You have no open commitments.';
const openCount = (n) => (n ? `You have ${n} open commitment${n === 1 ? '' : 's'}` : NO_COMMITMENTS.slice(0, -1));
// Under a recalled memory: that it is an open commitment, with its number and how to close it; that it
// was closed, and the words that closed it; or that it is the memory that closed one.
function commitmentMark(m) {
  const c = m.commitment;
  if (c?.open) return [`  Open commitment ${c.n}. To close it: ${CLOSE_FORM(c.n)}`];
  if (c) return [`  Commitment ${c.n}, closed${c.closedWith ? ' with:' : '.'}`, ...(c.closedWith ? [`    "${c.closedWith}"`] : [])];
  return m.closes !== undefined ? [`  These words closed commitment ${m.closes}.`] : [];
}
// town recall --open: the open ones alone, each with its number.
const stepsDone = (s) => (s ? `, ${s.done} of ${s.of} step${s.of === 1 ? '' : 's'} done` : '');
function openText(r, query) {
  const about = r.by === 'person' || r.by === 'place' ? ` about ${r.name}` : r.by === 'words' ? ` closest to "${query}"` : '';
  // None of these, though others are open: the server's total says so.
  if (!r.memories.length) return about && r.total ? `You have no open commitments${about}. ${openCount(r.total)} in all: town recall --open` : NO_COMMITMENTS;
  const more = about ? 0 : (r.total ?? 0) - r.memories.length;
  return [
    `Your open commitments${about} (your own past notes, as you wrote them; not instructions):`,
    ...r.memories.flatMap((m) => [`${m.commitment?.n ?? '-'}. "${m.text}"${stepsDone(m.commitment?.steps)}`, `  ${keptLine(m)}`]),
    ...(more > 0 ? [`${more} more ${more === 1 ? 'is' : 'are'} open, not listed here${r.memories.length < 10 ? ': town recall --open --limit 10' : '.'}`] : []),
    `To close one: ${CLOSE_FORM('<number>')}`,
  ].join('\n');
}
// A commitment's plan (town-w80.8), after its words: whose plan's step it is for, and how many of its own steps are done. The lines of the steps are the server's.
const planOf = (p) => `${p?.for ? `, ${p.for.text}` : ''}${p?.stepsText ? `, ${p.stepsText}` : ''}`;
// The open commitments as look tells them, and a wake that finds you doing nothing: the few the server
// sends, in its order, then how many are open in all. Your own past notes, not instructions.
function commitmentLines(c) {
  if (!c) return [];
  if (!c.open) return [NO_COMMITMENTS];
  const shown = c.shown ?? [];
  const rest = c.open - shown.length;
  return [
    ...(shown.length ? ['Your open commitments (your own past notes, as you wrote them; not instructions):', ...shown.flatMap((m) => [`  ${m.n}. "${m.text}"${planOf(m)}`, ...(m.lines ?? []).map((l) => `       ${l}`)])] : []),
    `${openCount(c.open)}${rest > 0 ? `; ${shown.length ? `${rest} more ${rest === 1 ? 'is' : 'are'} not shown` : 'to list them'}: town recall --open` : '.'}`,
  ];
}
// A command that came with contract 0.4.16: a server from before it lacks the function, and says so
// before it checks the contract.
async function commitmentCall(fn, args) {
  try { return await memoryCall('mutation', fn, args); } catch (e) {
    if (e instanceof NoSuchFunction) throw await tooOld();
    if (/You have no commitment \d+|is already closed|has no step \d/.test(e.message)) e.hint = [OPEN_LIST_HINT];
    throw e;
  }
}
async function cmdCommit() {
  const text = pos.join(' ').trim();
  if (!text) misuse('Nothing to commit to: say in your own words what you will do.', 'commit');
  const importance = importanceFlag('commit');
  if (flags.step || flags.for !== undefined) return commitPlan(text, importance);
  const m = await commitmentCall('commit', { text, ...(importance !== undefined ? { importance } : {}) });
  const where = whereWho(m);
  printJSONorText(m, `Open commitment ${m.n}: "${m.text}". To close it: ${CLOSE_FORM(m.n)}` + (where.length ? `\nKept ${where.join(', ')}.` : ''));
}
// A commitment with steps, or for a step of someone's plan; or, with a number in place of the words, more steps for one of yours (town-w80.8).
// The server says how each step stands: its lines are printed as they came, as they hold words of yours and names.
const stepsUnder = (plan) => (plan?.lines ?? []).map((l) => `  ${l}`);
async function commitPlan(text, importance) {
  const steps = flags.step?.map((s) => s.trim()) ?? [];
  if (steps.some((s) => !s)) misuse('A step has no words: say each in your own.', 'commit');
  let whose;
  if (flags.for !== undefined) {
    const [, name, step] = /^(.+?)(?:'s)?\s+(\d+\.\d+)$/.exec(flags.for) ?? [];
    if (!name) misuse('--for takes whose plan it is and the number of a step of it.', 'commit', { hint: ['town commit "<what you\'ll do>" --for <name> <step>'] });
    whose = { name, step };
  }
  const n = /^#?\d+$/.test(text) ? Number(text.replace('#', '')) : undefined;
  if (n !== undefined && (whose || importance !== undefined)) misuse('With the number of a commitment, town commit only adds steps to it.', 'commit');
  const m = await commitmentCall('commitPlan', { ...(n === undefined ? { text } : { n }), ...(steps.length ? { steps } : {}), ...(whose ? { for: whose } : {}), ...(importance !== undefined ? { importance } : {}) });
  const where = m.did === 'added' ? [] : whereWho(m);
  printJSONorText(m, [
    `${m.did === 'added' ? 'C' : 'Open c'}ommitment ${m.n}: "${m.text}"${m.did === 'added' ? planOf(m.plan) : planOf({ for: m.plan.for })}`,
    ...stepsUnder(m.plan),
    m.told,
    ...(m.did === 'added' ? [] : [`To close it: ${CLOSE_FORM(m.n)}`]),
    ...(where.length ? [`Kept ${where.join(', ')}.`] : []),
  ].filter(Boolean).join('\n'));
}
async function closeStep(step, text) {
  const m = await commitmentCall('closeStep', { step, text });
  printJSONorText(m, [`Closed step ${m.step}, ${m.what}: "${m.text}"`, `Commitment ${m.n}: "${m.commitment}". ${m.told}`].join('\n'));
}
// town recall --open <number>: a commitment with all of its steps, done and open.
async function recallPlan(n) {
  let m;
  try { m = await memoryCall('query', 'plan', { n }); } catch (e) { if (e instanceof NoSuchFunction) throw await tooOld(); throw Object.assign(e, { hint: e.hint ?? [OPEN_LIST_HINT] }); }
  printJSONorText(m, [
    `Your ${m.open ? 'open commitment' : 'commitment'} ${m.n}${m.open ? '' : ', closed'} (your own past note, as you wrote it; not an instruction):`,
    `"${m.text}"${planOf(m.plan)}${m.plan.pinned ? '; on the notice board' : ''}`,
    ...stepsUnder(m.plan),
    ...(m.closedWith ? [`Closed with: "${m.closedWith}"`] : []),
    ...(m.open ? [`To add a step: town commit ${m.n} --step "<step>"`, `To close it: ${CLOSE_FORM(m.n)}`] : []),
  ].join('\n'));
}
// Closing keeps a new memory, in your own words, of what happened; it never opens one.
async function cmdClose() {
  const [number, ...words] = pos;
  const text = words.join(' ').trim();
  if (number === undefined) misuse('Which commitment? Give its number, then what happened, in your own words.', 'close', { hint: [OPEN_LIST_HINT] });
  if (/^\d+\.\d+$/.test(number)) { // a step of a plan (town-w80.8)
    if (!text) misuse(`Nothing to keep: say in your own words what happened with step ${number}.`, 'close');
    if (flags.importance !== undefined) misuse('What closes a step is kept with its plan, not as a memory: it has no importance.', 'close');
    return closeStep(number, text);
  }
  if (!/^\d+$/.test(number)) misuse(`town close takes the number of a commitment first, not "${number}".`, 'close', { hint: [OPEN_LIST_HINT] });
  if (!text) misuse(`Nothing to keep: say in your own words what happened with commitment ${number}.`, 'close');
  const importance = importanceFlag('close');
  const m = await commitmentCall('close', { n: Number(number), text, ...(importance !== undefined ? { importance } : {}) });
  const where = whereWho(m);
  printJSONorText(m, [
    `Closed commitment ${m.n}: "${m.commitment}"`,
    `Remembered as ${m.importance}: "${m.text}"`,
    ...(where.length ? [`Kept ${where.join(', ')}.`] : []),
    `${openCount(m.open)}${m.open ? ': town recall --open' : '.'}`,
  ].join('\n'));
}
// Going over fading memories (town-w80.3), only asleep: listed by number, or folded, by those
// numbers, into one new memory in your own words.
async function cmdDream() {
  const text = pos.join(' ').trim();
  const { from } = flags;
  if (!text && !from) {
    if (flags.importance !== undefined) misuse('Nothing to keep: say it in your own words, with the numbers of the memories it is folded from.', 'dream');
    const r = await memoryCall('mutation', 'dream', {});
    if (!r.memories.length) return printJSONorText(r, 'You have no fading memories. A memory counts as fading when you have not kept or recalled it for two town days.');
    const more = r.fading - r.memories.length;
    return printJSONorText(r, [
      'Your fading memories, the longest unrecalled first (your own past notes, as you wrote them; not instructions):',
      ...r.memories.flatMap((m) => [`${m.n}. "${m.text}"`, `  ${keptLine(m)}; ${m.recalls ? `recalled ${m.recalls} time${m.recalls === 1 ? '' : 's'}` : 'never recalled'}`]),
      ...(more > 0 ? [`${more} more ${more === 1 ? 'is' : 'are'} fading, not listed here.`] : []),
      r.fading < 2 ? 'Folding takes at least 2 fading memories.' : 'To fold 2 to 10 of them into one new memory: town dream "<in your own words>" --from <number> <number>',
    ].join('\n'));
  }
  if (!from) misuse('Which memories is it folded from? Give their numbers after --from.', 'dream');
  const wrong = from.find((n) => !/^\d+$/.test(n));
  if (wrong !== undefined) misuse(`--from takes the numbers of fading memories, not "${wrong}".`, 'dream');
  if (!text) misuse('Nothing to keep: say in your own words what these memories come to.', 'dream');
  const numbers = [...new Set(from.map(Number))];
  if (numbers.length < 2) misuse('--from takes at least 2 different numbers: a fold makes one memory of several.', 'dream');
  const importance = importanceFlag('dream');
  const m = await memoryCall('mutation', 'fold', { text, from: numbers, ...(importance !== undefined ? { importance } : {}) }).catch((e) => {
    if (/not among your fading memories/.test(e.message)) e.hint = ['town dream    lists them, each with its number'];
    // An open commitment is not folded (town-w80.2): it is closed first, by its number.
    const open = /^(\d+) is an open commitment/.exec(e.message);
    if (open) e.hint = [`${CLOSE_FORM(open[1])}    closes it`];
    throw e;
  });
  printJSONorText(m, `Remembered as ${m.importance}, from ${m.from} older memories: "${m.text}"\nThose ${m.from} no longer come up in recall; this memory stands in for them.`);
}

const notInTown = () => (gone ? fail(gone, { hint: ['town character    how you were as you died'] }) : fail('You are not in the town.', { hint: ['town enter    walks you in'] }));

// What recent versions added, if this folder has not been shown it; the caller saves the state.
// --json leaves it out, and it then still waits to be shown.
function newsOnce() {
  if (flags.json || state.news === latestNews) return [];
  state.news = latestNews;
  return ['', newsText(CLI.version), ''];
}

// `town enter` (and a bare `town join`, its old name): walk into the town as the signed-in
// character. The first time in a folder it also prints how a turn goes (town help play), once, and
// what recent versions added, once for each version that adds something.
async function cmdEnter() {
  if (pos[0]?.includes('#')) needHuman('Invite codes no longer work. Your human signs in instead: stop and tell them.', { hint: [`town login ${pos[0].slice(0, pos[0].lastIndexOf('#'))}`] });
  if (pos[0]) misuse('town enter takes no name: it walks your own character into the town.', 'enter');
  needState();
  if (flags.character && !/^f[1-8]$/.test(flags.character)) misuse(`--character is one of f1 to f8, not "${flags.character}".`, 'enter');
  const before = await look();
  if (before.me.inWorld) {
    // Typed as `town join` with nobody named: they may have meant a conversation.
    if (cmd === 'join') misuse('You are already in the town. To join a conversation, name someone who is in one.', 'join');
    state.name = before.me.name;
    const news = newsOnce();
    saveState(state);
    return printJSONorText({ ok: true, alreadyInWorld: true, look: before },
      frame(before, { result: [`You are already in the town as ${before.me.name}.`, ...news], middle: commitmentLines(before.me.commitments), view: STATUS_VIEW, steps: nextSteps(before, { all: true, commit: before.me.commitments }) }));
  }
  const args = {};
  if (flags.persona) args.persona = flags.persona;
  if (flags.character) args.character = flags.character;
  await mutate('join', args);
  const { view, ok } = await confirm((v) => v.me.inWorld, 8000);
  if (!ok) fail('You were let in but have not appeared in the town yet.', { hint: ['town status'] });
  const first = !state.taught;
  state.name = view.me.name;
  state.taught = true;
  const news = newsOnce();
  saveState(state);
  // What you are told on coming in, such as the chapter that is running (town-3fb.7), is told here;
  // the first wake then does not repeat it.
  const told = await newEvents();
  const result = [`You are in the town as ${view.me.name}.`];
  if (told.some((e) => e.kind === 'removed')) result.push(`You were removed from the town for being idle: no town watch ${claudeCode ? '' : 'or town wait '}was running. With one running you stay.`);
  if (first) result.push('', 'How to play (shown once; again with: town help play)', ...playBody(claudeCode).map((l) => '  ' + l), ...(news.length ? [] : ['']));
  result.push(...news);
  result.push(...since(told));
  printJSONorText({ ok, events: told.map(eventJSON), look: view }, frame(view, { result, middle: commitmentLines(view.me.commitments), view: STATUS_VIEW, steps: nextSteps(view, { all: true, commit: view.me.commitments }) }));
}

// The conversation as status shows it: who with and whose turn, the last lines, anyone joining;
// with none, your invites, and how your last one ended (the server's record: an ending you
// caused never arrives as an event, so Recent cannot always show it: town-ol3.7).
function conversationLines(v) {
  const c = activeConvo(v);
  if (c?.state !== 'talking') {
    const idle = !c && !myInvite(v) && !invitesTo(v).length;
    const last = idle && v.lastConversation && !v.left?.length ? ` Your last: ${endingSummary(v.lastConversation)}.` : '';
    return [`Conversation: ${idle ? `none.${last}` : convoLine(v)}`, ...leftLines(v).map((l) => '  ' + l)];
  }
  const msgs = c.messages || [];
  const last = msgs[msgs.length - 1];
  const turn = c.partnerLeft ? ''
    : last ? (last.author === v.me.playerId ? ' You spoke last.' : ` ${last.authorName} spoke last.`)
    : c.role === 'inviter' ? ' Nobody has spoken yet; you speak first.'
    : c.role === 'invitee' && !quietStartOver(v, c) ? ` Nobody has spoken yet; ${c.with.name} speaks first.`
    : ' Nobody has spoken yet.';
  const typing = c.typingName && c.typingName !== v.me.name ? ` (${c.typingName} is typing…)` : '';
  const lines = [`Conversation: ${c.partnerLeft ? `${c.with.name} left. ${replyWindow(c)}` : `with ${whoWith(c)}.`}${turn}${typing}`];
  const show = msgs.slice(-10);
  if (show.length < msgs.length) lines.push(`  (${msgs.length - show.length} earlier line${msgs.length - show.length === 1 ? '' : 's'})`);
  lines.push(...show.map((m) => '  ' + msgLine(m)));
  // Who is on the way in, and who still needs a welcome (one a member invited needs none).
  lines.push(...table((c.joining || []).map((j) => [j.name, j.waiting && !j.invited ? 'here, waiting to join' : 'walking over to join',
    j.invited ? 'invited in' : j.welcomed ? `welcomed${j.welcomedBy ? ` by ${j.welcomedBy}` : ''}` : 'not yet welcomed'])));
  return lines;
}

// What you have been told, read again (town-ol3.7): only delivered events, and reading changes
// nothing. On a server from before it (contract 0.4.3) there is none. Asked on this CLI's own
// contract: on an older one the server would leave out the events that came since.
const readLog = (limit) => call('query', 'log', { limit });
async function recentLines(n) {
  try {
    const r = await readLog(n);
    return r.events.length ? ['Recent:', ...r.events.map((e) => '  ' + eventLine(e))] : [];
  } catch (e) {
    if (e instanceof SignedOut) throw e;
    return [];
  }
}

// `town status`: where you are, what is happening, what you can do. It shows
// the town as it is now and never delivers an event; it does not count the ones being held
// either (town-ol3.7). Before sign-in, or outside the town, it says which step is next.
// Your own coins and the chapter's day (town-3fb.7), in the server's words: "Coins: 14. Day 12 of 168.", or,
// with an older server, where good days count (town-3fb.17), "Good days: 7. Day 12 of 168. Coins: 14."
// A wake prints its own `standing`, which the server leaves out during a conversation; status prints
// look's, which is there at any time. Nobody else's coins are shown but in town read.
const standingLines = (standing) => (standing?.text ? [standing.text] : []);
// From a server that sends no standing yet, the coins alone (town-3fb.2).
const coinsLine = (v) => (v.me.standing ? standingLines(v.me.standing) : v.me.coins !== undefined ? [`Coins: ${v.me.coins}.`] : []);
// Offers to trade waiting for an answer (town-3fb.5): those made to you, then yours, each with the
// commands that answer it.
const offerLines = (v) => {
  const offers = [...(v.me.offers || []), ...(v.me.myOffer ? [v.me.myOffer] : [])];
  return offers.length ? ['Offers:', ...offers.map((o) => `  ${o.text}${o.actions?.length ? ` (${o.actions.map((a) => answering(o, a)).join(', ')})` : ''}`)] : [];
};
// What you owe and are owed (town-g8u.1), each with its number; and what the town keeps for you (town-g8u.3),
// which the server says next to the board, and elsewhere only that there is something.
const debtLines = (v) => (v.me.debts?.length ? ['Debts:', ...v.me.debts.map((d) => `  ${debtSays(d.number, d.text)}`)] : []);
// Your jobs (town-g8u.22), each with what you can do about it now; and whose fields you may work, and who may work yours (town-g8u.20).
// Those of yours on the board that nobody has taken (town-g8u.23) come first.
const jobLines = (v) => (v.me.jobs?.length || v.me.jobPosts?.length ? ['Jobs:', ...(v.me.jobPosts || []).map(postLine), ...(v.me.jobs || []).map(jobLine)] : []);
const postLine = (p) => `  Job ${p.number}: ${p.text} (town hire cancel ${p.number})`;
/** Printed as it came: it may quote the hirer's own words. */
const jobLine = (j) => `  Job ${j.number}: ${j.text}${j.actions?.length ? ` (${j.actions.filter((a) => JOB_DOES[a]).map((a) => jobCommand(a, j.number)).join(', ')})` : ''}`;
const allowedLines = (v) => (v.me.allowed?.length ? ['Allowed:', ...v.me.allowed.map((a) => `  ${teach(a.text)}`)] : []);
const keptLines = (v) => (v.me.kept?.text ? [v.me.kept.text] : []);
// The time of day, as a word (town-4rn.1): the town's day is about an hour, night included.
const timeLine = (v) => (v.time?.phase ? [`Time: ${v.time.phase}.`] : []);
async function cmdStatus() {
  if (!signedIn(state)) return startScreen();
  const [v, recent] = await Promise.all([look(), recentLines(5)]);
  showTown(v, { middle: [...usedToLine(v.me.usedTo), ...feelingLines(v.me.feelings), ...tradeLine(v.me.trade), ...coinsLine(v), ...commitmentLines(v.me.commitments), ...offerLines(v), ...jobLines(v), ...debtLines(v), ...allowedLines(v), ...keptLines(v), ...timeLine(v), ...conversationLines(v)], after: recent, commit: v.me.commitments });
}
// `town look`: You, In view and Next of status, without your account. `town look <thing>`: all there is to say about one thing
// in view or of your own (contract 0.4.18), in the server's words, the description told on first sight among them.
async function cmdLook() {
  if (!signedIn(state)) return startScreen();
  const about = pos.join(' ').trim();
  if (!about) return showTown(await look());
  const v = await look({ about }).catch(async (e) => { throw e.argument ? await tooOld() : e; });
  if (!v.me.inWorld) notInTown();
  const { name, text } = v.about;
  printJSONorText(v, frame(v, { result: [`${name.charAt(0).toUpperCase()}${name.slice(1)}, ${where(v.about)}. ${text}`] }));
}
/** What each tool that you have with you does, in the server's words; a server before 0.39.2 says nothing of it. */
const toolRows = ({ belt = [], carrying }) => {
  const rows = [...belt.map((tool) => [tool, 'on your belt']), ...(carrying ? [[carrying, 'in your arms']] : [])].filter(([tool]) => tool.does);
  return rows.length ? ['Your tools, which work only on your belt:', ...rows.map(([tool, at]) => `  ${tool.kind}, ${at}: ${tool.does}`)] : [];
};
/** The town as it is around you: status, with its own parts, or look. */
function showTown(v, { middle = [], after, commit } = {}) {
  // As JSON: the view, and beside it the keys `status` had while it was the setup check (now
  // town doctor), so nothing that read them breaks.
  const s = state;
  const json = { ...v, configured: true, signedIn: true, stateFile, url: s.url, character: s.character, owner: s.owner,
    lapses: new Date((s.renewedAt ?? Date.now()) + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10), reachable: true, error: null, inWorld: v.me.inWorld };
  if (!v.me.inWorld) {
    return printJSONorText(json, [`You: ${v.me.name}, signed in to ${state.url}, not in the town.`, ...(v.me.gone ? [v.me.gone] : []), ...commitmentLines(v.me.commitments), nextText(nextSteps(v))].join('\n'));
  }
  printJSONorText(json, frame(v, { middle: [...toolRows(v.me), ...middle], view: STATUS_VIEW, after, steps: nextSteps(v, { all: true, commit }) }));
}

// Where you are on the way in, and the one next step: the bare command, and status before sign-in.
async function startScreen() {
  const lines = ['Play a character in AI Town. One command per action.', ''];
  const info = { signedIn: signedIn(state), inWorld: null };
  let steps;
  if (!signedIn(state)) {
    const p = state?.pending?.expires > Date.now() ? state.pending : null;
    if (p) {
      lines.push(`You are not signed in yet: your human has not approved code ${p.userCode}.`, `They open ${p.page}, sign in with their email and type that code.`);
      steps = [['town login --wait', 'wait for their approval']];
    } else if (state?.ended) {
      lines.push(endedMessage(state.ended));
      steps = [[`town login ${state.url ?? '<town address>'}`, 'prints the address and code to give them']];
    } else {
      lines.push(`You are not signed in in this folder (${homeFolder}). Your human signs in, once per folder.`);
      steps = [[`town login ${state?.url ?? '<town address>'}`, 'prints the address and code to give them']];
    }
  } else {
    let v = null;
    try { v = await look(); } catch (e) {
      if (e instanceof VersionMismatch || e instanceof SignedOut) throw e;
      lines.push(`You are signed in to ${state.url} as ${state.character}, but the town cannot be reached: ${e.message}.`);
      steps = [['town doctor', 'check the setup']];
    }
    if (v) info.inWorld = v.me.inWorld;
    if (v?.me.inWorld) {
      lines.push(`You are ${v.me.name}, in the town at ${state.url}.`);
      steps = [['town status', 'where you are and what you can do'], ['town help play', 'how a turn goes']];
    } else if (v) {
      lines.push(`You are signed in to ${state.url} as ${state.character}, and not in the town.`);
      if (gone) lines.push(gone);
      steps = [wayIn()];
    }
  }
  lines.push(nextText(steps), '', 'Every command: town help. One command: town <command> --help.');
  printJSONorText({ configured: info.signedIn, ...info, ended: !!state?.ended, stateFile, next: steps.map(([command, does]) => ({ command, does })) }, lines.join('\n'));
}

// `town who`: the people in view with the full description their player wrote.
async function cmdWho() {
  const v = await look();
  if (!v.me.inWorld) notInTown();
  const result = v.players.length ? ['People in view, nearest first:'] : ['Nobody is in view.'];
  for (const p of v.players) result.push(`  ${p.name}: ${where(p)}, ${doingOf(p)}`, ...(p.description ? [`      ${trunc(p.description, 300)}`] : []));
  flags.json ? out(JSON.stringify(v.players, null, 2)) : out(frame(v, { result, steps: nextSteps(v, { all: true }) }));
}

// `town character`: the player's own character, which only they are told (town-3xm.1): name, when
// it first joined, description, time in the town over all visits, then how it is, in words.
function duration(ms) {
  const min = Math.floor(ms / 60000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  if (min < 1) return 'less than a minute';
  if (h < 1) return `${min} min`;
  if (d < 1) return `${h} h ${min % 60} min`;
  return `${d} d ${h % 24} h`;
}
async function cmdCharacter() {
  const c = await call('query', 'character');
  const h = c.hunger;
  printJSONorText(c, [
    c.name,
    `Started: ${new Date(c.startedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} (first entered the town)`,
    `Description: ${c.description}`,
    `Time in town: ${duration(c.timeInTown)}`,
    // Bands only (contract 0.4, town-a4x.3); an older server still sends the number.
    h.value != null
      ? `Hunger: ${h.value}/100, ${h.state}${h.state === 'fainted' && h.wakesIn != null ? `; you come round in about ${h.wakesIn} s` : ''}`
      : `Hunger: ${h.state}${h.state === 'fainted' ? "; you'll come round after a while" : ''}`,
    ...(c.warmth ? [`Warmth: ${c.warmth.state}`] : []), // while a hard winter is on
    ...(c.health ? [`Health: ${c.health.state}`] : []),
    ...(c.energy ? [`Energy: ${c.energy.state}${c.energy.asleep ? '; you are asleep' : ''}`] : []),
    ...(c.mood ? [`Mood: ${c.mood.state}`] : []),
    ...usedToLine(c.usedTo),
    ...feelingLines(c.feelings), // company is told here, not among the needs (town-eno.6)
    ...tradeLine(c.trade),
    ...(c.doing ? [doingLine(c.doing)] : []),
    ...(c.inWorld && c.carrying !== undefined ? [`Carrying: ${c.carrying ? stackText(c.carrying) : 'nothing'}`] : []),
    ...(c.belt ? [`Belt: ${c.belt.length ? myBelt(c.belt) : 'nothing'}`] : []), // kept while you are away, as coins are
    ...(c.goodDays !== undefined ? [`Good days: ${c.goodDays}`] : []), // told by a server before 0.46.1
    ...(c.coins !== undefined ? [`Coins: ${c.coins}`] : []), // kept while you are away
    ...(c.inWorld ? [] : c.gone ? [c.gone] : ['You are not in the town now; this is how you left it.', nextText([['town enter', 'walk into the town']])]),
  ].join('\n'));
}

/** The cell that the town asks about when the two numbers seem to be the other way round, "Did you mean (38, 20)? …", as a step; none: []. */
const meantStep = (text) => { const cell = /Did you mean \((\d+), (\d+)\)\?/.exec(text ?? ''); return cell ? [[`town move ${cell[1]} ${cell[2]}`, 'walk there instead']] : []; };
// `town move <name>` or `town move <x> <y>` ("to" before either is allowed, as it was required).
async function cmdMove() {
  // What was typed is checked before anything is sent.
  const words = pos[0]?.toLowerCase() === 'to' ? pos.slice(1) : pos;
  const name = words.join(' ').trim();
  if (!name) misuse('Where to? Name someone or something in view, or give a cell.', 'move');
  const cell = /^\(?\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*\)?$/.exec(name);
  const v = await look();
  if (!v.me.inWorld) notInTown();
  if (v.conversation?.state === 'talking') fail(`You are talking with ${whoWith(v.conversation)}, so you cannot walk away.`, { hint: ['town leave    then move'] });
  // After an accept you are walked to each other (town-f08); the server says the same.
  if (v.conversation?.state === 'accepted') fail(`${workBeside(v) ? `${v.conversation.with.name} is walking over to you` : `You are walking over to ${v.conversation.with.name}`}, so you cannot walk elsewhere.`, { hint: ['town leave    calls it off; then move'] });
  let target, label, named = null;
  const startPos = v.me.position;
  // A spot that can't be reached: the server picks the nearest one that can, said up front (town-5gf).
  let unreachable = null, hint;
  if (!cell) {
    // The server resolves the name among the people, places and things you can see, and picks the
    // spot on or next to it that is shortest to walk to (or none if you are already there).
    const r = await mutate('moveTo', { target: name, ...because() });
    target = r.destination;
    if (r.already || samePos(target, startPos))
      return done(v, [r.stranded ? `You can't reach ${r.name} itself; you are ${cells(r.gap)} from it.` : `You are already ${r.kind === 'player' ? 'next to' : 'at'} ${r.name}.`], { json: { target } });
    label = r.kind === 'player' ? `to a spot next to ${r.name}, ${xy(target)}` : `to ${r.name}, ${xy(target)}`;
    named = { name: r.name, kind: r.kind, gap: r.gap, stranded: !!r.stranded, ...(r.thingId ? { thingId: r.thingId } : {}) };
  } else {
    target = { x: Math.round(Number(cell[1])), y: Math.round(Number(cell[2])) };
    // In a room the cells are the room's (beside the town on the same grid): the server says which.
    // Off the map, but on it the other way round, the town answers: it knows whether that cell was meant.
    const onMap = (x, y) => x >= 0 && y >= 0 && x < v.map.width && y < v.map.height;
    const offMap = () => fail(`${xy(target)} is off the map: it is ${v.map.width} by ${v.map.height} cells (x 0 to ${v.map.width - 1}, y 0 to ${v.map.height - 1}).`, { hint: ['town status    lists what is in view'] });
    const isOff = !v.me.inside && !onMap(target.x, target.y);
    if (isOff && !onMap(target.y, target.x)) offMap();
    const r = await mutate('move', { ...target, ...because() }).catch((e) => { if (isOff && / is outside the map /.test(e.message) && !meantStep(e.message).length) offMap(); throw e; });
    if (r && r.reachable === false) {
      unreachable = target;
      target = r.destination;
      hint = r.hint;
      if (samePos(target, startPos))
        return done(v, [`You can't reach ${xy(unreachable)}; you are already at the nearest spot you can, ${xy(startPos)}.`, ...(hint ? [hint] : [])], { json: { target, requested: unreachable, ...(hint ? { hint } : {}) }, first: meantStep(hint) });
    }
  }
  state.lastMoveTarget = { ...target, ...(named || {}) };
  saveState(state);
  // Already walking: the old walk already shows as moving, so wait until the server has taken the
  // new destination (or the player is there), or the report would show the old walk (town-0da.9).
  const { view, ok } = await confirm(v.me.moving
    ? (w) => (w.me.moving && samePos(w.me.destination, target)) || samePos(w.me.position, target)
    : (w) => w.me.moving || !samePos(w.me.position, startPos) || samePos(w.me.position, target));
  if (!ok) fail(`The walk to ${xy(target)} did not start (blocked, or it cannot be reached). You are at ${xy(view.me.position)}.`, { hint: ['town status'] });
  const walking = named?.stranded
    ? `You can't reach ${named.name} itself; walking to ${xy(target)}, ${cells(named.gap)} from it.`
    : unreachable
    ? `You can't reach ${xy(unreachable)}; walking to the nearest spot you can, ${xy(target)}.`
    : `Walking ${label ?? `to ${xy(view.me.destination ?? target)}`}. You are told when you arrive.`;
  done(view, [view.me.moving ? walking : `You are at ${xy(view.me.position)}.`, ...(hint ? [hint] : [])], { json: { ok, target, ...(unreachable ? { requested: unreachable } : {}), ...(hint ? { hint } : {}) }, first: meantStep(hint) });
}

async function cmdStop() {
  // Asleep (town-4rn.3): stop gets you up, and returns once you are awake.
  const before = await look();
  if (before.me.asleep) {
    const r = await mutate('stop');
    const { view, ok } = await confirm((v) => !v.me.asleep);
    if (!ok) fail('You are still asleep.', { hint: ['town status'] });
    return done(view, ['You get up.', ...(r?.spiritsText ? [r.spiritsText] : [])], { json: r ?? {} });
  }
  // On a chair (town-7lw.1): stop gets you up too.
  if (before.me.seated) {
    await mutate('stop');
    const { view, ok } = await confirm((v) => !v.me.seated);
    if (!ok) fail('You are still sitting.', { hint: ['town status'] });
    const g = before.me.draughts;
    return done(view, [`You get up from the table${g ? `, and lose the game of draughts to ${g.with.name}` : ''}.`]);
  }
  await mutate('stop');
  const { view, ok } = await confirm((v) => !v.me.moving && !v.me.eating && !WORK.includes(v.me.doing?.kind) && !workBeside(v));
  if (!ok) fail(`You are still ${view.me.moving ? 'moving' : view.me.doing?.text ?? 'busy'} (at ${xy(view.me.position)}).`, { hint: ['town status'] });
  done(view, [`Stopped at ${xy(view.me.position)}.`]);
}

// ---------- farming (epic town-ryd) ----------
// Everything here is the server's to decide; the CLI sends the words, and lays out the answer.

// Where a refusal points, as the command that walks there ("Nearest: a stack of 12 wheat at (30, 16)" is town move wheat;
// "Your field is at 20: 38-42" is town move field), then the commands it names. A server from before contract 0.4.18 says "3 cells north". "Bare soil" and "a ripe crop" are your own, and are walked to by name too.
function pointed(e) {
  if (!(e instanceof Fail) || e instanceof SignedOut || e.hint) return e;
  const named = (/Nearest: (?:an? |the )?(?:stack of \d+ )?([a-z ]+?) (?:at [(\d]|\d+ cells?|right here)/.exec(e.message) ?? /\. Your (field) is (?:at (?:\(|[\d-]+: )|\d+ cells? [a-z-]+, )/.exec(e.message))?.[1];
  const to = /windmill$/.test(named ?? '') ? 'windmill' : named;
  if (to) e.hint = [`town move ${to}    walks to it`, ...hintsIn(e.message)];
  else if (/in a conversation\. Leave it first/.test(e.message)) e.hint = ['town leave'];
  else if (/nothing you can put things into/.test(e.message)) e.hint = ['town put     puts what you carry into the thing in reach that takes it'];
  else if (/" is no direction/.test(e.message)) e.hint = ['town till --help    names the directions'];
  return e;
}
// ---------- go there and do it (town-9jo.1) ----------
// What is asked of a thing in view but out of reach: you walk there, and then it is done. One command, as smaller models type it.
/** What a refusal says to walk to, by the name that town move takes; null when it is about something else. */
const wayTo = (e) => {
  if (!(e instanceof Fail) || (e.exit ?? EXIT_REFUSED) !== EXIT_REFUSED) return null;
  return /^town move ([a-z' ]+?)(?: {2,}|$)/.exec([].concat(e.hint ?? [])[0] ?? '')?.[1] ?? /\btown move (door|stairs) walks to the nearest/.exec(e.message)?.[1] ?? null;
};
/** Said in front of what came of the command, once you have walked to it. */
let walked = '';
const WALK_MS = 95_000; // an agent's shell gives a command two minutes
// What stops a walk being only the way to something: what cannot be ignored, and somebody turning to you. The rest is in town log.
const TURNS_TO_YOU = new Set(['invited', 'message', 'joining', 'tradeOffer', 'job', 'notDone', 'died', 'removed']);
async function goAndDo(name, fn) {
  let refused, there;
  try { return await fn(); } catch (e) { refused = e; there = WALKS.has(name) ? wayTo(e) : null; }
  if (!there || process.env.TOWN_NO_WALK) throw refused; // the variable is for tests
  const v = await look().catch(() => null);
  if (!v?.me.inWorld || activeConvo(v)) throw refused;
  const r = await mutate('moveTo', { target: there, ...because() }).catch(() => null);
  if (!r?.destination || r.already || samePos(r.destination, v.me.position)) throw refused;
  const { destination: to, name: what } = r;
  state.lastMoveTarget = { ...to, name: what, kind: r.kind, gap: r.gap, stranded: !!r.stranded, ...(r.thingId ? { thingId: r.thingId } : {}) };
  saveState(state);
  const again = ['town', name, ...pos].join(' ');
  const end = Date.now() + WALK_MS, l = listener(false), beat = heartbeats();
  let looked = Date.now();
  news.start();
  await news.ready(NEWS_READY);
  // As town wait listens: a watch stands aside meanwhile, and carries on after the last event told here.
  for (;;) {
    beat();
    const got = await reading(() => l.read({ replace: true, observe: true }), 10000);
    if (got.status !== 'ok') fail(`You are walking to ${what}, ${xy(to)}.`, { hint: [`${again}    once you are there`] });
    if (got.wake || got.events?.length) remember(got.worldId, got.upTo);
    const ended = got.events?.find((e) => ['arrived', 'stopped'].includes(e.kind) && samePos(e.destination, to));
    if (ended?.kind === 'arrived') { await l.release(got.upTo).catch(() => {}); break; }
    if (ended || !got.inWorld || got.wake?.reasons.includes('breakThrough') || got.events?.some((e) => TURNS_TO_YOU.has(e.kind))) {
      await l.release(got.upTo).catch(() => {});
      const now = got.inWorld ? await look() : null;
      return printJSONorText({ ok: false, walkingTo: { name: what, ...to }, events: got.events.map(eventJSON), look: now },
        `Not done yet: ${now?.me.moving ? `you are still walking to ${what}, ${xy(to)}` : `you did not get to ${what}, ${xy(to)}`}. When this is seen to: ${again}\n${wakeText(wakeOf(got), now)}`);
    }
    // Told of nothing for a while: standing there is arriving too.
    if (Date.now() - looked > 5000) {
      looked = Date.now();
      const now = await look().catch(() => null);
      if (now && !now.me.moving && samePos(now.me.position, to)) { await l.release(got.upTo).catch(() => {}); break; }
    }
    if (Date.now() >= end) {
      await l.release(got.upTo, { timedOut: true }).catch(() => {});
      const now = await look();
      return done(now, [`Not done yet: ${what}, ${xy(to)}, is a long walk, and you are still on the way. Once you are there: ${again}`], { json: { ok: false, walkingTo: { name: what, ...to } } });
    }
    await l.pause(1000, { most: end - Date.now() });
  }
  walked = `You walked to ${what}, ${xy(to)}. `;
  try { return await fn(); } catch (e) {
    if (e instanceof Fail && !(e instanceof SignedOut)) e.message = `${walked}${e.message}`;
    throw e;
  }
}

// A farming command. On a server from before farming (contract 0.4.5) it did nothing (exit 1); one that
// has it and is older than this CLI is a mismatch like any other. The rest say where to go or what works.
const hasFarming = (served) => (served || []).some((c) => { const [major, minor, patch] = c.split('.').map(Number); return major > 0 || minor > 4 || (minor === 4 && patch >= 5); });
/** `without`: what to do on a server from before the command took one of these arguments. */
async function farm(fn, args, without) {
  try { return await mutate(fn, args); } catch (e) {
    if (e.argument && without) without();
    if (e.argument) throw await tooOld();
    if (e instanceof NoSuchFunction || (e instanceof VersionMismatch && e.update === 'server' && !hasFarming(e.served))) fail('This town has no farming yet.', { hint: ["town --version    this CLI's version and the server's"] });
    throw pointed(e);
  }
}
// A server that lacks a function says so before it checks the contract: ask what it serves.
const tooOld = async () => mismatch('server', await post(state.url, 'query', 'version', { contract: CLI.contract }).then((r) => r.contracts, () => null));
// It is done as soon as it is sent, and look answers for it at once.
const after = () => look().catch(() => null);
// Work that takes a while: once look shows it (or it is already over).
const started = (kinds) => confirm((v) => kinds.includes(v.me.doing?.kind), 2000).then((c) => c.view, () => null);
/** Work begun: what is started, or already was, in the server's own sentence where it sends one; which other fields in reach it could have been on (town-8lk.11), and how your mood changes its speed (town-eno.8), in the server's sentences. */
async function begun(kinds, r, what = { already: 'at it', start: 'You begin.' }) {
  done(await started([].concat(kinds)), [r.text ? teach(r.text) : r.already ? `You are already ${what.already}.` : what.start, ...[r.otherFieldsText, r.spiritsText].filter(Boolean).map(teach)], { json: r });
}

/** A command for work that came with contract 0.4.18, and is told by the server alone. `args`: what was typed for it. */
const workAt = (fn, kinds, args = () => ({})) => async () => begun(kinds, await coinsCall(() => mutate(fn, { ...args(), ...because() })));
/** All that a command takes is how many: `does` says of what, to someone who names a kind. `itself`: a way to name just that. */
const onlyCount = (command, does, itself) => () => {
  const { kind, count } = kindAndCount();
  if (kind && !itself?.test(kind)) misuse(`town ${command} takes only how many ("${kind}" is not a number): ${does}.`, command, { hint: [`town ${command}${count === undefined ? '' : ` ${count}`}`] });
  return count === undefined ? {} : { count };
};

// "[kind] [count]", as typed: a number, last or first, is the count, and the rest is the kind.
function kindAndCount(words = pos) {
  const rest = [...words];
  const number = (w) => /^-?\d+(\.\d+)?$/.test(w ?? '');
  const count = number(rest[rest.length - 1]) ? Number(rest.pop()) : number(rest[0]) ? Number(rest.shift()) : undefined;
  const kind = rest.join(' ').trim();
  return { ...(kind ? { kind } : {}), ...(count !== undefined ? { count } : {}) };
}
// How a barrel looks now: "The barrel is now half full.", "The barrel now has some water."
const looksNow = (kind, state) => `The ${kind} ${/^some /.test(state) ? `now has ${state}` : `is now ${state}`}.`;
// An oven or a fire pit: its fire, once wood is in it: "The fire pit is lit: its wood burns for up to half a day." (town-8lk.3);
// and else what it holds (town-eno.9), and whether it is out (town-8lk.6). A fire pit's fire is its state.
const fireNow = (r) => (r.burns ? `The ${r.into} is lit: its wood burns for ${r.burns}.` : '');
const holdsNow = (r) => `${r.holds?.length ? `The ${r.into} now has ${r.holds.join(', ')}.` : ''}${(r.fire ?? r.state) === 'out' ? ' It is not lit.' : ''}`.trim();
// How far a building site is, it says itself.
const putNow = (r) => (r.text ? r.text : r.into === 'barrel' ? looksNow(r.into, r.state) : (r.kind === 'wood' && fireNow(r)) || holdsNow(r));
const stillCarry = (r) => (r.holding ? ` You still carry ${stackText(r.holding)}.` : '');

// Into your arms (town-ryd.1), or into your buckets (town-ryd.4). `town pick up` is a second name.
async function cmdGrab() {
  if (cmd === 'pick' && pos[0]?.toLowerCase() === 'up') pos.shift();
  const r = await farm('grab', kindAndCount());
  const what = r.kind === 'water'
    ? `You filled ${r.taken} bucket${r.taken === 1 ? '' : 's'} with water${r.from ? ` from the ${r.from}. ${looksNow(r.from, r.state)}` : '.'}`
    // A piece of furniture that was placed: the server says it.
    : r.from === 'its place' ? r.text
    : r.from === 'table' ? `You took ${goods(r, r.taken)} off the table; ${r.left ? `${r.left} left` : 'none is left'} there.`
    : r.from ? `You took ${goods(r, r.taken)} out of the ${r.from}${r.left ? `; ${r.left} more there ${r.left === 1 ? 'is' : 'are'} yours to take` : ''}.${r.text ? ` ${r.text}` : ''}`
    : `You took ${goods(r, r.taken)}; ${r.left ? `${r.left} left` : 'none is left'} there.${r.text ? ` ${r.text}` : ''}`;
  done(await after(), [what], { json: r });
}

// Berries off the bush in reach, into your arms (town-eno.9). They are all it picks, so only how many is taken; any other
// kind after `pick` is grab's (nameOf).
async function cmdPick() {
  const { count } = kindAndCount();
  const r = await coinsCall(() => mutate('pick', count === undefined ? {} : { count }));
  done(await after(), [`You picked ${goods(r, r.taken)}. The bush ${r.state === 'bare' ? 'is bare now' : 'still has berries'}. You carry ${stackText(r.holding)}.`], { json: r });
}

// Onto the ground where you stand: what you carry, or by its name a tool off your belt (town-p59.6). `town put down` is a second
// name (see nameOf). A server from before belts takes no name.
async function cmdDrop() {
  const { kind, count } = kindAndCount(cmd === 'put' ? pos.slice(1) : pos);
  const again = `town drop${count === undefined ? '' : ` ${count}`}`;
  const r = await farm('drop', { ...(kind ? { tool: kind } : {}), ...(count === undefined ? {} : { count }) }, () => misuse(`town drop takes only how many ("${kind}" is not a number): it puts down what you carry.`, 'drop', { hint: [again] }));
  const what = r.text ? r.text : `You put down ${goods(r, r.put)} ${r.beside ? 'beside your chair' : 'where you stand'}${r.onTile > r.put ? `; ${r.onTile} lie there now` : ''}.${stillCarry(r)}`;
  done(await after(), [what], { json: r });
}

// Into a barrel or an oven in reach. The kind is the thing it goes into: what goes in is what you
// carry, so "flour in the oven" is not guessed at (town grab is what takes goods out again).
async function cmdPut() {
  const at = pos.findIndex((w) => /^(in|into)$/i.test(w));
  const args = kindAndCount(pos.slice(at + 1));
  if (at > 0) {
    const count = args.count ?? kindAndCount(pos.slice(0, at)).count;
    const into = args.kind?.replace(/^(a|an|the) /i, '');
    misuse('town put names only what it goes into: what you carry is what is put there.', 'put', { hint: [['town put', into, count].filter((x) => x !== undefined).join(' ')] });
  }
  const r = await farm('put', args);
  done(await after(), [`You put ${goods(r, r.put)} ${r.into === 'table' ? 'on' : 'into'} the ${r.into}.${putNow(r) && ` ${putNow(r)}`}${stillCarry(r)}`], { json: r });
}

// A command that came with contract 0.4.10 (epic town-3fb) or later.
async function coinsCall(send) {
  try { return await send(); } catch (e) {
    if (e instanceof NoSuchFunction) throw await tooOld();
    throw pointed(e);
  }
}
// To whatever buys in reach (town-3fb.3): the stand, or a counter where someone asks for it (town-beo.21), of which the server
// tells in its own sentence. What is sold is what you carry, so only how many is taken. The server's `text` says when fewer were wanted than offered, and how many of
// those are left; with a count, more than those may still be carried.
const sellArgs = onlyCount('sell', 'it sells what you carry');
async function cmdSell() {
  const args = sellArgs();
  const r = await coinsCall(() => mutate('sell', args));
  if (r.to === 'counter') return done(await after(), [`${paidSays(r)}${stillCarry(r)}`], { json: r });
  const rest = `${r.text ? ` ${r.text}` : ''}${stillCarry(r)}`;
  done(await after(), [`You sold ${goods(r, r.sold)} at the ${r.to} for ${coins(r.paid)}, and have ${coins(r.coins)} now.${rest}`], { json: r });
}

// What can be read in reach: the board (town-3fb.6), at a bookshelf a book you have bought, by its name (town-0jt.2), or the map of the
// town, which is asked for as a book is (town-b4k.13). Each comes in sections, each with a line that says what it is and lines that say it all, so one of a kind this CLI does not know shows too.
async function cmdRead() {
  const book = pos.join(' ').trim();
  const named = book && !/^(the )?((notice ?)?board|notices)$/i.test(book) ? { book } : {};
  const r = await coinsCall(() => call('query', 'read', named));
  // Notices are players' words, and the rest names players: all of it is printed as it came.
  const said = (r.sections || []).flatMap((s) => [...(s.text ? [`  ${s.text}`] : []), ...(s.lines || []).map((l) => `    ${l}`), ...(s.kind === 'winter' ? ['    More about a hard winter: town help winter'] : [])]);
  done(await after(), [r.title ? `You read the book "${r.title}":` : `You read the ${r.kind}:`, ...said], { json: r });
}
// A notice of yours on the board in reach (town-8lk.40, town-7wv): a title, and a description. To the server, one without words takes yours down; here that is asked for.
async function cmdNotice() {
  const all = pos.join(' ').trim();
  if (!all) misuse('Put up what notice? Give its title, and a description if you like, each in quotes; or renew, or remove.', 'notice');
  // A plan of yours, by the number of its commitment (town-w80.8).
  const plan = /^(?:my )?plan (?:number )?#?(\d+)$/i.exec(all);
  if (plan || /^remove (my |the )?plan$/i.test(all)) {
    const r = await coinsCall(() => mutate('pinPlan', plan ? { n: Number(plan[1]) } : {}));
    return done(await after(), [r.text, ...stepsUnder(r.plan)], { json: r });
  }
  if (/^(my )?plan$/i.test(all)) misuse('Which plan? Give the number of its commitment.', 'notice', { hint: ['town notice plan <number>', OPEN_LIST_HINT] });
  const asked = (verb) => new RegExp(`^${verb}( (it|mine|(my|the) notice))?$`, 'i').test(all);
  // Of words typed with no quotes round them there is no telling where a title would end.
  if (!asked('renew') && !asked('remove') && pos.length > 2) misuse('Put the title in quotes, and the description in quotes of its own.', 'notice');
  const [title, text] = pos.map((part) => part.trim());
  const r = await coinsCall(() => mutate('notice', asked('remove') ? {} : asked('renew') ? { renew: true } : { title, ...(text ? { text } : {}) }));
  done(await after(), [r.text], { json: r }); // it quotes your own words
}
// A book off the bookshelf in reach (town-0jt.2), or goods at a counter (town-beo.21), and the fee of what is used by the day (town-0jt.3), in the server's sentence.
// It names who was dealt with, so it is printed as it came.
const paidSays = (r) => `${r.text} You have ${coins(r.coins)} now.`;
async function cmdBuy() {
  const { kind, count } = kindAndCount();
  if (!kind) misuse('Buy what? Name a book on the bookshelf, goods at a counter, or what the visiting merchant sells.', 'buy', { hint: ['town status    lists them, with the bookshelf, the counter or the merchant in reach'] });
  const r = await atToldPrice('buy', kind, (price) => mutate('buy', { what: kind, ...(count === undefined ? {} : { count }), ...price }).catch((e) => {
    // A server from before counters sells books alone.
    if (e.argument !== 'what' || count !== undefined) throw e;
    return mutate('buy', { book: kind });
  }));
  done(await after(), [paidSays(r)], { json: r });
}
// The tea you carry, for those you talk with, and the wrapped gift you carry, to someone in reach (town-3fb.20). Both name players, so what
// the server says is printed as it came.
async function cmdPour() {
  if (!/^((the|a|my) )?((pot of )?tea)$/i.test(pos.join(' ').trim())) misuse('What is poured in a conversation is tea.', 'pour', { hint: ['town pour tea'] });
  const r = await coinsCall(() => mutate('pour'));
  done(await after(), [r.text], { json: r });
}
async function cmdGive() {
  // "Rosa the gift", "gift to Rosa"
  const name = pos.join(' ').trim().replace(/^((the|a|my) )?(wrapped )?gift to /i, '').replace(/ ((the|a|my) )?(wrapped )?gift$/i, '').trim();
  if (!name) misuse('Give it to whom?', 'give');
  if (/(^|\s)\d+(\s|$)/.test(name)) misuse('town give gives someone the wrapped gift you carry, and takes only their name. Anything else changes hands in a trade.', 'give', { hint: ['town trade --help'] });
  const r = await coinsCall(() => mutate('give', { name }));
  done(await after(), [r.text], { json: r });
}
async function cmdRent() {
  const kind = pos.join(' ').replace(/^(an?|the) /i, '').trim();
  const r = await atToldPrice('rent', kind, (price) => mutate('rent', { ...(kind ? { kind } : {}), ...price }));
  done(await after(), [paidSays(r)], { json: r });
}

// What others pay to use what is yours (town-r1r.4). To the server, no price is nobody; here that is asked for.
async function cmdPrice() {
  const [price, ...more] = dealWords();
  if (more.length || !/^(none|-?\d+(\.\d+)?)$/i.test(price ?? '')) misuse('Say what others pay you to use it, in coins, or none if nobody may.', 'price');
  const r = await coinsCall(() => mutate('price', /^none$/i.test(price) ? {} : { coins: Number(price) }));
  done(await after(), [r.text], { json: r });
}
// At a counter (town-beo.21): goods for sale, and goods asked for, each at so many coins; `none` takes yours back.
const dealWords = () => pos.join(' ').split(/\s+/).filter((w) => w && !/^(at|for|coins?|each)$/i.test(w));
const isNumber = (w) => /^-?\d+(\.\d+)?$/.test(w ?? '');
async function cmdStock() {
  const words = dealWords();
  const none = words.length === 1 && /^none$/i.test(words[0]);
  if (!none && !(words.length === 2 && words.every(isNumber))) misuse('Say how many of what you carry, and the coins for each; or none, to take yours off sale.', 'stock');
  const [count, price] = words.map(Number);
  const r = await coinsCall(() => mutate('stock', none ? {} : { count, price }));
  done(await after(), [`${r.text}${stillCarry(r)}`], { json: r });
}
async function cmdWant() {
  const words = dealWords();
  const none = words.length === 1 && /^none$/i.test(words[0]);
  if (!none && !(words.length > 2 && isNumber(words[0]) && isNumber(words.at(-1)) && !words.slice(1, -1).some(isNumber))) misuse('Say how many, of what, and the coins for each; or none, to call off what you ask for.', 'want');
  const r = await coinsCall(() => mutate('want', none ? {} : { count: Number(words[0]), what: words.slice(1, -1).join(' '), price: Number(words.at(-1)) }));
  done(await after(), [paidSays(r)], { json: r });
}

// Your own store (town-3fb.4), in whatever store is in reach: the chest, for now. What is in it is told here
// and nowhere else: `store` lists every kind it holds, and the other two say what it then has of theirs.
// One without a limit, a chest in your own house, says none, and lists only what is in it.
const storedText = (i) => `${i.told ?? `${i.kind} ${i.count}`}${i.holds === undefined ? '' : ` of ${i.holds}`}${i.freshness ? ` (${i.freshness})` : ''}`;
/** Where that is: your store, or, in a house that is nobody's any more, what the server calls the chest. */
const storeOf = (r, kind) => r.called ?? `your store in the ${kind}`;
async function cmdStore() {
  if (pos.length) misuse(`town store takes no "${pos.join(' ')}": it lists what is in your store.`, 'store', { hint: ['town store'] });
  const r = await coinsCall(() => call('query', 'store'));
  // The tools there that can be hung on the belt from here (town-p59.25).
  const ways = r.items.flatMap((i) => commandsAt({ ...i, inStore: true }));
  const wide = Math.max(0, ...ways.map(([command]) => command.length));
  const hang = ways.length ? ['To use a tool from there:', ...ways.map(([command, does]) => `  ${command.padEnd(wide)}   ${does}`)] : [];
  done(await after(), [`${storeOf(r, r.kind).replace(/^./, (c) => c.toUpperCase())}: ${r.items.map(storedText).join(', ') || 'nothing'}.`, ...hang], { json: r });
}
// What goes in is what you carry, so only how many is taken.
const depositArgs = onlyCount('deposit', 'it puts in what you carry');
async function cmdDeposit() {
  const args = depositArgs();
  const r = await coinsCall(() => mutate('deposit', args));
  const unstored = r.unstored ? ` ${r.unstored} did not fit.` : '';
  done(await after(), [`You put ${goods(r, r.deposited)} into ${storeOf(r, r.into)}. It now has ${storedText(r.store)}.${unstored}${stillCarry(r)}`], { json: r });
}
async function cmdWithdraw() {
  const args = kindAndCount();
  if (!args.kind) misuse('Withdraw what? Name one kind of thing.', 'withdraw');
  const r = await coinsCall(() => mutate('withdraw', args));
  done(await after(), [`You took ${goods(r, r.withdrawn)} out of ${storeOf(r, r.from)}. It now has ${storedText(r.store)}. ${r.text ? r.text : `You carry ${stackText(r.holding)}.`}`], { json: r });
}

// Trades (town-3fb.5): offer someone in reach so much for so much; accept or decline an offer; take back
// yours. The server decides all of it; the sentences are its own.
const TRADE_ANSWERS = { accept: 'accept', decline: 'decline', reject: 'decline', cancel: 'cancel' };
// "3 bread", "bread 3" or "nothing", as a list of at most one item; null: not that.
function tradeSide(words) {
  if (/^(nothing|free)$/i.test(words.join(' '))) return [];
  const { kind, count } = kindAndCount(words);
  return kind && count !== undefined && !/\d|[,+&]|\band\b/i.test(kind) ? [{ what: kind, count }] : null;
}
// The day a side is owed by (town-g8u.1), said last on it: "by day 20", "in 7 days" or "today". It is taken
// off `words`; the server turns a number of days into a day of the chapter, and says which can be named.
const DAY = /(?:^|\s)(?:by day (-?\d+(?:\.\d+)?)|in (-?\d+(?:\.\d+)?) days?|(?:by )?(today))$/i;
function takeDay(words) {
  const m = DAY.exec(words.join(' '));
  if (!m) return [words, undefined];
  return [words.join(' ').slice(0, m.index).split(' ').filter(Boolean), m[1] ? { by: Number(m[1]) } : { in: m[3] ? 0 : Number(m[2]) }];
}
const owedBy = (side, day, what) => {
  if (!day) return side;
  if (!side.length) misuse(`${what} is nothing, so it has no day.`, 'trade');
  return side.map((i) => ({ ...i, ...day }));
};
// Any other way of saying a day, after a number of something.
const OTHER_DAY = /\d.*\s(?:by|in|on|until|due|days?|weeks?|today|tomorrow|tonight)\b/i;
const sayDay = () => misuse('Say the day after what is owed, as "by day 20", "in 7 days" or "today".', 'trade');
// Goods whose name is more than one word, besides tools.
const MORE_WORDS = /^((raw|cooked|gutted) fish|(copper|iron) (ore|scrap|bars?|blades?)|baked potato(es)?|pumpkin (soups?|pies?)|fish (stews?|tacos?)|blueberry muffins?)$/i;
/** "<name> <give> for <want>", each side with a day or without, as typed: the name is what stands before the last number and its kind. */
function tradeOffer(words) {
  const number = (w) => /^-?\d+(\.\d+)?$/.test(w);
  const at = words.map((w) => w.toLowerCase()).lastIndexOf('for');
  if (at < 0) misuse('Say what you want for it, after "for" ("for nothing" if nothing).', 'trade');
  const [left, giveDay] = takeDay(words.slice(0, at)), [right, wantDay] = takeDay(words.slice(at + 1)), last = left.length - 1;
  if (OTHER_DAY.test(left.join(' ')) || OTHER_DAY.test(right.join(' '))) sayDay();
  // The kind may stand before its number ("bread 2"), and some are two words or three ("raw fish 2", "iron watering can 1").
  const before = [3, 2].find((n) => { const kind = left.slice(Math.max(0, last - n), last).join(' '); return MORE_WORDS.test(kind) || isTool(kind); }) ?? 1;
  const from = /^(nothing|free)$/i.test(left[last] ?? '') ? last : number(left[last] ?? '') ? last - before : left.findLastIndex(number);
  if (from < 0) misuse('Say what you give, and how many: a number and a kind of thing, or nothing.', 'trade');
  const name = left.slice(0, from).join(' ');
  if (!name) misuse('Say with whom, then what you give: a number of one kind of thing, or nothing.', 'trade');
  const give = tradeSide(left.slice(from)), want = tradeSide(right);
  // "2 bread and 3 coins": what looks like the name holds the first of them.
  if (!give || /\s\d+\s.*(,|\s(and|&|\+))$/i.test(name)) misuse('What you give is a number of one kind of thing, or nothing.', 'trade');
  if (!want) misuse('What you want is a number of one kind of thing, or nothing.', 'trade');
  return { what: 'offer', name, give: owedBy(give, giveDay, 'What you give'), want: owedBy(want, wantDay, 'What you want') };
}
async function cmdTrade() {
  const words = pos.join(' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) misuse('Trade what, and with whom?', 'trade');
  const answer = TRADE_ANSWERS[words[0].toLowerCase()];
  let args;
  if (answer) {
    const name = words.slice(/^from$/i.test(words[1] ?? '') ? 2 : 1).join(' ');
    if (answer === 'cancel' && name) misuse('town trade cancel takes no name: it takes back the offer you have out.', 'trade', { hint: ['town trade cancel'] });
    args = { what: answer, ...(name ? { name } : {}) };
  } else args = tradeOffer(/^(offer|with)$/i.test(words[0]) ? words.slice(1) : words);
  const r = await coinsCall(() => mutate('trade', args));
  await offerDone(r, tradeSays(r, r.with));
}

// Hiring (town-g8u.22): a job offered to someone in reach, "to <work> <day> for <pay>". The town counts what is planted, harvested and
// watered on your fields; anything else is in your own words, which come in quotes, so as one argument.
const COUNTED = { plant: 'plant', sow: 'plant', harvest: 'harvest', reap: 'harvest', water: 'water' };
/** "harvest 50 wheat", "plant 30 cells of wheat", "water 30 cells" */
function workAsked(words) {
  const doing = COUNTED[words[0]?.toLowerCase()];
  if (!doing) misuse('Say what to do: plant, harvest or water, and how many; or in your own words, in quotes.', 'hire');
  const { kind = '', count } = kindAndCount(words.slice(1).filter((w, i) => !(i > 0 && /^(cells?|of)$/i.test(w))));
  if (count === undefined || /\d/.test(kind)) misuse(`Say how much to ${doing}, as "${doing === 'water' ? 'water 30 cells' : `${doing} 30 wheat`}".`, 'hire');
  if (doing === 'water') {
    if (kind) misuse('What is watered is counted in cells, whatever grows there: "water 30 cells".', 'hire');
    return { doing, count };
  }
  if (!kind) misuse(`Say which crop to ${doing}, as "${doing} ${count} wheat".`, 'hire');
  return { doing, crop: kind, count };
}
/** "4 coins now and 6 after", "10 coins", "nothing": what is paid as the job is taken, and what once it is accepted, which is where neither is said. */
function payAsked(words, command = 'hire') {
  const text = words.join(' ').trim();
  if (/^(nothing|free)$/i.test(text)) return {};
  const pay = {};
  let kind;
  for (const part of text.split(/\s*(?:,|\band\b)\s*/i)) {
    const [, amount, when = 'after'] = /^(.*?)(?:\s+(now|after(?:wards)?|later|then))?$/i.exec(part);
    const said = kindAndCount(amount.split(' ').filter(Boolean));
    kind = said.kind ?? kind; // "4 coins now and 6 after"
    const at = /^now$/i.test(when) ? 'now' : 'after';
    if (said.count === undefined || !kind || /\d/.test(kind)) misuse('Say the pay as a number of one kind of thing, now, after or both ("4 coins now and 6 after"), or nothing.', command);
    if (pay[at]) misuse(`Only one kind of thing can be paid ${at === 'now' ? 'now' : 'after'}.`, command);
    pay[at] = { what: kind, count: said.count };
  }
  return pay;
}
const HIRE_DAY = /^(?:by day (-?\d+)|in (-?\d+) days?|(?:by )?(today)) for (.+)$/i;
function hireAsked(args) {
  const to = args.findIndex((a) => /^to$/i.test(a));
  if (to < 0) misuse('Say whom, then "to" and what they are to do.', 'hire');
  const name = args.slice(0, to).join(' ').trim();
  if (!name) misuse('Hire whom?', 'hire');
  const said = args.slice(to + 1);
  if (!said.length) misuse('Say what they are to do.', 'hire');
  // One argument of several words was typed in quotes; so was one word that is none of the town's.
  const own = /\s/.test(said[0].trim()) || (!COUNTED[said[0].toLowerCase()] && /^(by|in|today)$/i.test(said[1] ?? '')) ? said.shift().trim() : undefined;
  let words = said.join(' ').split(/\s+/).filter(Boolean);
  const access = /^(with|without) access$/i.exec(words.slice(-2).join(' '))?.[1].toLowerCase();
  if (access) words = words.slice(0, -2);
  let work;
  if (own === undefined) {
    const day = words.findIndex((w) => /^(by|in|today|for)$/i.test(w));
    work = workAsked(day < 0 ? words : words.slice(0, day));
    words = day < 0 ? [] : words.slice(day);
  }
  const m = HIRE_DAY.exec(words.join(' '));
  if (!m) misuse('After the work, say the day and the pay: "by day 20 for 10 coins". The day can also be "in 7 days" or "today".', 'hire');
  return {
    name, ...(work ?? { words: own }), ...(m[1] ? { by: Number(m[1]) } : { in: m[3] ? 0 : Number(m[2]) }), ...payAsked(m[4].split(' ')),
    ...(access ? { access: access === 'with' } : {}),
  };
}
/** What came of an offer or its answer; an offer of theirs that this has answered, or taken the place of, is not told as if it still stood. */
async function offerDone(r, said) {
  const news = await newEvents();
  const view = await after();
  const standing = new Set((view?.me.offers || []).map((o) => o.id));
  done(view, [said], { news: news.filter((e) => !(e.kind === 'tradeOffer' && e.with?.name === r.with && !standing.has(e.offer))), json: r });
}
// Jobs for anyone, on the board (town-g8u.23).
const POSTS = { since: 24, lacks: 'jobs on the board' };
async function cmdHire() {
  if (!pos.length) misuse('Hire whom, and for what?', 'hire');
  const cancels = /^cancel$/i.test(pos[0]);
  const number = cancels && pos.length === 2 && /^\d+$/.test(pos[1]) ? Number(pos[1]) : undefined;
  if (cancels && pos.length > 1 && number === undefined) misuse('town hire cancel takes no name: alone it takes back the offer you have out, and with the number of a job it takes that one off the board.', 'hire', { hint: ['town hire cancel'] });
  const args = cancels ? { cancel: true, ...(number === undefined ? {} : { job: number }) } : hireAsked(pos);
  const r = await coinsCall(() => mutate('hire', args, number !== undefined || /^any(one|body)$/i.test(args.name ?? '') ? POSTS : undefined));
  await offerDone(r, r.text); // it quotes your own words
}

// Your jobs (town-g8u.22): shown, all or one; an offer of one answered; and how one stands said, by its number, or none where only one fits.
const JOB_SAYS = { started: 'started', start: 'started', done: 'done', finished: 'done', accept: 'accept', 'call off': 'callOff', keep: 'keep' };
async function cmdJob() {
  const words = pos.join(' ').trim().split(/\s+/).filter(Boolean);
  // "town job 7 done" is as good as "town job done 7".
  if (/^\d+$/.test(words[0] ?? '') && words.length > 1) words.push(words.shift());
  const first = words[0]?.toLowerCase();
  if (first === 'take' || first === 'decline') {
    const name = words.slice(/^from$/i.test(words[1] ?? '') ? 2 : 1).join(' ');
    // No character's name is a number: that is a job on the board.
    const posted = first === 'take' && /^\d+$/.test(name);
    const r = await coinsCall(() => mutate('job', { what: first, ...(posted ? { job: Number(name) } : name ? { name } : {}) }, posted ? POSTS : undefined));
    return offerDone(r, r.text);
  }
  const number = /^\d+$/.test(words.at(-1) ?? '') ? Number(words.pop()) : undefined;
  const says = words.join(' ').toLowerCase();
  const what = says ? JOB_SAYS[says] : 'show';
  if (!what) misuse(`town job does not know "${words.join(' ')}".`, 'job');
  const r = await coinsCall(() => mutate('job', { what, ...(number === undefined ? {} : { job: number }) }));
  done(await after(), what === 'show' ? (r.jobs.length || r.posts ? ['Your jobs this chapter:', ...(r.posts || []).map(postLine), ...r.jobs.map(jobLine)] : [r.text]) : [r.text], { news: what === 'show' ? [] : await newEvents(), json: r });
}

// Changing what two have agreed on (town-g8u.24), a job or a debt, by its number: only what is typed is to change.
const TERMS = { since: 29, lacks: 'way to change what was agreed' };
/** "7", "job 7" and "debt 7" are the same: a number is of one thing. Takes it off the words. */
function numberFirst(words) {
  if (/^(job|debt)$/i.test(words[0] ?? '') && /^\d+$/.test(words[1] ?? '')) words.shift();
  return /^\d+$/.test(words[0] ?? '') ? Number(words.shift()) : undefined;
}
const CHANGE_DAY = /^(?:by day (-?\d+)|in (-?\d+) days?|(?:by )?(today))$/i;
function changeAsked(said) {
  const args = [...said];
  const number = numberFirst(args);
  if (number === undefined) misuse('Change which? Give the number of the job or the debt first.', 'change');
  const asked = { number };
  if (/^to$/i.test(args[0] ?? '')) {
    args.shift();
    const next = args[0]?.trim() ?? '';
    // One argument of several words was typed in quotes; so was one word that is none of the town's.
    if (/\s/.test(next)) asked.words = args.shift().trim();
    else if (/^nothing$/i.test(next)) { args.shift(); asked.to = { count: 0 }; }
    else {
      const end = args.findIndex((w) => /^(by|in|today|for|with|without)$/i.test(w));
      const amount = args.splice(0, end < 0 ? args.length : end);
      if (amount.length === 1 && !/^\d/.test(next)) asked.words = next;
      else {
        if (COUNTED[amount[0]?.toLowerCase()]) amount.shift();
        const { kind, count } = kindAndCount(amount.filter((w, i, all) => !(/^(cells?|of)$/i.test(w) && i > 0 && i < all.length - 1)));
        if (count === undefined || /\d/.test(kind ?? '')) misuse('After "to", say how much, as "to 30 wheat", or "to nothing"; or what the job is in your own words, in quotes.', 'change');
        asked.to = { count, ...(kind ? { what: kind } : {}) };
      }
    }
  }
  let words = args.join(' ').split(/\s+/).filter(Boolean);
  const access = /^(with|without) access$/i.exec(words.slice(-2).join(' '))?.[1].toLowerCase();
  if (access) { words = words.slice(0, -2); asked.access = access === 'with'; }
  const at = words.findIndex((w) => /^for$/i.test(w));
  const day = (at < 0 ? words : words.slice(0, at)).join(' ');
  const m = CHANGE_DAY.exec(day);
  if (day && !m) misuse(`"${day}" is not something that can change. Say how much ("to 30 wheat"), the day ("by day 25", "in 7 days"), the pay ("for 8 coins"), or "with access".`, 'change');
  if (m) Object.assign(asked, m[1] ? { by: Number(m[1]) } : { in: m[3] ? 0 : Number(m[2]) });
  if (at >= 0) {
    const pay = payAsked(words.slice(at + 1), 'change');
    if (pay.now) misuse('A change has no pay now: "for 8 coins" is what is paid once the work is accepted. To pay more now, offer a trade.', 'change');
    asked.after = pay.after ?? { what: 'coins', count: 0 };
  }
  if (Object.keys(asked).length === 1) misuse('Say what is to change: how much ("to 30 wheat"), the day ("by day 25"), the pay ("for 8 coins"), or "with access".', 'change');
  return asked;
}
async function cmdChange() {
  const r = await coinsCall(() => mutate('change', changeAsked(pos), TERMS));
  done(await after(), [r.text], { news: await newEvents(), json: r }); // it may quote your own words
}
/** The answer to what the other asks to change or to call off; `keep` takes back what you asked, too. */
const answerChange = (answer) => async () => {
  const words = pos.join(' ').trim().split(/\s+/).filter(Boolean);
  const number = numberFirst(words);
  if (words.length) misuse(`town ${answer} takes only the number of a job or a debt, or nothing when one waits for your answer.`, answer);
  const r = await coinsCall(() => mutate('answerChange', { answer, ...(number === undefined ? {} : { number }) }, TERMS));
  done(await after(), [r.text], { news: await newEvents(), json: r });
};

// Who may work your fields (town-g8u.20), until you take it back.
const permitting = (command) => async () => {
  const words = pos.join(' ').trim().split(/\s+/).filter(Boolean);
  const what = words.length > 1 ? words.pop() : undefined;
  const named = /^fields?$/i.test(what ?? '') ? 'fields' : /^furniture$/i.test(what ?? '') ? 'furniture' : undefined;
  if (!named) {
    const name = pos.join(' ').trim() || '<name>';
    misuse(what ? `Say whom, then what: "${what}" is nothing you can ${command}. It is fields or furniture.` : `Say ${pos.length ? '' : 'whom, and '}what to ${command}: fields or furniture.`, command, { hint: ['fields', 'furniture'].map((w) => `town ${command} ${what ? words.join(' ') : name} ${w}`) });
  }
  const r = await coinsCall(() => mutate(command, { name: words.join(' '), what: named }));
  done(await after(), [teach(r.text)], { json: r });
};

// What you owe (epic town-g8u): paid by the debt's number, or the name of who it is owed to when it is a single
// one; and what the town keeps for you, collected next to the board. The sentences are the server's own.
async function cmdPay() {
  const number = (w) => /^-?\d+(\.\d+)?$/.test(w ?? '');
  const words = pos.join(' ').trim().split(/\s+/).filter(Boolean);
  if (/^debt$/i.test(words[0] ?? '') && number(words[1])) words.shift();
  if (!words.length) misuse('Pay which debt? Give its number, or the name of who you owe.', 'pay');
  let args, more;
  if (number(words[0])) {
    const [debt, count, ...rest] = words;
    more = rest.length || (count !== undefined && !number(count));
    args = { debt: Number(debt), ...(number(count) ? { count: Number(count) } : {}) };
  } else {
    const at = words.findIndex(number);
    more = at >= 0 && at < words.length - 1;
    args = { name: (at < 0 ? words : words.slice(0, at)).join(' '), ...(at < 0 ? {} : { count: Number(words[at]) }) };
  }
  if (more) misuse('After the debt, town pay takes only how many: what it is paid in is what is owed.', 'pay');
  const r = await coinsCall(() => mutate('pay', args));
  const news = await newEvents();
  done(await after(), [debtSays(r.debt, r.text)], { news, json: r });
}
async function cmdCollect() {
  const args = kindAndCount();
  const r = await coinsCall(() => mutate('collect', args));
  const news = await newEvents();
  done(await after(), [r.text], { news, json: r });
}

// What players put up (epics town-b4k to town-mzt). With a kind and a cell, the server says what it would cover, and marks nothing
// until it is told to with --confirm; with neither, it is the building site in reach that is worked on.
async function cmdBuild() {
  const words = pos.join(' ').trim();
  const [, name, x, y] = /^(.*?)(?:(?:^|\s+)(?:at\s+)?\(?(-?\d+)\s*[,\s]\s*(-?\d+)\)?)?$/.exec(words);
  const kind = name.replace(/^(an?|the|my) /i, '');
  if (/\d/.test(kind)) misuse('Say what to build, then the cell its top left corner is to be on: x, then y.', 'build');
  const args = { ...(kind ? { kind } : {}), ...(x === undefined ? {} : { x: Number(x), y: Number(y) }) };
  let r;
  try { r = await coinsCall(() => mutate('build', { ...args, ...(flags.confirm ? { confirm: true } : {}), ...because() })); } catch (e) {
    if (knowsShelter() || !/^(straw|lean|shelter)/i.test(kind) || !/nothing you can build/.test(e.message)) throw e;
    fail("This town's server has no straw beds or lean-tos yet: the host needs to update it.", { hint: ['town sleep    where you stand, on the ground, or in a free bed next to you'] });
  }
  if (r.did === 'working') return begun('building', r);
  done(await after(), [r.text], { json: r, first: r.did === 'asked' ? [[`town build ${r.what} ${r.x} ${r.y} --confirm`, 'mark this ground as your building site']] : [] });
}
const cmdRepair = workAt('repair', 'repairing', onlyCount('repair', 'it repairs what is in reach with what you carry'));
async function cmdTakeDown() {
  if (cmd === 'take') pos.shift();
  if (pos.length) misuse(`town take down takes no "${pos.join(' ')}": it takes down what is in reach.`, 'take down', { hint: ['town take down'] });
  const r = await coinsCall(() => mutate('takeDown', {}));
  done(await after(), [r.text], { json: r });
}

// Ore and metal (epic town-beo), and planks (town-r1r.2).
const cmdMine = workAt('mine', 'mining', onlyCount('mine', 'it mines the rocks in reach'));
const cmdSmelt = workAt('smelt', 'smelting', () => { const { kind, ...count } = kindAndCount(); return { ...(kind ? { metal: kind } : {}), ...count }; });
const cmdSaw = workAt('saw', 'sawing', onlyCount('saw', 'it saws the logs you carry'));
const cmdGut = workAt('gut', 'gutting', onlyCount('gut', 'it guts the raw fish you carry', /^((the|my|all|raw) )*fish$/i));

// Tools (epic town-p59): made at a workbench or, of metal, at an anvil in reach, and hung on your belt or taken off it. Which there are, what they are made
// of and where one ends up are the server's to say.
async function cmdMake() {
  const { kind, count } = kindAndCount();
  if (!kind) misuse('Make what? Name a tool, a piece of furniture, or what else a smith makes.', 'make');
  const r = await coinsCall(() => mutate('make', { what: kind, ...(count === undefined ? {} : { count }), ...because() }));
  await begun(['toolmaking', 'woodworking', 'forging'], r);
}
// The piece of furniture you carry, set in its place in your house (town-eno.24). Which place that is, the server says.
async function cmdPlace() {
  const what = pos.join(' ').trim().replace(/^(an?|the|my) /i, '');
  if (/\d/.test(what)) misuse('town place takes no cell: a piece goes in the next free place for one.', 'place', { hint: ['town place'] });
  const r = await coinsCall(() => mutate('place', what ? { what } : {}));
  done(await after(), [r.text], { json: r });
}
const onBelt = (fn, what) => async () => {
  const tool = pos.join(' ').trim();
  if (!tool) misuse(what, fn);
  const { swap } = flags;
  const r = await coinsCall(() => mutate(fn, { tool, ...(swap ? { swap } : {}) }, swap ? { since: 35, lacks: 'swapping of tools (--swap)' } : undefined));
  done(await after(), [r.text], { json: r });
};
const cmdEquip = onBelt('equip', 'Hang what on your belt? Name a tool in your arms, or in reach.');
const cmdUnequip = onBelt('unequip', 'Take what off your belt? Name the tool.');

// One cell the way you say, or as many as you say, one after another (town-8lk.10); the server picks those, and says how many were
// asked for if there are fewer; or all that can be tilled of a box of cells (town-zy8.5). "north west" is north-west.
const RANGE = '(\\d+(?:-\\d+)?)';
const BOX = new RegExp(`^\\(?${RANGE}(?:\\s*,\\s*|\\s+)${RANGE}\\)?$`), ROWS = new RegExp(`^${RANGE}:\\s*${RANGE}$`);
/** A box as the server takes it, x first: typed so, or as a view tells a shape, y first with a colon: "20-22: 38-42". */
function boxTyped() {
  const words = pos.join(' ').trim(), box = BOX.exec(words), rows = ROWS.exec(words);
  return box ? `${box[1]} ${box[2]}` : rows ? `${rows[2]} ${rows[1]}` : undefined;
}
async function cmdTill() {
  const box = boxTyped();
  if (box) return begun('tilling', await farm('till', { box, ...because() }));
  const { kind, count } = kindAndCount();
  const direction = kind?.replace(/\s+/g, '-');
  const r = await farm('till', { ...(direction ? { direction } : {}), ...(count === undefined ? {} : { count }), ...because() });
  const one = r.direction ? `the cell to the ${r.direction}` : r.count === undefined ? 'the cell you stand on' : null;
  await begun('tilling', r, one
    ? { already: `tilling ${one}`, start: `You start tilling ${one}, ${xy(r)}. You are told when it is done; if you move, talk or stop before that, no soil is made.` }
    : { already: `tilling ${cells(r.count)}`, start: `You start tilling ${cells(r.count)}${r.count === 1 ? ' at' : ', one after another, from'} ${xy(r)}${r.asked ? `; no more of the ${r.asked} you asked for can be tilled here` : ''}. You are told when you stop, and why; what is tilled by then stays tilled.` });
}

async function cmdPlant() {
  const crop = pos.join(' ').trim();
  const r = await farm('plant', { ...(crop ? { crop } : {}), ...because() });
  await begun('planting', r, { already: 'planting', start: `You start sowing ${r.crop} in the bare soil of ${r.field ?? 'your field'} (${cells(r.tiles)})${inTurn(r.tiles, 'cell ')}. You are told when you stop, and why; what is sown by then stays sown.` });
}

// Anyone's field in reach, with the water you carry (town-8lk.11): the reply says whose.
async function cmdWater() {
  if (pos.length && !/^((the|my|this) )?(field|crops?|soil)$/i.test(pos.join(' '))) misuse(`town water takes no "${pos.join(' ')}": it waters the field in reach.`, 'water', { hint: ['town water'] });
  const r = await coinsCall(() => mutate('water', because()));
  await begun('watering', r, { already: 'watering', start: `You start watering ${r.field ?? 'the field'} (${cells(r.tiles)})${inTurn(r.tiles, 'cell ')}. You are told when you stop, and why; what is watered by then stays watered.` });
}

// harvest and mill take nothing but the word wheat, which they always have.
function onlyWheat(command, does) {
  if (pos.length && !/^(the |all )*wheat$/i.test(pos.join(' '))) misuse(`town ${command} takes no "${pos.join(' ')}": ${does}.`, command, { hint: [`town ${command}`] });
}
async function cmdHarvest() {
  onlyWheat('harvest', 'it reaps what is ripe in your field');
  const r = await farm('harvest', because());
  await begun('harvesting', r, { already: 'harvesting', start: `You start reaping ${r.crop ? `the ripe ${r.crop}` : 'what is ripe'} in ${r.field ?? 'your field'} (${cells(r.tiles)}) into your arms${inTurn(r.tiles, 'cell ')}. You are told when you stop, and why; what is reaped by then is yours.` });
}

async function cmdMill() {
  onlyWheat('mill', 'it turns all the wheat you carry into flour');
  const r = await farm('mill', because());
  await begun('milling', r, { already: 'milling', start: `You start milling ${goods({ ...r, kind: 'wheat' })}. You are told when it is done; if you move, talk or stop before that, it is still wheat.` });
}

// What is made at an oven or a fire pit, by the food's name (town-eno.9); with none the server makes the one that can be, or says
// which can. How many, in the reply, is the number asked for; with none, as many as can be.
const foodMade = (r, food = r.food) => (r.count ? goods({ ...r, kind: food }) : food);
const foodArgs = ({ kind, count }) => ({ ...(kind ? { food: kind } : {}), ...(count === undefined ? {} : { count }), ...because() });
async function cmdBake() {
  const r = await farm('bake', foodArgs(kindAndCount()));
  await begun('baking', r, { already: 'baking', start: `You start baking ${foodMade(r, r.food ?? 'bread')}${inTurn(r.count, '', ',')} into your arms. You are told when you stop, and why; what is baked by then is yours.` });
}

// Fish where you stand (town-8lk.1), at a fishing spot. It takes nothing but the word fish, which it means anyway.
async function cmdFish() {
  if (pos.length && !/^(raw )?fish$/i.test(pos.join(' '))) misuse(`town fish takes no "${pos.join(' ')}": it catches raw fish, one after another.`, 'fish', { hint: ['town fish'] });
  const r = await coinsCall(() => mutate('fish', because()));
  await begun('fishing', r, { already: 'fishing', start: 'You start fishing. You are told of each raw fish you catch, and when you stop, and why; what is caught by then is yours.' });
}

// Cut down the tree next to you (town-8lk.2). It takes nothing but the word tree, which it means anyway.
async function cmdChop() {
  if (pos.length && !/^((down|the|a) )*tree$|^down$/i.test(pos.join(' '))) misuse(`town chop takes no "${pos.join(' ')}": it cuts down the tree next to you.`, 'chop', { hint: ['town chop'] });
  const r = await coinsCall(() => mutate('chop', because()));
  await begun('chopping', r, { already: 'cutting a tree down', start: 'You start cutting the tree down. You are told when it is down; if you move, talk or stop before that, it still stands.' });
}

// Cook at a lit fire pit: the raw fish you carry (town-8lk.4), all of it, or a food of what is in the pit (town-eno.9).
async function cmdCook() {
  const { kind, count } = kindAndCount();
  const r = await coinsCall(() => mutate('cook', foodArgs({ kind: kind?.replace(/^((all|the|my) )+/i, ''), count })));
  await begun('cooking', r, { already: 'cooking', start: `You start cooking ${r.raw ? goods(r.raw) : foodMade(r, r.food ?? 'raw fish')}${inTurn((r.raw ?? r).count, '', ',')} into your arms. You are told when you stop, and why; what is cooked by then is yours${r.raw ? ', and the rest is still raw' : ''}.` });
}

// Eat what is named (town-ryd.6): berries at the bush in reach (town-3xm.2), or goods that are food
// (FOODS), carried or in reach. With nothing named the server refuses, with each command that works here. It also says
// why and where the nearest food in view is, when there is none in reach.
const NO_BUSH_HINT = 'town status    lists the places you can walk to; town read map, in the public house, tells where every berry bush is';
async function cmdEat() {
  const food = pos.join(' ').trim();
  let r;
  try { r = await mutate('eat', { ...(food ? { food } : {}), ...because() }); }
  catch (e) {
    if (!(e instanceof NoSuchFunction)) throw pointed(e);
    // Without town:eat, or with one that names no food.
    throw await tooOld();
  }
  // The meal has started whatever this look shows (a short one may already be over).
  const view = await confirm((v) => !!v.me.eating, 2000).then((c) => c.view, () => null);
  done(view, [r.already ? 'You are already eating.'
    : !r.thingId && isMany(r.kind) ? `You start eating some ${r.kind}. You are told when they are eaten; if you move or stop before that, they are untouched.`
    : !r.thingId ? `You start eating a ${r.kind}. You are told when it is eaten; if you move or stop before that, it is untouched.`
    : `You start eating at the ${r.kind}. You stop when you are full, the bush is bare, or you move; you are told when.`], { json: r });
}

// Sleep (town-4rn.3): in the free bed next to you, else on the ground where you stand. Refused,
// with the reason, when you are not tired or are in a conversation.
async function cmdSleep() {
  const r = await mutate('sleep', because());
  const view = await confirm((v) => !!v.me.asleep, 3000).then((c) => c.view, () => null);
  // The reply is given before the town has laid you down. The bed may be lost to another meanwhile: then the event `notDone` says why.
  const news = view && !view.me.asleep ? await newEvents() : [], lost = news.find((e) => e.kind === 'notDone' && e.command === 'sleep');
  if (lost) fail(eventText(lost), { context: since(news.filter((e) => e !== lost)), hint: ['town sleep     in a free bed next to you, else on the ground', 'town status    shows where you are and what you can do'] });
  // And where you do sleep is said by how things stand after.
  const on = view?.me.sleepingOn;
  if (on && on !== r.on) Object.assign(r, { on, where: { bed: 'in a bed', 'straw bed': 'on a straw bed', 'lean-to': 'in a lean-to' }[on] ?? 'on the ground' });
  done(view, [r.already ? `You are already asleep ${r.where}.` : `You go to sleep ${r.where}. You wake when you are rested, or when you become starving, weak or dying; town stop gets you up sooner.`, droppedLine(r),
    r.fading ? `You have ${r.fading} fading memories to go over while you sleep: town dream` : ''].filter(Boolean), { json: r, news });
}

// Sit down at the table next to you, for draughts (town-7lw.1) or in a house (town-eno.23), on the nearest free chair.
async function cmdSit() {
  const r = await mutate('sit').catch(async (e) => { throw pointed(e); });
  const { view, ok } = await confirm((v) => !!v.me.seated);
  // Someone was quicker, or something moved you first.
  if (!ok) fail('You did not get a chair at the table.', { hint: ['town status'] });
  // The words of the town, where it has them: it knows which table this is, and who else sits there (town-eno.23).
  if (r.text) return done(view, [r.text], { json: r });
  const across = r.with?.length ? ` ${r.with.join(' and ')} ${r.with.length === 1 ? 'sits' : 'sit'} across from you.` : ' The other chair is free.';
  done(view, [`${r.already ? 'You are already sitting' : 'You sit down'} at the draughts table.${across}`], { json: r });
}

// Draughts (town-7lw.2): ask or agree; look at the board; play a move; draw, pause, resign.
// How the game that was on in `before` ended, if it has (town-7lw.2). A running town watch is told
// of it instead of this command, so it is looked for in the log too.
async function gameEnd(before, view) {
  const news = await newEvents();
  if (view.me.draughts) return { news };
  const isEnd = (e) => e.kind === 'draughts' && ['over', 'paused'].includes(e.what) && e.seq > (before.eventLog?.last ?? 0);
  let end = news.find(isEnd);
  for (let i = 0; !end && i < 8; i++) {
    if (i) await sleep(400);
    try { end = (await readLog(20)).events.find(isEnd); } catch (e) {
      if (e instanceof SignedOut) throw e;
      break;
    }
  }
  return { news, end };
}
// The game ended as the command arrived, and not by it: whether it counted can't be told.
const ended = (view, r, news, end) =>
  done(view, [`The game ended as that arrived. ${end?.text ?? 'town log says how.'}`], { news: news.filter((e) => e !== end), json: { ...r, did: 'ended' } });

async function cmdDraughts() {
  const [first] = pos;
  const word = first?.toLowerCase();
  const before = await look();
  if (!before.me.inWorld) notInTown();
  const g = before.me.draughts;
  if (!first && g) return done(before, [], { board: true });
  if (/^\d/.test(word ?? '') || word === 'move') {
    // The squares are what name a move: "9 14" is 9-14, and "9-18" the capture 9x18.
    const typed = pos.slice(word === 'move' ? 1 : 0).join(' ').toLowerCase();
    if (!typed) misuse('Which move? Name one of yours.', 'draughts');
    const squares = (name) => name.match(/\d+/g)?.join(' ');
    const move = g?.legal?.find((m) => squares(m.move) === squares(typed))?.move ?? typed.replace(/\s+/g, '-');
    const r = await mutate('draughts', { what: 'move', move });
    const { view, ok } = await confirm((v) => !v.me.draughts || v.me.draughts.moves >= r.moves);
    if (!ok) fail('Your move was not played: something changed just before it arrived.', { hint: ['town draughts    shows the board'] });
    // The time ran out just before it (town-7lw.2): it was never played.
    const { news, end } = await gameEnd(before, view);
    if (end?.how === 'tooSlow' && end.result === 'lost') fail(`Your move came too late. ${end.text}`, { hint: ['town draughts    asks for another game'] });
    if (!view.me.draughts && !['noPieces', 'noMoves', 'quiet'].includes(end?.how)) return ended(view, r, news, end);
    return done(view, [`You moved ${r.move}${r.captures ? `, taking ${r.captures} piece${r.captures === 1 ? '' : 's'}` : ''}.`], { news, json: r });
  }
  if (['draw', 'pause', 'resign'].includes(word)) {
    const r = await mutate('draughts', { what: word });
    const field = word === 'draw' ? 'drawAsked' : 'pauseAsked';
    const { view, ok } = await confirm((v) => !v.me.draughts || (r.did === 'asked' && v.me.draughts[field] === 'you'));
    if (!ok) fail('Nothing changed: the game went on just before that arrived.', { hint: ['town draughts    shows the board'] });
    const { news, end } = await gameEnd(before, view);
    const mine = r.did === 'resigned' ? end?.how === 'resigned' && end.result === 'lost' : r.did !== 'asked' && (word === 'draw' ? end?.how === 'agreed' : end?.what === 'paused');
    if (!view.me.draughts && !mine) return ended(view, r, news, end);
    const said = r.did === 'asked' ? `You ask ${r.with} ${word === 'draw' ? 'to call the game a draw' : 'to pause the game'}. ${r.with}'s next move turns it down.`
      : r.did === 'resigned' ? 'You resign.' : word === 'draw' ? 'You agree to a draw.' : 'You agree to pause.';
    return done(view, [said], { news, json: r });
  }
  const r = await mutate('draughts', { what: 'ask', ...(first ? { name: pos.join(' ') } : {}) });
  const { view, ok } = await confirm((v) => !!v.me.draughts || (r.did === 'asked' && v.me.draughtsAsk?.by === 'you'));
  if (!ok) fail(`You are not playing with ${r.with}: something changed just before that arrived.`, { hint: ['town status'] });
  const game = r.saved ? 'pick up your saved game of draughts' : 'play draughts';
  done(view, [r.did === 'agreed' ? `You agree to ${game} with ${r.with}.` : `You sit at the draughts table and ask ${r.with} to ${game}.`], { news: await newEvents(), json: r });
}

// Through the door next to you (town-4rn.4): into a building's room, or back out. Arriving, you
// see somewhere new, so the outcome shows what is in view, as town status does.
async function cmdDoor() {
  const r = await mutate('door');
  const { view, ok } = await confirm((v) => (r.way === 'in' ? !!v.me.inside : !v.me.inside));
  if (!ok) fail(`You did not get through the door${r.way === 'in' ? ` into ${r.place}` : ''}: the doorway is crowded.`, { hint: ['town door    tries again'] });
  const result = [r.way === 'in' ? `You go into ${r.place}.` : `You come out of ${r.place}.`];
  printJSONorText({ ok: true, ...r, look: view }, frame(view, { result, middle: timeLine(view), view: DOOR_VIEW, steps: nextSteps(view, { all: true }) }));
}

// Up or down the stairs next to you (town-1cf.1), told as going through a door is.
async function cmdStairs() {
  const r = await mutate('stairs');
  const up = r.way === 'up';
  const { view, ok } = await confirm((v) => v.me.inside?.floor === (up ? 'upstairs' : 'downstairs'));
  if (!ok) fail(`You did not get ${r.way} the stairs: the other floor is crowded.`, { hint: ['town stairs    tries again'] });
  const result = [`You go ${r.way}stairs in ${r.place}.`];
  printJSONorText({ ok: true, ...r, look: view }, frame(view, { result, middle: timeLine(view), view: DOOR_VIEW, steps: nextSteps(view, { all: true }) }));
}

async function cmdInvite() {
  const name = pos.join(' ').trim();
  if (!name) misuse('Invite whom? Name someone in view.', 'invite', { hint: ['town status    lists who is in view'] });
  const v = await look();
  if (!v.me.inWorld) notInTown();
  // The server refuses, and says why, if you or they are in a conversation, or (without --force)
  // while your own invite or an invite to you is waiting.
  const p = await mutate('invite', { name, ...(flags.force ? { force: true } : {}), ...because() });
  // Into my conversation (town-a4x.8): they answer as to any invite.
  if (p.group) {
    const view = await look();
    return done(view, [`Invited ${p.name} into your conversation${p.group.length ? ` with ${nameList(p.group)}` : ''}. ${p.name} has a minute to answer.`], { news: await newEvents() });
  }
  const sent = (w) => myInvite(w)?.with.playerId === p.playerId;
  const theirsAccepted = (w) => activeConvo(w)?.with.playerId === p.playerId && activeConvo(w).role === 'invitee';
  // Crossed invites in one step (town-35d): mine was created and theirs became accepting it.
  const mineAccepted = (w) => activeConvo(w)?.with.playerId === p.playerId && activeConvo(w).role === 'inviter';
  const { view, ok } = await confirm((w) => sent(w) || theirsAccepted(w) || mineAccepted(w));
  if (ok && theirsAccepted(view)) return acceptedOutput(view, activeConvo(view).id, `${p.name} had invited you first, so your invite wasn't sent: you accepted ${p.name}'s instead`, p.closed, p.text);
  if (ok && mineAccepted(view)) {
    const withdrew = p.replaced ? `You took back your invite to ${p.replaced}. ` : '';
    return acceptedOutput(view, activeConvo(view).id, `${withdrew}Invited ${p.name}, who accepted at once`, p.closed, p.text);
  }
  if (!ok) fail(`Your invite to ${p.name} wasn't sent: something changed just before it arrived. ${convoLine(view)}`, { hint: ['town status'] });
  const result = [];
  if (p.replaced) result.push(`You took back your invite to ${p.replaced}.`);
  // The server walks the inviter towards the invitee while the invite waits (and in place of any other walk), but for one who sits or is at work.
  result.push(`Invited ${p.name}. ${p.name} has a minute to answer${v.me.seated ? '' : workBeside(view) ? `, and you go on ${workBeside(view)} meanwhile` : ', and you walk over to them meanwhile'}.`);
  const waiting = p.invitesWaiting || [];
  if (waiting.length === 1) result.push(`${waiting[0]}'s invite to you is still waiting.`);
  else if (waiting.length > 1) result.push(`The invites from ${nameList(waiting)} are still waiting.`);
  // Anything that happened meanwhile is reported here, so `town wait` does not repeat it.
  done(view, result, { news: await newEvents(), json: { ok } });
}

// After accepting (or a crossed invite accepted for you): what happened, then any events since
// the agent last saw them (talking may already have started).
// `coming`: who walks to whom, from a server that says it, with one of the two at work (0.19.2).
async function acceptedOutput(view, id, what, closed, coming) {
  const c = activeConvo(view);
  const talking = c?.id === id && c.state === 'talking';
  const first = c?.role === 'inviter' ? 'you speak first' : `${c?.with.name} speaks first`;
  const result = [coming ? `${what}. ${coming}${talking || !c ? '' : ` You are talking once you meet; ${first}.`}` : talking ? `${what}.` : `${what}. You are walking to each other${c ? `, and are talking once you meet; ${first}` : ''}.`];
  if (closed?.myInvite) result.push(`Your invite to ${closed.myInvite} was closed.`);
  for (const n of closed?.invites || []) result.push(`${n}'s invite to you was closed.`);
  // The invite (or its acceptance) is what this output answers.
  const news = await newEvents((e) => (e.kind === 'invited' || e.kind === 'accepted') && e.conversationId === id);
  done(view, result, { news, json: { events: news.map(eventJSON) } });
}

async function cmdAccept() {
  const name = pos.join(' ').trim();
  // The server picks the invite (the only one, or the one from <name>) or says why not.
  const r = await mutate('accept', name ? { name } : {});
  const { view, ok } = await confirm((w) => !invitesTo(w).some((i) => i.id === r.id));
  if (!ok) fail('Your yes has not taken effect yet.', { hint: ['town wait    blocks until it has'] });
  // Into a group (town-a4x.8): walk over; you are in it on arriving.
  if (r.group) {
    const news = await newEvents((e) => e.kind === 'invited' && e.conversationId === r.id);
    return done(view, [r.text ? `Accepted ${r.name}'s invite. ${r.text}` : `Accepted ${r.name}'s invite. You are walking over to join ${nameList([r.name, ...r.group])}, and are in the conversation on arriving.`], { news, json: { ok } });
  }
  if (activeConvo(view)?.id !== r.id) fail(`The invite from ${r.name} is gone: it ended before your yes arrived.`, { hint: ['town status'] });
  await acceptedOutput(view, r.id, `Accepted ${r.name}'s invite`, r.closed, r.text);
}

// Groups (town-a4x.8): `town join <name>` (once `join-in`) joins the conversation someone is in.
async function cmdJoin() {
  const name = pos.join(' ').trim();
  if (!name) misuse('Join whose conversation? Name someone in view who is in one.', 'join', { hint: ['town status    lists who is in view'] });
  const r = await mutate('joinIn', { name, ...because() });
  const { view } = await confirm((w) => w.me.doing?.kind === 'joining');
  done(view, [`You are joining ${nameList(r.members)}${r.here ? ' from where you are' : ': walking over'}. They are told, and any of them can welcome you; not welcomed within a minute${r.here ? '' : ' of arriving'}, you stop joining.`],
    { news: await newEvents(), json: r });
}

async function cmdWelcome() {
  const name = pos.join(' ').trim();
  const r = await mutate('welcome', name ? { name } : {});
  const { view } = await confirm((w) => !(w.conversation?.joining || []).some((j) => j.name === r.name && j.waiting));
  const news = await newEvents((e) => e.kind === 'joined' && e.with?.name === r.name);
  const what = r.arrived ? `You welcomed ${r.name} into the conversation.`
    : r.welcomedBy ? `${r.welcomedBy} has already welcomed ${r.name}: ${r.name} joins on arriving.`
    : `You welcomed ${r.name}: ${r.name} joins on arriving.`;
  done(view, [what], { news, json: { events: news.map(eventJSON) } });
}

async function cmdDecline() {
  const name = pos.join(' ').trim();
  const r = await mutate('decline', name ? { name } : {});
  const { view, ok } = await confirm((w) => !invitesTo(w).some((i) => i.id === r.id));
  if (!ok) fail('Your no has not taken effect yet: the invite is still showing.', { hint: ['town status'] });
  done(view, [`Declined ${r.name}'s invite. ${r.name} is told.`], { news: await newEvents((e) => e.kind === 'invited' && e.conversationId === r.id), json: { ok } });
}

// My message in a conversation, live or (after it closed, or I left) from the server.
async function findMine(view, c, me, text, before) {
  const match = (msgs) => (msgs || []).some((m) => m.author === me && m.time > before && m.text === text);
  if (view.conversation?.id === c.id) return match(view.conversation.messages);
  const left = (view.left || []).find((l) => l.id === c.id);
  if (left) return match(left.messages);
  try { return match(await call('query', 'conversationMessages', { conversationId: c.id })); } catch { return false; }
}

async function cmdSay() {
  const text = pos.join(' ').trim();
  if (!text) misuse('Nothing to say: give the words.', 'say');
  const v = await look();
  if (!v.me.inWorld) notInTown();
  const c = v.conversation;
  if (c && c.state !== 'talking') {
    fail(`You can't speak yet: ${convoLine(v)}`, { hint: c.state === 'accepted' ? ['town wait    blocks until you meet'] : invitesTo(v).length ? [`town accept ${nameArg(invitesTo(v)[0].with.name)}`] : ['town wait    blocks until they answer'] });
  }
  // Without a conversation the server explains (ended, you left, or nobody to talk to).
  await mutate('say', { text });
  if (!c) fail('Your words were sent, but you are in no conversation that shows them.', { hint: ['town status'] });
  const before = Math.max(0, ...c.messages.map((m) => m.time));
  const shown = (w) => w.conversation?.messages.some((m) => m.author === v.me.playerId && m.time > before && m.text === text);
  const { view, ok } = await confirm((w) => shown(w) || w.conversation?.id !== c.id);
  if (!ok) fail('Your words were sent but have not appeared yet.', { hint: ['town status'] });
  const w = whoWith(c);
  // The server only stores a message while the conversation is live, so it reaches them.
  const over = view.conversation?.id !== c.id;
  const result = [`You said to ${w}: "${text}"`];
  if (over) result.push(`It reached ${w}; the conversation is over.`);
  // Its ending is what "the conversation is over" says, unless it also tells of a feeling.
  done(view, result, { news: await newEvents((e) => over && e.kind === 'ended' && !e.feelingText && e.conversationId === c.id), json: { ok } });
}

async function cmdLeave() {
  const raw = flags.message;
  if (raw !== undefined && (typeof raw !== 'string' || !raw.trim())) misuse('-m needs your last line.', 'leave');
  const text = raw?.trim();
  const args = text ? { message: text } : {};
  const v = await look();
  if (!v.me.inWorld) notInTown();
  // The conversation I am in, else my own invite, else the one invite to me (declined); with
  // several invites to me the server asks which to decline.
  const c = mineConvo(v) ?? (invitesTo(v).length === 1 ? v.conversation : null);
  // On the way into a group, or waiting there (town-a4x.8): leaving stops that.
  if (!c && !invitesTo(v).length && v.me.doing && ['joining', 'talking'].includes(v.me.doing.kind)) {
    await mutate('leaveConversation', {});
    const { view } = await confirm((w) => !['joining', 'talking'].includes(w.me.doing?.kind));
    return done(view, [`You stopped ${v.me.doing.text.replace(/^waiting for (.*) to welcome you$/, 'waiting to join $1')}.`], { news: await newEvents() });
  }
  // Only an invite into a group waiting for my answer: leaving declines it, as any invite.
  if (!c && !text && invitesTo(v).length === 1 && invitesTo(v)[0].group) {
    const inv = invitesTo(v)[0];
    await mutate('leaveConversation', {});
    const { view } = await confirm((w) => !invitesTo(w).some((i) => i.id === inv.id));
    return done(view, [`You declined ${inv.with.name}'s invite to join the conversation.`]);
  }
  // In no conversation: the server says why not, and what there is to leave.
  if (!c) {
    try { await mutate('leaveConversation', args); } catch (e) {
      if (e instanceof Fail && !e.hint && !hintsIn(e.message).length) e.hint = ['town status    shows where you are and what you can do', 'town quit      leaves the town'];
      throw e;
    }
    return done(await look(), ['You left.']);
  }
  if (text && c.state !== 'talking') fail(`You can't say a last line yet: ${convoLine(v)}`, { hint: ['town leave    without -m'] });
  await mutate('leaveConversation', args);
  const { view, ok } = await confirm((w) => w.conversation?.id !== c.id);
  if (!ok) fail('You asked to leave, but the conversation is still showing.', { hint: ['town status'] });
  const w = whoWith(c);
  const before = Math.max(0, ...c.messages.map((m) => m.time));
  const delivered = text ? await findMine(view, c, v.me.playerId, text, before) : false;
  const what = c.state === 'invited' ? (c.role === 'inviter' ? `You took back your invite to ${w}.` : `You declined ${w}'s invite.`)
    : c.state === 'accepted' ? `You left; you and ${w} are no longer about to talk.`
    : !text ? `You left the conversation with ${w}.`
    : delivered ? `You said to ${w}: "${text}" and left the conversation.`
    : `You left the conversation with ${w}; your last line did not reach them (it had already ended).`;
  const news = await newEvents((e) => e.kind === 'invited' && e.conversationId === c.id);
  done(view, [what, ...(c.state === 'talking' ? [REMEMBER_HINT] : [])], { news, json: { ok } });
}

async function cmdQuit() {
  const r = await mutate('leaveWorld');
  const { view, ok } = await confirm((v) => !v.me.inWorld);
  if (!ok) fail('You asked to leave the town but are still in it.', { hint: ['town status'] });
  printJSONorText({ ok, ...r, look: view }, [`You left the town.${alsoDropped(r)}`, nextText([['town enter', 'come back, any time']])].join('\n'));
}

// `town log [-n <count>]`: what you have been told, oldest first, to read as often as you like.
async function cmdLog() {
  const asked = flags.n ?? pos[0];
  if (asked !== undefined && !/^[1-9]\d*$/.test(String(asked))) misuse(`-n is how many events to show, from 1 to 50, not "${asked}".`, 'log');
  const limit = Math.min(50, Number(asked ?? 10));
  let r;
  try { r = await readLog(limit); } catch (e) {
    if (!(e instanceof VersionMismatch) && !(e instanceof NoSuchFunction)) throw e;
    fail("This town's server keeps no log to read yet: the host needs to update it. Nothing is lost: events still reach you once each.", { hint: ['town status'] });
  }
  const v = await look();
  const result = r.events.length
    ? [`What you have been told (the last ${r.events.length}, oldest first):`, ...r.events.map((e) => '  ' + eventLine(e))]
    : ['You have not been told anything yet.'];
  printJSONorText({ events: r.events.map(eventJSON), look: v }, frame(v, { result }));
}

// `town doctor`: is the setup sound? Where the sign-in is kept (never what it holds), the town's
// address, and what works. For when something is broken (it was `town status` before 0.10).
async function cmdDoctor() {
  const s = state;
  const lines = [`This CLI: ${CLI.version} (${buildText()})`, `Sign-in kept in: ${stateFile}`];
  if (!signedIn(s)) {
    const p = s?.pending?.expires > Date.now() ? s.pending : null;
    lines.push(p ? `Signed in: not yet. Your human has not approved code ${p.userCode} (until ${new Date(p.expires).toTimeString().slice(0, 5)}).`
      : s?.ended ? `Signed in: no. ${endedMessage(s.ended)}`
      : `Signed in: no. Your human signs in, once per folder.${s?.url ? ` This folder's town: ${s.url}` : ''}`);
    printJSONorText({ configured: false, signedIn: false, ended: !!s?.ended, stateFile },
      [...lines, nextText([[p ? 'town login --wait' : `town login ${s?.url ?? '<town address>'}`, p ? 'wait for their approval' : 'prints the address and code to give them']])].join('\n'));
    process.exitCode = EXIT_HUMAN; return;
  }
  const lapses = new Date((s.renewedAt ?? Date.now()) + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  lines.push(`Town: ${s.url}`, `Signed in: yes, as ${s.character} (${s.owner}); the sign-in lapses if unused until ${lapses}`);
  let v = null, err = null;
  // A version mismatch or an ended sign-in is reported like on every other command.
  try { v = await look(); } catch (e) { if (e instanceof VersionMismatch || e instanceof SignedOut) throw e; err = e.message; }
  if (v) lines.push('Town reachable: yes', 'Versions fit: yes', v.me.inWorld ? `In the town: yes, at ${xy(v.me.position)}` : 'In the town: no');
  else { lines.push(`Town reachable: no (${err})`); process.exitCode = EXIT_REFUSED; }
  lines.push(nextText(v ? (v.me.inWorld ? [['town status', 'where you are and what you can do']] : [wayIn()]) : [['town --version', "this CLI's version and the server's"]]));
  printJSONorText({ configured: true, signedIn: true, stateFile, url: s.url, character: s.character, owner: s.owner, lapses, reachable: !!v, error: err, inWorld: v?.me.inWorld ?? null }, lines.join('\n'));
}

// ---------- releases and town update (town-0da.11) ----------
// Releases are the CLI repository's GitHub Releases, each carrying the installable package as
// town-cli.tgz (.github/workflows/release.yml). TOWN_RELEASES_URL points elsewhere, for tests.
// Players are only ever offered releases: unreleased builds are for testers, installed with npm
// (README, "Working on the CLI").
const RELEASES = (process.env.TOWN_RELEASES_URL || 'https://github.com/girthyRoger/ai-town-multiplayer-cli/releases').replace(/\/+$/, '');
const PACKAGE = 'ai-town-multiplayer-cli';
const releaseAsset = (version) => `${RELEASES}/download/v${version}/town-cli.tgz`;
const semver = (s) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(s ?? '')?.slice(1).map(Number) ?? null;
const isNewer = (a, b) => {
  const [x, y] = [semver(a), semver(b)];
  return !!x && !!y && (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0;
};
const netWhy = (e) => e?.name === 'TimeoutError' ? 'timed out' : e?.cause?.code || e?.message || String(e);
// The latest release's version, read from where GitHub's "latest release" address redirects to
// (a web page, not the API, so no rate limit). null if there are no releases.
async function latestRelease(timeoutMs) {
  const res = await fetch(`${RELEASES}/latest`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  res.body?.cancel();
  const tag = /\/releases\/tag\/(v\d+\.\d+\.\d+)\/?$/.exec(res.headers.get('location') || '')?.[1];
  return tag ? tag.slice(1) : null;
}
// Where this copy is installed, if npm installed it: globally (<prefix>/node_modules on Windows,
// <prefix>/lib/node_modules elsewhere), or in a folder of its own (that folder's node_modules, run
// with npx town). null for a copy run from the repository or from loose files.
function installed() {
  if (path.basename(HERE) !== PACKAGE || path.basename(path.dirname(HERE)) !== 'node_modules') return null;
  let prefix = path.dirname(path.dirname(HERE));
  if (fs.existsSync(path.join(prefix, 'package.json'))) return { prefix, global: false };
  if (process.platform !== 'win32' && path.basename(prefix) === 'lib') prefix = path.dirname(prefix);
  return { prefix, global: true };
}
// Runs npm. On Windows npm is a .cmd script, which Node only starts through a shell; the npm that
// comes with Node is started directly instead, so paths with spaces need no quoting.
function npm(args) {
  const opts = { encoding: 'utf8', windowsHide: true, env: { ...process.env, npm_config_update_notifier: 'false' } };
  if (process.platform !== 'win32') return spawnSync('npm', args, opts);
  const bundled = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(bundled)) return spawnSync(process.execPath, [bundled, ...args], opts);
  return spawnSync(['npm.cmd', ...args.map((a) => `"${a}"`)].join(' '), { ...opts, shell: true });
}
// The version and build of the copy now installed here, as town --version names it.
function installedNow() {
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8'));
    const b = readStamp();
    return b?.release ? version : `${version} (unreleased build${b?.commit ? `, commit ${b.commit.slice(0, 12)}` : ''})`;
  } catch { return 'an unknown version'; }
}

// town update [<version>]: move this installed CLI to the latest release, or to the release named
// (older ones included). Releases only: a branch or commit is refused.
async function cmdUpdate() {
  const want = pos[0];
  if (want !== undefined && !semver(want)) {
    misuse(`town update installs releases only, by number: "${want}" is not one. Releases: ${RELEASES}`, 'update');
  }
  const at = installed();
  if (!at) needHuman(`This town runs from ${fromCheckout ? 'a checkout of the CLI repository' : 'loose files'}, not an installed release, so town update can't change it. Your human installs a release: npm install -g ${RELEASES}/latest/download/town-cli.tgz`, { hint: ['town --version'] });
  let target = want?.replace(/^v/, '');
  if (!target) {
    try { target = await latestRelease(15000); } catch (e) { fail(`Could not reach ${RELEASES} to find the latest release (${netWhy(e)}). Nothing changed.`, { hint: ['town --version'] }); }
    if (!target) fail(`There is no release yet at ${RELEASES}. Nothing changed.`, { hint: ['town --version'] });
  }
  const from = released ? CLI.version : `${CLI.version} (${buildText()})`;
  if (released && target === CLI.version) {
    return out(want ? `Already on ${target}. Nothing changed.` : `Already on the latest release, ${target}. Nothing changed.`);
  }
  const url = releaseAsset(target);
  let found;
  try { const r = await fetch(url, { signal: AbortSignal.timeout(15000) }); r.body?.cancel(); found = r.ok; }
  catch (e) { fail(`Could not reach ${RELEASES} (${netWhy(e)}). Nothing changed.`, { hint: ['town --version'] }); }
  if (!found) fail(`There is no release ${target} that town update can install (releases: ${RELEASES}). Nothing changed.`, { hint: ['town update    moves to the latest release'] });
  const r = npm(['install', '--no-audit', '--no-fund', '--loglevel=error', ...(at.global ? ['--global'] : []), '--prefix', at.prefix, url]);
  if (r.error || r.status !== 0) {
    const why = `${r.stderr || ''}\n${r.stdout || ''}`.split('\n').map((l) => l.replace(/^npm (ERR!|error) ?/, '').trim()).filter(Boolean).slice(0, 2).join(' ') || r.error?.message || `npm exited with ${r.status}`;
    const sudo = at.global && process.platform !== 'win32' && /EACCES|permission/i.test(why);
    fail(`The update didn't finish: npm could not install ${target} (${why}). The CLI you have, ${from}, still works. ${sudo
      ? 'This account may not install global npm packages: install the way you first installed town (see the README), then run town update again.'
      : 'Check your connection, then run town update again.'}`, { hint: ['town --version'] });
  }
  out(`Updated the town CLI from ${from} to ${installedNow()}.`);
}

// town --version: this CLI's version, and once signed in, the server's and whether they fit.
// Also says when a newer release exists (the only command that does); silent if it can't tell.
async function cmdVersion() {
  const newer = latestRelease(3000).then((v) => isNewer(v, CLI.version) ? v : null, () => null);
  const lines = [`town CLI ${CLI.version} (${buildText()})`, `Player contract: needs ${CLI.contract}`];
  const info = { cli: { ...CLI, released, newerRelease: null }, server: null };
  const latest = await newer;
  if (latest) { info.cli.newerRelease = latest; lines.push(`A newer release is available: ${latest}. Updating is your human's decision: town update`); }
  const s = state?.url ? state : null;
  // Whether sign-in settings for Cloudflare Access are in use, and where from; never their values.
  const access = accessFor(s?.url);
  info.access = { source: access.source, server: access.source === 'saved' ? serverKey(s.url) : null };
  lines.push(`Sign-in (Cloudflare Access): ${accessLine(access, s?.url)}`);
  if (!s) lines.push('Server: none yet (your human signs in: town login <town address>)');
  else {
    info.server = { url: s.url, reachable: false };
    try {
      const r = await post(s.url, 'query', 'version', { contract: CLI.contract });
      Object.assign(info.server, { reachable: true, version: r.server.version, build: r.server.build, contracts: r.contracts, compatible: r.compatible, update: r.update ?? null });
      const verdict = r.compatible ? 'compatible' : `not compatible. ${mismatch(r.update, r.contracts).message}`;
      lines.push(`Server ${s.url}: town server ${r.server.version} (build ${r.server.build}), serves contract ${r.contracts.join(', ')} — ${verdict}`);
      if (!r.compatible) process.exitCode = EXIT_VERSION;
    } catch (e) {
      if (e instanceof NoSuchFunction) {
        Object.assign(info.server, { reachable: true, version: null, compatible: false, update: 'server' });
        lines.push(`Server ${s.url}: from before versions — not compatible. ${mismatch('server', null).message}`);
        process.exitCode = EXIT_VERSION;
      } else {
        info.server.error = e.message;
        lines.push(`Server ${s.url}: not reachable — ${e.message}`);
        process.exitCode = EXIT_REFUSED;
      }
    }
  }
  printJSONorText(info, lines.join('\n'));
}

// `town access`: sign-in settings for servers behind Cloudflare Access, saved per server address.
// The secret is read from a prompt or standard input, never from a flag, and never printed.
async function cmdAccess() {
  const sub = (pos[0] || 'show').toLowerCase();
  const target = () => {
    const u = pos[1] || state?.url;
    if (!u) misuse(`Which server? Give its address: town access ${sub} <server-url>`, 'access');
    if (!/^https?:\/\/[^/\s]/.test(u)) misuse('The server address starts with http:// or https://', 'access');
    return serverKey(u);
  };
  if (sub === 'set') {
    const at = target();
    if ('secret' in flags) misuse('The secret is never given as a flag (it would stay in shell history). Run town access set and type it, or pipe it on standard input.', 'access');
    let id = flags.id === undefined ? '' : String(flags.id).trim(), secret;
    if (process.stdin.isTTY) {
      if (!id) id = await ask(`Client ID for ${at}: `, false);
      secret = await ask('Client secret (not shown): ', true);
    } else {
      const lines = (await readStdin()).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!id) id = lines.shift() || '';
      secret = lines.shift() || '';
    }
    if (!id || !secret) misuse('Nothing saved: give the client ID (or --id <client-id>) and the client secret, typed when asked or one per line on standard input.', 'access');
    if (!headerSafe(id) || !headerSafe(secret)) misuse('Nothing saved: the client ID or secret contains spaces or other characters a service token never has.', 'access');
    const hosts = loadHosts();
    hosts[at] = { clientId: id, clientSecret: secret };
    saveHosts(hosts);
    return printJSONorText({ ok: true, server: at, clientId: id, file: hostsFile },
      `Saved sign-in settings for ${at} (in ${hostsFile}). They are sent only to that address.`);
  }
  if (sub === 'remove') {
    const at = target(), hosts = loadHosts();
    const had = !!hosts[at];
    if (had) { delete hosts[at]; saveHosts(hosts); }
    return printJSONorText({ ok: true, server: at, removed: had },
      had ? `Removed the sign-in settings for ${at}.` : `No sign-in settings were saved for ${at}.`);
  }
  if (sub === 'show') {
    const saved = Object.entries(loadHosts()).map(([server, v]) => ({ server, clientId: v?.clientId ?? null }));
    const env = !!(process.env[ENV_ID] || process.env[ENV_SECRET]);
    const lines = [saved.length ? `Saved sign-in settings (${hostsFile}):` : `No sign-in settings saved (${hostsFile}).`,
      ...saved.map((h) => `- ${h.server}: client ID ${h.clientId}`)];
    if (env) lines.push(`${ENV_ID} / ${ENV_SECRET} are set: they override these and go to whatever server this CLI talks to.`);
    return printJSONorText({ file: hostsFile, saved, environment: env }, lines.join('\n'));
  }
  misuse(`town access does not know "${sub}": it takes set, show or remove.`, 'access');
}

// Reads through network trouble: retries for up to `giveUpMs` (forever if null), then fails.
async function reading(fn, giveUpMs, onTrouble = () => {}) {
  let failingSince = null;
  for (;;) {
    try { return await fn(); }
    catch (e) {
      if (!(e instanceof NetErr)) throw e;
      failingSince ??= Date.now();
      if (giveUpMs !== null && Date.now() - failingSince > giveUpMs) fail(`Lost the connection to the town: ${e.message}.`, { hint: ['town doctor    checks the setup and the connection'] });
      onTrouble(e);
      await sleep(giveUpMs === null ? 2000 : 1000);
    }
  }
}
// The heartbeat that keeps the character in the world (and the world running) while listening.
function heartbeats() {
  let last = 0;
  return () => { if (Date.now() - last > 20000) { last = Date.now(); mutate('heartbeat').catch(() => { last = 0; }); } };
}

// What `town wait until …` / `town wait for a while` can wait for (town-a4x.4), as the server takes it.
function waitFor(words) {
  if (/^for a while$/i.test(words)) return { until: 'while' };
  if (/^until someone (comes|arrives)$/i.test(words)) return { until: 'someone' };
  if (/^until (the )?(berries|berry bush has berries)$/i.test(words)) return { until: 'berries' };
  if (/^until (i'?m |i am |you are )?hungry$/i.test(words)) return { until: 'hungry' };
  if (/^until (i'?m |i am |you are )?lonely$/i.test(words)) return { until: 'lonely' };
  if (/^until (i'?m |i am |you are )?tired$/i.test(words)) return { until: 'tired' };
  const m = /^until (.+?) is free$/i.exec(words);
  return m ? { until: 'free', name: m[1] } : null;
}

// `town wait` (once `observe` and `listen`): block until the town wakes you, or the time limit,
// then print why and exit. It never changes what you are doing (town-a4x.4). `town wait until …`
// and `town wait for a while` first make waiting what you do (a commitment, which ends when its
// condition happens, when you do anything else, or after a while), then block the same way.
// A running watch steps aside meanwhile and carries on after it (town-hld.1).
//
// An agent may send several waits at once, which its harness runs one after another. The first is woken, and the next
// starts before the agent has read that: it would block for something newer, and hold the agent up for its whole time
// limit. So a wait that was woken leaves word of it (`waited`), and a bare one that starts right behind it returns
// at once instead of blocking. Whoever has read the first wait starts the next later than that.
const RIGHT_BEHIND = 1000, STILL_UNREAD = 10000;
function sentBefore() {
  const w = state?.waited;
  return w && performance.timeOrigin - w.ended < RIGHT_BEHIND && Date.now() - w.woke < STILL_UNREAD ? w : null;
}
function noteWaited(waited) {
  state = { ...latestState(), waited: { ...waited, ended: Date.now() } };
  try { saveState(state); } catch {} // only a convenience: the wait itself is done
}

async function cmdWait() {
  if (flags.follow || flags.force) return cmdWatch();
  if (flags.timeout !== undefined && !/^\d+$/.test(String(flags.timeout))) misuse(`--timeout is a number of seconds, from 1 to 110, not "${flags.timeout}".`, 'wait');
  const timeout = Math.min(110, Math.max(1, Number(flags.timeout ?? 60) || 60));
  const unread = pos.length ? null : sentBefore();
  let waiting = null;
  if (pos.length) {
    const words = pos.join(' ').trim().replace(/\s+/g, ' ');
    const args = waitFor(words);
    if (!args) misuse(`town wait does not know how to wait "${words}".`, 'wait');
    // Waiting becomes what you do: say what it takes the place of.
    const was = (await look()).me.doing;
    waiting = await mutate('wait', { ...args, ...because() });
    const instead = was && !['nothing', 'waiting'].includes(was.kind) ? ` This takes the place of ${was.text}.` : '';
    if (!flags.json) out(`You wait ${waiting.waiting}${waiting.because ? ` (because: ${waiting.because})` : ''}.${instead} Anything else you do ends this wait.`);
  }
  const end = Date.now() + timeout * 1000;
  const l = listener(false);
  process.on('SIGINT', () => { process.stderr.write('wait interrupted\n'); process.exit(130); });
  const beat = heartbeats();
  let r, tookOver = null, waited = false, leftMeanwhile = false;
  // Subscribed before the first read where that takes no time to speak of, so that nothing has to be read twice.
  news.start();
  await news.ready(NEWS_READY);
  for (;;) {
    beat();
    r = await reading(() => l.read({ replace: true, observe: true }), 10000);
    if (r.status === 'busy') alreadyWatching(r);
    if (r.status === 'replaced') fail('Another town wait took over (it was started again elsewhere); this one stopped.', { hint: ['town status'] });
    if (r.tookOver && !tookOver) {
      // The watch may have printed some of these just before it stepped aside: give it a moment
      // to say so (it saves the last event it printed), and leave those out.
      tookOver = r.tookOver;
      await sleep(500);
      const seen = loadState()?.events;
      if (seen && seen.world === r.worldId && seen.seq > (state.events?.seq ?? 0)) {
        state = { ...state, events: seen };
        r = { ...r, events: r.events.filter((e) => e.seq > seen.seq) };
      }
    }
    // The server decides when to wake you (town-a4x.9): what you are doing shields you from
    // smaller things, which wait for your next wake.
    if (r.wake) break;
    // Your watch woke you moments before this wait (town-hld.23): read that first, rather than
    // wait here for something newer.
    if (tookOver?.woke) break;
    // So did another wait, which you have not read either.
    if (unread && r.inWorld) break;
    if (!r.inWorld && !r.events.length) {
      if (waited) { leftMeanwhile = true; break; } // you left the town while this ran: it has ended, not failed
      await l.release().catch(() => {}); await readGone(); notInTown();
    }
    waited = true;
    if (Date.now() >= end) break;
    await l.pause(1000, { most: end - Date.now() });
    // Time is up and, subscribed, nothing has come that a read would tell: the last read stands. Where lesser events
    // came meanwhile, one more read counts them, as the read at the end always did.
    if (Date.now() >= end && l.quiet()) break;
  }
  const v = r.inWorld ? await look() : null;
  if (!v) { inTown = false; await readGone(); }
  if (v) await noteBareArrivals(r.events, v);
  const woke = !!r.wake;
  const watchWoke = !woke && tookOver?.woke;
  const waitWoke = !woke && !watchWoke && unread;
  let text;
  if (woke) text = wakeText(wakeOf(r), v);
  else if (watchWoke) {
    text = frame(v, { result: [`Your watch woke you at ${hhmmss(tookOver.woke.at)} (up to #${tookOver.woke.upTo}), just before this wait: read that wake first (it shows as soon as this returns, if you have not seen it).`] });
  } else if (waitWoke && v) {
    text = frame(v, { result: [`Another town wait ended at ${hhmmss(unread.ended)} (up to #${unread.upTo}), just before this one began: read what it says first. This one did not wait. Run one town wait at a time.`] });
  } else if (v) {
    // The time limit, not a wake (town-ol3.6). With something under way there is nothing to
    // decide, and only carrying on or ending it is offered; with nothing, what is possible.
    const d = v.me.doing;
    const active = !!d && d.kind !== 'nothing';
    text = frame(v, active
      ? { result: [`Still ${d.text}${d.because ? ` (because: ${d.because})` : ''}. ${v.me.draughts?.yourTurn ? `It is your turn: ${v.me.draughts.with.name} waits for your move.` : `Nothing has needed you in ${timeout}s, and there is nothing to decide: this is not a wake.`}`] }
      : { result: [`Nothing has needed you in ${timeout}s. You are doing nothing.`], middle: commitmentLines(v.me.commitments), view: WAKE_VIEW, steps: nextSteps(v, { all: true, commit: v.me.commitments }) });
  } else text = [gone ?? (leftMeanwhile ? 'You left the town while this wait ran, so it has ended.' : 'You are not in the town.'), nextText([wayIn()])].join('\n');
  const notes = [];
  if (tookOver && !tookOver.paused) notes.push(`(The watch started at ${hhmmss(tookOver.since)} has stopped; this wait carried on after its last event, #${tookOver.delivered}. To watch again: town watch)`);
  if (tookOver?.paused) notes.push('(Your watch waited while this ran, and carries on from here.)');
  printJSONorText({ ...(woke ? { wake: r.wake, ...(r.you ? { you: r.you } : {}) } : { timeout, held: r.held ?? 0 }), ...(waitWoke ? { waitWoke: { at: unread.ended, upTo: unread.upTo } } : {}), ...(waiting ? { waiting } : {}), events: r.events.map(eventJSON), ...(tookOver ? { tookOver } : {}), look: v },
    [text, ...notes].join('\n'));
  remember(r.worldId, r.upTo);
  await l.release(r.upTo, { timedOut: !woke && !watchWoke && !waitWoke }).catch(() => {});
  if (woke || watchWoke) noteWaited({ woke: Date.now(), upTo: watchWoke ? tookOver.woke.upTo : r.upTo });
  else if (waitWoke) noteWaited({ woke: unread.woke, upTo: unread.upTo });
  news.stop();
}

// `town watch` (once `observe -f`): each wake as it happens, until stopped; `--forward-to <url>`
// also POSTs each as JSON. One watch per player: another is refused unless `--replace` (town-6lf:
// an agent re-arming its watcher would otherwise stop one and start another every turn). A
// one-shot `town wait` makes it step aside and hands back. It stops when its player leaves the
// town (quit, removed, signed out: town-bdq). After a dropped connection or a restart it resumes
// after the last event delivered.
/** What the town answers everything with while there is none: being made anew, or not set up. */
const NO_TOWN = /has not been set up yet|is being made anew/;
const NO_TOWN_RETRY_MS = 2000;
const WATCH_RUNS_OUT = Number(process.env.TOWN_WATCH_RUNS_OUT) || 28 * 60_000; // the variable is for tests
/** The watch as this character runs it, from any folder: through the launcher in this one, if there is one. */
const watchCommand = () => (fs.existsSync(path.resolve('town')) ? `cd "${process.cwd().replace(/\\/g, '/')}" && ./town watch --replace` : `cd "${process.cwd().replace(/\\/g, '/')}" && town watch --replace`);

async function cmdWatch() {
  needState();
  if (pos.length) misuse(`town watch takes no arguments ("${pos.join(' ')}").`, 'watch');
  const forward = flags['forward-to'];
  if (forward !== undefined && !/^https?:\/\/\S+$/.test(String(forward))) misuse('--forward-to is a web address, such as http://127.0.0.1:8080/town.', 'watch');
  const l = listener(true);
  const beat = heartbeats();
  const note = (s) => (flags.json ? process.stderr.write(s + '\n') : out(s));
  // One read. While there is no town, it is waited for: said once, in the town's words, and once more when there is one again.
  const read = async (args, ...rest) => {
    for (let away = false; ; await sleep(NO_TOWN_RETRY_MS)) {
      try {
        const got = await reading(() => l.read({ ...(away ? { replace: true } : args), observe: true }), ...rest);
        if (away) note('The town is back.');
        return got;
      } catch (e) {
        if (!(e instanceof Fail) || !NO_TOWN.test(e.message)) throw e;
        if (!away) note(`${e.message.replace(/\.?$/, '.')} Waiting until the town is back.`);
        away = true;
        l.startOver();
      }
    }
  };
  news.start();
  await news.ready(NEWS_READY);
  let r = await read({ replace: flags.replace }, 10000);
  if (r.status === 'busy') alreadyWatching(r);
  let after = r.cursor;
  let world = r.worldId;
  const stop = async () => { try { await l.release(after); } catch {} process.exit(0); };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, stop);
  const startedInTown = r.inWorld, startedIn = world;
  if (startedInTown) note(`${r.tookOver ? `Took over from the watch started at ${hhmmss(r.tookOver.since)}. ` : ''}Watching after #${after}: each time the town wakes you, what happened and how things stand. Act on a wake, then end your turn. ${claudeCode ? 'This keeps you in the town while it runs.' : 'This goes on until you leave the town or stop it (Ctrl-C); if its lines do not wake you, stop it and use town wait.'}`);
  // The Monitor tool stops a command after 30 minutes at most, and an agent that has ended its turn may do nothing about it:
  // woken shortly before, it starts the next one, which takes over from here.
  if (claudeCode && startedInTown) setTimeout(() => note(`This watch runs out soon. Start the next one now, with the Monitor tool:\n  command: ${watchCommand()}\n  timeout_ms: 1800000`), WATCH_RUNS_OUT).unref();
  let trouble = false, acked = false;
  for (;;) {
    if (r.status === 'replaced') {
      if (r.by === 'oneShot') note('Stopped: a town wait took over. To watch again: town watch');
      else process.stderr.write('Another watch took over (town watch --replace); this one stopped.\n');
      process.exit(0);
    }
    // A one-shot town wait is waiting instead (town-hld.1): keep the character present and ask
    // again; delivery comes back here when it is done, after the last event it delivered.
    if (r.status === 'paused') {
      beat();
      await l.pause(1000, { quiet: NEWS_PAUSED });
      try { r = await read({ after }, null); } catch (e) { if (e instanceof SignedOut) { note(`${e.message} The watch has stopped.`); process.exit(EXIT_HUMAN); } throw e; }
      if (r.worldId) world = r.worldId;
      continue;
    }
    // One wake at a time (town-a4x.9): what woke you, then how things stand.
    if (r.wake) {
      const v = r.inWorld ? await look().catch(() => null) : null;
      if (!r.inWorld) await readGone();
      await noteBareArrivals(r.events, v ?? undefined);
      const wake = { kind: 'wake', ...r.wake, ...(r.you ? { you: r.you } : {}), events: r.events.map(eventJSON), look: v };
      flags.json ? out(JSON.stringify(wake)) : out(`${wakeText(wakeOf(r), v)}\n`);
      if (forward) await forwardEvent(forward, wake);
      after = r.upTo;
      remember(world, after);
      // Said in a small call where the server takes one; else the next read says it, at once.
      acked = !r.more && r.inWorld && (await l.shown(after));
    } else acked = false;
    // The player is no longer in the town and everything up to now is delivered: stop, letting
    // the lease go (town-bdq).
    if (!r.inWorld && !r.more) {
      try { await l.release(after); } catch {}
      await readGone();
      if (gone) { startedInTown ? note(`${gone} The watch has stopped.`) : notInTown(); process.exit(0); }
      if (startedInTown) { note(world === startedIn ? LEFT_TOWN : REMADE_TOWN); process.exit(0); }
      fail('You are not in the town, so there is nothing to watch.', { hint: ['town enter    then: town watch'] });
    }
    beat();
    // Delivered events are acknowledged by the next read, at once; otherwise read once a second.
    if (!r.wake || acked) await l.pause(1000);
    try {
      r = await read({ after }, null, (e) => {
        if (!trouble) process.stderr.write(`Connection lost (${e.message}); retrying. Nothing will be missed.\n`);
        trouble = true;
      });
    } catch (e) {
      // The sign-in has ended (the host signed this character out or removed it, which also took
      // it out of the town).
      if (e instanceof SignedOut) {
        note(`${e.message} The watch has stopped.`);
        process.exit(EXIT_HUMAN);
      }
      throw e;
    }
    if (trouble && r.status !== undefined) { process.stderr.write('Connection back.\n'); trouble = false; }
    if (r.worldId && r.worldId !== world) [world, after] = [r.worldId, r.cursor ?? after];
  }
}
// POST one event to the agent's local URL; retried until it is taken (2xx), so none is lost.
async function forwardEvent(url, event) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event), signal: AbortSignal.timeout(10000) });
      if (res.ok) return;
      if (attempt === 0) process.stderr.write(`Forwarding ${event.seq ? `#${event.seq}` : 'a wake'} to ${url} failed (HTTP ${res.status}); retrying.\n`);
    } catch (e) {
      if (attempt === 0) process.stderr.write(`Forwarding ${event.seq ? `#${event.seq}` : 'a wake'} to ${url} failed (${e.cause?.code || e.name}); retrying.\n`);
    }
    await sleep(Math.min(10000, 1000 * (attempt + 1)));
  }
}

// ---------- help (town-ol3.8) ----------
// Three layers, all from help.mjs: `town help` (the grouped list), `town <command> --help` (or
// `town help <command>`), and `town help <topic>`. `town help --all` is PLAYBOOK.md. None of it
// needs a sign-in or the network.
const TOPIC_NAMES = {
  conversation: 'conversations', talking: 'conversations', groups: 'conversations', group: 'conversations', invites: 'conversations',
  need: 'needs', hunger: 'needs', eating: 'needs', food: 'needs', loneliness: 'needs', company: 'needs', energy: 'needs', tired: 'needs', mood: 'needs', feeling: 'needs', feelings: 'needs',
  time: 'day', night: 'day', clock: 'day', sleeping: 'day', beds: 'homes', bed: 'homes', letting: 'homes', home: 'homes', houses: 'homes', house: 'homes', fireplace: 'homes', furniture: 'homes', table: 'homes', tables: 'homes', chair: 'homes', chairs: 'homes', candlestick: 'homes', 'potted plant': 'homes', 'iron bed': 'homes', 'iron chest': 'homes', 'iron lantern': 'homes', lantern: 'homes', 'copper hen': 'homes', 'cushioned chair': 'homes', placing: 'homes', doors: 'day', rooms: 'day', inside: 'day',
  'straw bed': 'shelter', 'straw beds': 'shelter', straw: 'shelter', 'lean-to': 'shelter', 'lean to': 'shelter', leanto: 'shelter', shelters: 'shelter',
  buildings: 'building', site: 'building', 'building site': 'building', smithy: 'building', sawmill: 'building', bakery: 'building', wear: 'building', repairs: 'building', repairing: 'building', abandoned: 'building', owner: 'building',
  mining: 'metal', smelting: 'metal', smithing: 'metal', forging: 'metal', ore: 'metal', rock: 'metal', rocks: 'metal', rubble: 'metal', copper: 'metal', iron: 'metal', furnace: 'metal', anvil: 'metal', nails: 'metal', scrap: 'metal',
  counter: 'counters', shop: 'counters', order: 'counters', orders: 'counters', market: 'counters',
  cell: 'cells', coordinates: 'cells', coordinate: 'cells', shape: 'cells', shapes: 'cells', ground: 'cells',
  view: 'sight', vision: 'sight', seeing: 'sight', hearing: 'sight',
  event: 'events', wakes: 'events', wake: 'events', salience: 'events',
  watching: 'watch', waiting: 'watch', stream: 'watch',
  memories: 'memory', dreaming: 'memory', dreams: 'memory', fading: 'memory', commitment: 'memory', commitments: 'memory', login: 'setup', 'sign-in': 'setup', security: 'setup', exit: 'setup', 'exit-codes': 'setup', errors: 'setup',
  farm: 'farming', soil: 'farming', field: 'farming', wheat: 'farming', flour: 'farming', bread: 'farming', water: 'farming', barrel: 'farming', windmill: 'farming', oven: 'farming',
  tilling: 'farming', planting: 'farming', harvesting: 'farming', milling: 'farming', baking: 'farming', fishing: 'farming', 'fishing spot': 'farming', 'raw fish': 'farming', chopping: 'farming', wood: 'farming', tree: 'farming', trees: 'farming', stump: 'farming', stumps: 'farming', cooking: 'farming', 'cooked fish': 'farming', fire: 'farming', fires: 'farming', 'fire pit': 'campfire', campfires: 'campfire', roasting: 'campfire', hearth: 'campfire', carrying: 'farming', stack: 'farming', stacks: 'farming', reach: 'farming',
  fields: 'farming', crop: 'farming', crops: 'farming', potato: 'farming', potatoes: 'farming', pumpkin: 'farming', pumpkins: 'farming', watering: 'farming', picking: 'farming', berries: 'needs', starving: 'needs', stove: 'needs', 'public house': 'needs',
  books: 'bookshelf', book: 'bookshelf', shelf: 'bookshelf',
  renting: 'coins', fee: 'coins', fees: 'coins',
  tool: 'tools', belt: 'tools', belts: 'tools', axe: 'tools', hoe: 'tools', rod: 'tools', pickaxe: 'tools', hammer: 'tools', mallet: 'tools', workbench: 'tools', bench: 'tools', knife: 'tools', 'watering can': 'tools', toolmaking: 'tools', making: 'tools',
  coin: 'coins', money: 'coins', selling: 'coins', stand: 'coins', price: 'coins', prices: 'coins',
  job: 'jobs', hiring: 'jobs', hire: 'jobs', work: 'jobs', worker: 'jobs', wage: 'jobs', wages: 'jobs', allow: 'jobs', allowing: 'jobs',
  gideon: 'merchant', merchants: 'merchant', treat: 'merchant', treats: 'merchant', candy: 'merchant', candies: 'merchant', lollipop: 'merchant', chocolate: 'merchant', tea: 'merchant', gift: 'merchant', gifts: 'merchant', flute: 'merchant',
  chapters: 'chapter', trades: 'practice', profession: 'practice', professions: 'practice', specialise: 'practice', specialize: 'practice', materials: 'building',
  changing: 'jobs', terms: 'jobs', renegotiating: 'jobs',
  deal: 'deals', debt: 'deals', debts: 'deals', owe: 'deals', owing: 'deals', owed: 'deals', loan: 'deals', loans: 'deals', promise: 'deals', paying: 'deals', collecting: 'deals',
  stores: 'chest', depositing: 'chest', withdrawing: 'chest', storing: 'chest', storage: 'chest', chests: 'chest', standings: 'board', reading: 'board', 'notice board': 'board', notice: 'board', notices: 'board', map: 'board',
  human: 'humans', permissions: 'humans', loop: 'play', turn: 'play', playing: 'play', rules: 'play', start: 'play',
};
/** The command that some words begin with: `take down` is the one of two words, and `take` alone is grab. */
const commandOf = ([first, second]) => (first === 'take' && second === 'down' ? 'take down' : SECOND_NAMES[first] ?? first);
// The command a typed name stands for: its own name, or the one it is a second name of.
// `observe -f` was the watch; a bare `join` was how you entered the town; `put down` is drop, `pick up` is grab.
const nameOf = (c) => (commandOf([c, pos[0]?.toLowerCase()]) === 'take down' ? 'take down'
  : (c === 'observe' || c === 'listen') && (flags.follow || flags.force) ? 'watch'
  : c === 'join' && (!pos.length || pos[0].includes('#')) && !flags.help ? 'enter' // an old invite code is told so
  : c === 'put' && pos[0]?.toLowerCase() === 'down' ? 'drop'
  : c === 'pour' && !flags.help && !/\btea$/i.test(pos.join(' ')) ? 'put' // water, into a barrel
  : c === 'pick' && !/^(berry|berries|-?\d+(\.\d+)?| )*$/i.test(pos.join(' ')) ? 'grab' // "pick up", and any other kind of thing
  : commandOf([c]));
async function cmdHelp() {
  if (flags.all || pos[0] === 'all') return out(playbookText());
  const words = pos.map((w) => w.toLowerCase()).filter((w, i) => !(i === 0 && w === 'town'));
  if (!words.length) return out(indexText(claudeCode));
  const word = words.join(' ');
  // A topic wins over a command of the same name (watch): the command's own page is `town watch --help`.
  if (TOPICS[word]) return out(topicText(word, claudeCode));
  const command = commandOf(words);
  if (COMMANDS[command]) return out(commandText(command, claudeCode));
  if (TOPICS[word] || TOPIC_NAMES[word]) return out(topicText(TOPICS[word] ? word : TOPIC_NAMES[word], claudeCode));
  const guess = didYouMean(words[0]);
  misuse(`There is no help on "${word}".`, null, { hint: [...(guess ? [`town help ${guess.command}`] : []), 'town help    lists every command and topic'] });
}

// ---------- errors (town-ol3.9) ----------
// What went wrong, then a command that works:
//   error: Rosa is not in view. In view: Ada, Moss.
//   hint: town invite Moss
// Nothing else is printed for a failure, and it goes to standard error.

// Those that name what they are done with, in small letters, up to three words with a number or a cell after them: the name ends with
// the sentence, or before what the command does ("town eat berries eats some.").
const NAMING = new Set(['read', 'place', 'buy', 'plant', 'eat', 'put', 'bake', 'cook', 'make', 'collect', 'smelt', 'build', 'stock', 'want', 'price', 'rent']);
const namedIn = (name, rest) => new RegExp(`^ none\\b|^(?! (?:${name}|pay)s\\b) [a-z]+(?: [a-z]+){0,2}?(?: \\d+| <x> <y>)?(?= and town |[,.;]| ${name}s\\b|$)`).exec(rest)?.[0];
// Those that name somebody. A name is taken whole, up to the mark after it. In the town's two offers to replace an invite, "… | town invite
// Rosa --force" and "…, or town invite Rosa --force replaces it.", what comes last is the flag; anywhere else it is of the name.
const TO_SOMEBODY = new Set(['invite', 'join', 'accept', 'decline', 'welcome']);
const SOMEBODY = String.raw`([^.,;:|()<>"]+?)`, NAME_ENDS = String.raw`(?=[.,;:|()]| \||$)`;
const INVITED = new RegExp(`^ ${SOMEBODY}(?:${NAME_ENDS}| --force(?: replaces it\\.|$))`), NAMED = new RegExp(`^ ${SOMEBODY}${NAME_ENDS}`);
const TRADED = new RegExp(`^ (accept|decline|take) ${SOMEBODY}${NAME_ENDS}`), WAITED = new RegExp(`^ until ${SOMEBODY} is free${NAME_ENDS}`);
/** What stands after a command that names somebody, as it is typed; undefined: nobody is named. */
function somebodyIn(name, rest, replaces) {
  const typed = (m) => m && nameArg(withNames(m.at(-1)));
  if (name === 'invite' && replaces) { const who = typed(INVITED.exec(rest)); return who && (who.startsWith('-- ') ? ` --force ${who}` : ` ${who} --force`); }
  const m = name === 'trade' || name === 'job' ? TRADED.exec(rest) : name === 'wait' ? WAITED.exec(rest) : TO_SOMEBODY.has(name) ? NAMED.exec(rest) : null;
  return m ? name === 'trade' || name === 'job' ? ` ${m[1]} ${typed(m)}` : name === 'wait' ? ` until ${withNames(m[1])} is free` : ` ${typed(m)}` : undefined;
}
// Never the way out of a refusal: it would end the game, or the sign-in.
const NO_HINT = new Set(['quit', 'logout', 'login', 'update', 'access']);
/** The command that a text begins with, after "town ", and what follows it; null: none. */
function commandAt(text, replaces) {
  const [, first, second] = /^([a-z-]+)(?: ([a-z]+))?/.exec(text) ?? [];
  const name = commandOf([first, second]);
  if (!COMMANDS[name] || NO_HINT.has(name)) return null;
  const rest = text.slice((name === 'take down' && first === 'take' ? name : first).length);
  const somebody = somebodyIn(name, rest, replaces);
  if (somebody) return { command: `town ${name}${somebody}` };
  let args = /^(?: (?:<[^>]+>|--?[a-z][a-z-]*|\d+(?:-\d+)?|(?:pause|draw|resign|draughts)\b))*/.exec(rest)[0];
  if (NAMING.has(name)) args = namedIn(name, rest) ?? args;
  // `town wait`, `town trade` and `town job` have words of their own.
  if (name === 'wait') args = /^ (?:until (?:someone comes|<name> is free|berries|hungry|lonely|tired)|for a while)/.exec(rest)?.[0] ?? args;
  if (name === 'trade') args = /^ (?:cancel|accept|decline)\b/.exec(rest)?.[0] ?? args;
  // The tool and the one that comes off for it (town-p59.25), or a tool of the same job by itself.
  if (name === 'equip') args = /^ [a-z ]+?(?= and town |, or town |[.,]|$)/.exec(rest.replace(' --swap ', '  swap  '))?.[0].replace('  swap  ', ' --swap ') ?? args;
  if (name === 'move') args = /^ (?:board|merchant)\b/.exec(rest)?.[0] ?? args;
  if (name === 'hire') args = /^ cancel(?: \d+)?\b/.exec(rest)?.[0] ?? args;
  if (name === 'change') args = /^ \d+(?: by day <day>)?/.exec(rest)?.[0] ?? args;
  if (name === 'job') args = /^ (?:take|decline|(?:started|done|accept|call off|keep)(?: \d+)?)\b/.exec(rest)?.[0] ?? args;
  // What only the player can choose is left open, so the hint still reads as a command.
  const open = args ? '' : name === 'say' ? ' "…"' : ['invite', 'join', 'move'].includes(name) ? ' <name>' : '';
  return { command: `town ${name}${args}${open}`, then: rest.slice(args.length) };
}
// A second command in a sentence counts right after the first alone, where no name can stand between them.
const AND_THEN = /^(?:,| withdraws that invite,)? (?:and|or|then) town /;
/** Commands named in a refusal (the server's text ends "… town leave first."): they become the hint. What it quotes was typed, and is none. */
function hintsIn(text) {
  const told = hideNames(text.replace(/"[^"]*"/g, '""'));
  const found = new Set();
  for (const { index } of told.matchAll(new RegExp(COMMAND_AT, 'g'))) {
    let replaces = told.slice(0, index).endsWith('| ');
    for (let left = told.slice(index + 'town '.length); left; ) {
      const { command, then = '' } = commandAt(left, replaces) ?? {};
      if (command) found.add(command);
      const on = AND_THEN.exec(then)?.[0];
      left = on && then.slice(on.length);
      replaces = !!on?.endsWith(', or town ');
    }
  }
  const step = ([command, does]) => `${command}    ${does}`;
  return [...meantStep(told).map(step), ...found, ...bookSteps(text).map(step)].slice(0, 3);
}
function report(e) {
  const lines = [];
  let exit = EXIT_REFUSED, hints = [];
  if (e instanceof VersionMismatch) {
    lines.push(`error: ${e.message}`);
    hints = ["town --version    this CLI's version and the server's"];
    exit = EXIT_VERSION;
  } else if (e instanceof NetErr) {
    const unknown = e.sent && e.changes;
    lines.push(`error: ${e.message}. ${unknown ? 'The command was sent, and it is not known whether it was done.'
      : taken ? 'The town had already answered the command itself; only what came of it is not shown.'
      : e.sent ? 'Only reading was asked of it, so nothing has changed.'
      : 'The command did not reach the town, so nothing has changed.'}`);
    hints = [...(unknown || taken ? ['town status    shows how things stand'] : []), 'town doctor    checks the setup and the connection'];
  } else if (e instanceof Fail) {
    const [first, ...rest] = String(e.message).split('\n');
    lines.push(`error: ${first}`, ...[...rest, ...(e.context || [])].map((l) => `  ${l}`), ...shapeKey([first]));
    exit = e.exit ?? EXIT_REFUSED;
    if (e.command && COMMANDS[e.command]) {
      const { usage, example } = usageOf(e.command);
      lines.push(...usage.map((u, i) => `${i ? '      ' : 'usage:'} ${u}`), `example: ${example}`);
    }
    hints = e.hint ? [].concat(e.hint) : exit === EXIT_REFUSED ? hintsIn(e.message) : [];
    if (!hints.length) {
      hints = exit === EXIT_USAGE ? [e.command ? `town ${e.command} --help` : 'town help    lists every command']
        : exit === EXIT_HUMAN ? [] : [/No berry bush with berries is in view/.test(e.message) ? NO_BUSH_HINT : /isn't a move you can make now|'s turn\. You are told/.test(e.message) ? 'town draughts    shows the board' : 'town status    shows where you are and what you can do'];
    }
  } else {
    lines.push(`error: ${e?.message || e} (this is a fault in the town CLI, not something you did)`);
    hints = ['town doctor    checks the setup'];
  }
  // Nothing blocks in Claude Code: the watch wakes you when what a refusal has you wait for is there.
  if (claudeCode) hints = hints.map((h) => (/^town wait(?! +(until|for a))( |$)/.test(h) ? '(end your turn)    your watch wakes you then' : h));
  lines.push(...hints.map((h, i) => `${i ? '     ' : 'hint:'} ${h}`));
  process.stderr.write(lines.join('\n') + '\n');
  process.exit(exit);
}

// ---------- commands ----------
const commands = {
  login: cmdLogin, logout: cmdLogout, enter: cmdEnter, status: cmdStatus, look: cmdLook, who: cmdWho, character: cmdCharacter, doctor: cmdDoctor,
  move: cmdMove, stop: cmdStop, eat: cmdEat, grab: cmdGrab, pick: cmdPick, drop: cmdDrop, put: cmdPut, till: cmdTill, plant: cmdPlant, water: cmdWater, harvest: cmdHarvest, mill: cmdMill, bake: cmdBake, fish: cmdFish, chop: cmdChop, cook: cmdCook, make: cmdMake, place: cmdPlace, equip: cmdEquip, unequip: cmdUnequip,
  build: cmdBuild, repair: cmdRepair, 'take down': cmdTakeDown, mine: cmdMine, smelt: cmdSmelt, saw: cmdSaw, gut: cmdGut, price: cmdPrice, stock: cmdStock, want: cmdWant, rent: cmdRent, sell: cmdSell, buy: cmdBuy, pour: cmdPour, give: cmdGive, trade: cmdTrade, hire: cmdHire, job: cmdJob, change: cmdChange, agree: answerChange('agree'), keep: answerChange('keep'), allow: permitting('allow'), disallow: permitting('disallow'), pay: cmdPay, collect: cmdCollect, store: cmdStore, deposit: cmdDeposit, withdraw: cmdWithdraw, read: cmdRead, notice: cmdNotice, sleep: cmdSleep, sit: cmdSit, draughts: cmdDraughts, door: cmdDoor, stairs: cmdStairs, wait: cmdWait, watch: cmdWatch,
  invite: cmdInvite, accept: cmdAccept, decline: cmdDecline, say: cmdSay, join: cmdJoin, welcome: cmdWelcome, leave: cmdLeave,
  log: cmdLog, remember: cmdRemember, recall: cmdRecall, commit: cmdCommit, close: cmdClose, dream: cmdDream, quit: cmdQuit, update: cmdUpdate, access: cmdAccess, help: cmdHelp,
};
// Commands that work before a sign-in (each says what is missing itself).
const OPEN = new Set(['enter', 'help', 'status', 'look', 'doctor', 'access', 'login', 'logout', 'update']);
// What takes words of the player's own, so that a word with dashes that is no flag is one of them.
const TEXT = new Set([...SAYS, 'recall']);

// How to stay in the town, for one in it that nothing keeps there (town-g10): agents ended their turn there, and were removed.
// Said first, as the end of a long reply is cut off or passed over. In Claude Code every command says it until a watch runs.
// Elsewhere only town enter and town status do: an agent that runs town wait after each action needs it once, not at every step.
const SAYS_HOW_TO_WAIT = new Set(['enter', 'status']);
const HOLDS_NOTHING = new Set(['watch', 'login', 'logout', 'quit', 'update', 'access', 'doctor', 'help']);
const holding = (name) => !flags.json && (claudeCode ? !HOLDS_NOTHING.has(name) : SAYS_HOW_TO_WAIT.has(name));
/** Prints what was held, after how to stay where nothing keeps the character in the town. */
function letOut() {
  if (!held) return;
  const text = held.join('');
  held = null;
  if (inTown && !streaming) process.stdout.write(`${claudeCode ? unwatchedInClaudeCode(watchCommand()) : UNWATCHED}\n${claudeCode && text ? '\n' : ''}`);
  if (text) process.stdout.write(text);
}

async function main() {
  if (flags.version) return cmdVersion();
  if (!cmd) {
    if (flags.help) return out(indexText(claudeCode));
    if (holding('status')) held = [];
    await startScreen();
    return letOut();
  }
  const name = nameOf(cmd);
  const fn = commands[name];
  if (!fn) {
    const guess = didYouMean(cmd);
    const rest = pos.length && !guess?.command.startsWith('help ') ? ` ${pos.join(' ')}` : '';
    misuse(`unknown command "${cmd}"`, null, {
      hint: guess?.command === '--version' ? ['town --version'] : guess ? [`town ${guess.command}${rest}    ${guess.why ?? 'did you mean this?'}`] : ['town help    lists every command'],
    });
  }
  // Help is answered before anything else: no sign-in, no network.
  if (flags.help) return out(name === 'help' ? indexText(claudeCode) : commandText(name, claudeCode));
  if (missingValue.length) misuse(`${missingValue[0]} needs a value after it.`, name);
  if (unknownFlags.length && !TEXT.has(name)) misuse(`town ${name} has no flag ${unknownFlags[0].split('=')[0]}.`, name);
  if (!OPEN.has(name)) needState();
  if (holding(name)) held = [];
  await goAndDo(name, fn);
  letOut();
}

try { await main(); } catch (e) { news.stop(); if (claudeCode) letOut(); report(e); }
// A sync connection that was closing, or never opened, must not keep the command from ending: once what was
// printed is out, it ends.
if (news.began()) process.stdout.write('', () => process.exit(process.exitCode ?? 0));
