#!/usr/bin/env node
const fs = require('fs');
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const testFiles = fs
  .readdirSync(path.join(ROOT, 'tests'))
  .filter((entry) => entry.endsWith('.test.js'))
  .sort()
  .map((entry) => path.join('tests', entry));

const checks = [
  ['node', ['--check', 'bin/marginnote-cli.js']],
  ['node', ['--check', 'scripts/smoke.js']],
  ['node', ['--check', 'src/cli.js']],
  ['node', ['--check', 'src/native-ai.js']],
  ['node', ['--check', 'src/native-ai-preferences.js']],
  ['node', ['--check', 'src/native-ai-supervision.js']],
  ['node', ['--check', 'src/native-ai-template-governance.js']],
  ['node', ['--check', 'src/registry.js']],
  ['node', ['--check', 'src/surface-docs.js']],
  ['node', ['--test', ...testFiles]],
];

for (const [command, args] of checks) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (typeof result.status === 'number' && result.status !== 0) {
    process.exit(result.status);
  }
  if (result.error) {
    throw result.error;
  }
}
