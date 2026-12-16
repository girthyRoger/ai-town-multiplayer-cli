// Builds a release's installable package, town-cli.tgz (town-0da.11), for the release workflow and
// the install test. Usage: node tools/pack-release.mjs <vX.Y.Z> <output folder>
// Works on a copy of the package's files, so the checkout is left as it is. The copy is stamped as
// that release (build.json) and loses the prepare script, which only stamps builds installed from
// the repository: a package with an install-time script makes npm warn on every global install.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [tag, outDir] = process.argv.slice(2);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '') || !outDir) {
  console.error('Usage: node tools/pack-release.mjs <vX.Y.Z> <output folder>');
  process.exit(2);
}
if (tag !== `v${pkg.version}`) {
  console.error(`The tag ${tag} does not match the version in package.json, ${pkg.version}.`);
  process.exit(1);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'town-release-'));
try {
  for (const f of ['town.mjs', 'PLAYBOOK.md', 'README.md', 'LICENSE']) fs.copyFileSync(path.join(root, f), path.join(work, f));
  delete pkg.scripts?.prepare;
  fs.writeFileSync(path.join(work, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  fs.writeFileSync(path.join(work, 'build.json'), `${JSON.stringify({ release: tag })}\n`);
  // npm is a .cmd script on Windows, which Node only starts through a shell.
  const name = execFileSync('npm', ['pack', '--ignore-scripts', '--silent'], { cwd: work, encoding: 'utf8', shell: process.platform === 'win32' }).trim().split('\n').pop();
  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync(path.join(work, name), path.join(outDir, 'town-cli.tgz'));
  console.log(path.join(outDir, 'town-cli.tgz'));
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
