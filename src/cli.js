const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { Command } = require('commander');
const { capabilityRegistry, flattenCapabilities } = require('./registry');
const { buildCommandSurfaceDocs, formatCommandSurfaceFooter } = require('./surface-docs');
const { buildSupervisionMatrix, renderSupervisionMatrixText } = require('./native-ai-supervision');
const {
  analyzeTemplates,
} = require('./native-ai-template-governance');
const {
  DEFAULT_PREFERENCE_DOMAIN,
  buildAiPreferencesAfterRestoreReport,
  buildAiPreferencesAfterWriteReport,
  buildAiPreferencesAfterResetReport,
  buildAiPreferencesExportReport,
  buildAiPreferencesReport,
  buildAiPreferencesWriteReport,
  getPreferenceValue,
  normalizePreferenceWriteValue,
  normalizePreferenceResetKey,
  renderAiPreferences,
  renderAiPreferencesExport,
  renderAiPreferencesWrite,
  WRITABLE_AI_PREFERENCES,
} = require('./native-ai-preferences');

function loadNativeAi() {
  const modulePath = require.resolve('./native-ai');
  delete require.cache[modulePath];
  return require('./native-ai');
}

function outputText(text) {
  process.stdout.write(`${text}\n`);
}

function outputJson(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function compactText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function safeRead(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function listFiles(targetPath, maxDepth = 1, currentDepth = 0) {
  if (!fs.existsSync(targetPath)) return [];
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return [targetPath];
  if (!stat.isDirectory() || currentDepth >= maxDepth) return [targetPath];
  const entries = fs.readdirSync(targetPath);
  const results = [];
  for (const entry of entries) {
    results.push(...listFiles(path.join(targetPath, entry), maxDepth, currentDepth + 1));
  }
  return results;
}

function fileSummary(targetPath) {
  if (!fs.existsSync(targetPath)) {
    return { path: targetPath, exists: false };
  }
  const stat = fs.statSync(targetPath);
  return {
    path: targetPath,
    exists: true,
    isDirectory: stat.isDirectory(),
    isFile: stat.isFile(),
    size: stat.isFile() ? stat.size : null,
    modifiedAt: stat.mtimeMs,
  };
}

function detectProcess() {
  const commands = [
    ['pgrep', ['-af', 'MarginNote 4']],
    ['pgrep', ['-af', 'MarginNote']],
  ];
  const seen = new Set();
  for (const [command, args] of commands) {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const lines = String(result.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const line of lines) {
      seen.add(line);
    }
  }
  const processes = Array.from(seen).slice(0, 10);
  return {
    running: processes.length > 0,
    processes,
  };
}

function normalizeTargetPath(value) {
  if (!value) return '';
  return String(value).replace(/^~(?=$|\/)/, os.homedir());
}

function readMaybeJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonFile(targetPath, payload) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function buildAiPreferenceSnapshotPayload(report, options = {}) {
  return {
    version: 1,
    kind: 'ai_preferences_snapshot',
    generatedAt: report.generatedAt || new Date().toISOString(),
    domain: report.domain || DEFAULT_PREFERENCE_DOMAIN,
    totalSupportedKeys: report.totalSupportedKeys || 0,
    patch: report.patch || {},
    missingKeys: Array.isArray(report.missingKeys) ? report.missingKeys.slice() : [],
    app: report.app || null,
    outputPath: options.outputPath || '',
  };
}

function parseAiPreferenceRestoreInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      error: 'restore_not_an_object',
    };
  }

  if (input.kind === 'ai_preferences_snapshot' || Object.prototype.hasOwnProperty.call(input, 'patch') || Object.prototype.hasOwnProperty.call(input, 'missingKeys')) {
    const patch = input.patch;
    const missingKeys = input.missingKeys;
    if (patch !== undefined && (!patch || typeof patch !== 'object' || Array.isArray(patch))) {
      return {
        ok: false,
        error: 'snapshot_patch_not_an_object',
      };
    }
    if (missingKeys !== undefined && !Array.isArray(missingKeys)) {
      return {
        ok: false,
        error: 'snapshot_missing_keys_not_an_array',
      };
    }
    return {
      ok: true,
      format: 'snapshot',
      patch: patch && typeof patch === 'object' ? patch : {},
      missingKeys: Array.isArray(missingKeys) ? missingKeys : [],
    };
  }

  return {
    ok: true,
    format: 'patch',
    patch: input,
    missingKeys: [],
  };
}

function readPathTarget(targetPath, options = {}) {
  const resolved = path.resolve(normalizeTargetPath(targetPath));
  if (!fs.existsSync(resolved)) {
    return {
      ok: false,
      kind: 'read',
      path: resolved,
      error: 'not_found',
    };
  }

  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    const entries = fs.readdirSync(resolved).slice(0, options.limit || 50);
    return {
      ok: true,
      kind: 'read',
      path: resolved,
      type: 'directory',
      entries,
      entryCount: fs.readdirSync(resolved).length,
    };
  }

  const text = fs.readFileSync(resolved, 'utf8');
  const json = options.json || resolved.endsWith('.json') ? readMaybeJson(resolved) : null;
  return {
    ok: true,
    kind: 'read',
    path: resolved,
    type: 'file',
    size: stat.size,
    lines: text.split(/\r?\n/).slice(0, options.lines || 80),
    json,
  };
}

function renderRead(report, options = {}) {
  if (options.json) return report;
  if (!report.ok) {
    return `Read failed: ${report.path}\n- error=${report.error}`;
  }
  if (report.type === 'directory') {
    return [
      `Read directory: ${report.path}`,
      `Entries: ${report.entryCount}`,
      ...(report.entries || []).map((entry) => `- ${entry}`),
    ].join('\n');
  }
  const lines = [
    `Read file: ${report.path}`,
    `Size: ${report.size} bytes`,
    ...(report.lines || []).map((line) => line),
  ];
  return lines.join('\n');
}

function buildAppStatus(nativeAiReport, options = {}) {
  const processInfo = detectProcess();
  const appPath = process.env.MN4_APP_PATH || options.appPath || '/Applications/MarginNote 4.app';
  const appInfo = nativeAiReport.appInfo || {};
  const container = nativeAiReport.containerState || {};
  return {
    ok: true,
    kind: 'app_status',
    generatedAt: nativeAiReport.generatedAt,
    appPath,
    exists: appInfo.exists,
    running: processInfo.running,
    runningProcesses: processInfo.processes,
    bundleId: appInfo.bundleId || null,
    version: appInfo.version || null,
    build: appInfo.build || null,
    resources: {
      root: path.join(appPath, 'Contents', 'Resources'),
      infoPlist: path.join(appPath, 'Contents', 'Info.plist'),
    },
    container: {
      root: container.root || null,
      chatMemories: container.chatMemories || null,
      aiBreakdownProgress: container.aiBreakdownProgress || null,
      sqlite: container.sqlite || null,
    },
    authRequired: false,
    authSource: 'not_required',
    conclusions: nativeAiReport.conclusions || {},
  };
}

function buildAppInventory(nativeAiReport, options = {}) {
  const appPath = process.env.MN4_APP_PATH || options.appPath || '/Applications/MarginNote 4.app';
  const appInfo = nativeAiReport.appInfo || {};
  const container = nativeAiReport.containerState || {};
  const resourcesRoot = path.join(appPath, 'Contents', 'Resources');
  const containerRoot = container.root || path.join(
    os.homedir(),
    'Library',
    'Containers',
    'QReader.MarginStudy.easy',
    'Data',
    'Documents'
  );
  const promptModulesEnPath = path.join(resourcesRoot, 'PromptModules-en.json');
  const promptModulesZhHansPath = path.join(resourcesRoot, 'PromptModules-zh-Hans.json');
  const localizableStringsPath = path.join(resourcesRoot, 'en.lproj', 'Localizable.strings');
  const binaryPath = path.join(appPath, 'Contents', 'MacOS', 'MarginNote 4');
  const chatMemoriesPath = path.join(containerRoot, 'ChatMemories');
  const aiBreakdownProgressPath = path.join(containerRoot, 'AIBreakdownProgress');
  const sqlitePath = path.join(containerRoot, '.MN4NotebookDatabase', 'MarginNotes.sqlite');

  const paths = {
    appBundle: fileSummary(appPath),
    infoPlist: fileSummary(path.join(appPath, 'Contents', 'Info.plist')),
    resourcesRoot: fileSummary(resourcesRoot),
    binary: fileSummary(binaryPath),
    promptModulesEn: fileSummary(promptModulesEnPath),
    promptModulesZhHans: fileSummary(promptModulesZhHansPath),
    localizableStrings: fileSummary(localizableStringsPath),
    containerRoot: fileSummary(containerRoot),
    chatMemories: fileSummary(chatMemoriesPath),
    aiBreakdownProgress: fileSummary(aiBreakdownProgressPath),
    sqlite: fileSummary(sqlitePath),
  };

  const conclusions = {
    bundlePresent: paths.appBundle.exists && paths.infoPlist.exists,
    resourcesPresent: paths.resourcesRoot.exists,
    promptModulesPresent: paths.promptModulesEn.exists || paths.promptModulesZhHans.exists,
    localizedStringsPresent: paths.localizableStrings.exists,
    containerRootPresent: paths.containerRoot.exists,
    containerTracesPresent: paths.chatMemories.exists || paths.aiBreakdownProgress.exists || paths.sqlite.exists,
    breakdownTracePresent: paths.aiBreakdownProgress.exists,
    sqlitePlaceholder: nativeAiReport.conclusions ? !!nativeAiReport.conclusions.emptySqlitePlaceholder : false,
  };

  const warnings = [];
  if (!conclusions.bundlePresent) warnings.push('app_bundle_missing');
  if (!conclusions.resourcesPresent) warnings.push('resources_missing');
  if (!conclusions.promptModulesPresent) warnings.push('prompt_modules_missing');
  if (!conclusions.containerRootPresent) warnings.push('container_missing');

  return {
    ok: true,
    kind: 'app_inventory',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote App Inventory',
    summary: conclusions.bundlePresent
      ? 'MarginNote app bundle and local evidence paths are available.'
      : 'MarginNote app bundle inventory collected, but some paths are missing.',
    warnings,
    appPath,
    appInfo,
    paths,
    evidence: Object.entries(paths).map(([label, summary]) => ({ label, ...summary })),
    conclusions,
    details: {
      appPath,
      appInfo,
      paths,
      conclusions,
    },
  };
}

function buildAppInspectReport(nativeAiReport, options = {}) {
  const status = buildAppStatus(nativeAiReport, options);
  const inventory = buildAppInventory(nativeAiReport, options);
  return {
    ok: true,
    kind: 'app_inspect',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote App Inspection',
    summary: [
      `App ${status.exists ? 'present' : 'missing'}`,
      `native AI ${status.conclusions.nativeAiPresent ? 'present' : 'missing'}`,
      `container traces ${inventory.conclusions.containerTracesPresent ? 'present' : 'missing'}`,
    ].join(', '),
    warnings: [...new Set([...(status.conclusions.nativeAiPresent ? [] : ['native_ai_signals_missing']), ...inventory.warnings])],
    status,
    inventory,
    app: status,
    evidence: inventory.evidence,
    details: {
      status,
      inventory,
    },
  };
}

function renderAppStatus(report, options = {}) {
  if (options.json) return report;
  const lines = [
    'MarginNote App Status',
    `App path: ${report.appPath}`,
    `Exists: ${report.exists ? 'yes' : 'no'}`,
    `Running: ${report.running ? 'yes' : 'no'}`,
    `Bundle ID: ${report.bundleId || '(unknown)'}`,
    `Version: ${report.version || '(unknown)'}`,
    `Build: ${report.build || '(unknown)'}`,
    `Container: ${report.container.root || '(unknown)'}`,
    `AI present: ${report.conclusions.nativeAiPresent ? 'yes' : 'no'}`,
    `AI Breakdown traces: ${report.conclusions.aiBreakdownPresent ? 'yes' : 'no'}`,
    `Auth required: ${report.authRequired ? 'yes' : 'no'}`,
    `Auth source: ${report.authSource}`,
  ];
  if (report.runningProcesses && report.runningProcesses.length) {
    lines.push('', 'Running processes:');
    report.runningProcesses.forEach((proc) => lines.push(`- ${proc}`));
  }
  return lines.join('\n');
}

function renderAppInventory(report, options = {}) {
  if (options.json) return report;
  const paths = report.paths || {};
  const lines = [
    'MarginNote App Inventory',
    `App path: ${report.appPath}`,
    `Bundle present: ${report.conclusions.bundlePresent ? 'yes' : 'no'}`,
    `Resources present: ${report.conclusions.resourcesPresent ? 'yes' : 'no'}`,
    `Prompt modules present: ${report.conclusions.promptModulesPresent ? 'yes' : 'no'}`,
    `Localized strings present: ${report.conclusions.localizedStringsPresent ? 'yes' : 'no'}`,
    `Container root present: ${report.conclusions.containerRootPresent ? 'yes' : 'no'}`,
    `Container traces present: ${report.conclusions.containerTracesPresent ? 'yes' : 'no'}`,
    `Empty sqlite placeholder: ${report.conclusions.sqlitePlaceholder ? 'yes' : 'no'}`,
    '',
    'Paths:',
    `- App bundle: ${paths.appBundle ? (paths.appBundle.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- Info.plist: ${paths.infoPlist ? (paths.infoPlist.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- Resources: ${paths.resourcesRoot ? (paths.resourcesRoot.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- PromptModules-en: ${paths.promptModulesEn ? (paths.promptModulesEn.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- PromptModules-zh-Hans: ${paths.promptModulesZhHans ? (paths.promptModulesZhHans.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- Localizable.strings: ${paths.localizableStrings ? (paths.localizableStrings.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- Container root: ${paths.containerRoot ? (paths.containerRoot.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- ChatMemories: ${paths.chatMemories ? (paths.chatMemories.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- AIBreakdownProgress: ${paths.aiBreakdownProgress ? (paths.aiBreakdownProgress.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- MarginNotes.sqlite: ${paths.sqlite ? (paths.sqlite.exists ? 'present' : 'missing') : '(unknown)'}`,
  ];
  return lines.join('\n');
}

function renderAppInspect(report, options = {}) {
  if (options.json) return report;
  const status = report.status || {};
  const inventory = report.inventory || {};
  const paths = inventory.paths || {};
  const lines = [
    'MarginNote App Inspection',
    `App path: ${status.appPath || inventory.appPath || '(unknown)'}`,
    `Exists: ${status.exists ? 'yes' : 'no'}`,
    `Running: ${status.running ? 'yes' : 'no'}`,
    `Bundle ID: ${status.bundleId || '(unknown)'}`,
    `Version: ${status.version || '(unknown)'}`,
    `Build: ${status.build || '(unknown)'}`,
    `Native AI present: ${status.conclusions && status.conclusions.nativeAiPresent ? 'yes' : 'no'}`,
    `Container traces present: ${inventory.conclusions && inventory.conclusions.containerTracesPresent ? 'yes' : 'no'}`,
    '',
    'Key paths:',
    `- App bundle: ${paths.appBundle ? (paths.appBundle.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- Resources: ${paths.resourcesRoot ? (paths.resourcesRoot.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- PromptModules-en: ${paths.promptModulesEn ? (paths.promptModulesEn.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- PromptModules-zh-Hans: ${paths.promptModulesZhHans ? (paths.promptModulesZhHans.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- ChatMemories: ${paths.chatMemories ? (paths.chatMemories.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- AIBreakdownProgress: ${paths.aiBreakdownProgress ? (paths.aiBreakdownProgress.exists ? 'present' : 'missing') : '(unknown)'}`,
    `- sqlite: ${paths.sqlite ? (paths.sqlite.exists ? 'present' : 'missing') : '(unknown)'}`,
  ];
  return lines.join('\n');
}

function buildDoctorReport(nativeAiReport, options = {}) {
  const appStatus = buildAppStatus(nativeAiReport, options);
  const registry = flattenCapabilities();
  const missing = [];
  if (!appStatus.exists) missing.push('app_missing');
  if (!nativeAiReport.conclusions.nativeAiPresent) missing.push('native_ai_signals_missing');
  if (!nativeAiReport.conclusions.internalStatePersists) missing.push('container_state_missing');
  const recommendedCommands = [
    'marginnote-cli ai preferences export ./preferences.snapshot.json --snapshot',
    'marginnote-cli ai preferences restore ./preferences.snapshot.json --dry-run',
    'marginnote-cli ai preferences --json',
  ];
  const summary = !appStatus.exists
    ? 'MarginNote app bundle is missing.'
    : !nativeAiReport.conclusions.nativeAiPresent
      ? 'MarginNote app bundle is present, but native AI evidence is incomplete.'
      : 'MarginNote app bundle, native AI evidence, and container traces are present.';
  return {
    ok: true,
    kind: 'doctor',
    generatedAt: nativeAiReport.generatedAt,
    tool: 'marginnote-cli',
    authRequired: false,
    authSource: 'not_required',
    summary,
    warnings: missing.slice(),
    app: appStatus,
    nativeAi: nativeAiReport,
    registry,
    missing,
    recommendedCommands,
  };
}

function renderDoctor(report, options = {}) {
  if (options.json) return report;
  const lines = [
    'marginnote-cli doctor',
    `Auth required: ${report.authRequired ? 'yes' : 'no'}`,
    `Auth source: ${report.authSource}`,
    `App exists: ${report.app.exists ? 'yes' : 'no'}`,
    `Native AI present: ${report.nativeAi.conclusions.nativeAiPresent ? 'yes' : 'no'}`,
    `Internal traces: ${report.nativeAi.conclusions.internalStatePersists ? 'yes' : 'no'}`,
    `Missing: ${report.missing.length ? report.missing.join(', ') : '(none)'}`,
  ];
  if (Array.isArray(report.recommendedCommands) && report.recommendedCommands.length) {
    lines.push('', 'Recommended commands:');
    for (const command of report.recommendedCommands) {
      lines.push(`- ${command}`);
    }
  }
  lines.push('', 'Capabilities:');
  report.registry.forEach((item) => {
    lines.push(`- [${item.group}] ${item.command} — ${item.summary}`);
  });
  return lines.join('\n');
}

function buildCapabilitiesReport() {
  const groups = Object.entries(capabilityRegistry).map(([group, items]) => ({
    group,
    count: items.length,
    commands: items.map((item) => ({
      id: item.id,
      command: item.command,
      summary: item.summary,
    })),
  }));
  const registry = flattenCapabilities();
  const surfaceDocs = buildCommandSurfaceDocs();

  return {
    ok: true,
    kind: 'capabilities',
    title: 'marginnote-cli capabilities',
    summary: `Capability registry exposes ${registry.length} commands across ${groups.length} groups`,
    groupCount: groups.length,
    commandCount: registry.length,
    groups,
    registry,
    surfaceDocs,
  };
}

function renderCapabilities(report, options = {}) {
  if (options.json) return report;
  if (options.compact) {
    return `groups=${report.groupCount} commands=${report.commandCount} surface=${report.surfaceDocs ? 'cataloged' : 'missing'}`;
  }
  const lines = [
    report.title || report.kind,
    `Summary: ${report.summary}`,
    `Surface docs: ${report.surfaceDocs ? 'present' : 'missing'}`,
    '',
    'Groups:',
  ];
  for (const group of report.groups || []) {
    lines.push(`- ${group.group} (${group.count})`);
    for (const item of group.commands || []) {
      lines.push(`  - ${item.command} — ${item.summary}`);
    }
  }
  if (report.surfaceDocs) {
    lines.push('', 'Command surface docs:');
    for (const section of report.surfaceDocs.sections || []) {
      lines.push(`- ${section.label}: ${section.prefix} ${Array.isArray(section.commands) ? section.commands.join(' | ') : ''}`.trim());
      if (section.summary) {
        lines.push(`  summary: ${section.summary}`);
      }
    }
    if (report.surfaceDocs.discovery) {
      lines.push(`- Discovery: ${report.surfaceDocs.discovery.command}`);
    }
    if (Array.isArray(report.surfaceDocs.commonFlows) && report.surfaceDocs.commonFlows.length) {
      lines.push('', 'Common flows:');
      for (const flow of report.surfaceDocs.commonFlows) {
        lines.push(`  ${flow}`);
      }
    }
  }
  return lines.join('\n');
}

function buildOverviewSurfaces(statusReport, doctorReport, aiOverviewReport, capabilitiesReport) {
  const status = statusReport.status || {};
  const inventory = statusReport.inventory || {};
  const aiCounts = aiOverviewReport.surfaceCounts || {};
  const surfaces = [
    {
      key: 'status',
      label: 'App inspection',
      present: true,
      summary: statusReport.summary || 'App inspection report is unavailable.',
      evidence: [
        `kind:${statusReport.kind || 'unknown'}`,
        `app:${status.exists ? 'present' : 'missing'}`,
        `native_ai:${status.conclusions && status.conclusions.nativeAiPresent ? 'present' : 'missing'}`,
        `traces:${inventory.conclusions && inventory.conclusions.containerTracesPresent ? 'present' : 'missing'}`,
      ],
      nextCommand: 'marginnote-cli app inspect --json',
    },
    {
      key: 'doctor',
      label: 'Doctor',
      present: true,
      summary: doctorReport.summary || 'Doctor report is unavailable.',
      evidence: [
        `kind:${doctorReport.kind || 'unknown'}`,
        `missing:${Array.isArray(doctorReport.missing) ? doctorReport.missing.length : 0}`,
        `registry:${Array.isArray(doctorReport.registry) ? doctorReport.registry.length : 0}`,
      ],
      nextCommand: 'marginnote-cli doctor --json',
    },
    {
      key: 'ai_overview',
      label: 'AI overview',
      present: true,
      summary: aiOverviewReport.summary || 'AI overview is unavailable.',
      evidence: [
        `kind:${aiOverviewReport.kind || 'unknown'}`,
        `visible:${aiCounts.visible || 0}/${aiCounts.total || 0}`,
        `breakdown:${aiOverviewReport.highlights && aiOverviewReport.highlights.breakdownPresent ? 'present' : 'missing'}`,
      ],
      nextCommand: 'marginnote-cli ai overview --json',
    },
    {
      key: 'capabilities',
      label: 'Command surface',
      present: true,
      summary: capabilitiesReport.summary || 'Capability registry is unavailable.',
      evidence: [
        `commands:${capabilitiesReport.commandCount || 0}`,
        `groups:${capabilitiesReport.groupCount || 0}`,
      ],
      nextCommand: 'marginnote-cli capabilities --json',
    },
  ];

  return {
    surfaces,
    visibleCount: surfaces.length,
    totalCount: surfaces.length,
    missing: surfaces.filter((surface) => !surface.present).map((surface) => surface.key),
  };
}

function buildOverviewReport(nativeAiReport, options = {}) {
  const statusReport = buildAppInspectReport(nativeAiReport, options);
  const doctorReport = buildDoctorReport(nativeAiReport, options);
  const aiOverviewReport = buildAiOverviewReport(nativeAiReport, options);
  const capabilitiesReport = buildCapabilitiesReport();
  const surfaceState = buildOverviewSurfaces(statusReport, doctorReport, aiOverviewReport, capabilitiesReport);
  const appStatus = statusReport.status || {};
  const appInventory = statusReport.inventory || {};
  const summary = [
    `App ${appStatus.exists ? 'present' : 'missing'}`,
    `native AI ${appStatus.conclusions && appStatus.conclusions.nativeAiPresent ? 'present' : 'missing'}`,
    `${capabilitiesReport.commandCount || 0} commands across ${capabilitiesReport.groupCount || 0} groups`,
  ].join('; ');
  const warnings = new Set([
    ...(statusReport.warnings || []),
    ...(doctorReport.warnings || []),
    ...(aiOverviewReport.warnings || []),
    ...(capabilitiesReport.commandCount ? [] : ['capabilities_missing']),
  ]);
  if (!(appStatus.conclusions && appStatus.conclusions.nativeAiPresent)) warnings.add('native_ai_signals_missing');
  if (!(appInventory.conclusions && appInventory.conclusions.containerTracesPresent)) warnings.add('container_traces_missing');

  const recommendedCommands = [
    'marginnote-cli doctor --json',
    'marginnote-cli ai overview --json',
    'marginnote-cli capabilities --json',
    'marginnote-cli app inspect --json',
    'marginnote-cli ai status --json',
  ];

  return {
    ok: true,
    kind: 'overview',
    title: 'marginnote-cli overview',
    generatedAt: nativeAiReport.generatedAt,
    summary,
    warnings: Array.from(warnings),
    source: 'local_native_ai',
    status: statusReport,
    doctor: doctorReport,
    aiOverview: aiOverviewReport,
    capabilities: capabilitiesReport,
    surfaces: surfaceState.surfaces,
    surfaceCounts: {
      visible: surfaceState.visibleCount,
      total: surfaceState.totalCount,
      appPresent: appStatus.exists ? 1 : 0,
      doctorVisible: 1,
      aiOverviewVisible: 1,
      capabilitiesVisible: 1,
      nativeAiPresent: appStatus.conclusions && appStatus.conclusions.nativeAiPresent ? 1 : 0,
      containerTracesPresent: appInventory.conclusions && appInventory.conclusions.containerTracesPresent ? 1 : 0,
      commandCount: capabilitiesReport.commandCount || 0,
      groupCount: capabilitiesReport.groupCount || 0,
    },
    highlights: {
      appPresent: !!appStatus.exists,
      nativeAiPresent: !!(appStatus.conclusions && appStatus.conclusions.nativeAiPresent),
      containerTracesPresent: !!(appInventory.conclusions && appInventory.conclusions.containerTracesPresent),
      doctorVisible: true,
      aiOverviewVisible: true,
      capabilitiesVisible: true,
    },
    recommendedCommands,
    nextCommand: recommendedCommands[0],
    details: {
      status: statusReport,
      doctor: doctorReport,
      aiOverview: aiOverviewReport,
      capabilities: capabilitiesReport,
    },
  };
}

function renderOverview(report, options = {}) {
  if (options.json) return report;
  const counts = report.surfaceCounts || {};
  const lines = [
    report.title || report.kind || 'MarginNote CLI Overview',
    `Summary: ${report.summary || '(none)'}`,
    `Visible surfaces: ${counts.visible || 0}/${counts.total || 0}`,
    `App present: ${counts.appPresent ? 'yes' : 'no'}`,
    `Doctor visible: ${counts.doctorVisible ? 'yes' : 'no'}`,
    `AI overview visible: ${counts.aiOverviewVisible ? 'yes' : 'no'}`,
    `Capabilities visible: ${counts.capabilitiesVisible ? 'yes' : 'no'}`,
    `Native AI present: ${counts.nativeAiPresent ? 'yes' : 'no'}`,
    `Container traces present: ${counts.containerTracesPresent ? 'yes' : 'no'}`,
    `Command count: ${counts.commandCount || 0}`,
    `Group count: ${counts.groupCount || 0}`,
  ];

  if (Array.isArray(report.surfaces) && report.surfaces.length) {
    lines.push('', 'Surfaces:');
    for (const surface of report.surfaces) {
      lines.push(`- ${surface.label}: ${surface.present ? 'yes' : 'no'} — ${surface.summary || '(none)'}`);
      if (Array.isArray(surface.evidence) && surface.evidence.length) {
        lines.push(`  evidence: ${surface.evidence.join(', ')}`);
      }
    }
  }

  if (Array.isArray(report.recommendedCommands) && report.recommendedCommands.length) {
    lines.push('', 'Recommended commands:');
    for (const command of report.recommendedCommands) {
      lines.push(`- ${command}`);
    }
  }

  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }

  return lines.join('\n');
}

function formatOverviewCompact(report) {
  const counts = report.surfaceCounts || {};
  return [
    `ok=${report.ok ? 'yes' : 'no'}`,
    `kind=${report.kind || 'unknown'}`,
    `visible=${counts.visible || 0}/${counts.total || 0}`,
    `app=${counts.appPresent ? 'yes' : 'no'}`,
    `doctor=${counts.doctorVisible ? 'yes' : 'no'}`,
    `ai=${counts.aiOverviewVisible ? 'yes' : 'no'}`,
    `capabilities=${counts.capabilitiesVisible ? 'yes' : 'no'}`,
    `commands=${counts.commandCount || 0}`,
    `groups=${counts.groupCount || 0}`,
    `next=${report.nextCommand || 'none'}`,
  ].join(' ');
}

function buildBreakdownReport(nativeAiReport) {
  const prefs = nativeAiReport.preferences || {};
  const container = nativeAiReport.containerState || {};
  return {
    ok: true,
    kind: 'ai_breakdown',
    generatedAt: nativeAiReport.generatedAt,
    present: !!nativeAiReport.conclusions.aiBreakdownPresent,
    workflowType: prefs.aiBreakdownWorkflowType || null,
    mode: prefs.aiBreakdownMode || null,
    customInstructions: !!prefs.aiBreakdownCustomInstructions,
    progress: container.aiBreakdownProgress || null,
    evidence: nativeAiReport.stringSignals ? nativeAiReport.stringSignals.breakdown || [] : [],
    recommendation: 'Treat native AI Breakdown as an adjacent system to supervise, not a private pipeline to hook directly.',
  };
}

function renderBreakdown(report, options = {}) {
  if (options.json) return report;
  return [
    'MarginNote AI Breakdown Evidence',
    `Present: ${report.present ? 'yes' : 'no'}`,
    `Workflow: ${report.workflowType || '(missing)'}`,
    `Mode: ${report.mode || '(missing)'}`,
    `Custom instructions: ${report.customInstructions ? 'yes' : 'no'}`,
    `Progress dir: ${report.progress ? report.progress.path : '(missing)'}`,
    `Evidence: ${report.evidence.length ? report.evidence.join(', ') : '(none)'}`,
    `Recommendation: ${report.recommendation}`,
  ].join('\n');
}

function withNativeAi(options, fn) {
  if (options.appPath) {
    process.env.MN4_APP_PATH = options.appPath;
  }
  if (options.preferenceDomain) {
    process.env.MN4_PREFERENCE_DOMAIN = options.preferenceDomain;
  }
  const nativeAi = loadNativeAi();
  return fn(nativeAi);
}

function formatCompactDoctor(report) {
  return [
    `app=${report.app.exists ? 'yes' : 'no'}`,
    `running=${report.app.running ? 'yes' : 'no'}`,
    `native_ai=${report.nativeAi.conclusions.nativeAiPresent ? 'yes' : 'no'}`,
    `traces=${report.nativeAi.conclusions.internalStatePersists ? 'yes' : 'no'}`,
    `missing=${report.missing.length}`,
    'next=preferences_snapshot_restore',
  ].join(' ');
}

async function handleDoctor(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildDoctorReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(formatCompactDoctor(report));
    return;
  }
  outputText(renderDoctor(report));
}

async function handleOverview(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildOverviewReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(formatOverviewCompact(report));
    return;
  }
  outputText(renderOverview(report));
}

async function handleAppStatus(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAppStatus(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(`app=${report.exists ? 'yes' : 'no'} running=${report.running ? 'yes' : 'no'} native_ai=${report.conclusions.nativeAiPresent ? 'yes' : 'no'}`);
    return;
  }
  outputText(renderAppStatus(report));
}

async function handleAppInventory(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAppInventory(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(`bundle=${report.conclusions.bundlePresent ? 'yes' : 'no'} resources=${report.conclusions.resourcesPresent ? 'yes' : 'no'} traces=${report.conclusions.containerTracesPresent ? 'yes' : 'no'}`);
    return;
  }
  outputText(renderAppInventory(report));
}

async function handleAppInspect(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAppInspectReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(`app=${report.status.exists ? 'yes' : 'no'} native_ai=${report.status.conclusions.nativeAiPresent ? 'yes' : 'no'} traces=${report.inventory.conclusions.containerTracesPresent ? 'yes' : 'no'}`);
    return;
  }
  outputText(renderAppInspect(report));
}

function buildAiPreferenceWriteResult({
  beforeReport,
  afterReport,
  changes,
  options = {},
  errors = [],
  warnings = [],
}) {
  return buildAiPreferencesWriteReport({
    beforeNativeAiReport: beforeReport,
    afterNativeAiReport: afterReport,
    changes,
    options: {
      operation: options.operation || 'update',
      preferenceDomain: options.preferenceDomain || DEFAULT_PREFERENCE_DOMAIN,
      dryRun: !!options.dryRun,
      appPath: options.appPath || '',
      errors,
      warnings,
    },
  });
}

function runDefaultsPreferenceWrite(change, options = {}) {
  return spawnSync(
    'defaults',
    [
      'write',
      options.preferenceDomain || DEFAULT_PREFERENCE_DOMAIN,
      change.key,
      change.flag,
      String(change.value),
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
}

function runDefaultsPreferenceDelete(domain, key) {
  return spawnSync(
    'defaults',
    [
      'delete',
      domain,
      key,
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
}

function buildAiPreferencePatchChanges(input, options = {}) {
  const changes = [];
  const errors = [];
  const entries = Array.isArray(input)
    ? input
    : Object.entries(input || {}).map(([key, value]) => ({ key, value }));
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const normalized = normalizePreferenceWriteValue(entry.key, entry.value, entry.type);
    if (!normalized.ok) {
      errors.push({
        key: entry.key,
        error: normalized.error || 'invalid_preference_value',
        type: normalized.type || entry.type || null,
      });
      continue;
    }
    changes.push({
      key: normalized.key,
      type: normalized.type,
      flag: normalized.flag,
      value: normalized.value,
      normalizedValue: normalized.normalizedValue,
      displayValue: normalized.displayValue,
      summary: normalized.summary,
      requestedValue: entry.value,
      description:
        WRITABLE_AI_PREFERENCES[normalized.key] &&
        WRITABLE_AI_PREFERENCES[normalized.key].description
          ? WRITABLE_AI_PREFERENCES[normalized.key].description
          : null,
    });
  }
  return { changes, errors };
}

function buildAiStatusReport(nativeAiReport, options = {}) {
  const appInfo = nativeAiReport.appInfo || {};
  const promptModules = nativeAiReport.promptModules || {};
  const stringSignals = nativeAiReport.stringSignals || {};
  const preferences = nativeAiReport.preferences || {};
  const containerState = nativeAiReport.containerState || {};
  const conclusions = nativeAiReport.conclusions || {};
  const countItems = (value) => (Array.isArray(value) ? value.length : 0);

  const signalCounts = {};
  let matchedGroups = 0;
  let matchedTokens = 0;
  Object.entries(stringSignals).forEach(([group, tokens]) => {
    const count = countItems(tokens);
    signalCounts[group] = count;
    matchedTokens += count;
    if (count > 0) matchedGroups += 1;
  });
  signalCounts.matchedGroups = matchedGroups;
  signalCounts.matchedTokens = matchedTokens;

  const promptModuleCounts = {
    en: promptModules.en && typeof promptModules.en.moduleCount === 'number' ? promptModules.en.moduleCount : 0,
    zhHans: promptModules.zhHans && typeof promptModules.zhHans.moduleCount === 'number' ? promptModules.zhHans.moduleCount : 0,
    total:
      (promptModules.en && typeof promptModules.en.moduleCount === 'number' ? promptModules.en.moduleCount : 0) +
      (promptModules.zhHans && typeof promptModules.zhHans.moduleCount === 'number' ? promptModules.zhHans.moduleCount : 0),
    toolNames: countItems(promptModules.toolNames),
  };

  const ocrTemplateCounts = {
    configCount: preferences.aiocrTemplates && typeof preferences.aiocrTemplates.configCount === 'number'
      ? preferences.aiocrTemplates.configCount
      : 0,
    deepModeCount: preferences.aiocrTemplates && typeof preferences.aiocrTemplates.deepModeCount === 'number'
      ? preferences.aiocrTemplates.deepModeCount
      : 0,
    promptSampleCount: preferences.aiocrTemplates && Array.isArray(preferences.aiocrTemplates.promptSamples)
      ? preferences.aiocrTemplates.promptSamples.length
      : 0,
  };

  const containerTraceCounts = {
    chatMemories: containerState.chatMemories && containerState.chatMemories.exists
      ? containerState.chatMemories.entryCount || 0
      : 0,
    aiBreakdownProgress: containerState.aiBreakdownProgress && containerState.aiBreakdownProgress.exists
      ? containerState.aiBreakdownProgress.entryCount || 0
      : 0,
    sqlitePresent: containerState.sqlite && containerState.sqlite.exists ? 1 : 0,
    presentPaths: [
      containerState.chatMemories && containerState.chatMemories.exists,
      containerState.aiBreakdownProgress && containerState.aiBreakdownProgress.exists,
      containerState.sqlite && containerState.sqlite.exists,
    ].filter(Boolean).length,
    totalEntries:
      (containerState.chatMemories && containerState.chatMemories.exists ? containerState.chatMemories.entryCount || 0 : 0) +
      (containerState.aiBreakdownProgress && containerState.aiBreakdownProgress.exists ? containerState.aiBreakdownProgress.entryCount || 0 : 0),
  };

  const warnings = [];
  if (!conclusions.nativeAiPresent) warnings.push('native_ai_signals_missing');
  if (!conclusions.toolCallContractPresent) warnings.push('tool_call_contract_missing');
  if (!conclusions.aiOcrPresent) warnings.push('ai_ocr_signals_missing');
  if (!conclusions.aiBreakdownPresent) warnings.push('ai_breakdown_signals_missing');
  if (!conclusions.internalStatePersists) warnings.push('container_state_missing');

  const summary = conclusions.nativeAiPresent
    ? `Native AI evidence found: ${signalCounts.matchedGroups} signal groups, ${promptModuleCounts.total} prompt-module packs, ${ocrTemplateCounts.configCount} OCR configs, ${containerTraceCounts.presentPaths} trace paths.`
    : 'Native AI evidence is incomplete or missing on this machine.';
  const recommendedCommands = [
    'marginnote-cli ai preferences export ./preferences.snapshot.json --snapshot',
    'marginnote-cli ai preferences restore ./preferences.snapshot.json --dry-run',
    'marginnote-cli ai preferences --json',
  ];

  return {
    ok: true,
    kind: 'ai_status',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote Native AI Status',
    summary,
    warnings,
    app: {
      appPath: appInfo.appPath || options.appPath || null,
      exists: !!appInfo.exists,
      bundleId: appInfo.bundleId || null,
      version: appInfo.version || null,
      build: appInfo.build || null,
    },
    signalCounts,
    promptModuleCounts,
    ocrTemplateCounts,
    containerTraceCounts,
    conclusions,
    recommendedCommands,
  };
}

function renderAiStatus(report) {
  const signalParts = Object.entries(report.signalCounts || {})
    .filter(([key]) => !['matchedGroups', 'matchedTokens'].includes(key))
    .map(([key, value]) => `${key}=${value}`);
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Status',
    `App path: ${report.app && report.app.appPath ? report.app.appPath : '(unknown)'}`,
    `Exists: ${report.app && report.app.exists ? 'yes' : 'no'}`,
    `Bundle ID: ${report.app && report.app.bundleId ? report.app.bundleId : '(unknown)'}`,
    `Version: ${report.app && report.app.version ? report.app.version : '(unknown)'}`,
    `Build: ${report.app && report.app.build ? report.app.build : '(unknown)'}`,
    `Signals: ${signalParts.join(' ') || '(none)'} matchedGroups=${report.signalCounts ? report.signalCounts.matchedGroups : 0} matchedTokens=${report.signalCounts ? report.signalCounts.matchedTokens : 0}`,
    `Prompt modules: en=${report.promptModuleCounts ? report.promptModuleCounts.en : 0} zhHans=${report.promptModuleCounts ? report.promptModuleCounts.zhHans : 0} total=${report.promptModuleCounts ? report.promptModuleCounts.total : 0} toolNames=${report.promptModuleCounts ? report.promptModuleCounts.toolNames : 0}`,
    `OCR templates: configs=${report.ocrTemplateCounts ? report.ocrTemplateCounts.configCount : 0} deepMode=${report.ocrTemplateCounts ? report.ocrTemplateCounts.deepModeCount : 0} promptSamples=${report.ocrTemplateCounts ? report.ocrTemplateCounts.promptSampleCount : 0}`,
    `Container traces: chatMemories=${report.containerTraceCounts ? report.containerTraceCounts.chatMemories : 0} aiBreakdownProgress=${report.containerTraceCounts ? report.containerTraceCounts.aiBreakdownProgress : 0} sqlitePresent=${report.containerTraceCounts ? report.containerTraceCounts.sqlitePresent : 0} presentPaths=${report.containerTraceCounts ? report.containerTraceCounts.presentPaths : 0}`,
    `Native AI present: ${report.conclusions && report.conclusions.nativeAiPresent ? 'yes' : 'no'}`,
    `Tool-call contract: ${report.conclusions && report.conclusions.toolCallContractPresent ? 'yes' : 'no'}`,
    `AI OCR present: ${report.conclusions && report.conclusions.aiOcrPresent ? 'yes' : 'no'}`,
    `AI Breakdown present: ${report.conclusions && report.conclusions.aiBreakdownPresent ? 'yes' : 'no'}`,
    `Internal traces persist: ${report.conclusions && report.conclusions.internalStatePersists ? 'yes' : 'no'}`,
  ];
  if (Array.isArray(report.recommendedCommands) && report.recommendedCommands.length) {
    lines.push('', 'Next commands:');
    for (const command of report.recommendedCommands) {
      lines.push(`- ${command}`);
    }
  }
  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }
  return lines.join('\n');
}

function buildAiPromptsReport(nativeAiReport, options = {}) {
  const promptModules = nativeAiReport.promptModules || {};
  const appInfo = nativeAiReport.appInfo || {};
  const en = promptModules.en || {};
  const zhHans = promptModules.zhHans || {};
  const uniqueToolNames = Array.isArray(promptModules.toolNames) ? promptModules.toolNames : [];
  const combinedCategoryCounts = {};

  for (const source of [en.categoryCounts || {}, zhHans.categoryCounts || {}]) {
    for (const [category, count] of Object.entries(source)) {
      combinedCategoryCounts[category] = (combinedCategoryCounts[category] || 0) + count;
    }
  }

  const signalFlags = {
    documentQa: !!(en.documentQa || zhHans.documentQa),
    mindMapQa: !!(en.mindMapQa || zhHans.mindMapQa),
    databaseQa: !!(en.databaseQa || zhHans.databaseQa),
    webFetch: !!(en.webFetch || zhHans.webFetch),
    cardCreation: !!(en.cardCreation || zhHans.cardCreation),
    hierarchyMutation: !!(en.hierarchyMutation || zhHans.hierarchyMutation),
    toolContract: !!(en.toolContract || zhHans.toolContract),
    toolConfirmationRequired: !!(en.toolConfirmationRequired || zhHans.toolConfirmationRequired),
  };

  const warnings = [];
  if (!signalFlags.toolContract) warnings.push('tool_contract_missing');
  if (!uniqueToolNames.length) warnings.push('tool_names_missing');
  if (!signalFlags.documentQa && !signalFlags.mindMapQa && !signalFlags.databaseQa) {
    warnings.push('qa_signals_missing');
  }

  const summary = signalFlags.toolContract
    ? `Prompt modules expose ${uniqueToolNames.length} internal tools across ${promptModules.en && promptModules.zhHans ? 2 : 1} language packs.`
    : 'Prompt-module evidence is incomplete or missing on this machine.';

  return {
    ok: true,
    kind: 'ai_prompts',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote Native AI Prompt Modules',
    summary,
    warnings,
    app: {
      appPath: appInfo.appPath || options.appPath || null,
      exists: !!appInfo.exists,
      bundleId: appInfo.bundleId || null,
      version: appInfo.version || null,
      build: appInfo.build || null,
    },
    promptModuleCounts: {
      en: en.moduleCount || 0,
      zhHans: zhHans.moduleCount || 0,
      total: (en.moduleCount || 0) + (zhHans.moduleCount || 0),
    },
    categoryCounts: combinedCategoryCounts,
    signalFlags,
    toolNames: uniqueToolNames,
    promptModules: {
      en,
      zhHans,
    },
    conclusions: nativeAiReport.conclusions || {},
  };
}

function renderAiPrompts(report) {
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Prompt Modules',
    `App path: ${report.app && report.app.appPath ? report.app.appPath : '(unknown)'}`,
    `Exists: ${report.app && report.app.exists ? 'yes' : 'no'}`,
    `Prompt packs: en=${report.promptModuleCounts ? report.promptModuleCounts.en : 0} zhHans=${report.promptModuleCounts ? report.promptModuleCounts.zhHans : 0} total=${report.promptModuleCounts ? report.promptModuleCounts.total : 0}`,
    `Tool contract: ${report.signalFlags && report.signalFlags.toolContract ? 'yes' : 'no'}`,
    `Tool confirmation wording: ${report.signalFlags && report.signalFlags.toolConfirmationRequired ? 'yes' : 'no'}`,
    `QA signals: document=${report.signalFlags && report.signalFlags.documentQa ? 'yes' : 'no'} mindMap=${report.signalFlags && report.signalFlags.mindMapQa ? 'yes' : 'no'} database=${report.signalFlags && report.signalFlags.databaseQa ? 'yes' : 'no'}`,
    `Other signals: webFetch=${report.signalFlags && report.signalFlags.webFetch ? 'yes' : 'no'} cardCreation=${report.signalFlags && report.signalFlags.cardCreation ? 'yes' : 'no'} hierarchyMutation=${report.signalFlags && report.signalFlags.hierarchyMutation ? 'yes' : 'no'}`,
    `Tool names (${Array.isArray(report.toolNames) ? report.toolNames.length : 0}): ${Array.isArray(report.toolNames) && report.toolNames.length ? report.toolNames.join(', ') : '(none)'}`,
    `Categories: ${Object.entries(report.categoryCounts || {}).length ? Object.entries(report.categoryCounts).map(([key, value]) => `${key}=${value}`).join(' ') : '(none)'}`,
  ];
  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }
  return lines.join('\n');
}

function buildAiStudyReport(nativeAiReport, options = {}) {
  const appInfo = nativeAiReport.appInfo || {};
  const stringSignals = nativeAiReport.stringSignals || {};
  const promptModules = nativeAiReport.promptModules || {};
  const studySignals = Array.isArray(stringSignals.studyModes) ? stringSignals.studyModes : [];
  const findSignal = (pattern) => studySignals.find((signal) => pattern.test(String(signal || ''))) || '';
  const guideSignal = findSignal(/guide/i);
  const quizSignal = findSignal(/quiz/i);
  const explainSignal = findSignal(/explain/i);
  const studyModeFlags = {
    guide: !!guideSignal,
    quiz: !!quizSignal,
    explain: !!explainSignal,
  };
  const activeCount = Object.values(studyModeFlags).filter(Boolean).length;

  const promptSurface = {
    enModules: promptModules.en && typeof promptModules.en.moduleCount === 'number' ? promptModules.en.moduleCount : 0,
    zhHansModules: promptModules.zhHans && typeof promptModules.zhHans.moduleCount === 'number' ? promptModules.zhHans.moduleCount : 0,
    toolContract: !!(
      (promptModules.en && promptModules.en.toolContract) ||
      (promptModules.zhHans && promptModules.zhHans.toolContract)
    ),
    documentQa: !!((promptModules.en && promptModules.en.documentQa) || (promptModules.zhHans && promptModules.zhHans.documentQa)),
    mindMapQa: !!((promptModules.en && promptModules.en.mindMapQa) || (promptModules.zhHans && promptModules.zhHans.mindMapQa)),
    databaseQa: !!((promptModules.en && promptModules.en.databaseQa) || (promptModules.zhHans && promptModules.zhHans.databaseQa)),
  };

  const warnings = [];
  if (!activeCount) warnings.push('study_mode_signals_missing');
  if (!studyModeFlags.guide) warnings.push('guide_mode_missing');
  if (!studyModeFlags.quiz) warnings.push('quiz_mode_missing');
  if (!studyModeFlags.explain) warnings.push('explain_mode_missing');

  const summary = activeCount
    ? `Study mode evidence found for ${activeCount}/3 modes: Guide, Quiz, Explain.`
    : 'Study mode evidence is incomplete or missing on this machine.';

  return {
    ok: true,
    kind: 'ai_study',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote Native AI Study Modes',
    summary,
    warnings,
    app: {
      appPath: appInfo.appPath || options.appPath || null,
      exists: !!appInfo.exists,
      bundleId: appInfo.bundleId || null,
      version: appInfo.version || null,
      build: appInfo.build || null,
    },
    studyModes: {
      signals: studySignals,
      guide: { present: studyModeFlags.guide, evidence: guideSignal || null },
      quiz: { present: studyModeFlags.quiz, evidence: quizSignal || null },
      explain: { present: studyModeFlags.explain, evidence: explainSignal || null },
      activeCount,
      totalCount: 3,
    },
    promptSurface,
    conclusions: nativeAiReport.conclusions || {},
  };
}

function renderAiStudy(report) {
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Study Modes',
    `App path: ${report.app && report.app.appPath ? report.app.appPath : '(unknown)'}`,
    `Exists: ${report.app && report.app.exists ? 'yes' : 'no'}`,
    `Study modes: guide=${report.studyModes && report.studyModes.guide && report.studyModes.guide.present ? 'yes' : 'no'} quiz=${report.studyModes && report.studyModes.quiz && report.studyModes.quiz.present ? 'yes' : 'no'} explain=${report.studyModes && report.studyModes.explain && report.studyModes.explain.present ? 'yes' : 'no'} active=${report.studyModes ? report.studyModes.activeCount : 0}/${report.studyModes ? report.studyModes.totalCount : 3}`,
    `Signals: ${Array.isArray(report.studyModes && report.studyModes.signals) && report.studyModes.signals.length ? report.studyModes.signals.join(', ') : '(none)'}`,
    `Prompt surface: en=${report.promptSurface ? report.promptSurface.enModules : 0} zhHans=${report.promptSurface ? report.promptSurface.zhHansModules : 0} toolContract=${report.promptSurface && report.promptSurface.toolContract ? 'yes' : 'no'} documentQa=${report.promptSurface && report.promptSurface.documentQa ? 'yes' : 'no'} mindMapQa=${report.promptSurface && report.promptSurface.mindMapQa ? 'yes' : 'no'} databaseQa=${report.promptSurface && report.promptSurface.databaseQa ? 'yes' : 'no'}`,
    `Native AI present: ${report.conclusions && report.conclusions.nativeAiPresent ? 'yes' : 'no'}`,
    `Study modes present: ${report.conclusions && report.conclusions.studyModesPresent ? 'yes' : 'no'}`,
  ];
  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }
  return lines.join('\n');
}

function buildNativeAiPersistenceSnapshot(nativeAiReport) {
  const appInfo = nativeAiReport.appInfo || {};
  const stringSignals = nativeAiReport.stringSignals || {};
  const binarySignals = nativeAiReport.binarySignals || {};
  const preferences = nativeAiReport.preferences || {};
  const containerState = nativeAiReport.containerState || {};
  const conclusions = nativeAiReport.conclusions || {};
  const chatSignals = Array.isArray(stringSignals.chat) ? stringSignals.chat : [];
  const breakdownSignals = Array.isArray(stringSignals.breakdown) ? stringSignals.breakdown : [];

  const tracePaths = {
    chatMemories: containerState.chatMemories || { path: '', exists: false },
    aiBreakdownProgress: containerState.aiBreakdownProgress || { path: '', exists: false },
    sqlite: containerState.sqlite || { path: '', exists: false },
  };

  const tracePresence = {
    chatMemories: !!tracePaths.chatMemories.exists,
    aiBreakdownProgress: !!tracePaths.aiBreakdownProgress.exists,
    sqlite: !!tracePaths.sqlite.exists,
  };
  const presentCount = Object.values(tracePresence).filter(Boolean).length;

  const diagnosticChecks = [
    {
      label: 'ChatMemories',
      path: tracePaths.chatMemories.path || '(missing)',
      present: tracePresence.chatMemories,
      why: 'Chat history and memory persistence live here.',
    },
    {
      label: 'AIBreakdownProgress',
      path: tracePaths.aiBreakdownProgress.path || '(missing)',
      present: tracePresence.aiBreakdownProgress,
      why: 'Background Breakdown progress evidence lives here.',
    },
    {
      label: 'MarginNotes.sqlite',
      path: tracePaths.sqlite.path || '(missing)',
      present: tracePresence.sqlite,
      why: 'The local notebook store can be a useful persistence signal, even when it is only an empty placeholder.',
    },
  ];

  const firstMissing = diagnosticChecks.find((check) => !check.present) || null;
  const nextCheckPath = firstMissing ? firstMissing.path : diagnosticChecks[0].path;
  const nextAction = firstMissing
    ? `Check ${firstMissing.label} at ${firstMissing.path}.`
    : 'All trace paths are visible; inspect their contents next.';
  const recommendedCommands = diagnosticChecks
    .filter((check) => check.path && check.path !== '(missing)')
    .map((check) => `marginnote-cli read ${check.path} --json`);

  return {
    appInfo,
    stringSignals,
    binarySignals,
    preferences,
    containerState,
    conclusions,
    chatSignals,
    breakdownSignals,
    tracePaths,
    tracePresence,
    presentCount,
    diagnosticChecks,
    nextCheckPath,
    nextAction,
    recommendedCommands,
  };
}

function buildAiTracesReport(nativeAiReport, options = {}) {
  const appInfo = nativeAiReport.appInfo || {};
  const stringSignals = nativeAiReport.stringSignals || {};
  const binarySignals = nativeAiReport.binarySignals || {};
  const preferences = nativeAiReport.preferences || {};
  const containerState = nativeAiReport.containerState || {};
  const conclusions = nativeAiReport.conclusions || {};
  const breakdownSignals = Array.isArray(stringSignals.breakdown) ? stringSignals.breakdown : [];

  const tracePaths = {
    chatMemories: containerState.chatMemories || { path: '', exists: false },
    aiBreakdownProgress: containerState.aiBreakdownProgress || { path: '', exists: false },
    sqlite: containerState.sqlite || { path: '', exists: false },
  };

  const tracePresence = {
    chatMemories: !!tracePaths.chatMemories.exists,
    aiBreakdownProgress: !!tracePaths.aiBreakdownProgress.exists,
    sqlite: !!tracePaths.sqlite.exists,
  };
  const presentCount = Object.values(tracePresence).filter(Boolean).length;

  const diagnosticChecks = [
    {
      label: 'ChatMemories',
      path: tracePaths.chatMemories.path || '(missing)',
      present: tracePresence.chatMemories,
      why: 'Chat history and memory persistence live here.',
    },
    {
      label: 'AIBreakdownProgress',
      path: tracePaths.aiBreakdownProgress.path || '(missing)',
      present: tracePresence.aiBreakdownProgress,
      why: 'Background Breakdown progress evidence lives here.',
    },
    {
      label: 'MarginNotes.sqlite',
      path: tracePaths.sqlite.path || '(missing)',
      present: tracePresence.sqlite,
      why: 'The local notebook store can be a useful persistence signal, even when it is only an empty placeholder.',
    },
  ];

  const firstMissing = diagnosticChecks.find((check) => !check.present) || null;
  const nextCheckPath = firstMissing ? firstMissing.path : diagnosticChecks[0].path;
  const nextAction = firstMissing
    ? `Check ${firstMissing.label} at ${firstMissing.path}.`
    : 'All trace paths are visible; inspect their contents next.';
  const recommendedCommands = diagnosticChecks
    .filter((check) => check.path && check.path !== '(missing)')
    .map((check) => `marginnote-cli read ${check.path} --json`);

  const warnings = [];
  if (!conclusions.internalStatePersists) warnings.push('container_state_missing');
  if (!conclusions.aiBreakdownPresent) warnings.push('ai_breakdown_signals_missing');
  if (!presentCount) warnings.push('no_trace_paths_visible');

  const summary = conclusions.internalStatePersists
    ? `Native AI persistence traces visible at ${presentCount}/3 paths; Breakdown signals=${breakdownSignals.length}; binary matches=${Array.isArray(binarySignals.matched) ? binarySignals.matched.length : 0}.`
    : 'Native AI persistence traces are incomplete or missing on this machine.';

  return {
    ok: true,
    kind: 'ai_traces',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote Native AI Traces',
    summary,
    warnings,
    app: {
      appPath: appInfo.appPath || options.appPath || null,
      exists: !!appInfo.exists,
      bundleId: appInfo.bundleId || null,
      version: appInfo.version || null,
      build: appInfo.build || null,
    },
    traces: {
      presentCount,
      totalCount: 3,
      chatMemories: tracePaths.chatMemories,
      aiBreakdownProgress: tracePaths.aiBreakdownProgress,
      sqlite: tracePaths.sqlite,
    },
    breakdown: {
      workflowType: preferences.aiBreakdownWorkflowType || null,
      mode: preferences.aiBreakdownMode || null,
      customInstructions: !!preferences.aiBreakdownCustomInstructions,
      signalCount: breakdownSignals.length,
    },
    binarySignals: {
      matched: Array.isArray(binarySignals.matched) ? binarySignals.matched : [],
    },
    diagnosticTree: {
      status: conclusions.internalStatePersists ? 'visible' : 'missing',
      reason: conclusions.internalStatePersists
        ? 'At least one local persistence path is available.'
        : 'No local persistence paths are visible.',
      nextCheckPath,
      nextAction,
      fileChecks: diagnosticChecks,
      recommendedCommands,
    },
    conclusions,
  };
}

function renderAiTraces(report) {
  const traces = report.traces || {};
  const diagnosticTree = report.diagnosticTree || {};
  const breakdown = report.breakdown || {};
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Traces',
    `App path: ${report.app && report.app.appPath ? report.app.appPath : '(unknown)'}`,
    `Exists: ${report.app && report.app.exists ? 'yes' : 'no'}`,
    `Persistence paths: ${traces.presentCount || 0}/${traces.totalCount || 3}`,
    `ChatMemories: ${traces.chatMemories && traces.chatMemories.exists ? 'yes' : 'no'} ${traces.chatMemories && traces.chatMemories.path ? traces.chatMemories.path : '(missing)'}`,
    `AIBreakdownProgress: ${traces.aiBreakdownProgress && traces.aiBreakdownProgress.exists ? 'yes' : 'no'} ${traces.aiBreakdownProgress && traces.aiBreakdownProgress.path ? traces.aiBreakdownProgress.path : '(missing)'}`,
    `MarginNotes.sqlite: ${traces.sqlite && traces.sqlite.exists ? 'yes' : 'no'} ${traces.sqlite && traces.sqlite.path ? traces.sqlite.path : '(missing)'}`,
    `Breakdown workflow: ${breakdown.workflowType || '(missing)'}`,
    `Breakdown mode: ${breakdown.mode || '(missing)'}`,
    `Breakdown custom instructions: ${breakdown.customInstructions ? 'yes' : 'no'}`,
    `Breakdown signal count: ${breakdown.signalCount || 0}`,
    `Binary signals: ${Array.isArray(report.binarySignals && report.binarySignals.matched) && report.binarySignals.matched.length ? report.binarySignals.matched.join(', ') : '(none)'}`,
    `Native AI internal traces persist: ${report.conclusions && report.conclusions.internalStatePersists ? 'yes' : 'no'}`,
  ];
  if (diagnosticTree && diagnosticTree.nextCheckPath) {
    lines.push(
      '',
      'Diagnostic tree:',
      `- status: ${diagnosticTree.status || '(missing)'}`,
      `- reason: ${diagnosticTree.reason || '(missing)'}`,
      `- next file to check: ${diagnosticTree.nextCheckPath || '(none)'}`,
      `- next action: ${diagnosticTree.nextAction || '(none)'}`,
    );
    if (Array.isArray(diagnosticTree.fileChecks)) {
      lines.push('- file checks:');
      for (const check of diagnosticTree.fileChecks) {
        lines.push(`  - ${check.label}: ${check.present ? 'present' : 'missing'} (${check.path || '(missing)'})`);
        if (check.why) {
          lines.push(`    why: ${check.why}`);
        }
      }
    }
    if (Array.isArray(diagnosticTree.recommendedCommands) && diagnosticTree.recommendedCommands.length) {
      lines.push('- next commands:');
      for (const command of diagnosticTree.recommendedCommands) {
        lines.push(`  - ${command}`);
      }
    }
  }
  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }
  return lines.join('\n');
}

function buildAiMemoryReport(nativeAiReport, options = {}) {
  const snapshot = buildNativeAiPersistenceSnapshot(nativeAiReport);
  const {
    appInfo,
    binarySignals,
    chatSignals,
    conclusions,
    diagnosticChecks,
    nextAction,
    nextCheckPath,
    presentCount,
    recommendedCommands,
    tracePaths,
    tracePresence,
  } = snapshot;

  const chatMemoryEntries = tracePaths.chatMemories && tracePaths.chatMemories.exists
    ? tracePaths.chatMemories.entryCount || 0
    : 0;

  const warnings = [];
  if (!conclusions.internalStatePersists) warnings.push('container_state_missing');
  if (!chatSignals.length) warnings.push('chat_surface_signals_missing');
  if (!tracePresence.chatMemories) warnings.push('chat_memories_missing');
  if (!presentCount) warnings.push('no_trace_paths_visible');

  let summary = conclusions.internalStatePersists
    ? `Chat-memory evidence found: ${chatSignals.length} chat signals, ${chatMemoryEntries} chat-memory entries, and ${presentCount}/3 persistence paths visible.`
    : 'Chat-memory evidence is incomplete or missing on this machine.';
  if (tracePresence.chatMemories && chatMemoryEntries === 0) {
    summary = `Chat-memory path is visible but currently empty; ${presentCount}/3 persistence paths are visible.`;
  }

  const memorySignals = {
    chatSignals,
    chatSignalCount: chatSignals.length,
    chatMemoryEntryCount: chatMemoryEntries,
    breakdownSignalCount: Array.isArray(snapshot.breakdownSignals) ? snapshot.breakdownSignals.length : 0,
    binarySignalCount: Array.isArray(binarySignals.matched) ? binarySignals.matched.length : 0,
  };

  const fileChecks = diagnosticChecks.map((check) => ({
    ...check,
    ok: check.present,
    why: check.label === 'ChatMemories'
      ? 'This is the primary local trace surface for AI chat memory.'
      : check.why,
  }));

  const nextActionText = tracePresence.chatMemories && chatMemoryEntries > 0
    ? 'Inspect the newest ChatMemories entries first, then compare them with the latest Breakdown trace.'
    : nextAction;

  return {
    ok: true,
    kind: 'ai_memory',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote Native AI Memory Traces',
    summary,
    warnings,
    app: {
      appPath: appInfo.appPath || options.appPath || null,
      exists: !!appInfo.exists,
      bundleId: appInfo.bundleId || null,
      version: appInfo.version || null,
      build: appInfo.build || null,
    },
    memorySignals,
    traces: {
      presentCount,
      totalCount: 3,
      chatMemories: tracePaths.chatMemories,
      aiBreakdownProgress: tracePaths.aiBreakdownProgress,
      sqlite: tracePaths.sqlite,
    },
    surfaceSignals: {
      chat: chatSignals,
      breakdown: Array.isArray(snapshot.breakdownSignals) ? snapshot.breakdownSignals : [],
      binary: Array.isArray(binarySignals.matched) ? binarySignals.matched : [],
    },
    diagnosticTree: {
      status: tracePresence.chatMemories ? 'visible' : 'missing',
      reason: tracePresence.chatMemories
        ? 'Chat-memory storage is visible on disk.'
        : 'No ChatMemories directory is visible on this machine.',
      nextCheckPath,
      nextAction: nextActionText,
      fileChecks,
      recommendedCommands: Array.isArray(recommendedCommands) ? recommendedCommands : [],
    },
    conclusions,
  };
}

function renderAiMemory(report) {
  const traces = report.traces || {};
  const diagnosticTree = report.diagnosticTree || {};
  const memorySignals = report.memorySignals || {};
  const surfaceSignals = report.surfaceSignals || {};
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Memory Traces',
    `App path: ${report.app && report.app.appPath ? report.app.appPath : '(unknown)'}`,
    `Exists: ${report.app && report.app.exists ? 'yes' : 'no'}`,
    `Chat signals: ${Array.isArray(surfaceSignals.chat) && surfaceSignals.chat.length ? surfaceSignals.chat.join(', ') : '(none)'}`,
    `ChatMemory entries: ${memorySignals.chatMemoryEntryCount || 0}`,
    `Persistence paths: ${traces.presentCount || 0}/${traces.totalCount || 3}`,
    `ChatMemories: ${traces.chatMemories && traces.chatMemories.exists ? 'yes' : 'no'} ${traces.chatMemories && traces.chatMemories.path ? traces.chatMemories.path : '(missing)'}`,
    `ChatMemories entries: ${traces.chatMemories && typeof traces.chatMemories.entryCount === 'number' ? traces.chatMemories.entryCount : 0}`,
    `AIBreakdownProgress: ${traces.aiBreakdownProgress && traces.aiBreakdownProgress.exists ? 'yes' : 'no'} ${traces.aiBreakdownProgress && traces.aiBreakdownProgress.path ? traces.aiBreakdownProgress.path : '(missing)'}`,
    `MarginNotes.sqlite: ${traces.sqlite && traces.sqlite.exists ? 'yes' : 'no'} ${traces.sqlite && traces.sqlite.path ? traces.sqlite.path : '(missing)'}`,
    `Binary signals: ${Array.isArray(surfaceSignals.binary) && surfaceSignals.binary.length ? surfaceSignals.binary.join(', ') : '(none)'}`,
    `Memory summary: ${report.summary || '(none)'}`,
  ];
  if (diagnosticTree && diagnosticTree.nextCheckPath) {
    lines.push(
      '',
      'Diagnostic tree:',
      `- status: ${diagnosticTree.status || '(missing)'}`,
      `- reason: ${diagnosticTree.reason || '(missing)'}`,
      `- next file to check: ${diagnosticTree.nextCheckPath || '(none)'}`,
      `- next action: ${diagnosticTree.nextAction || '(none)'}`,
    );
    if (Array.isArray(diagnosticTree.fileChecks)) {
      lines.push('- file checks:');
      for (const check of diagnosticTree.fileChecks) {
        lines.push(`  - ${check.label}: ${check.ok ? 'present' : 'missing'} (${check.path || '(missing)'})`);
      }
    }
    if (Array.isArray(diagnosticTree.recommendedCommands) && diagnosticTree.recommendedCommands.length) {
      lines.push('- next commands:');
      for (const command of diagnosticTree.recommendedCommands) {
        lines.push(`  - ${command}`);
      }
    }
  }
  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }
  return lines.join('\n');
}

function buildAiOverviewReport(nativeAiReport, options = {}) {
  const status = buildAiStatusReport(nativeAiReport, options);
  const prompts = buildAiPromptsReport(nativeAiReport, options);
  const study = buildAiStudyReport(nativeAiReport, options);
  const traces = buildAiTracesReport(nativeAiReport, options);
  const memory = buildAiMemoryReport(nativeAiReport, options);
  const preferences = buildAiPreferencesReport(nativeAiReport, options);
  const breakdown = buildBreakdownReport(nativeAiReport);
  const snapshot = buildNativeAiPersistenceSnapshot(nativeAiReport);

  const surfaceRows = [
    {
      key: 'status',
      label: 'Native AI status',
      present: !!(status.conclusions && status.conclusions.nativeAiPresent),
      summary: status.conclusions && status.conclusions.nativeAiPresent
        ? `Signal groups=${status.signalCounts ? status.signalCounts.matchedGroups : 0}; prompt packs=${status.promptModuleCounts ? status.promptModuleCounts.total : 0}; OCR configs=${status.ocrTemplateCounts ? status.ocrTemplateCounts.configCount : 0}.`
        : 'Native AI signals are incomplete or missing.',
      evidence: [
        `signal_groups=${status.signalCounts ? status.signalCounts.matchedGroups : 0}`,
        `prompt_packs=${status.promptModuleCounts ? status.promptModuleCounts.total : 0}`,
        `ocr_configs=${status.ocrTemplateCounts ? status.ocrTemplateCounts.configCount : 0}`,
      ],
      nextCommand: 'marginnote-cli ai status --json',
    },
    {
      key: 'prompts',
      label: 'Prompt / tool contract',
      present: !!(prompts.signalFlags && prompts.signalFlags.toolContract),
      summary: prompts.signalFlags && prompts.signalFlags.toolContract
        ? `Tool contract present with ${Array.isArray(prompts.toolNames) ? prompts.toolNames.length : 0} internal tools across ${Object.keys(prompts.categoryCounts || {}).length} categories.`
        : 'Prompt-module evidence is incomplete.',
      evidence: [
        `tools=${Array.isArray(prompts.toolNames) ? prompts.toolNames.length : 0}`,
        `categories=${Object.keys(prompts.categoryCounts || {}).length}`,
      ],
      nextCommand: 'marginnote-cli ai prompts --json',
    },
    {
      key: 'study',
      label: 'Study modes',
      present: !!(study.studyModes && study.studyModes.activeCount),
      summary: `Guide=${study.studyModes && study.studyModes.guide && study.studyModes.guide.present ? 'yes' : 'no'} Quiz=${study.studyModes && study.studyModes.quiz && study.studyModes.quiz.present ? 'yes' : 'no'} Explain=${study.studyModes && study.studyModes.explain && study.studyModes.explain.present ? 'yes' : 'no'}.`,
      evidence: [`active=${study.studyModes ? study.studyModes.activeCount : 0}/${study.studyModes ? study.studyModes.totalCount : 3}`],
      nextCommand: 'marginnote-cli ai study --json',
    },
    {
      key: 'ocr',
      label: 'OCR templates',
      present: !!(status.ocrTemplateCounts && status.ocrTemplateCounts.configCount > 0),
      summary: `Template configs=${status.ocrTemplateCounts ? status.ocrTemplateCounts.configCount : 0}; deep mode=${status.ocrTemplateCounts ? status.ocrTemplateCounts.deepModeCount : 0}.`,
      evidence: [
        `configs=${status.ocrTemplateCounts ? status.ocrTemplateCounts.configCount : 0}`,
        `deep_mode=${status.ocrTemplateCounts ? status.ocrTemplateCounts.deepModeCount : 0}`,
      ],
      nextCommand: 'marginnote-cli ai templates --json',
    },
    {
      key: 'preferences',
      label: 'Native AI preferences',
      present: !!(preferences && preferences.writeSurface && preferences.writeSurface.available),
      summary: preferences.writeSurface && preferences.writeSurface.available
        ? `Writable defaults domain ${preferences.domain || DEFAULT_PREFERENCE_DOMAIN} exposes ${preferences.writableKeyCount || 0} supported keys.`
        : 'Native AI preferences are not currently writable.',
      evidence: [
        `domain=${preferences.domain || DEFAULT_PREFERENCE_DOMAIN}`,
        `writable_keys=${preferences.writableKeyCount || 0}`,
      ],
      nextCommand: 'marginnote-cli ai preferences export ./preferences.snapshot.json --snapshot',
    },
    {
      key: 'memory',
      label: 'Chat memory',
      present: !!(memory.traces && memory.traces.chatMemories && memory.traces.chatMemories.exists),
      summary: memory.traces && memory.traces.chatMemories && memory.traces.chatMemories.exists
        ? `ChatMemories visible with ${memory.memorySignals ? memory.memorySignals.chatMemoryEntryCount : 0} entries.`
        : 'ChatMemories is not visible.',
      evidence: [
        `entries=${memory.memorySignals ? memory.memorySignals.chatMemoryEntryCount : 0}`,
        `path=${memory.traces && memory.traces.chatMemories && memory.traces.chatMemories.path ? memory.traces.chatMemories.path : '(missing)'}`,
      ],
      nextCommand: 'marginnote-cli ai memory --json',
    },
    {
      key: 'traces',
      label: 'Persistence traces',
      present: !!(traces.conclusions && traces.conclusions.internalStatePersists),
      summary: traces.conclusions && traces.conclusions.internalStatePersists
        ? `Persistence paths=${traces.traces ? traces.traces.presentCount : 0}/${traces.traces ? traces.traces.totalCount : 3}; Breakdown signals=${traces.breakdown ? traces.breakdown.signalCount : 0}.`
        : 'Persistence traces are incomplete.',
      evidence: [
        `paths=${traces.traces ? traces.traces.presentCount : 0}/${traces.traces ? traces.traces.totalCount : 3}`,
        `breakdown_signals=${traces.breakdown ? traces.breakdown.signalCount : 0}`,
      ],
      nextCommand: 'marginnote-cli ai traces --json',
    },
    {
      key: 'breakdown',
      label: 'Breakdown',
      present: !!breakdown.present,
      summary: breakdown.present
        ? `Workflow=${breakdown.workflowType || '(missing)'}; mode=${breakdown.mode || '(missing)'}.`
        : 'Breakdown evidence is missing.',
      evidence: [
        `workflow=${breakdown.workflowType || '(missing)'}`,
        `mode=${breakdown.mode || '(missing)'}`,
      ],
      nextCommand: 'marginnote-cli ai breakdown --json',
    },
  ];

  const visibleCount = surfaceRows.filter((row) => row.present).length;
  const totalCount = surfaceRows.length;
  const appInfo = nativeAiReport.appInfo || {};

  const surfaceCounts = {
    visible: visibleCount,
    total: totalCount,
    nativeAiSignals: status.signalCounts ? status.signalCounts.matchedGroups : 0,
    promptPacks: status.promptModuleCounts ? status.promptModuleCounts.total : 0,
    toolNames: prompts.toolNames ? prompts.toolNames.length : 0,
    studyModesActive: study.studyModes ? study.studyModes.activeCount : 0,
    studyModesTotal: study.studyModes ? study.studyModes.totalCount : 3,
    ocrConfigs: status.ocrTemplateCounts ? status.ocrTemplateCounts.configCount : 0,
    preferenceKeys: preferences.writableKeyCount || 0,
    chatMemoryEntries: memory.memorySignals ? memory.memorySignals.chatMemoryEntryCount : 0,
    tracePaths: traces.traces ? traces.traces.presentCount : 0,
    tracePathsTotal: traces.traces ? traces.traces.totalCount : 3,
    breakdownSignals: snapshot.breakdownSignals ? snapshot.breakdownSignals.length : 0,
  };

  const warnings = [];
  if (!status.conclusions || !status.conclusions.nativeAiPresent) warnings.push('native_ai_signals_missing');
  if (!prompts.signalFlags || !prompts.signalFlags.toolContract) warnings.push('tool_contract_missing');
  if (!(study.studyModes && study.studyModes.activeCount)) warnings.push('study_mode_signals_missing');
  if (!(preferences && preferences.writeSurface && preferences.writeSurface.available)) warnings.push('preference_surface_missing');
  if (!(memory.traces && memory.traces.chatMemories && memory.traces.chatMemories.exists)) warnings.push('chat_memory_missing');
  if (!(traces.conclusions && traces.conclusions.internalStatePersists)) warnings.push('trace_paths_missing');
  if (!breakdown.present) warnings.push('breakdown_signals_missing');
  if (!(status.ocrTemplateCounts && status.ocrTemplateCounts.configCount > 0)) warnings.push('ocr_templates_missing');

  const summary = status.conclusions && status.conclusions.nativeAiPresent
    ? `Native AI overview: ${visibleCount}/${totalCount} surfaces visible; study=${surfaceCounts.studyModesActive}/${surfaceCounts.studyModesTotal}; memory=${surfaceCounts.chatMemoryEntries} entries; traces=${surfaceCounts.tracePaths}/${surfaceCounts.tracePathsTotal}; OCR configs=${surfaceCounts.ocrConfigs}; preference keys=${surfaceCounts.preferenceKeys}; tools=${surfaceCounts.toolNames}.`
    : 'Native AI overview is incomplete or missing on this machine.';

  const recommendedCommands = Array.from(new Set([
    ...surfaceRows.map((row) => row.nextCommand),
    'marginnote-cli ai preferences export ./preferences.snapshot.json --snapshot',
    'marginnote-cli ai preferences restore ./preferences.snapshot.json --dry-run',
  ]));

  return {
    ok: true,
    kind: 'ai_overview',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote Native AI Overview',
    summary,
    warnings,
    app: {
      appPath: appInfo.appPath || options.appPath || null,
      exists: !!appInfo.exists,
      bundleId: appInfo.bundleId || null,
      version: appInfo.version || null,
      build: appInfo.build || null,
    },
    surfaceCounts,
    surfaces: surfaceRows,
    recommendedCommands,
    highlights: {
      nativeAiPresent: !!(status.conclusions && status.conclusions.nativeAiPresent),
      toolContractPresent: !!(prompts.signalFlags && prompts.signalFlags.toolContract),
      studyModesActive: surfaceCounts.studyModesActive,
      chatMemoryVisible: !!(memory.traces && memory.traces.chatMemories && memory.traces.chatMemories.exists),
      persistenceVisible: !!(traces.conclusions && traces.conclusions.internalStatePersists),
      breakdownPresent: !!breakdown.present,
    },
  };
}

function buildAiBoundariesReport(nativeAiReport, options = {}) {
  const overview = buildAiOverviewReport(nativeAiReport, options);
  const matrix = buildSupervisionMatrix(nativeAiReport);
  const app = overview.app || {};
  const visibleSurfaces = Array.isArray(overview.surfaces)
    ? overview.surfaces.filter((surface) => surface && surface.present)
    : [];
  const missingSurfaces = Array.isArray(overview.surfaces)
    ? overview.surfaces.filter((surface) => surface && !surface.present)
    : [];
  const restrictedModes = new Set([
    'avoid_direct_hook',
    'plugin_executor_over_internal_tooling',
    'defer_runtime_coupling',
  ]);
  const restrictedRows = Array.isArray(matrix.rows)
    ? matrix.rows.filter((row) => row && restrictedModes.has(row.supervisionMode))
    : [];
  const visibleCount = visibleSurfaces.length;
  const totalCount = overview.surfaceCounts ? overview.surfaceCounts.total : visibleCount;

  const visibleEntries = visibleSurfaces.map((surface) => ({
    key: surface.key,
    label: surface.label,
    summary: surface.summary,
    evidence: Array.isArray(surface.evidence) ? surface.evidence : [],
    nextCommand: surface.nextCommand || null,
    status: 'visible',
  }));

  const missingEntries = missingSurfaces.map((surface) => ({
    key: surface.key,
    label: surface.label,
    summary: surface.summary,
    evidence: Array.isArray(surface.evidence) ? surface.evidence : [],
    nextCommand: surface.nextCommand || null,
    status: 'missing',
    reason: 'Not currently visible on this machine; do not assume it is available.',
  }));

  const restrictedEntries = restrictedRows.map((row) => ({
    key: row.key,
    label: row.label,
    summary: row.pluginApproach,
    evidence: Array.isArray(row.evidence) ? row.evidence : [],
    supervisionMode: row.supervisionMode,
    nativeAvailable: !!row.nativeAvailable,
    safeSurface: row.safeSurface,
    avoid: row.avoid,
    status: 'restricted',
    reason:
      row.supervisionMode === 'avoid_direct_hook'
        ? 'Visible, but the matrix says not to hook this surface directly.'
        : row.supervisionMode === 'plugin_executor_over_internal_tooling'
          ? 'Visible, but our own plugin executor should handle it instead of the native private tool path.'
          : 'Visible, but runtime coupling should stay deferred rather than treated as a direct action path.',
  }));

  const summary = overview.highlights && overview.highlights.nativeAiPresent
    ? `Native AI is visible across ${visibleCount}/${totalCount} surfaces; ${restrictedEntries.length} rows are visible but should not be treated as direct plugin hook targets.`
    : 'Native AI evidence is incomplete or missing on this machine.';

  const warnings = [];
  if (!(overview.highlights && overview.highlights.nativeAiPresent)) warnings.push('native_ai_signals_missing');
  if (!visibleEntries.length) warnings.push('visible_surfaces_missing');
  if (restrictedEntries.length) warnings.push('direct_hook_not_verified');
  if (missingEntries.length) warnings.push('not_all_surfaces_visible');

  return {
    ok: true,
    kind: 'ai_boundaries',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote Native AI Boundaries',
    summary,
    warnings,
    app,
    counts: {
      visible: visibleEntries.length,
      total: totalCount,
      restricted: restrictedEntries.length,
      missing: missingEntries.length,
      nativeSignals: overview.surfaceCounts ? overview.surfaceCounts.nativeAiSignals : 0,
      toolNames: overview.surfaceCounts ? overview.surfaceCounts.toolNames : 0,
      studyModes: overview.surfaceCounts ? overview.surfaceCounts.studyModesActive : 0,
      tracePaths: overview.surfaceCounts ? overview.surfaceCounts.tracePaths : 0,
      breakdownSignals: overview.surfaceCounts ? overview.surfaceCounts.breakdownSignals : 0,
    },
    can: visibleEntries,
    restricted: restrictedEntries,
    cannot: missingEntries,
    highlights: {
      nativeAiPresent: !!(overview.highlights && overview.highlights.nativeAiPresent),
      toolContractPresent: !!(overview.highlights && overview.highlights.toolContractPresent),
      directPluginAccessVerified: false,
      visibleSurfaceCount: visibleEntries.length,
      restrictedCount: restrictedEntries.length,
      missingSurfaceCount: missingEntries.length,
    },
    sources: {
      overview: {
        kind: overview.kind,
        surfaceCounts: overview.surfaceCounts,
      },
      matrix: {
        generatedAt: matrix.generatedAt,
        summary: matrix.summary,
      },
    },
    recommendedCommands: [
      'marginnote-cli ai overview --json',
      'marginnote-cli ai matrix --json',
      'marginnote-cli ai status --json',
      'marginnote-cli ai prompts --json',
      'marginnote-cli ai traces --json',
      'marginnote-cli ai memory --json',
    ],
  };
}

function renderAiOverview(report) {
  const app = report.app || {};
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Overview',
    `App path: ${app.appPath || '(unknown)'}`,
    `Exists: ${app.exists ? 'yes' : 'no'}`,
    `Native AI present: ${report.highlights && report.highlights.nativeAiPresent ? 'yes' : 'no'}`,
    `Summary: ${report.summary || '(none)'}`,
    `Surface coverage: ${report.surfaceCounts ? report.surfaceCounts.visible : 0}/${report.surfaceCounts ? report.surfaceCounts.total : 0}`,
    `Signals: ${report.surfaceCounts ? report.surfaceCounts.nativeAiSignals : 0} groups | tools=${report.surfaceCounts ? report.surfaceCounts.toolNames : 0} | study=${report.surfaceCounts ? report.surfaceCounts.studyModesActive : 0}/${report.surfaceCounts ? report.surfaceCounts.studyModesTotal : 3} | OCR=${report.surfaceCounts ? report.surfaceCounts.ocrConfigs : 0} | prefs=${report.surfaceCounts ? report.surfaceCounts.preferenceKeys : 0} | memory=${report.surfaceCounts ? report.surfaceCounts.chatMemoryEntries : 0} | traces=${report.surfaceCounts ? report.surfaceCounts.tracePaths : 0}/${report.surfaceCounts ? report.surfaceCounts.tracePathsTotal : 3} | breakdown=${report.surfaceCounts ? report.surfaceCounts.breakdownSignals : 0}`,
  ];

  if (Array.isArray(report.surfaces) && report.surfaces.length) {
    lines.push('', 'Surfaces:');
    for (const surface of report.surfaces) {
      lines.push(`- ${surface.label}: ${surface.present ? 'yes' : 'no'} — ${surface.summary || '(none)'}`);
      if (Array.isArray(surface.evidence) && surface.evidence.length) {
        lines.push(`  evidence: ${surface.evidence.join(', ')}`);
      }
    }
  }

  if (Array.isArray(report.recommendedCommands) && report.recommendedCommands.length) {
    lines.push('', 'Recommended commands:');
    for (const command of report.recommendedCommands) {
      lines.push(`- ${command}`);
    }
  }

  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }
  return lines.join('\n');
}

function renderAiBoundaries(report) {
  const app = report.app || {};
  const counts = report.counts || {};
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Boundaries',
    `App path: ${app.appPath || '(unknown)'}`,
    `Exists: ${app.exists ? 'yes' : 'no'}`,
    `Native AI present: ${report.highlights && report.highlights.nativeAiPresent ? 'yes' : 'no'}`,
    `Summary: ${report.summary || '(none)'}`,
    `Surface coverage: ${counts.visible || 0}/${counts.total || 0}`,
    `Restrictions: ${counts.restricted || 0} restricted | ${counts.missing || 0} missing`,
  ];

  if (Array.isArray(report.can) && report.can.length) {
    lines.push('', 'Can see:');
    for (const item of report.can) {
      lines.push(`- ${item.label}: ${item.summary || '(none)'}`);
      if (Array.isArray(item.evidence) && item.evidence.length) {
        lines.push(`  evidence: ${item.evidence.join(', ')}`);
      }
      if (item.nextCommand) {
        lines.push(`  next: ${item.nextCommand}`);
      }
    }
  }

  if (Array.isArray(report.restricted) && report.restricted.length) {
    lines.push('', 'Restricted / do not direct-hook:');
    for (const item of report.restricted) {
      lines.push(`- ${item.label}: ${item.reason || item.summary || '(restricted)'}`);
      if (item.safeSurface) {
        lines.push(`  safe surface: ${item.safeSurface}`);
      }
      if (item.avoid) {
        lines.push(`  avoid: ${item.avoid}`);
      }
      if (Array.isArray(item.evidence) && item.evidence.length) {
        lines.push(`  evidence: ${item.evidence.join(', ')}`);
      }
    }
  }

  if (Array.isArray(report.cannot) && report.cannot.length) {
    lines.push('', 'Not currently visible:');
    for (const item of report.cannot) {
      lines.push(`- ${item.label}: ${item.reason || '(missing)'}`);
      if (Array.isArray(item.evidence) && item.evidence.length) {
        lines.push(`  evidence: ${item.evidence.join(', ')}`);
      }
      if (item.nextCommand) {
        lines.push(`  next: ${item.nextCommand}`);
      }
    }
  } else {
    lines.push('', 'Not currently visible: (none on this machine)');
  }

  if (Array.isArray(report.recommendedCommands) && report.recommendedCommands.length) {
    lines.push('', 'Recommended commands:');
    for (const command of report.recommendedCommands) {
      lines.push(`- ${command}`);
    }
  }

  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }
  return lines.join('\n');
}

async function handleAiInspect(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => nativeAi.inspect());
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(`native_ai=${report.conclusions.nativeAiPresent ? 'yes' : 'no'} breakdown=${report.conclusions.aiBreakdownPresent ? 'yes' : 'no'} traces=${report.conclusions.internalStatePersists ? 'yes' : 'no'}`);
    return;
  }
  outputText(withNativeAi(options, (nativeAi) => nativeAi.renderText(report)));
}

async function handleAiPreferences(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
    preferenceDomain: cmd.preferenceDomain || program.opts().preferenceDomain || DEFAULT_PREFERENCE_DOMAIN,
  };
  const report = withNativeAi(options, (nativeAi) =>
    buildAiPreferencesReport(nativeAi.inspect(), options)
  );
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `domain=${report.domain || DEFAULT_PREFERENCE_DOMAIN} writable_keys=${report.writableKeyCount || 0}`
    );
    return;
  }
  outputText(renderAiPreferences(report));
}

async function handleAiPreferencesExport(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
    preferenceDomain: cmd.preferenceDomain || program.opts().preferenceDomain || DEFAULT_PREFERENCE_DOMAIN,
  };
  const nativeAiReport = withNativeAi(options, (nativeAi) => nativeAi.inspect());
  const outputPath = cmd.outputPath ? path.resolve(normalizeTargetPath(cmd.outputPath)) : '';
  const snapshotMode = !!cmd.snapshot;
  let writeError = null;
  let wroteFile = false;

  const initialReport = buildAiPreferencesExportReport(nativeAiReport, {
    ...options,
    outputPath,
    wroteFile: false,
  });
  const initialPayload = snapshotMode
    ? buildAiPreferenceSnapshotPayload(initialReport, { outputPath })
    : (initialReport.patch || {});

  if (outputPath) {
    try {
      writeJsonFile(outputPath, initialPayload);
      wroteFile = true;
    } catch (error) {
      writeError = {
        ok: false,
        kind: 'ai_preferences_export',
        title: 'MarginNote Native AI Preference Export',
        summary: `Could not write a preference export file to ${outputPath}.`,
        error: 'export_write_failed',
        domain: options.preferenceDomain,
        outputPath,
        wroteFile: false,
        warnings: [],
        errors: [
          {
            path: outputPath,
            error: 'export_write_failed',
            message: error && error.message ? error.message : String(error),
          },
        ],
        patch: initialReport.patch || {},
        missingKeys: initialReport.missingKeys || [],
      };
    }
  }

  const report = writeError || buildAiPreferencesExportReport(nativeAiReport, {
    ...options,
    outputPath,
    wroteFile,
  });
  if (report.ok) {
    report.format = snapshotMode ? 'snapshot' : 'patch';
    report.payload = snapshotMode
      ? buildAiPreferenceSnapshotPayload(report, { outputPath })
      : (report.patch || {});
  }

  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(`ok=${report.ok ? 'yes' : 'no'} kind=${report.kind} format=${report.format || 'patch'} fields=${report.fieldCount || 0} wrote_file=${report.wroteFile ? 'yes' : 'no'}`);
    return;
  }
  if (report.ok === false) {
    outputText(`Preference export failed: ${outputPath || '(stdout)'} (${report.error || 'export_write_failed'})`);
    return;
  }
  outputText(renderAiPreferencesExport(report));
}

async function handleAiPreferencesSet(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
    preferenceDomain: cmd.preferenceDomain || program.opts().preferenceDomain || DEFAULT_PREFERENCE_DOMAIN,
    dryRun: !!cmd.dryRun || !!program.opts().dryRun,
  };
  const normalized = normalizePreferenceWriteValue(cmd.key, cmd.value, cmd.type);
  if (!normalized.ok) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      error: normalized.error,
      key: cmd.key,
      type: cmd.type || null,
      summary: `Unsupported preference key or value: ${cmd.key}`,
      warnings: [],
      errors: [
        {
          key: cmd.key,
          error: normalized.error,
          type: cmd.type || null,
        },
      ],
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText(`Preference write failed: ${cmd.key} (${normalized.error})`);
    return;
  }

  const beforeNativeAi = withNativeAi(options, (nativeAi) => nativeAi.inspect());
  let afterNativeAi = beforeNativeAi;
  const writeErrors = [];

  if (!options.dryRun) {
    const result = runDefaultsPreferenceWrite(normalized, options);
    if (result.status !== 0) {
      writeErrors.push({
        key: normalized.key,
        error: 'defaults_write_failed',
        stderr: compactText(result.stderr || ''),
      });
    } else {
      afterNativeAi = withNativeAi(options, (nativeAi) => nativeAi.inspect());
    }
  } else {
    afterNativeAi = buildAiPreferencesAfterWriteReport(beforeNativeAi, [normalized]);
  }

  const report = buildAiPreferenceWriteResult({
    beforeReport: beforeNativeAi,
    afterReport: afterNativeAi,
    changes: [normalized],
    options,
    errors: writeErrors,
  });

  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `ok=${report.ok ? 'yes' : 'no'} kind=${report.kind} mode=${report.mode} changes=${report.changeCount || 0} changed=${report.changedCount || 0}`
    );
    return;
  }
  outputText(renderAiPreferencesWrite(report));
}

async function handleAiPreferencesPatch(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
    preferenceDomain: cmd.preferenceDomain || program.opts().preferenceDomain || DEFAULT_PREFERENCE_DOMAIN,
    dryRun: !!cmd.dryRun || !!program.opts().dryRun,
  };
  const patchPath = path.resolve(String(cmd.patchPath || '').trim());
  let patchData = null;
  try {
    patchData = JSON.parse(fs.readFileSync(patchPath, 'utf8'));
  } catch (error) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      error: 'invalid_patch_file',
      patchPath,
      summary: `Could not read a JSON preference patch from ${patchPath}`,
      warnings: [],
      errors: [
        {
          path: patchPath,
          error: 'invalid_patch_file',
          message: error && error.message ? error.message : String(error),
        },
      ],
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText(`Preference patch failed: ${patchPath}`);
    return;
  }

  if (!patchData || typeof patchData !== 'object' || Array.isArray(patchData)) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      error: 'patch_not_an_object',
      patchPath,
      summary: `The patch file must contain a JSON object: ${patchPath}`,
      warnings: [],
      errors: [
        {
          path: patchPath,
          error: 'patch_not_an_object',
        },
      ],
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText(`Preference patch failed: ${patchPath}`);
    return;
  }

  const { changes, errors } = buildAiPreferencePatchChanges(patchData, options);
  if (errors.length) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      error: 'unsupported_patch_keys',
      patchPath,
      summary: `The patch file contains unsupported preference keys: ${patchPath}`,
      warnings: [],
      errors,
      changes,
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText(`Preference patch failed: unsupported keys in ${patchPath}`);
    return;
  }

  const beforeNativeAi = withNativeAi(options, (nativeAi) => nativeAi.inspect());
  let afterNativeAi = beforeNativeAi;
  const writeErrors = [];

  if (!options.dryRun) {
    for (const change of changes) {
      const result = runDefaultsPreferenceWrite(change, options);
      if (result.status !== 0) {
        writeErrors.push({
          key: change.key,
          error: 'defaults_write_failed',
          stderr: compactText(result.stderr || ''),
        });
        break;
      }
    }
    if (!writeErrors.length) {
      afterNativeAi = withNativeAi(options, (nativeAi) => nativeAi.inspect());
    }
  } else {
    afterNativeAi = buildAiPreferencesAfterWriteReport(beforeNativeAi, changes);
  }

  const report = buildAiPreferenceWriteResult({
    beforeReport: beforeNativeAi,
    afterReport: afterNativeAi,
    changes,
    options,
    errors: writeErrors,
  });

  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `ok=${report.ok ? 'yes' : 'no'} kind=${report.kind} mode=${report.mode} changes=${report.changeCount || 0} changed=${report.changedCount || 0}`
    );
    return;
  }
  outputText(renderAiPreferencesWrite(report));
}

async function handleAiPreferencesReset(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
    preferenceDomain: cmd.preferenceDomain || program.opts().preferenceDomain || DEFAULT_PREFERENCE_DOMAIN,
    dryRun: !!cmd.dryRun || !!program.opts().dryRun,
  };
  const requestedKeys = cmd.all
    ? Object.keys(WRITABLE_AI_PREFERENCES)
    : Array.isArray(cmd.keys)
      ? cmd.keys.filter(Boolean)
      : [];
  if (!requestedKeys.length) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      operation: 'reset',
      error: 'missing_reset_keys',
      summary: 'Provide at least one supported preference key or pass --all.',
      warnings: [],
      errors: [
        {
          error: 'missing_reset_keys',
        },
      ],
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText('Preference reset failed: provide one or more supported keys or pass --all.');
    return;
  }

  const normalized = [];
  const errors = [];
  for (const key of requestedKeys) {
    const entry = normalizePreferenceResetKey(key);
    if (!entry.ok) {
      errors.push({
        key,
        error: entry.error || 'unsupported_preference_key',
      });
      continue;
    }
    normalized.push({
      key: entry.key,
      type: entry.type,
      flag: entry.flag,
      value: entry.value,
      normalizedValue: entry.normalizedValue,
      displayValue: entry.displayValue,
      summary: entry.summary,
      requestedValue: null,
      description:
        WRITABLE_AI_PREFERENCES[entry.key] &&
        WRITABLE_AI_PREFERENCES[entry.key].description
          ? WRITABLE_AI_PREFERENCES[entry.key].description
          : null,
    });
  }

  if (errors.length) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      operation: 'reset',
      error: 'unsupported_reset_keys',
      summary: 'The reset list contains unsupported preference keys.',
      warnings: [],
      errors,
      changes: normalized,
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText('Preference reset failed: unsupported keys were requested.');
    return;
  }

  const beforeNativeAi = withNativeAi(options, (nativeAi) => nativeAi.inspect());
  let afterNativeAi = beforeNativeAi;
  const writeErrors = [];

  if (!options.dryRun) {
    for (const change of normalized) {
      const currentValue = getPreferenceValue(beforeNativeAi.preferences || {}, change.key);
      if (currentValue === null || currentValue === undefined) {
        continue;
      }
      const result = runDefaultsPreferenceDelete(options.preferenceDomain, change.key);
      if (result.status !== 0) {
        writeErrors.push({
          key: change.key,
          error: 'defaults_delete_failed',
          stderr: compactText(result.stderr || ''),
        });
        break;
      }
    }
    if (!writeErrors.length) {
      afterNativeAi = withNativeAi(options, (nativeAi) => nativeAi.inspect());
    }
  } else {
    afterNativeAi = buildAiPreferencesAfterResetReport(beforeNativeAi, normalized.map((item) => item.key), options);
  }

  const report = buildAiPreferencesWriteReport({
    beforeReport: beforeNativeAi,
    afterReport: afterNativeAi,
    changes: normalized,
    options: {
      ...options,
      operation: 'reset',
    },
    errors: writeErrors,
  });

  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `ok=${report.ok ? 'yes' : 'no'} kind=${report.kind} operation=${report.operation || 'reset'} mode=${report.mode} changes=${report.changeCount || 0} changed=${report.changedCount || 0}`
    );
    return;
  }
  outputText(renderAiPreferencesWrite(report));
}

async function handleAiPreferencesRestore(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
    preferenceDomain: cmd.preferenceDomain || program.opts().preferenceDomain || DEFAULT_PREFERENCE_DOMAIN,
    dryRun: !!cmd.dryRun || !!program.opts().dryRun,
  };
  const restorePath = path.resolve(String(cmd.restorePath || '').trim());
  let restoreData = null;
  try {
    restoreData = JSON.parse(fs.readFileSync(restorePath, 'utf8'));
  } catch (error) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      operation: 'restore',
      error: 'invalid_restore_file',
      restorePath,
      summary: `Could not read a JSON preference restore file from ${restorePath}`,
      warnings: [],
      errors: [
        {
          path: restorePath,
          error: 'invalid_restore_file',
          message: error && error.message ? error.message : String(error),
        },
      ],
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText(`Preference restore failed: ${restorePath}`);
    return;
  }

  const parsedRestore = parseAiPreferenceRestoreInput(restoreData);
  if (!parsedRestore.ok) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      operation: 'restore',
      error: parsedRestore.error,
      restorePath,
      summary: `The restore file has an unsupported shape: ${restorePath}`,
      warnings: [],
      errors: [
        {
          path: restorePath,
          error: parsedRestore.error,
        },
      ],
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText(`Preference restore failed: ${restorePath}`);
    return;
  }

  const { changes, errors: patchErrors } = buildAiPreferencePatchChanges(parsedRestore.patch, options);
  const normalizedResets = [];
  const resetErrors = [];
  for (const key of Array.isArray(parsedRestore.missingKeys) ? parsedRestore.missingKeys : []) {
    const normalized = normalizePreferenceResetKey(key);
    if (!normalized.ok) {
      resetErrors.push({
        key,
        error: normalized.error || 'unsupported_key',
      });
      continue;
    }
    normalizedResets.push({
      ...normalized,
      requestedValue: '<reset>',
      description:
        WRITABLE_AI_PREFERENCES[normalized.key] &&
        WRITABLE_AI_PREFERENCES[normalized.key].description
          ? WRITABLE_AI_PREFERENCES[normalized.key].description
          : null,
    });
  }

  const allErrors = [...patchErrors, ...resetErrors];
  if (allErrors.length) {
    const errorReport = {
      ok: false,
      kind: 'ai_preferences_write',
      title: 'MarginNote Native AI Preference Write',
      domain: options.preferenceDomain,
      dryRun: options.dryRun,
      mode: options.dryRun ? 'dry_run' : 'apply',
      operation: 'restore',
      error: 'unsupported_restore_keys',
      restorePath,
      summary: `The restore file contains unsupported preference keys: ${restorePath}`,
      warnings: [],
      errors: allErrors,
      changes: [...changes, ...normalizedResets],
    };
    if (cmd.json || program.opts().json) {
      outputJson(errorReport);
      return;
    }
    outputText(`Preference restore failed: unsupported keys in ${restorePath}`);
    return;
  }

  const beforeNativeAi = withNativeAi(options, (nativeAi) => nativeAi.inspect());
  let afterNativeAi = beforeNativeAi;
  const writeErrors = [];

  if (!options.dryRun) {
    for (const reset of normalizedResets) {
      const currentValue = getPreferenceValue(beforeNativeAi.preferences || {}, reset.key);
      if (currentValue === null || currentValue === undefined) {
        continue;
      }
      const result = runDefaultsPreferenceDelete(options.preferenceDomain, reset.key);
      if (result.status !== 0) {
        writeErrors.push({
          key: reset.key,
          error: 'defaults_delete_failed',
          stderr: compactText(result.stderr || ''),
        });
        break;
      }
    }
    if (!writeErrors.length) {
      for (const change of changes) {
        const result = runDefaultsPreferenceWrite(change, options);
        if (result.status !== 0) {
          writeErrors.push({
            key: change.key,
            error: 'defaults_write_failed',
            stderr: compactText(result.stderr || ''),
          });
          break;
        }
      }
    }
    if (!writeErrors.length) {
      afterNativeAi = withNativeAi(options, (nativeAi) => nativeAi.inspect());
    }
  } else {
    afterNativeAi = buildAiPreferencesAfterRestoreReport(
      beforeNativeAi,
      changes,
      normalizedResets.map((item) => item.key)
    );
  }

  const report = buildAiPreferenceWriteResult({
    beforeReport: beforeNativeAi,
    afterReport: afterNativeAi,
    changes: [...changes, ...normalizedResets],
    options: {
      ...options,
      operation: 'restore',
    },
    warnings: parsedRestore.format === 'patch' ? ['restore_patch_only'] : [],
    errors: writeErrors,
  });
  report.restorePath = restorePath;
  report.restoreFormat = parsedRestore.format;

  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `ok=${report.ok ? 'yes' : 'no'} kind=${report.kind} operation=${report.operation || 'restore'} mode=${report.mode} changes=${report.changeCount || 0} changed=${report.changedCount || 0}`
    );
    return;
  }
  outputText(renderAiPreferencesWrite(report));
}

async function handleAiStudy(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAiStudyReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    const promptSurface = report.promptSurface && report.promptSurface.toolContract ? 'yes' : 'no';
    outputText(
      `study=${report.studyModes && report.studyModes.activeCount ? 'yes' : 'no'} guide=${report.studyModes && report.studyModes.guide && report.studyModes.guide.present ? 'yes' : 'no'} quiz=${report.studyModes && report.studyModes.quiz && report.studyModes.quiz.present ? 'yes' : 'no'} explain=${report.studyModes && report.studyModes.explain && report.studyModes.explain.present ? 'yes' : 'no'} prompt_surface=${promptSurface}`
    );
    return;
  }
  outputText(renderAiStudy(report));
}

async function handleAiTraces(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAiTracesReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `persistence=${report.traces && report.traces.presentCount ? 'yes' : 'no'} present=${report.traces ? report.traces.presentCount : 0}/${report.traces ? report.traces.totalCount : 3} breakdown=${report.breakdown ? report.breakdown.signalCount : 0}`
    );
    return;
  }
  outputText(renderAiTraces(report));
}

async function handleAiMemory(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAiMemoryReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `chat_memory=${report.traces && report.traces.chatMemories && report.traces.chatMemories.exists ? 'yes' : 'no'} entries=${report.memorySignals ? report.memorySignals.chatMemoryEntryCount : 0} chat_signals=${report.memorySignals ? report.memorySignals.chatSignalCount : 0} persistence=${report.traces ? report.traces.presentCount : 0}/${report.traces ? report.traces.totalCount : 3}`
    );
    return;
  }
  outputText(renderAiMemory(report));
}

async function handleAiOverview(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAiOverviewReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `surfaces=${report.surfaceCounts ? report.surfaceCounts.visible : 0}/${report.surfaceCounts ? report.surfaceCounts.total : 0} native_ai=${report.highlights && report.highlights.nativeAiPresent ? 'yes' : 'no'} study=${report.surfaceCounts ? report.surfaceCounts.studyModesActive : 0}/${report.surfaceCounts ? report.surfaceCounts.studyModesTotal : 3} memory=${report.surfaceCounts ? report.surfaceCounts.chatMemoryEntries : 0} traces=${report.surfaceCounts ? report.surfaceCounts.tracePaths : 0}/${report.surfaceCounts ? report.surfaceCounts.tracePathsTotal : 3} breakdown=${report.highlights && report.highlights.breakdownPresent ? 'yes' : 'no'}`
    );
    return;
  }
  outputText(renderAiOverview(report));
}

async function handleAiBoundaries(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAiBoundariesReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `visible=${report.counts ? report.counts.visible : 0}/${report.counts ? report.counts.total : 0} restricted=${report.counts ? report.counts.restricted : 0} missing=${report.counts ? report.counts.missing : 0} native_ai=${report.highlights && report.highlights.nativeAiPresent ? 'yes' : 'no'}`
    );
    return;
  }
  outputText(renderAiBoundaries(report));
}

async function handleAiPrompts(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAiPromptsReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `tool_contract=${report.signalFlags && report.signalFlags.toolContract ? 'yes' : 'no'} packs=${report.promptModuleCounts ? report.promptModuleCounts.total : 0} tools=${Array.isArray(report.toolNames) ? report.toolNames.length : 0} categories=${Object.keys(report.categoryCounts || {}).length}`
    );
    return;
  }
  outputText(renderAiPrompts(report));
}

async function handleAiStatus(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildAiStatusReport(nativeAi.inspect(), options));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(
      `native_ai=${report.conclusions && report.conclusions.nativeAiPresent ? 'yes' : 'no'} signals=${report.signalCounts ? report.signalCounts.matchedGroups : 0} prompt_modules=${report.promptModuleCounts ? report.promptModuleCounts.total : 0} ocr_configs=${report.ocrTemplateCounts ? report.ocrTemplateCounts.configCount : 0} traces=${report.containerTraceCounts ? report.containerTraceCounts.presentPaths : 0} next=preferences_snapshot_restore`
    );
    return;
  }
  outputText(renderAiStatus(report));
}

async function handleAiMatrix(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => nativeAi.inspect());
  const matrix = buildSupervisionMatrix(report);
  if (cmd.json || program.opts().json) {
    outputJson(matrix);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(`capabilities=${matrix.summary.nativeAvailable}/${matrix.summary.total} modes=${Object.keys(matrix.summary.byMode).join(',')}`);
    return;
  }
  outputText(renderSupervisionMatrixText(matrix));
}

async function handleAiTemplates(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => nativeAi.inspect());
  const templates = report.preferences && report.preferences.aiocrTemplates ? report.preferences.aiocrTemplates.templates || [] : [];
  const governance = analyzeTemplates(templates);
  const payload = {
    generatedAt: new Date().toISOString(),
    appVersion: report.appInfo ? report.appInfo.version : null,
    appBuild: report.appInfo ? report.appInfo.build : null,
    configCount: report.preferences && report.preferences.aiocrTemplates ? report.preferences.aiocrTemplates.configCount || 0 : 0,
    deepModeCount: report.preferences && report.preferences.aiocrTemplates ? report.preferences.aiocrTemplates.deepModeCount || 0 : 0,
    templates,
    warnings: governance.qualityFindings,
    normalizationSuggestions: governance.normalizationSuggestions,
    templateDiffs: governance.templateDiffs,
    recommendations: governance.recommendations,
  };
  if (cmd.json || program.opts().json) {
    outputJson(payload);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(`templates=${payload.configCount} warnings=${payload.warnings.length} diffs=${payload.templateDiffs.length}`);
    return;
  }
  const lines = [
    'MarginNote AI OCR Template Mirror',
    `App version: ${payload.appVersion || '(unknown)'} (${payload.appBuild || 'unknown'})`,
    `Templates: ${payload.configCount}`,
    `Deep mode: ${payload.deepModeCount}`,
    `Warnings: ${payload.warnings.length}`,
    `Normalization suggestions: ${payload.normalizationSuggestions.length}`,
    `Template diffs: ${payload.templateDiffs.length}`,
    `Recommendations: ${payload.recommendations.length}`,
  ];
  outputText(lines.join('\n'));
}

async function handleAiBreakdown(cmd, program) {
  const options = {
    appPath: cmd.appPath || program.opts().appPath || process.env.MN4_APP_PATH || '',
  };
  const report = withNativeAi(options, (nativeAi) => buildBreakdownReport(nativeAi.inspect()));
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  if (cmd.compact || program.opts().compact) {
    outputText(`breakdown=${report.present ? 'yes' : 'no'} workflow=${report.workflowType || 'missing'} mode=${report.mode || 'missing'}`);
    return;
  }
  outputText(renderBreakdown(report));
}

async function handleRead(cmd, program) {
  const report = readPathTarget(cmd.path, {
    lines: cmd.lines ? Number(cmd.lines) : 80,
    limit: cmd.limit ? Number(cmd.limit) : 50,
    json: !!cmd.json || !!program.opts().json,
  });
  if (cmd.json || program.opts().json) {
    outputJson(report);
    return;
  }
  outputText(renderRead(report, { json: false }));
}

function helpFooter() {
  return formatCommandSurfaceFooter(buildCommandSurfaceDocs());
}

function createProgram() {
  const program = new Command();
  program.name('marginnote-cli');
  program.description('Read-write CLI for MarginNote native capability inspection, preference edits, and evidence collection.');
  program.option('--app-path <path>', 'MarginNote app bundle path', process.env.MN4_APP_PATH || '/Applications/MarginNote 4.app');
  program.option('--preference-domain <id>', 'MarginNote preference domain', DEFAULT_PREFERENCE_DOMAIN);
  program.option('--json', 'emit JSON output');
  program.option('--compact', 'emit a compact single-line summary');

  program
    .command('overview')
    .description('Render a top-level evidence map across app inspection, doctor, AI overview, and capabilities.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleOverview(cmd, program);
    });

  program
    .command('doctor')
    .description('Check app bundle, runtime, container traces, and capability registry.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleDoctor(cmd, program);
    });

  program
    .command('capabilities')
    .description('List the command registry and capability groups.')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      const report = buildCapabilitiesReport();
      if (cmd.json || program.opts().json) {
        outputJson(report);
        return;
      }
      if (cmd.compact || program.opts().compact) {
        outputText(`groups=${report.groupCount} commands=${report.commandCount}`);
        return;
      }
      outputText(renderCapabilities(report));
    });

  const app = new Command('app').description('Inspect the installed MarginNote app bundle and runtime state.');
  app
    .command('status')
    .description('Show concise app and container status.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAppStatus(cmd, program);
    });
  app
    .command('inspect')
    .description('Show the deeper app bundle and runtime evidence report.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAppInspect(cmd, program);
    });
  app
    .command('inventory')
    .description('Show the key app bundle, resource, and container paths directly.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAppInventory(cmd, program);
    });
  program.addCommand(app);

  const ai = new Command('ai').description('Inspect native AI resources, templates, and local traces.');
  ai
    .command('status')
    .description('Inspect native AI health signals, prompt-module counts, OCR templates, and container traces.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiStatus(cmd, program);
    });
  ai
    .command('overview')
    .description('Render a top-level native AI capability map across prompts, study, memory, traces, OCR, and Breakdown.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiOverview(cmd, program);
    });
  ai
    .command('boundaries')
    .description('Render a visible-vs-restricted native AI boundary map with can / cannot evidence.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiBoundaries(cmd, program);
    });
  ai
    .command('prompts')
    .description('Inspect native AI prompt-module packs, tool-contract signals, and category coverage.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiPrompts(cmd, program);
    });
  ai
    .command('study')
    .description('Inspect native AI study-mode signals and the adjacent prompt surface.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiStudy(cmd, program);
    });
  ai
    .command('traces')
    .description('Inspect native AI Breakdown and persistence traces with a diagnostic tree.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiTraces(cmd, program);
    });
  ai
    .command('memory')
    .description('Inspect native AI chat-memory surfaces and conversation-trace evidence.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiMemory(cmd, program);
    });
  const aiPreferences = ai
    .command('preferences')
    .description('Inspect and update supported native AI preference keys.')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiPreferences(cmd, program);
    });
  aiPreferences
    .command('export')
    .description('Export the current supported native AI preferences as a patch-compatible JSON object.')
    .argument('[outputPath]', 'Optional path to write the JSON export')
    .option('--snapshot', 'write a full snapshot envelope that can be restored later')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (outputPath, cmd) => {
      await handleAiPreferencesExport({ ...cmd, outputPath }, program);
    });
  aiPreferences
    .command('restore')
    .description('Restore supported native AI preferences from a snapshot or patch JSON file.')
    .argument('<restorePath>', 'Path to a snapshot or patch JSON file')
    .option('--dry-run', 'show the restore plan without changing preferences')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (restorePath, cmd) => {
      await handleAiPreferencesRestore({ ...cmd, restorePath }, program);
    });
  aiPreferences
    .command('set')
    .description('Write one supported native AI preference key through the defaults domain.')
    .argument('<key>', 'Supported native AI preference key')
    .argument('<value>', 'Value to write')
    .option('--type <type>', 'Override the value type (string|bool|int|float)')
    .option('--dry-run', 'show the write plan without changing preferences')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (key, value, cmd) => {
      await handleAiPreferencesSet({ ...cmd, key, value }, program);
    });
  aiPreferences
    .command('patch')
    .description('Write supported native AI preference keys from a JSON patch file.')
    .argument('<patchPath>', 'Path to a JSON object containing preference updates')
    .option('--dry-run', 'show the write plan without changing preferences')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (patchPath, cmd) => {
      await handleAiPreferencesPatch({ ...cmd, patchPath }, program);
    });
  aiPreferences
    .command('reset')
    .description('Reset supported native AI preference keys back to their app defaults.')
    .argument('[keys...]', 'Supported native AI preference keys to reset')
    .option('--all', 'reset all supported native AI preference keys')
    .option('--dry-run', 'show the write plan without changing preferences')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (keys, cmd) => {
      await handleAiPreferencesReset({ ...cmd, keys }, program);
    });
  ai
    .command('inspect')
    .description('Inspect native AI prompts, strings, preferences, and container traces.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiInspect(cmd, program);
    });
  ai
    .command('matrix')
    .description('Render the supervision matrix derived from the native AI inspection.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiMatrix(cmd, program);
    });
  ai
    .command('templates')
    .description('Mirror AI OCR templates and run the governance lint pass.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiTemplates(cmd, program);
    });
  ai
    .command('breakdown')
    .description('Summarize native AI Breakdown evidence and local traces.')
    .option('--app-path <path>', 'MarginNote app bundle path')
    .option('--json', 'emit JSON output')
    .option('--compact', 'emit a compact single-line summary')
    .action(async (cmd) => {
      await handleAiBreakdown(cmd, program);
    });
  program.addCommand(ai);

  program
    .command('read')
    .description('Read a local file or directory as a raw evidence escape hatch.')
    .argument('<path>', 'file or directory path')
    .option('--lines <n>', 'max lines to show for file output')
    .option('--limit <n>', 'max directory entries to show')
    .option('--json', 'emit JSON output')
    .action(async (targetPath, cmd) => {
      await handleRead({ path: targetPath, lines: cmd.lines, limit: cmd.limit, json: !!cmd.json || !!program.opts().json }, program);
    });

  program.addHelpText('afterAll', ({ command }) => (command === program ? helpFooter() : ''));
  return program;
}

async function main(argv = process.argv) {
  const program = createProgram();
  if (!argv || argv.length <= 2) {
    await program.parseAsync(['node', 'marginnote-cli', '--help'], { from: 'node' });
    return;
  }
  await program.parseAsync(argv, { from: 'node' });
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  main,
  createProgram,
  buildCommandSurfaceDocs,
  formatCommandSurfaceFooter,
  handleDoctor,
  handleOverview,
  handleAppStatus,
  handleAppInventory,
  handleAppInspect,
  buildAiStatusReport,
  buildAiPromptsReport,
  buildAiStudyReport,
  buildAiTracesReport,
  buildAiMemoryReport,
  buildAiOverviewReport,
  buildAiBoundariesReport,
  handleAiStatus,
  handleAiOverview,
  handleAiBoundaries,
  handleAiPrompts,
  handleAiStudy,
  handleAiTraces,
  handleAiMemory,
  handleAiPreferences,
  handleAiPreferencesSet,
  handleAiPreferencesPatch,
  handleAiInspect,
  handleAiMatrix,
  handleAiTemplates,
  handleAiBreakdown,
  handleRead,
  buildDoctorReport,
  buildOverviewReport,
  buildAppStatus,
  buildAppInventory,
  buildAppInspectReport,
  buildBreakdownReport,
  renderDoctor,
  renderOverview,
  renderAppStatus,
  renderAppInventory,
  renderAppInspect,
  renderAiStatus,
  renderAiOverview,
  renderAiBoundaries,
  renderAiPrompts,
  renderAiStudy,
  renderAiTraces,
  renderAiMemory,
  renderAiPreferences,
  renderAiPreferencesWrite,
  formatOverviewCompact,
  renderBreakdown,
  readPathTarget,
  renderRead,
  buildAiPreferencesReport,
  buildAiPreferencesWriteReport,
};
