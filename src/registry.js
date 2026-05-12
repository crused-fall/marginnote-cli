const { buildCommandSurfaceDocs } = require('./surface-docs');

const capabilityRegistry = {
  meta: [
    {
      id: 'doctor',
      command: 'marginnote-cli doctor',
      summary: 'Check the installed app bundle, runtime state, and native AI evidence.',
    },
    {
      id: 'overview',
      command: 'marginnote-cli overview',
      summary: 'Render a top-level evidence map across app inspection, doctor, AI overview, and capabilities.',
    },
    {
      id: 'capabilities',
      command: 'marginnote-cli capabilities',
      summary: 'List the command registry and capability groups.',
    },
  ],
  app: [
    {
      id: 'app.status',
      command: 'marginnote-cli app status',
      summary: 'Inspect the installed MarginNote app bundle, runtime, and container evidence.',
    },
    {
      id: 'app.inspect',
      command: 'marginnote-cli app inspect',
      summary: 'Render a deeper application report with app-path and container inventory.',
    },
    {
      id: 'app.inventory',
      command: 'marginnote-cli app inventory',
      summary: 'Inspect the key bundle, resource, and container paths directly.',
    },
  ],
  ai: [
    {
      id: 'ai.status',
      command: 'marginnote-cli ai status',
      summary: 'Inspect native AI health signals, prompt-module counts, OCR templates, and container traces.',
    },
    {
      id: 'ai.overview',
      command: 'marginnote-cli ai overview',
      summary: 'Render a top-level native AI capability map across prompts, study, memory, traces, OCR, and Breakdown.',
    },
    {
      id: 'ai.boundaries',
      command: 'marginnote-cli ai boundaries',
      summary: 'Render a visible-vs-restricted boundary map for native AI capabilities with can / cannot evidence.',
    },
    {
      id: 'ai.prompts',
      command: 'marginnote-cli ai prompts',
      summary: 'Inspect native AI prompt-module packs, tool-contract signals, and category coverage.',
    },
    {
      id: 'ai.study',
      command: 'marginnote-cli ai study',
      summary: 'Inspect native AI study-mode signals and the adjacent prompt surface.',
    },
    {
      id: 'ai.traces',
      command: 'marginnote-cli ai traces',
      summary: 'Inspect native AI Breakdown and persistence traces with a diagnostic tree.',
    },
    {
      id: 'ai.memory',
      command: 'marginnote-cli ai memory',
      summary: 'Inspect native AI chat-memory surfaces and conversation-trace evidence.',
    },
    {
      id: 'ai.preferences',
      command: 'marginnote-cli ai preferences',
      summary: 'Inspect supported native AI preference keys, their current values, and the write surface.',
    },
    {
      id: 'ai.preferences.export',
      command: 'marginnote-cli ai preferences export [output-path]',
      summary: 'Export the current supported native AI preferences as a patch-compatible JSON object or restorable snapshot.',
    },
    {
      id: 'ai.preferences.restore',
      command: 'marginnote-cli ai preferences restore <restore-path>',
      summary: 'Restore supported native AI preferences from a snapshot or patch JSON file.',
    },
    {
      id: 'ai.preferences.set',
      command: 'marginnote-cli ai preferences set <key> <value>',
      summary: 'Write one supported native AI preference key through the defaults domain.',
    },
    {
      id: 'ai.preferences.patch',
      command: 'marginnote-cli ai preferences patch <patch-path>',
      summary: 'Apply a JSON patch to the supported native AI preference keys.',
    },
    {
      id: 'ai.preferences.reset',
      command: 'marginnote-cli ai preferences reset [keys...]',
      summary: 'Reset one or more supported native AI preference keys back to their defaults.',
    },
    {
      id: 'ai.inspect',
      command: 'marginnote-cli ai inspect',
      summary: 'Inspect native AI prompts, strings, preferences, and container traces.',
    },
    {
      id: 'ai.matrix',
      command: 'marginnote-cli ai matrix',
      summary: 'Render the supervision matrix derived from native AI evidence.',
    },
    {
      id: 'ai.templates',
      command: 'marginnote-cli ai templates',
      summary: 'Mirror AI OCR templates and run the governance lint pass.',
    },
    {
      id: 'ai.breakdown',
      command: 'marginnote-cli ai breakdown',
      summary: 'Summarize native AI Breakdown evidence and local traces.',
    },
  ],
  raw: [
    {
      id: 'read',
      command: 'marginnote-cli read <path>',
      summary: 'Read a local file or directory as a raw evidence escape hatch.',
    },
  ],
};

function flattenCapabilities() {
  return Object.entries(capabilityRegistry).flatMap(([group, items]) =>
    items.map((item) => ({
      group,
      ...item,
    }))
  );
}

module.exports = {
  capabilityRegistry,
  buildCommandSurfaceDocs,
  flattenCapabilities,
};
