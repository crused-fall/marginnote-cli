    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const { spawnSync } = require('node:child_process');
    const test = require('node:test');

    const ROOT = path.resolve(__dirname, '..');
    const CLI = path.join(ROOT, 'bin', 'marginnote-cli.js');

    function run(args, env = {}) {
      const result = spawnSync(process.execPath, [CLI, ...args], {
        cwd: ROOT,
        env: { ...process.env, ...env },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return {
        status: typeof result.status === 'number' ? result.status : 1,
        stdout: result.stdout || '',
        stderr: result.stderr || '',
      };
    }

    test('help output advertises the stable command surface', () => {
      const result = run(['--help']);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /marginnote-cli overview/);
      assert.match(result.stdout, /marginnote-cli ai preferences export/);
      assert.match(result.stdout, /marginnote-cli read/);
    });

    test('capabilities exposes the registry in json and compact formats', () => {
      const jsonResult = run(['capabilities', '--json']);
      assert.equal(jsonResult.status, 0, jsonResult.stderr);
      const report = JSON.parse(jsonResult.stdout);
      assert.equal(report.ok, true);
      assert.equal(report.groupCount, 4);
      assert.equal(report.commandCount, 24);
      assert.equal(report.surfaceDocs.sections.length, 4);

      const compactResult = run(['capabilities', '--compact']);
      assert.equal(compactResult.status, 0, compactResult.stderr);
      assert.match(compactResult.stdout.trim(), /^groups=4 commands=24$/);
    });

    test('read returns structured json for a local file', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marginnote-cli-test-'));
      const filePath = path.join(tempDir, 'sample.txt');
      fs.writeFileSync(filePath, 'alpha\nbeta\n', 'utf8');

      const result = run(['read', filePath, '--json']);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.ok, true);
      assert.equal(report.kind, 'read');
      assert.equal(report.type, 'file');
      assert.equal(report.path, filePath);
      assert.deepEqual(report.lines.slice(0, 2), ['alpha', 'beta']);
    });
