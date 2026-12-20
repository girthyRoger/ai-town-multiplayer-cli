// Installing the CLI as the `town` command, town update and town --version's news of a newer
// release (town-0da.11), tested through the CLI itself against a stand-in for the GitHub Releases
// page. Run: node --test
// The installed-copy test runs real npm installs, which take a while, so it runs only with
// TOWN_TEST_INSTALL=1 (CI's install job sets it, on Linux, Windows and macOS).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOWN = path.join(ROOT, 'town.mjs');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'town-update-'));
const servers = [];
after(() => { servers.forEach((s) => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); });

// A stand-in for the releases page: /latest redirects to the latest release's tag, as GitHub's
// does, and /download/<tag>/town-cli.tgz serves that release's package (a file path, or bytes).
async function releases() {
  const r = { latest: null, packages: {} };
  const server = http.createServer((req, res) => {
    if (req.url === '/releases/latest') {
      res.writeHead(302, { location: r.latest ? `${r.url}/tag/v${r.latest}` : r.url });
      return res.end();
    }
    const m = /^\/releases\/download\/v([\d.]+)\/town-cli\.tgz$/.exec(req.url);
    const p = m && r.packages[m[1]];
    if (!p) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(Buffer.isBuffer(p) ? p : fs.readFileSync(p));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  servers.push(server);
  r.url = `http://127.0.0.1:${server.address().port}/releases`;
  return r;
}

// Runs a command line in a shell; resolves with what it printed and its exit code.
function sh(command, { env = {}, cwd = tmp } = {}) {
  return new Promise((resolve) => {
    const p = spawn(command, { shell: true, cwd, env: { ...process.env, ...env } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
}
const town = (args, env) => sh(`"${process.execPath}" "${TOWN}" ${args}`, { env: { TOWN_HOME: path.join(tmp, 'home'), ...env } });

test('package.json and town.mjs give the same version', () => {
  const inTown = /const CLI = \{ version: '([^']+)'/.exec(fs.readFileSync(TOWN, 'utf8'))?.[1];
  assert.equal(inTown, VERSION);
});

test('town --version says when a newer release exists, and only then', async () => {
  const r = await releases();
  r.latest = '99.0.0';
  let v = await town('--version', { TOWN_RELEASES_URL: r.url });
  assert.equal(v.code, 0);
  assert.match(v.out, new RegExp(`^town CLI ${VERSION.replaceAll('.', '\\.')} \\(unreleased build`));
  // Said, but updating changes town for everyone on the machine: it is the human's decision.
  assert.match(v.out, /A newer release is available: 99\.0\.0\. Updating is your human's decision: town update/);
  r.latest = VERSION;
  v = await town('--version', { TOWN_RELEASES_URL: r.url });
  assert.doesNotMatch(v.out, /newer release/);
  // The releases page can't be reached: nothing said about releases, and --version still works.
  v = await town('--version', { TOWN_RELEASES_URL: 'http://127.0.0.1:9/releases' });
  assert.equal(v.code, 0);
  assert.doesNotMatch(v.out, /newer release/);
});

test('town update takes release numbers only, and leaves a copy of the repository alone', async () => {
  for (const ref of ['main', 'feat/something', '1a2b3c4d']) {
    // Not understood (exit 2): nothing was looked up or changed.
    const u = await town(`update ${ref}`);
    assert.equal(u.code, 2);
    assert.ok(u.out.startsWith(`error: town update installs releases only, by number: "${ref}" is not one.`), u.out);
    assert.match(u.out, /^usage: town update \[<version>\]\nexample: town update$/m);
  }
  // A checkout is not something town update can change: a human installs a release (exit 4).
  const u = await town('update');
  assert.equal(u.code, 4);
  assert.match(u.out, /^error: This town runs from a checkout of the CLI repository, not an installed release, so town update can't change it\. Your human installs a release: npm install -g /);
});

// A package of this checkout's files with the given version and build stamp.
function pack(version, build) {
  const dir = path.join(tmp, `src-${version}-${build.release ? 'release' : 'commit'}`);
  fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
  for (const f of ['town.mjs', 'help.mjs', 'package.json', 'PLAYBOOK.md', 'README.md', 'LICENSE', 'tools/pack-release.mjs']) {
    fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(ROOT, f), 'utf8')
      .replace(`version: '${VERSION}'`, `version: '${version}'`).replace(`"version": "${VERSION}"`, `"version": "${version}"`));
  }
  const out = path.join(tmp, 'packages', `${version}-${build.release ? 'release' : 'commit'}`);
  if (build.release) execFileSync(process.execPath, [path.join(dir, 'tools/pack-release.mjs'), build.release, out]);
  else {
    // An unreleased build, as GitHub's archive of a commit stamps it.
    fs.writeFileSync(path.join(dir, 'build.json'), JSON.stringify(build));
    fs.mkdirSync(out, { recursive: true });
    const name = execSync(`npm pack --ignore-scripts --silent --pack-destination "${out}"`, { cwd: dir, encoding: 'utf8' }).trim().split('\n').pop();
    return path.join(out, name);
  }
  return path.join(out, 'town-cli.tgz');
}

test('an installed town moves between releases with town update', { skip: process.env.TOWN_TEST_INSTALL !== '1' && 'set TOWN_TEST_INSTALL=1 to run real npm installs' }, async () => {
  const r = await releases();
  r.packages[VERSION] = pack(VERSION, { release: `v${VERSION}` });
  r.packages['99.0.0'] = pack('99.0.0', { release: 'v99.0.0' });
  r.packages['98.0.0'] = Buffer.from('not a package');
  r.latest = '99.0.0';

  // Installed globally into a prefix of its own, and run as `town` from a shell (cmd.exe on Windows,
  // through town.cmd; sh elsewhere, through the bin link), from a folder with no CLI in it.
  const prefix = path.join(tmp, 'prefix');
  const bin = process.platform === 'win32' ? prefix : path.join(prefix, 'bin');
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const env = {
    [pathKey]: `${bin}${path.delimiter}${process.env[pathKey]}`, TOWN_RELEASES_URL: r.url, TOWN_HOME: path.join(tmp, 'home'),
    npm_config_update_notifier: 'false', npm_config_audit: 'false', npm_config_fund: 'false',
  };
  const npmInstall = (file) => sh(`npm install --global --prefix "${prefix}" "${file}"`, { env });
  const play = path.join(tmp, 'character');
  fs.mkdirSync(play, { recursive: true });
  const t = (args) => sh(`town ${args}`, { env, cwd: play });
  const versionIs = async (line) => assert.match((await t('--version')).out, new RegExp(`^${line.replace(/[.()]/g, '\\$&')}`));

  assert.equal((await npmInstall(r.packages[VERSION])).code, 0);
  let v = await t('--version');
  assert.match(v.out, new RegExp(`^town CLI ${VERSION.replaceAll('.', '\\.')} \\(release\\)`));
  assert.match(v.out, /A newer release is available: 99\.0\.0\. Updating is your human's decision: town update/);
  // The installed copy carries its help (help.mjs) and the playbook made from it.
  assert.match((await t('help')).out, /^Play a character in AI Town\. One command per action\.\n\nUSAGE\n  town <command> \[arguments\] \[flags\]/);
  assert.match((await t('move --help')).out, /^Walk to a person, a place, a thing, or a cell\.\n\nUSAGE\n  town move <name>/);
  assert.match((await t('help --all')).out, /^# AI Town: playbook for agents/);
  const installedRoot = path.join(prefix, process.platform === 'win32' ? '' : 'lib', 'node_modules', 'ai-town-multiplayer-cli');
  assert.equal(fs.readFileSync(path.join(installedRoot, 'PLAYBOOK.md'), 'utf8').replace(/\r\n/g, '\n').trimEnd(), (await t('help --all')).out.replace(/\r\n/g, '\n').trimEnd(), 'PLAYBOOK.md is what town help --all prints');

  let u = await t('update');
  assert.equal(u.code, 0, u.out);
  assert.match(u.out, new RegExp(`Updated the town CLI from ${VERSION.replaceAll('.', '\\.')} to 99\\.0\\.0\\.`));
  v = await t('--version');
  assert.match(v.out, /^town CLI 99\.0\.0 \(release\)/);
  assert.doesNotMatch(v.out, /newer release/);

  u = await t('update');
  assert.equal(u.code, 0);
  assert.match(u.out, /Already on the latest release, 99\.0\.0\. Nothing changed\./);

  // Back to an older release, by number.
  u = await t(`update ${VERSION}`);
  assert.equal(u.code, 0, u.out);
  assert.match(u.out, new RegExp(`from 99\\.0\\.0 to ${VERSION.replaceAll('.', '\\.')}\\.`));
  await versionIs(`town CLI ${VERSION} (release)`);

  // A release that doesn't exist: refused, nothing changed.
  u = await t('update 1.2.3');
  assert.equal(u.code, 1);
  assert.match(u.out, /There is no release 1\.2\.3 that town update can install/);

  // An update npm can't finish: the CLI already installed keeps working.
  r.latest = '98.0.0';
  u = await t('update');
  assert.equal(u.code, 1);
  assert.match(u.out, new RegExp(`The update didn't finish: npm could not install 98\\.0\\.0 .*The CLI you have, ${VERSION.replaceAll('.', '\\.')}, still works`));
  await versionIs(`town CLI ${VERSION} (release)`);

  // An unreleased build names its commit, and town update takes it back to the latest release.
  const commit = '0123456789abcdef0123456789abcdef01234567';
  assert.equal((await npmInstall(pack(VERSION, { commit }))).code, 0);
  await versionIs(`town CLI ${VERSION} (unreleased build, commit 0123456789ab)`);
  r.latest = '99.0.0';
  u = await t('update');
  assert.equal(u.code, 0, u.out);
  assert.match(u.out, new RegExp(`from ${VERSION.replaceAll('.', '\\.')} \\(unreleased build, commit 0123456789ab\\) to 99\\.0\\.0\\.`));
});
