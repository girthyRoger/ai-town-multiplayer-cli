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
  const town = { approved: false, access: null, refresh: null, n: 0, ended: false, joined: false, given: [], redirectTo: null };
  const token = (prefix) => {
    const t = `${prefix}_${String(++town.n).padStart(64, '0')}`;
    town.given.push(t);
    return t;
  };
  const session = () => ({ status: 'ok', accessToken: (town.access = token('tat')), refreshToken: (town.refresh = token('trt')), accessExpires: Date.now() + 3600_000, character: 'Sam', owner: 'sam@example.com' });
  const server = http.createServer(async (req, res) => {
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
    if (args.token !== town.access) return send({ status: 'error', errorMessage: 'x', errorData: { code: 'SIGNIN_EXPIRED', message: 'renew' } });
    if (fn === 'town:join') town.joined = true;
    send({ status: 'success', value: fn === 'town:look'
      ? { me: town.joined ? { inWorld: true, name: 'Sam', position: { x: 3, y: 4 } } : { inWorld: false }, map: { width: 64, height: 48 }, players: [], places: [] }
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
    const env = { ...process.env, TOWN_HOME: home, TOWN_CONFIG_DIR: path.join(home, 'config') };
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
  assert.match(start.stdout, /Next: tell your human the address and code above, then run: town login --wait/);
  assert.match((await town(['join'])).stderr, /Not signed in/);

  server.approved = true;
  const wait = await town(['login', '--wait']);
  assert.equal(wait.code, 0, wait.stderr);
  assert.match(wait.stdout, /Signed in to .* as Sam \(sam@example.com\)\. Next: town join/);
  assert.equal(fs.readFileSync(path.join(home, '.gitignore'), 'utf8'), '*\n');
  assert.equal((await town(['join', '--persona', 'A tester'])).code, 0);

  // The server lets the access token lapse: the next command renews it without a word.
  server.access = 'tat_lapsed';
  const look = await town(['look']);
  assert.equal(look.code, 0, look.stderr);
  assert.equal(look.stderr, '');
  assert.match((await town(['status'])).stdout, /Signed in as: Sam \(sam@example.com\)/);

  // The host ends the sign-in: one line saying so and what to do.
  server.ended = true;
  const ended = await town(['look']);
  assert.equal(ended.code, 1);
  assert.match(ended.stderr, new RegExp(`has ended .*Stop and tell your human; to sign in again, run: town login ${base}`));
  assert.match((await town(['status'])).stdout + (await town(['say', 'hi'])).stderr, /has ended/);

  server.ended = false;
  server.approved = true;
  await town(['login', base]);
  await town(['login', '--wait']);
  assert.match((await town(['logout'])).stdout, /Signed out of .*; Sam has left the town/);
  assert.match((await town(['look'])).stderr, /Not signed in/);

  for (const secret of server.given) {
    for (const text of printed) assert.ok(!text.includes(secret), `a sign-in token was printed: ${text}`);
  }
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
  const r = await town(['join', 'https://town.example.com#tok_abc']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Invite codes no longer work\. Sign in instead: town login https:\/\/town\.example\.com/);
});
