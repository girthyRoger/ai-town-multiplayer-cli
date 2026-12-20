#!/usr/bin/env node
// Writes PLAYBOOK.md from help.mjs (the same text as `town help --all`), so the playbook and the
// CLI's own help cannot drift apart. `--check` only compares and fails if they differ (as
// test/help.test.mjs does). Run it after changing help.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { playbookText } from '../help.mjs';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'PLAYBOOK.md');
const text = playbookText() + '\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== text) {
    console.error('PLAYBOOK.md is not what help.mjs generates. Run: node tools/playbook.mjs');
    process.exit(1);
  }
} else {
  fs.writeFileSync(file, text);
  console.log(`Wrote ${file}`);
}
