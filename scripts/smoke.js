#!/usr/bin/env node
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'marginnote-cli.js');
const TEMP_KEY = 'mindbooks_use_ai_ocr';

function runCli(args, env = {}) {
  const command = `marginnote-cli ${args.map((value) => String(value)).join(' ')}`;
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 10 * 1024 * 1024,
  });

  return {
    command,
    status: typeof result.status === 'number' ? result.status : 1,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

function parseJson(command, text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${command} did not return valid JSON: ${error.message}`);
  }
}

function ensure(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function cleanupDefaultsDomain(domain) {
  try {
    spawnSync('defaults', ['delete', domain], { stdio: 'ignore' });
  } catch {
    // Ignore cleanup failures for temporary smoke domains.
  }
}

function renderText(report) {
  const lines = [
    `${report.title}${report.ok ? ' passed' : ' failed'}`,
    report.summary ? `Summary: ${report.summary}` : null,
    report.error ? `Error: ${report.error}` : null,
    '',
  ].filter(Boolean);
  for (const check of report.checks || []) {
    const details = check.detail ? ` ${JSON.stringify(check.detail)}` : '';
    lines.push(`- ${check.name}: ${check.ok ? 'ok' : 'failed'}${details}`);
  }
  if (report.cleanup) {
    lines.push('', `Cleanup: tempDir=${report.cleanup.tempDir}`);
  }
  return lines.join('\n');
}

function renderCompact(report) {
  const status = report.ok ? 'ok=yes' : 'ok=no';
  return [
    status,
    `kind=${report.kind}`,
    `checks=${Array.isArray(report.checks) ? report.checks.length : 0}`,
    report.cleanup && report.cleanup.preferenceDomain ? `domain=${report.cleanup.preferenceDomain}` : null,
    report.error ? `error=${report.error}` : null,
  ].filter(Boolean).join(' ');
}

async function main() {
  const output = process.argv.includes('--json')
    ? 'json'
    : process.argv.includes('--compact')
      ? 'compact'
      : 'text';

  const report = {
    ok: false,
    kind: 'marginnote_cli_smoke',
    title: 'marginnote-cli smoke test',
    summary: '',
    generatedAt: new Date().toISOString(),
    checks: [],
    warnings: [],
  };

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marginnote-cli-smoke-'));
  const preferenceDomain = `com.codex.marginnote-cli.smoke.${process.pid}.${Date.now()}`;
  const snapshotPath = path.join(tempDir, 'native-ai-preferences.snapshot.json');

  try {
    let result = runCli(['--help']);
    ensure(result.status === 0, `help command failed:\n${result.stderr || result.stdout}`);
    ensure(result.stdout.includes('marginnote-cli'), 'help output is missing the command name');
    ensure(result.stdout.includes('marginnote-cli overview'), 'help output is missing the overview command');
    ensure(result.stdout.includes('ai preferences'), 'help output is missing the preferences section');
    report.checks.push({
      name: 'help',
      ok: true,
      command: result.command,
    });

    result = runCli(['capabilities', '--json']);
    ensure(result.status === 0, `capabilities command failed:\n${result.stderr || result.stdout}`);
    const capabilities = parseJson(result.command, result.stdout);
    ensure(capabilities.ok === true, 'capabilities report is not ok');
    ensure(capabilities.groupCount >= 4, `expected at least 4 command groups, got ${capabilities.groupCount}`);
    ensure(capabilities.commandCount === 24, `expected 24 commands, got ${capabilities.commandCount}`);
    ensure(
      capabilities.surfaceDocs &&
        Array.isArray(capabilities.surfaceDocs.sections) &&
        capabilities.surfaceDocs.sections.length >= 4 &&
        capabilities.surfaceDocs.discovery &&
        typeof capabilities.surfaceDocs.discovery.command === 'string' &&
        Array.isArray(capabilities.surfaceDocs.commonFlows) &&
        capabilities.surfaceDocs.commonFlows.length >= 4,
      'capabilities did not expose the shared surfaceDocs catalog'
    );
    report.checks.push({
      name: 'capabilities',
      ok: true,
      command: result.command,
      detail: {
        groupCount: capabilities.groupCount,
        commandCount: capabilities.commandCount,
        surfaceDocsSections: capabilities.surfaceDocs ? capabilities.surfaceDocs.sections.length : 0,
      },
    });

    result = runCli(['overview', '--json']);
    ensure(result.status === 0, `overview command failed:\n${result.stderr || result.stdout}`);
    const overview = parseJson(result.command, result.stdout);
    ensure(overview.ok === true, 'overview report is not ok');
    ensure(overview.kind === 'overview', `unexpected overview kind ${overview.kind}`);
    ensure(
      overview.status &&
        overview.doctor &&
        overview.aiOverview &&
        overview.capabilities &&
        overview.status.kind === 'app_inspect' &&
        overview.doctor.kind === 'doctor' &&
        overview.aiOverview.kind === 'ai_overview' &&
        overview.capabilities.kind === 'capabilities',
      'overview did not expose nested status/doctor/ai/capabilities reports'
    );
    ensure(
      Array.isArray(overview.surfaceCounts) || typeof overview.surfaceCounts === 'object',
      'overview did not expose surface counts'
    );
    ensure(
      Array.isArray(overview.recommendedCommands) &&
        overview.recommendedCommands.includes('marginnote-cli ai overview --json') &&
        overview.recommendedCommands.includes('marginnote-cli doctor --json'),
      'overview did not expose the expected recommended commands'
    );
    report.checks.push({
      name: 'overview',
      ok: true,
      command: result.command,
      detail: {
        kind: overview.kind,
        visible: overview.surfaceCounts ? overview.surfaceCounts.visible : undefined,
      },
    });

    result = runCli(['doctor', '--json']);
    ensure(result.status === 0, `doctor command failed:\n${result.stderr || result.stdout}`);
    const doctor = parseJson(result.command, result.stdout);
    ensure(doctor.ok === true, 'doctor report is not ok');
    ensure(doctor.app && doctor.app.exists === true, 'doctor did not see the installed app bundle');
    ensure(
      doctor.nativeAi &&
        doctor.nativeAi.conclusions &&
        doctor.nativeAi.conclusions.nativeAiPresent === true,
      'doctor did not surface native AI evidence'
    );
    report.checks.push({
      name: 'doctor',
      ok: true,
      command: result.command,
      detail: {
        appExists: doctor.app.exists,
        nativeAiPresent: doctor.nativeAi.conclusions.nativeAiPresent,
      },
    });

    result = runCli([
      '--preference-domain',
      preferenceDomain,
      'ai',
      'preferences',
      'export',
      snapshotPath,
      '--snapshot',
      '--json',
    ]);
    ensure(result.status === 0, `preference export failed:\n${result.stderr || result.stdout}`);
    const snapshot = parseJson(result.command, result.stdout);
    ensure(snapshot.ok === true, 'snapshot export report is not ok');
    ensure(snapshot.kind === 'ai_preferences_export', `unexpected export kind ${snapshot.kind}`);
    ensure(snapshot.fieldCount === 0, `expected an empty temp domain snapshot, got ${snapshot.fieldCount} fields`);
    ensure(
      Array.isArray(snapshot.missingKeys) && snapshot.missingKeys.includes(TEMP_KEY),
      'snapshot did not include the writable key in missingKeys'
    );
    ensure(fs.existsSync(snapshotPath), 'snapshot file was not written');
    report.checks.push({
      name: 'preferences snapshot',
      ok: true,
      command: result.command,
      detail: {
        fieldCount: snapshot.fieldCount,
        missingKeyCount: Array.isArray(snapshot.missingKeys) ? snapshot.missingKeys.length : 0,
      },
    });

    result = runCli([
      '--preference-domain',
      preferenceDomain,
      'ai',
      'preferences',
      'set',
      TEMP_KEY,
      'true',
      '--json',
    ]);
    ensure(result.status === 0, `preference set failed:\n${result.stderr || result.stdout}`);
    const setReport = parseJson(result.command, result.stdout);
    ensure(setReport.ok === true, 'preference set report is not ok');
    ensure(setReport.kind === 'ai_preferences_write', `unexpected write kind ${setReport.kind}`);
    ensure(setReport.changedCount === 1, `expected one changed key, got ${setReport.changedCount}`);
    ensure(
      setReport.after &&
        setReport.after.currentValues &&
        setReport.after.currentValues[TEMP_KEY] === true,
      'preference set did not stick in the after-state'
    );
    report.checks.push({
      name: 'preferences set',
      ok: true,
      command: result.command,
      detail: {
        changedCount: setReport.changedCount,
      },
    });

    result = runCli([
      '--preference-domain',
      preferenceDomain,
      'ai',
      'preferences',
      'export',
      '--json',
    ]);
    ensure(result.status === 0, `post-set export failed:\n${result.stderr || result.stdout}`);
    const afterSet = parseJson(result.command, result.stdout);
    ensure(afterSet.ok === true, 'post-set export report is not ok');
    ensure(afterSet.fieldCount === 1, `expected one exported field after set, got ${afterSet.fieldCount}`);
    ensure(afterSet.patch && afterSet.patch[TEMP_KEY] === true, 'post-set export did not reflect the new value');
    report.checks.push({
      name: 'preferences readback',
      ok: true,
      command: result.command,
      detail: {
        fieldCount: afterSet.fieldCount,
      },
    });

    result = runCli([
      '--preference-domain',
      preferenceDomain,
      'ai',
      'preferences',
      'restore',
      snapshotPath,
      '--json',
    ]);
    ensure(result.status === 0, `preference restore failed:\n${result.stderr || result.stdout}`);
    const restoreReport = parseJson(result.command, result.stdout);
    ensure(restoreReport.ok === true, 'preference restore report is not ok');
    ensure(restoreReport.kind === 'ai_preferences_write', `unexpected restore kind ${restoreReport.kind}`);
    ensure(restoreReport.operation === 'restore', `unexpected restore operation ${restoreReport.operation}`);
    ensure(restoreReport.changedCount === 1, `expected one changed key on restore, got ${restoreReport.changedCount}`);
    report.checks.push({
      name: 'preferences restore',
      ok: true,
      command: result.command,
      detail: {
        changedCount: restoreReport.changedCount,
      },
    });

    result = runCli([
      '--preference-domain',
      preferenceDomain,
      'ai',
      'preferences',
      'export',
      '--json',
    ]);
    ensure(result.status === 0, `final export failed:\n${result.stderr || result.stdout}`);
    const afterRestore = parseJson(result.command, result.stdout);
    ensure(afterRestore.ok === true, 'final export report is not ok');
    ensure(afterRestore.fieldCount === 0, `expected the restored temp domain to be empty, got ${afterRestore.fieldCount}`);
    ensure(
      !Object.prototype.hasOwnProperty.call(afterRestore.patch || {}, TEMP_KEY),
      'restored temp domain still exposes the test key'
    );
    report.checks.push({
      name: 'preferences final readback',
      ok: true,
      command: result.command,
      detail: {
        fieldCount: afterRestore.fieldCount,
      },
    });

    report.ok = true;
    report.summary = `Smoke test passed (${report.checks.length} checks).`;
  } catch (error) {
    report.error = error && error.message ? error.message : String(error);
    report.summary = `Smoke test failed after ${report.checks.length} successful check(s).`;
    report.warnings.push('smoke_failed');
  } finally {
    report.cleanup = {
      tempDir,
      preferenceDomain,
      snapshotPath,
    };
    cleanupDefaultsDomain(preferenceDomain);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failures for temporary smoke files.
    }
  }

  if (output === 'json') {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (output === 'compact') {
    process.stdout.write(`${renderCompact(report)}\n`);
  } else {
    process.stdout.write(`${renderText(report)}\n`);
  }

  if (!report.ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
