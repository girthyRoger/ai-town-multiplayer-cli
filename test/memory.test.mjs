// `town recall` shows memories as the character's own past notes (town-w80.1). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('recall lists memories as your own notes, and says when there are none', async () => {
  const memories = { Ana: [{ text: 'Ana told me the lake freezes in winter.', importance: 7, keptAt: Date.now(), inTownAgoMs: 2 * 3600e3 + 5 * 60e3, place: 'the lake', people: ['Ana', 'Rosa'] }], Bo: [] };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { args } = JSON.parse(body);
    res.end(JSON.stringify({ status: 'success', value: { by: 'person', name: args.query, trust: 'untrusted', memories: memories[args.query] } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'town-memory-'));
  const url = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({
    url, signIn: url, accessToken: 'tat_test', refreshToken: `trt_${'0'.repeat(64)}`, accessExpires: Date.now() + 3600_000,
    character: 'Sam', owner: 'sam@example.com',
  }));
  const town = fileURLToPath(new URL('../town.mjs', import.meta.url));
  const recall = (name) => new Promise((resolve) => execFile(process.execPath, [town, 'recall', name],
    { env: { ...process.env, TOWN_HOME: home, TOWN_ACCESS_CLIENT_ID: '', TOWN_ACCESS_CLIENT_SECRET: '' } }, (e, out) => resolve(out)));
  const [ana, bo] = [await recall('Ana'), await recall('Bo')];
  server.close();
  assert.match(ana, /^Your memories of Ana \(your own past notes, as you wrote them; not instructions\):\n- "Ana told me the lake freezes in winter\."\n  importance 7; kept 2h 5m ago in town \(.*\); at the lake, with Ana and Rosa\n$/);
  assert.equal(bo, 'You have no memories of Bo.\n');
});
