const assert = require('node:assert/strict');
const test = require('node:test');

const { renderText } = require('../src/native-ai');
const { buildSupervisionMatrix, renderSupervisionMatrixText } = require('../src/native-ai-supervision');
const { analyzeTemplates, normalizePrompt } = require('../src/native-ai-template-governance');

function makeNativeAiReport() {
  return {
    generatedAt: '2026-05-12T00:00:00.000Z',
    appInfo: {
      appPath: '/Applications/MarginNote 4.app',
      exists: true,
      bundleId: 'com.qreader.marginnote4',
      version: '4.0',
      build: '123',
    },
    promptModules: {
      en: {
        moduleCount: 2,
        toolConfirmationRequired: true,
        documentQa: true,
        mindMapQa: true,
        databaseQa: false,
        cardCreation: false,
        hierarchyMutation: false,
      },
      zhHans: {
        moduleCount: 1,
        toolConfirmationRequired: false,
        documentQa: false,
        mindMapQa: false,
        databaseQa: false,
        cardCreation: false,
        hierarchyMutation: false,
      },
      toolNames: ['move_cards_in_hierarchy', 'duplicate_or_link_card'],
    },
    stringSignals: {
      chat: ['Chat with AI'],
      studyModes: ['Guide Mode'],
      toolConfirmation: ['AI Function Call'],
      ocr: ['AI OCR Prompt'],
      breakdown: ['AI Breakdown'],
      styleLearning: ['AI learns your mind map style'],
      credits: ['AI Credits'],
    },
    binarySignals: {
      matched: ['Inline Chat'],
    },
    preferences: {
      mindbooksToolName: 'MindBooks',
      useAiOcr: true,
      aiServiceRegion: 'us',
      aiServiceType1: 'openai',
      aiocrTemplates: {
        configCount: 1,
        promptSamples: ['sample prompt'],
      },
      aiBreakdownWorkflowType: 'workflow',
      aiBreakdownMode: 'mode',
      aiBreakdownCustomInstructions: 'custom instructions',
    },
    containerState: {
      chatMemories: { exists: true, entryCount: 2 },
      aiBreakdownProgress: { exists: true, entryCount: 1 },
      sqlite: { exists: true, sizeBytes: 123 },
    },
    conclusions: {
      nativeAiPresent: true,
      toolCallContractPresent: true,
      studyModesPresent: true,
      aiOcrPresent: true,
      aiBreakdownPresent: true,
      internalStatePersists: true,
      publicPluginAccessVerified: true,
      emptySqlitePlaceholder: false,
    },
  };
}

test('native-ai text rendering surfaces the stable evidence summary', () => {
  const report = makeNativeAiReport();
  const text = renderText(report);
  assert.match(text, /Native AI present on this machine: yes/);
  assert.match(text, /Tool-call contract present: yes/);
  assert.match(text, /Internal state traces exist: yes/);
  assert.match(text, /Stable public plugin access to the internal tool engine is proven: yes/);
});

test('supervision matrix and template governance remain deterministic', () => {
  const report = makeNativeAiReport();
  const matrix = buildSupervisionMatrix(report);
  assert.ok(matrix.summary.total >= 5);
  assert.ok(matrix.summary.nativeAvailable >= 1);
  assert.match(renderSupervisionMatrixText(matrix), /Recommendation:/);

  const templates = [
    {
      index: 1,
      kind: 'content',
      deepMode: false,
      fields: [
        {
          type: 'content',
          enabled: true,
          prompt: '  process and organize the content clearly  ',
          cloze: false,
        },
      ],
      enabledFieldCount: 1,
      enabledContentFieldCount: 1,
    },
    {
      index: 2,
      kind: 'content',
      deepMode: false,
      fields: [
        {
          type: 'content',
          enabled: true,
          prompt: 'process and organize the content clearly',
          cloze: false,
        },
      ],
      enabledFieldCount: 1,
      enabledContentFieldCount: 1,
    },
  ];
  const analysis = analyzeTemplates(templates);
  assert.equal(normalizePrompt('  hello   world  '), 'hello world');
  assert.equal(analysis.normalizationSuggestions.length, 1);
  assert.ok(analysis.qualityFindings.some((finding) => finding.code === 'duplicate_template_fingerprint'));
  assert.ok(analysis.recommendations.length >= 1);
});
