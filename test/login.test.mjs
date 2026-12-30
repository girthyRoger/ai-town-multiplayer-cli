// `town login` (bead town-3e9), tested through the CLI against a stand-in town server: the human is
// shown an address and a code, the CLI signs in once they approve, renews by itself, and says so
// plainly when the sign-in has ended. Run: node --test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOWN = fileURLToPath(new URL('../town.mjs', import.meta.url));
const servers = [];
after(() => servers.forEach((s) => s.close()));

// A stand-in server: version names its own sign-in; /auth/* as the real one answers; player calls
// accept only the current access token.
async function standIn() {
  const town = { approved: false, access: null, refresh: null, n: 0, ended: false, joined: false, given: [], redirectTo: null, hold: null };
  const token = (prefix) => {
    const t = `${prefix}_${String(++town.n).padStart(64, '0')}`;
    town.given.push(t);
    return t;
  };
  const session = () => ({ status: 'ok', accessToken: (town.access = token('tat')), refreshToken: (town.refresh = token('trt')), accessExpires: Date.now() + 3600_000, character: 'Sam', owner: 'sam@example.com' });
  const server = http.createServer(async (req, res) => {
    // No sync connection here (town-v4u.10): the CLI asks as it did before.
    if (req.headers.upgrade) return res.writeHead(404).end();
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || '{}');
    const send = (v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (req.url === '/auth/start') return send({ deviceCode: `tdc_${'d'.repeat(64)}`, userCode: 'KXWT-4FPR', verificationUri: `${base}/login`, expiresIn: 600, interval: 1 });
    if (req.url === '/auth/poll') return send(town.approved ? session() : { status: 'pending' });
    if (town.redirectTo) { res.writeHead(307, { location: `${town.redirectTo}${req.url}` }); return res.end(); }
    if (req.url === '/auth/refresh') return send(!town.ended && body.refreshToken === town.refresh ? session() : { status: 'signed_out' });
    if (req.url === '/auth/logout') { town.ended = true; return send({ status: 'ok' }); }
    const fn = `town:${req.url.split('/api/run/town/')[1]}`, args = body.args;
    if (fn === 'town:version') return send({ status: 'success', value: { server: { version: '0.4.0', build: 'test' }, contracts: ['0.2.0'], compatible: true, signIn: base } });
    if (town.ended) return send({ status: 'error', errorMessage: 'x', errorData: { code: 'SIGNED_OUT', message: 'ended' } });
    if (town.hold) {
      // On its way while another command renews: the real server no longer knows the token then.
      await town.hold();
      if (args.token !== town.access) return send({ status: 'error', errorMessage: 'x', errorData: { code: 'SIGNED_OUT', message: 'ended' } });
    }
    if (args.token !== town.access) return send({ status: 'error', errorMessage: 'x', errorData: { code: 'SIGNIN_EXPIRED', message: 'renew' } });
    if (fn === 'town:join') town.joined = true;
    send({ status: 'success', value: fn === 'town:look'
      ? { me: town.joined ? { inWorld: true, name: 'Sam', position: { x: 3, y: 4 } } : { inWorld: false, name: 'Sam' }, map: { width: 64, height: 48 }, players: [], places: [] }
      : null });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, town };
}

function folder() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-login-'));
  const printed = [];
  const town = (args, input = '') => new Promise((resolve) => {
    const env = { ...process.env, CLAUDECODE: '', TOWN_HOME: home, TOWN_CONFIG_DIR: path.join(home, 'config') };
    delete env.TOWN_ACCESS_CLIENT_ID; delete env.TOWN_ACCESS_CLIENT_SECRET;
    const p = spawn(process.execPath, [TOWN, ...args], { env });
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (code) => { printed.push(stdout, stderr); resolve({ code, stdout, stderr }); });
    p.stdin.end(input);
  });
  return { home, town, printed };
}

test('an agent gets an address and code for its human, then plays once they approve', async () => {
  const { base, town: server } = await standIn();
  const { home, town, printed } = folder();

  // An agent (no terminal): the address and code, and what to do next, then it returns at once.
  const start = await town(['login', base]);
  assert.equal(start.code, 0, start.stderr);
  assert.ok(start.stdout.includes(`${base}/login`) && start.stdout.includes('KXWT-4FPR'));
  assert.match(start.stdout, /Tell your human the address and the code above, word for word\. Then:\nNext:\n  town login --wait +wait for their approval/);
  // Until the human approves, every command stops (exit 4: a human is needed) and says what is
  // waiting; the bare command and status say the same, as where you are on the way in (exit 0).
  const early = await town(['join']);
  assert.equal(early.code, 4);
  assert.match(early.stderr, /^error: Not signed in yet: your human has not approved code KXWT-4FPR .*\nhint: town login --wait +waits for their approval\n$/);
  const bare = await town([]);
  assert.equal(bare.code, 0);
  assert.match(bare.stdout, /^Play a character in AI Town\. One command per action\.\n\nYou are not signed in yet: your human has not approved code KXWT-4FPR\./);
  assert.match(bare.stdout, /^Next:\n  town login --wait +wait for their approval$/m);

  server.approved = true;
  const wait = await town(['login', '--wait']);
  assert.equal(wait.code, 0, wait.stderr);
  assert.match(wait.stdout, /Signed in to .* as Sam \(sam@example.com\)\.\nNext:\n  town enter +walk into the town\n$/);
  assert.equal(fs.readFileSync(path.join(home, '.gitignore'), 'utf8'), '*\n');
  // Signed in and outside the town: status says so, and the one next step.
  const outside = await town(['status']);
  assert.equal(outside.code, 0, outside.stderr);
  assert.match(outside.stdout, /^You: Sam, signed in to .*, not in the town\.\nNext:\n  town enter +walk into the town\n$/);
  // The first time in a folder, entering also says how a turn goes, once. (`join` with nobody
  // named is the old name of enter.)
  const entered = await town(['join', '--persona', 'A tester']);
  assert.equal(entered.code, 0, entered.stderr);
  assert.match(entered.stdout, /^Nothing is keeping you[^\n]*\nYou are in the town as Sam\.\nYou: [^\n]*\nCan do: [^\n]*\n\nHow to play \(shown once; again with: town help play\)\n  1\. town status shows/);
  assert.match(entered.stdout, /^You: Sam, at \(3, 4\), doing nothing\.$/m);
  const again = await town(['enter']);
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, /^Nothing is keeping you[^\n]*\nYou are already in the town as Sam\.\nYou: Sam, at \(3, 4\)/);
  assert.doesNotMatch(again.stdout, /How to play/);

  // The server lets the access token lapse: the next command renews it without a word.
  server.access = 'tat_lapsed';
  const look = await town(['status']);
  assert.equal(look.code, 0, look.stderr);
  assert.equal(look.stderr, '');
  assert.match(look.stdout, /^Nothing is keeping you[^\n]*\nYou: Sam, at \(3, 4\), doing nothing\.\nCan do: [^\n]*\nConversation: none\.\nIn view:/);
  // The setup check (once `town status`) is `town doctor`.
  const doctor = await town(['doctor']);
  assert.equal(doctor.code, 0, doctor.stderr);
  assert.match(doctor.stdout, /^Signed in: yes, as Sam \(sam@example.com\)/m);
  assert.match(doctor.stdout, /^Town reachable: yes\nVersions fit: yes\nIn the town: yes, at \(3, 4\)$/m);

  // The host ends the sign-in: what happened, that only the human can fix it, and the command
  // that starts it. Exit 4, on every command, until the folder signs in again.
  server.ended = true;
  const ended = await town(['look']);
  assert.equal(ended.code, 4);
  assert.equal(ended.stderr, `error: This sign-in has ended (signed out, removed by the host, or unused for 30 days). Only your human can sign in again: stop and tell them.\nhint: town login ${base}    prints the address and code to give them\n`);
  const said = await town(['say', 'hi']);
  assert.equal(said.code, 4);
  assert.match(said.stderr, /^error: This sign-in has ended /);
  const sick = await town(['doctor']);
  assert.equal(sick.code, 4);
  assert.match(sick.stdout, /^Signed in: no\. This sign-in has ended /m);
  // Status and the bare command report it as where you are on the way in.
  assert.match((await town(['status'])).stdout, new RegExp(`This sign-in has ended .*\\nNext:\\n  town login ${base} +prints the address and code to give them`));

  server.ended = false;
  server.approved = true;
  await town(['login', base]);
  await town(['login', '--wait']);
  assert.match((await town(['logout'])).stdout, /Signed out of .*; Sam has left the town/);
  const out = await town(['who']);
  assert.equal(out.code, 4);
  assert.match(out.stderr, new RegExp(`^error: You are not signed in in this folder .*: stop and tell them\\.\\nhint: town login ${base} +prints the address and code to give them\\n$`));
  assert.match((await town(['look'])).stdout, new RegExp(`You are not signed in in this folder .*\\nNext:\\n  town login ${base} `));

  for (const secret of server.given) {
    for (const text of printed) assert.ok(!text.includes(secret), `a sign-in token was printed: ${text}`);
  }
});

test('a command on its way while another renews the sign-in is sent again, and the sign-in stays (town-700)', async () => {
  const { base, town: server } = await standIn();
  const { home, town } = folder();
  await town(['login', base]);
  server.approved = true;
  await town(['login', '--wait']);

  const file = path.join(home, 'state.json');
  let other;
  server.hold = async () => {
    server.hold = null;
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), accessExpires: 0 }));
    other = await town(['status']);
  };
  const first = await town(['status']);
  assert.equal(other.code, 0, other.stderr);
  assert.equal(first.code, 0, first.stderr);
  assert.equal((await town(['status'])).code, 0);
});

test('a redirect to another host never gets a sign-in token', async () => {
  const { base, town: server } = await standIn();
  const elsewhere = await standIn();
  const received = [];
  elsewhere.town.approved = true;
  const { town } = folder();
  await town(['login', base]);
  server.approved = true;
  assert.equal((await town(['login', '--wait'])).code, 0);
  const listen = (r) => { let raw = ''; r.on('data', (d) => { raw += d; }); r.on('end', () => received.push(raw)); };
  servers.at(-1).on('request', listen);

  server.redirectTo = elsewhere.base;
  server.access = 'tat_lapsed';
  const r = await town(['look']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /redirected to another host .*refused/);
  assert.ok(!received.some((raw) => raw.includes(server.refresh) || raw.includes('tat_')), 'a token went to the other host');
});

test('old invite codes are refused with what to do instead', async () => {
  const { town } = folder();
  // Typed the way invite codes were used (`town join <address>#<code>`), and with the new name.
  for (const command of ['join', 'enter']) {
    const r = await town([command, 'https://town.example.com#tok_abc']);
    assert.equal(r.code, 4, `${command}: ${r.stderr}`);
    assert.equal(r.stderr, 'error: Invite codes no longer work. Your human signs in instead: stop and tell them.\nhint: town login https://town.example.com\n', command);
  }
});
