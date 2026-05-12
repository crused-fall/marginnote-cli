const DEFAULT_PREFERENCE_DOMAIN = 'QReader.MarginStudy.easy';

const AI_PREFERENCE_FIELDS = {
  mindbooks_toolname: 'mindbooksToolName',
  mindbooks_use_ai_ocr: 'useAiOcr',
  mindbooks_ai_service_region: 'aiServiceRegion',
  mindbooks_ai_service_type1: 'aiServiceType1',
  AIBreakdownLastSelectedWorkflowType: 'aiBreakdownWorkflowType',
  AIBreakdownLastSelectedMode: 'aiBreakdownMode',
  AIBreakdown_CustomInstructions_2: 'aiBreakdownCustomInstructions',
};

const WRITABLE_AI_PREFERENCES = {
  mindbooks_toolname: {
    type: 'string',
    label: 'MindBooks tool name',
    description: 'Native AI tool-name preference mirrored from the app defaults domain.',
  },
  mindbooks_use_ai_ocr: {
    type: 'bool',
    label: 'Use AI OCR',
    description: 'Toggle the native AI OCR preference.',
  },
  mindbooks_ai_service_region: {
    type: 'string',
    label: 'AI service region',
    description: 'Region selector used by the native AI service settings.',
  },
  mindbooks_ai_service_type1: {
    type: 'string',
    label: 'AI service type',
    description: 'Primary AI service type stored in the preferences domain.',
  },
  AIBreakdownLastSelectedWorkflowType: {
    type: 'string',
    label: 'Breakdown workflow type',
    description: 'Last selected native AI Breakdown workflow type.',
  },
  AIBreakdownLastSelectedMode: {
    type: 'string',
    label: 'Breakdown mode',
    description: 'Last selected native AI Breakdown mode.',
  },
  AIBreakdown_CustomInstructions_2: {
    type: 'string',
    label: 'Breakdown custom instructions',
    description: 'Custom instructions stored for the native AI Breakdown flow.',
  },
};

const AI_PREFERENCE_ACCESSORS = {
  mindbooks_toolname: (preferences) => preferences[AI_PREFERENCE_FIELDS.mindbooks_toolname],
  mindbooks_use_ai_ocr: (preferences) => preferences[AI_PREFERENCE_FIELDS.mindbooks_use_ai_ocr],
  mindbooks_ai_service_region: (preferences) => preferences[AI_PREFERENCE_FIELDS.mindbooks_ai_service_region],
  mindbooks_ai_service_type1: (preferences) => preferences[AI_PREFERENCE_FIELDS.mindbooks_ai_service_type1],
  AIBreakdownLastSelectedWorkflowType: (preferences) => preferences[AI_PREFERENCE_FIELDS.AIBreakdownLastSelectedWorkflowType],
  AIBreakdownLastSelectedMode: (preferences) => preferences[AI_PREFERENCE_FIELDS.AIBreakdownLastSelectedMode],
  AIBreakdown_CustomInstructions_2: (preferences) => preferences[AI_PREFERENCE_FIELDS.AIBreakdown_CustomInstructions_2],
};

const AI_PREFERENCE_EXAMPLE_COMMANDS = [
  'marginnote-cli ai preferences',
  'marginnote-cli ai preferences set mindbooks_use_ai_ocr true',
  'marginnote-cli ai preferences export ./preferences.snapshot.json --snapshot',
  'marginnote-cli ai preferences restore ./preferences.snapshot.json --dry-run',
  'marginnote-cli ai preferences patch ./preferences.json --dry-run',
  'marginnote-cli ai preferences reset --all --dry-run',
];

function parseBooleanText(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return null;
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return null;
}

function displayPreferenceValue(value) {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  if (value === null || value === undefined || value === '') return '(missing)';
  return String(value);
}

function getPreferenceValue(preferences, key) {
  const accessor = AI_PREFERENCE_ACCESSORS[key];
  if (!accessor) return null;
  return accessor(preferences || {});
}

function normalizePreferenceWriteValue(key, rawValue, explicitType) {
  const spec = WRITABLE_AI_PREFERENCES[key];
  if (!spec) {
    return {
      ok: false,
      error: 'unsupported_key',
      key,
    };
  }

  const type = explicitType || spec.type || 'string';
  const text = rawValue === null || rawValue === undefined ? '' : String(rawValue);

  if (type === 'bool') {
    const parsed = parseBooleanText(text);
    if (parsed === null) {
      return {
        ok: false,
        error: 'invalid_bool',
        key,
        type,
      };
    }
    return {
      ok: true,
      key,
      type,
      flag: '-bool',
      value: parsed ? 'true' : 'false',
      normalizedValue: parsed,
      displayValue: displayPreferenceValue(parsed),
      summary: `${key}=${parsed ? 'true' : 'false'}`,
    };
  }

  if (type === 'int') {
    const parsed = Number.parseInt(text, 10);
    if (!Number.isFinite(parsed)) {
      return {
        ok: false,
        error: 'invalid_int',
        key,
        type,
      };
    }
    return {
      ok: true,
      key,
      type,
      flag: '-int',
      value: String(parsed),
      normalizedValue: parsed,
      displayValue: String(parsed),
      summary: `${key}=${parsed}`,
    };
  }

  if (type === 'float') {
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      return {
        ok: false,
        error: 'invalid_float',
        key,
        type,
      };
    }
    return {
      ok: true,
      key,
      type,
      flag: '-float',
      value: String(parsed),
      normalizedValue: parsed,
      displayValue: String(parsed),
      summary: `${key}=${parsed}`,
    };
  }

  return {
    ok: true,
    key,
    type: 'string',
    flag: '-string',
    value: text,
    normalizedValue: text,
    displayValue: displayPreferenceValue(text),
    summary: `${key}=${text}`,
  };
}

function normalizePreferenceResetKey(key) {
  const spec = WRITABLE_AI_PREFERENCES[key];
  if (!spec) {
    return {
      ok: false,
      error: 'unsupported_key',
      key,
    };
  }

  return {
    ok: true,
    key,
    type: 'reset',
    flag: '-delete',
    value: null,
    normalizedValue: null,
    displayValue: '(reset)',
    summary: `${key}=<reset>`,
  };
}

function clonePreferencesWithoutKeys(preferences, keys) {
  const next = { ...(preferences || {}) };
  for (const key of Array.isArray(keys) ? keys : []) {
    const fieldName = AI_PREFERENCE_FIELDS[key];
    if (fieldName) {
      delete next[fieldName];
    }
  }
  return next;
}

function clonePreferencesWithChanges(preferences, changes) {
  const next = { ...(preferences || {}) };
  for (const change of Array.isArray(changes) ? changes : []) {
    const fieldName = AI_PREFERENCE_FIELDS[change.key];
    if (!fieldName) continue;
    next[fieldName] = change.normalizedValue;
  }
  return next;
}

function buildAiPreferencesAfterWriteReport(nativeAiReport, changes) {
  return {
    ...(nativeAiReport || {}),
    preferences: clonePreferencesWithChanges(nativeAiReport ? nativeAiReport.preferences : {}, changes),
  };
}

function buildAiPreferencesAfterResetReport(nativeAiReport, keys, options = {}) {
  return {
    ...(nativeAiReport || {}),
    preferences: clonePreferencesWithoutKeys(nativeAiReport ? nativeAiReport.preferences : {}, keys),
  };
}

function buildAiPreferencesAfterRestoreReport(nativeAiReport, changes, keys) {
  const written = clonePreferencesWithChanges(nativeAiReport ? nativeAiReport.preferences : {}, changes);
  return {
    ...(nativeAiReport || {}),
    preferences: clonePreferencesWithoutKeys(written, keys),
  };
}

function listWritablePreferenceRows(preferences) {
  return Object.entries(WRITABLE_AI_PREFERENCES).map(([key, spec]) => {
    const value = getPreferenceValue(preferences, key);
    return {
      key,
      type: spec.type,
      label: spec.label,
      description: spec.description,
      value,
      displayValue: displayPreferenceValue(value),
      writable: true,
    };
  });
}

function buildAiPreferencesReport(nativeAiReport, options = {}) {
  const appInfo = nativeAiReport.appInfo || {};
  const preferences = nativeAiReport.preferences || {};
  const writableKeys = listWritablePreferenceRows(preferences);
  const domain = options.preferenceDomain || DEFAULT_PREFERENCE_DOMAIN;
  const warnings = [];

  if (!nativeAiReport.conclusions || !nativeAiReport.conclusions.nativeAiPresent) {
    warnings.push('native_ai_signals_missing');
  }

  return {
    ok: true,
    kind: 'ai_preferences',
    generatedAt: nativeAiReport.generatedAt,
    title: 'MarginNote Native AI Preferences',
    summary: `MarginNote native AI preferences expose ${writableKeys.length} writable keys through the defaults domain.`,
    warnings,
    app: {
      appPath: appInfo.appPath || options.appPath || null,
      exists: !!appInfo.exists,
      bundleId: appInfo.bundleId || null,
      version: appInfo.version || null,
      build: appInfo.build || null,
    },
    domain,
    writableKeyCount: writableKeys.length,
    writableKeys,
    currentValues: Object.fromEntries(writableKeys.map((item) => [item.key, item.value])),
    writeSurface: {
      available: true,
      domain,
      supportedKeys: writableKeys.length,
      dryRunSupported: true,
      recommendedCommands: AI_PREFERENCE_EXAMPLE_COMMANDS.slice(),
    },
    recommendedCommands: AI_PREFERENCE_EXAMPLE_COMMANDS.slice(),
    conclusions: nativeAiReport.conclusions || {},
  };
}

function buildAiPreferencesWriteReport({
  beforeNativeAiReport,
  afterNativeAiReport,
  changes,
  options = {},
}) {
  const domain = options.preferenceDomain || DEFAULT_PREFERENCE_DOMAIN;
  const dryRun = !!options.dryRun;
  const operation = options.operation || 'update';
  const beforePreferences = beforeNativeAiReport ? beforeNativeAiReport.preferences || {} : {};
  const afterPreferences = afterNativeAiReport ? afterNativeAiReport.preferences || {} : beforePreferences;
  const normalizedChanges = (Array.isArray(changes) ? changes : []).map((change) => {
    const before = getPreferenceValue(beforePreferences, change.key);
    const after = getPreferenceValue(afterPreferences, change.key);
    return {
      key: change.key,
      type: change.type || 'string',
      flag: change.flag || null,
      requestedValue: change.requestedValue,
      normalizedValue: change.normalizedValue,
      displayValue: change.displayValue,
      description: change.description || null,
      before,
      after,
      beforeDisplay: displayPreferenceValue(before),
      afterDisplay: displayPreferenceValue(after),
      changed: before !== after,
    };
  });
  const changedCount = normalizedChanges.filter((item) => item.changed).length;
  const warnings = Array.isArray(options.warnings) ? options.warnings.slice() : [];
  const errors = Array.isArray(options.errors) ? options.errors.slice() : [];
  const beforeReport = buildAiPreferencesReport(beforeNativeAiReport || { generatedAt: new Date().toISOString(), appInfo: {}, preferences: {}, conclusions: {} }, { preferenceDomain: domain, appPath: options.appPath });
  const afterReport = buildAiPreferencesReport(afterNativeAiReport || beforeNativeAiReport || { generatedAt: new Date().toISOString(), appInfo: {}, preferences: {}, conclusions: {} }, { preferenceDomain: domain, appPath: options.appPath });

  return {
    ok: errors.length === 0,
    kind: 'ai_preferences_write',
    generatedAt: afterNativeAiReport && afterNativeAiReport.generatedAt ? afterNativeAiReport.generatedAt : beforeNativeAiReport && beforeNativeAiReport.generatedAt ? beforeNativeAiReport.generatedAt : new Date().toISOString(),
    title: 'MarginNote Native AI Preference Write',
    summary: dryRun
      ? `Dry run: would ${operation === 'reset' ? 'reset' : 'update'} ${normalizedChanges.length} native AI preference key(s) in ${domain}.`
      : `${operation === 'reset' ? 'Reset' : 'Updated'} ${changedCount}/${normalizedChanges.length} native AI preference key(s) in ${domain}.`,
    warnings,
    errors,
    domain,
    dryRun,
    mode: dryRun ? 'dry_run' : 'apply',
    operation,
    changeCount: normalizedChanges.length,
    changedCount,
    changes: normalizedChanges,
    before: beforeReport,
    after: afterReport,
    writeSurface: {
      available: true,
      domain,
      dryRunSupported: true,
      supportedKeys: Object.keys(WRITABLE_AI_PREFERENCES).length,
    },
    recommendedCommands: AI_PREFERENCE_EXAMPLE_COMMANDS.slice(),
  };
}

function buildPreferencePatchPayload(writableKeys) {
  const patch = {};
  const missingKeys = [];
  for (const row of Array.isArray(writableKeys) ? writableKeys : []) {
    const value = row ? row.value : null;
    if (value === null || value === undefined || value === '') {
      missingKeys.push(row.key);
      continue;
    }
    patch[row.key] = value;
  }
  return {
    patch,
    missingKeys,
  };
}

function buildAiPreferencesExportReport(nativeAiReport, options = {}) {
  const baseReport = buildAiPreferencesReport(nativeAiReport, options);
  const payload = buildPreferencePatchPayload(baseReport.writableKeys);
  const outputPath = options.outputPath || '';
  const wroteFile = !!options.wroteFile;
  const patchKeys = Object.keys(payload.patch);
  const summaryTail = payload.missingKeys.length
    ? ` ${payload.missingKeys.length} unset key(s) were omitted so the JSON stays patch-compatible.`
    : '';

  return {
    ok: true,
    kind: 'ai_preferences_export',
    generatedAt: baseReport.generatedAt,
    title: 'MarginNote Native AI Preference Export',
    summary: wroteFile
      ? `Exported ${patchKeys.length} current native AI preference key(s) to ${outputPath}.${summaryTail}`
      : `Prepared ${patchKeys.length} current native AI preference key(s) as a patch-compatible JSON object.${summaryTail}`,
    warnings: Array.isArray(baseReport.warnings) ? baseReport.warnings.slice() : [],
    app: baseReport.app,
    domain: baseReport.domain,
    outputPath,
    wroteFile,
    fieldCount: patchKeys.length,
    totalSupportedKeys: baseReport.writableKeyCount || 0,
    missingKeys: payload.missingKeys,
    patch: payload.patch,
    recommendedCommands: [
      'marginnote-cli ai preferences export ./preferences.snapshot.json --snapshot',
      'marginnote-cli ai preferences restore ./preferences.snapshot.json --dry-run',
      'marginnote-cli ai preferences patch ./preferences.json --dry-run',
      'marginnote-cli ai preferences reset --all --dry-run',
    ],
  };
}

function renderAiPreferences(report) {
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Preferences',
    `App path: ${report.app && report.app.appPath ? report.app.appPath : '(unknown)'}`,
    `Exists: ${report.app && report.app.exists ? 'yes' : 'no'}`,
    `Domain: ${report.domain || DEFAULT_PREFERENCE_DOMAIN}`,
    `Writable keys: ${report.writableKeyCount || 0}`,
    `Write surface: ${report.writeSurface && report.writeSurface.available ? 'yes' : 'no'}`,
    '',
    'Current values:',
  ];

  for (const row of report.writableKeys || []) {
    lines.push(`- ${row.key}: ${row.displayValue} (${row.type})`);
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

function renderAiPreferencesWrite(report) {
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Preference Write',
    `Domain: ${report.domain || DEFAULT_PREFERENCE_DOMAIN}`,
    `Operation: ${report.operation || 'update'}`,
    `Mode: ${report.mode || (report.dryRun ? 'dry_run' : 'apply')}`,
    `Dry run: ${report.dryRun ? 'yes' : 'no'}`,
    `Requested changes: ${report.changeCount || 0}`,
    `Changed: ${report.changedCount || 0}`,
    `Write surface: ${report.writeSurface && report.writeSurface.available ? 'yes' : 'no'}`,
    `Summary: ${report.summary || '(none)'}`,
  ];

  if (report.restorePath) {
    lines.push(`Restore path: ${report.restorePath}`);
  }
  if (report.restoreFormat) {
    lines.push(`Restore format: ${report.restoreFormat}`);
  }

  if (Array.isArray(report.changes) && report.changes.length) {
    lines.push('', 'Changes:');
    for (const change of report.changes) {
      lines.push(
        `- ${change.key}: ${change.beforeDisplay || '(missing)'} -> ${change.afterDisplay || '(missing)'} (${change.type || 'string'})`
      );
    }
  }

  if (report.before && Array.isArray(report.before.writableKeys)) {
    lines.push('', 'Before values:');
    for (const row of report.before.writableKeys) {
      lines.push(`- ${row.key}: ${row.displayValue}`);
    }
  }

  if (report.after && Array.isArray(report.after.writableKeys)) {
    lines.push('', 'After values:');
    for (const row of report.after.writableKeys) {
      lines.push(`- ${row.key}: ${row.displayValue}`);
    }
  }

  if (Array.isArray(report.errors) && report.errors.length) {
    lines.push('', `Errors: ${report.errors.join(', ')}`);
  }

  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('', `Warnings: ${report.warnings.join(', ')}`);
  }

  return lines.join('\n');
}

function renderAiPreferencesExport(report) {
  const lines = [
    report.title || report.kind || 'MarginNote Native AI Preference Export',
    `Domain: ${report.domain || DEFAULT_PREFERENCE_DOMAIN}`,
    `Format: ${report.format || 'patch'}`,
    `Output path: ${report.outputPath || '(stdout)'}`,
    `Wrote file: ${report.wroteFile ? 'yes' : 'no'}`,
    `Exported keys: ${report.fieldCount || 0}/${report.totalSupportedKeys || 0}`,
    `Summary: ${report.summary || '(none)'}`,
  ];

  if (Array.isArray(report.missingKeys) && report.missingKeys.length) {
    lines.push('', `Omitted unset keys: ${report.missingKeys.join(', ')}`);
  }

  lines.push('', report.format === 'snapshot' ? 'Snapshot JSON:' : 'Patch JSON:', JSON.stringify(report.payload || report.patch || {}, null, 2));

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

module.exports = {
  DEFAULT_PREFERENCE_DOMAIN,
  AI_PREFERENCE_FIELDS,
  WRITABLE_AI_PREFERENCES,
  AI_PREFERENCE_EXAMPLE_COMMANDS,
  displayPreferenceValue,
  getPreferenceValue,
  listWritablePreferenceRows,
  normalizePreferenceWriteValue,
  normalizePreferenceResetKey,
  clonePreferencesWithoutKeys,
  clonePreferencesWithChanges,
  buildAiPreferencesAfterWriteReport,
  buildAiPreferencesAfterResetReport,
  buildAiPreferencesAfterRestoreReport,
  buildAiPreferencesReport,
  buildAiPreferencesExportReport,
  buildAiPreferencesWriteReport,
  renderAiPreferences,
  renderAiPreferencesExport,
  renderAiPreferencesWrite,
};
