// Sign-in for a server behind Cloudflare Access (town-0da.7), tested through the CLI itself against
// a stand-in town server that can sit behind a stand-in for Access. Run: node --test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOWN = fileURLToPath(new URL('../town.mjs', import.meta.url));
const ID = 'test-client.access';
const SECRET = 'secret-0123456789abcdef0123456789abcdef';

// Everything the CLI printed in these tests, to check that the secret never appears.
const printed = [];
const servers = [];
after(() => servers.forEach((s) => s.close()));

// A stand-in town server. With `guard`, it is behind a stand-in for Cloudflare Access: a call
// without the right headers is redirected to a login page, or (refuse: '403') gets Access's 403.
async function standIn({ guard = null, refuse = 'redirect' } = {}) {
  const seen = [];
  let joined = false;
  const server = http.createServer(async (req, res) => {
    // No sync connection here (town-v4u.10): the CLI asks as it did before.
    if (req.headers.upgrade) return res.writeHead(404).end();
    let body = '';
    for await (const c of req) body += c;
    if (req.url.startsWith('/cdn-cgi/access/')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<html>Sign in with Cloudflare Access</html>');
    }
    seen.push({ id: req.headers['cf-access-client-id'] ?? null, secret: req.headers['cf-access-client-secret'] ?? null });
    if (guard && !(req.headers['cf-access-client-id'] === guard.id && req.headers['cf-access-client-secret'] === guard.secret)) {
      if (refuse === '403') {
        res.writeHead(403, { 'content-type': 'text/html', server: 'cloudflare' });
        return res.end('<html>Forbidden. Cloudflare Access</html>');
      }
      res.writeHead(302, { location: `/cdn-cgi/access/login/town?redirect_url=${encodeURIComponent(req.url)}` });
      return res.end();
    }
    const fn = `town:${req.url.split('/api/run/town/')[1]}`;
    let value = null;
    if (fn === 'town:version') value = { server: { version: '0.4.0', build: 'test' }, contracts: ['0.2.0'], compatible: true };
    if (fn === 'town:join') joined = true;
    if (fn === 'town:look') value = joined
      ? { me: { inWorld: true, name: 'Tess', position: { x: 3, y: 4 } }, map: { width: 64, height: 48 }, players: [] }
      : { me: { inWorld: false } };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'success', value }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, port, seen };
}

// A character folder already signed in to `url` (town login is tested in login.test.mjs).
function signedIn(home, url) {
  fs.mkdirSync(home, { recursive: true });
  const far = Date.now() + 3600_000;
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url, signIn: url, character: 'Tess', owner: 'tess@example.com',
    accessToken: `tat_${'a'.repeat(64)}`, refreshToken: `trt_${'b'.repeat(64)}`, accessExpires: far,
  }));
  return home;
}

// A player's machine: one user-wide config folder, and a folder per character.
function machine() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'town-access-'));
  const config = path.join(root, 'config');
  let n = 0;
  return {
    config,
    character: () => path.join(root, `character${++n}`),
    // Runs `town <args>` for a character; `env` adds variables, `input` goes to standard input.
    town(home, args, { env = {}, input = '' } = {}) {
      // TOWN_RELEASES_URL: --version looks for a newer release; here it finds none, at once.
      const vars = { ...process.env, CLAUDECODE: '', TOWN_HOME: home, TOWN_CONFIG_DIR: config, TOWN_RELEASES_URL: 'http://127.0.0.1:9/releases', ...env };
      for (const k of ['TOWN_ACCESS_CLIENT_ID', 'TOWN_ACCESS_CLIENT_SECRET']) if (!(k in env)) delete vars[k];
      return new Promise((resolve) => {
        const p = spawn(process.execPath, [TOWN, ...args], { env: vars });
        let stdout = '', stderr = '';
        p.stdout.on('data', (d) => { stdout += d; });
        p.stderr.on('data', (d) => { stderr += d; });
        p.on('close', (code) => { printed.push(stdout, stderr); resolve({ code, stdout, stderr }); });
        p.stdin.end(input);
      });
    },
  };
}

test('without sign-in settings nothing changes, and a server behind Access says they are needed', async () => {
  const m = machine();
  const open = await standIn();
  const a = m.character();
  assert.equal((await m.town(signedIn(a, `${open.url}`), ['join'])).code, 0);
  const v = await m.town(a, ['--version']);
  assert.equal(v.code, 0);
  assert.match(v.stdout, /Sign-in \(Cloudflare Access\): none/);
  assert.match(v.stdout, /compatible/);
  assert.ok(open.seen.every((h) => h.id === null && h.secret === null), 'no sign-in headers without settings');

  const guarded = await standIn({ guard: { id: ID, secret: SECRET } });
  // Only a human can fix this: exit 4, and the message says to stop and tell them.
  const j = await m.town(signedIn(m.character(), `${guarded.url}`), ['join']);
  assert.equal(j.code, 4);
  assert.match(j.stderr, /^error: .* is behind Cloudflare Access/);
  assert.ok(j.stderr.includes(`town access set ${guarded.url}`));
  assert.match(j.stderr, /stop here and tell its human/);
  assert.match(j.stderr, /^hint: town doctor$/m);
  assert.doesNotMatch(j.stderr, /bad response/);
});

test('saved settings get every call through, join and --version included, and go only to their address', async () => {
  const m = machine();
  const guarded = await standIn({ guard: { id: ID, secret: SECRET } });
  const set = await m.town(m.character(), ['access', 'set', guarded.url], { input: `${ID}\n${SECRET}\n` });
  assert.equal(set.code, 0, set.stderr);

  const a = m.character();
  const j = await m.town(signedIn(a, `${guarded.url}`), ['join', '--persona', 'A tester']);
  assert.equal(j.code, 0, j.stderr);
  assert.match(j.stdout, /^Nothing is keeping you[^\n]*\nYou are in the town as Tess\./);
  assert.match(j.stdout, /^You: Tess, at \(3, 4\), doing nothing\.$/m);
  const v = await m.town(a, ['--version']);
  assert.equal(v.code, 0, v.stderr);
  assert.ok(v.stdout.includes(`Sign-in (Cloudflare Access): saved for ${guarded.url}`));
  assert.match(v.stdout, /compatible/);
  assert.ok(guarded.seen.length >= 4 && guarded.seen.every((h) => h.id === ID && h.secret === SECRET), 'every call signed in');

  // The same server under another address is another server: the saved settings don't go there.
  // (The stand-in listens on 127.0.0.1; Node 18 tries localhost as ::1 only, so it is told to try
  // IPv4 first, as newer Node effectively does.)
  const before = guarded.seen.length;
  const other = await m.town(signedIn(m.character(), `http://localhost:${guarded.port}`), ['join'], { env: { NODE_OPTIONS: '--dns-result-order=ipv4first' } });
  assert.equal(other.code, 4);
  assert.match(other.stderr, /is behind Cloudflare Access/);
  assert.ok(guarded.seen.slice(before).every((h) => h.id === null && h.secret === null), 'nothing sent to another address');
});

test('environment variables override saved settings and go to whatever server the CLI talks to', async () => {
  const m = machine();
  const env = { TOWN_ACCESS_CLIENT_ID: 'ci-client.access', TOWN_ACCESS_CLIENT_SECRET: 'ci-secret-fedcba9876543210' };
  const guarded = await standIn({ guard: { id: env.TOWN_ACCESS_CLIENT_ID, secret: env.TOWN_ACCESS_CLIENT_SECRET } });
  await m.town(m.character(), ['access', 'set', guarded.url], { input: `${ID}\n${SECRET}\n` });
  const a = m.character();
  assert.equal((await m.town(signedIn(a, `${guarded.url}`), ['join'], { env })).code, 0);
  const v = await m.town(a, ['--version'], { env });
  assert.match(v.stdout, /Sign-in \(Cloudflare Access\): from TOWN_ACCESS_CLIENT_ID \/ TOWN_ACCESS_CLIENT_SECRET/);
  assert.ok(guarded.seen.every((h) => h.id === env.TOWN_ACCESS_CLIENT_ID));
  await m.town(a, ['--version', '--json'], { env });
  for (const text of printed) assert.ok(!text.includes(env.TOWN_ACCESS_CLIENT_SECRET), `secret printed in: ${text}`);

  const half = await m.town(a, ['look'], { env: { TOWN_ACCESS_CLIENT_ID: 'only-the-id' } });
  assert.equal(half.code, 4);
  assert.match(half.stderr, /^error: Set both TOWN_ACCESS_CLIENT_ID and TOWN_ACCESS_CLIENT_SECRET/);
});

test('refused settings say so, the secret is never a flag, and it is never printed', async () => {
  const m = machine();
  for (const refuse of ['redirect', '403']) {
    const guarded = await standIn({ guard: { id: ID, secret: 'the-right-one' }, refuse });
    await m.town(m.character(), ['access', 'set', guarded.url], { input: `${ID}\n${SECRET}\n` });
    const a = m.character();
    const j = await m.town(signedIn(a, `${guarded.url}`), ['join']);
    assert.equal(j.code, 4);
    assert.match(j.stderr, /refused the sign-in settings saved for it/);
    await m.town(a, ['--version']);
    await m.town(a, ['--version', '--json']);
  }
  const show = await m.town(m.character(), ['access', 'show', '--json']);
  assert.equal(JSON.parse(show.stdout).saved.length, 2);
  await m.town(m.character(), ['access', 'show']);

  const flag = await m.town(m.character(), ['access', 'set', 'http://127.0.0.1:1', '--secret', 'typed-on-the-command-line']);
  // The command was not understood (exit 2): nothing was saved.
  assert.equal(flag.code, 2);
  assert.match(flag.stderr, /^error: The secret is never given as a flag/);
  assert.match(flag.stderr, /^usage: town access set/m);

  for (const text of printed) assert.ok(!text.includes(SECRET), `secret printed in: ${text}`);
});
