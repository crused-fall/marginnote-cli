const assert = require('node:assert/strict');
const test = require('node:test');

const {
  buildAiPreferencesReport,
  buildAiPreferencesExportReport,
  buildAiPreferencesWriteReport,
  clonePreferencesWithChanges,
  clonePreferencesWithoutKeys,
  normalizePreferenceResetKey,
  normalizePreferenceWriteValue,
  renderAiPreferencesExport,
} = require('../src/native-ai-preferences');

function makeReport(preferences = {}, conclusions = { nativeAiPresent: true }) {
  return {
    generatedAt: '2026-05-12T00:00:00.000Z',
    appInfo: {
      appPath: '/Applications/MarginNote 4.app',
      exists: true,
      bundleId: 'com.qreader.marginnote4',
      version: '4.0',
      build: '123',
    },
    preferences,
    conclusions,
  };
}

test('normalize write and reset helpers preserve the supported bool surface', () => {
  const change = normalizePreferenceWriteValue('mindbooks_use_ai_ocr', 'true');
  assert.equal(change.ok, true);
  assert.equal(change.flag, '-bool');
  assert.equal(change.normalizedValue, true);
  assert.equal(change.displayValue, 'yes');

  const reset = normalizePreferenceResetKey('mindbooks_use_ai_ocr');
  assert.equal(reset.ok, true);
  assert.equal(reset.flag, '-delete');
  assert.equal(reset.displayValue, '(reset)');

  const unsupported = normalizePreferenceResetKey('does_not_exist');
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.error, 'unsupported_key');
});

test('preference cloning applies and removes raw domain fields', () => {
  const change = normalizePreferenceWriteValue('mindbooks_use_ai_ocr', 'true');
  const next = clonePreferencesWithChanges({}, [change]);
  assert.equal(next.useAiOcr, true);

  const stripped = clonePreferencesWithoutKeys(next, ['mindbooks_use_ai_ocr']);
  assert.deepEqual(stripped, {});
});

test('preference reports keep the export and write summaries aligned', () => {
  const base = buildAiPreferencesReport(makeReport({ useAiOcr: true }), {});
  assert.equal(base.kind, 'ai_preferences');
  assert.equal(base.writableKeyCount, 7);
  assert.equal(base.currentValues.mindbooks_use_ai_ocr, true);

  const exportReport = buildAiPreferencesExportReport(makeReport({ useAiOcr: true }), {
    outputPath: './preferences.snapshot.json',
    wroteFile: true,
  });
  assert.equal(exportReport.kind, 'ai_preferences_export');
  assert.equal(exportReport.fieldCount, 1);
  assert.deepEqual(exportReport.patch, { mindbooks_use_ai_ocr: true });
  assert.match(renderAiPreferencesExport(exportReport), /Patch JSON:/);

  const writeReport = buildAiPreferencesWriteReport({
    beforeNativeAiReport: makeReport({ useAiOcr: true }),
    afterNativeAiReport: makeReport({ useAiOcr: false }),
    changes: [normalizePreferenceWriteValue('mindbooks_use_ai_ocr', 'false')],
    options: { dryRun: true, operation: 'update' },
  });
  assert.equal(writeReport.kind, 'ai_preferences_write');
  assert.equal(writeReport.changedCount, 1);
  assert.equal(writeReport.before.currentValues.mindbooks_use_ai_ocr, true);
  assert.equal(writeReport.after.currentValues.mindbooks_use_ai_ocr, false);
});
