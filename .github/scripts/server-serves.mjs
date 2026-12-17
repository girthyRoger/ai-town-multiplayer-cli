// A CLI release needs a server release that serves it: the server is released first, then the CLI
// (decision bead town-587 in the server repository). This reads every contract this CLI needs
// (`contract` and any `...Contract` in town.mjs's CLI object, such as one a single command needs)
// and checks that the latest server release serves each, by the server's rule: a served contract
// on the same line (0.BREAKING, or MAJOR from 1.0) at the same or a later addition.
//   Usage: node .github/scripts/server-serves.mjs [server-repo-url]
// Writes the step output `tag` (the latest server release). Fails, saying to release the server
// first, if that release does not serve this CLI.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const repo = process.argv[2] ?? 'https://github.com/girthyRoger/ai-town-multiplayer.git';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const versions = (text) => [...text.matchAll(/'(\d+\.\d+\.\d+)'/g)].map((m) => m[1]);

const cliObject = /const CLI = \{([^}]*)\}/.exec(readFileSync('town.mjs', 'utf8'))?.[1];
if (!cliObject) throw new Error('town.mjs has no `const CLI = { ... }`');
const needs = [...cliObject.matchAll(/\b(contract|\w+Contract)\s*:\s*'(\d+\.\d+\.\d+)'/g)].map((m) => ({ key: m[1], contract: m[2] }));
if (needs.length === 0) throw new Error('town.mjs names no contract');

const tag = git('ls-remote', '--tags', '--refs', '--sort=-v:refname', repo, 'v*').split('\n')[0]?.replace(/.*refs\/tags\//, '');
if (!tag) throw new Error('The server repository has no release tag');
const raw = `https://raw.githubusercontent.com/${repo.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '')}/${tag}/convex/contract.ts`;
const source = await (await fetch(raw)).text();
const servedText = /SERVED_CONTRACTS\s*=\s*\[([^\]]*)\]/.exec(source)?.[1];
if (servedText === undefined) throw new Error(`No SERVED_CONTRACTS in the server's ${tag} (${raw})`);
const served = versions(servedText);

const parse = (v) => {
  const [major, minor, patch] = v.split('.').map(Number);
  return major === 0 ? { line: `0.${minor}`, addition: patch } : { line: `${major}`, addition: minor };
};
const servedBy = (want) => served.some((s) => parse(s).line === parse(want).line && parse(s).addition >= parse(want).addition);

console.log(`Latest server release: ${tag}, serving ${served.join(', ')}`);
const missing = needs.filter((n) => !servedBy(n.contract));
for (const n of needs) console.log(`- ${n.key} ${n.contract}: ${servedBy(n.contract) ? 'served' : 'NOT served'}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
if (missing.length > 0) {
  console.log(`::error::The latest server release, ${tag}, does not serve ${missing.map((n) => `${n.key} ${n.contract}`).join(', ')}. Release the server first (it is released before the CLI), then release this CLI.`);
  process.exitCode = 1;
}
