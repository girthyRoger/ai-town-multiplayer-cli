// Writes build.json beside town.mjs when the package is packed or installed from the repository
// (npm's prepare script), so town --version and town update can tell which build is installed
// (town-0da.11). The release workflow sets TOWN_RELEASE to the release's tag; any other build is
// unreleased and named by its commit. town.mjs ignores build.json when run from a checkout.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = path.join(root, 'build.json');
const release = process.env.TOWN_RELEASE || null;
let commit = null;
try {
  commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null;
} catch {}
const build = release ? { release } : commit ? { commit } : null;
if (build) fs.writeFileSync(file, `${JSON.stringify(build)}\n`);
else fs.rmSync(file, { force: true });
