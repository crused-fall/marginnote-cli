function buildCommandSurfaceDocs(commandName = 'marginnote-cli') {
  return {
    sections: [
      {
        label: 'Overview',
        prefix: commandName,
        commands: ['doctor', 'overview', 'capabilities'],
        summary: 'Top-level app, AI, and command-surface evidence views.',
      },
      {
        label: 'App',
        prefix: `${commandName} app`,
        commands: ['status', 'inspect', 'inventory'],
        summary: 'Inspect the installed MarginNote app bundle and runtime state.',
      },
      {
        label: 'AI',
        prefix: `${commandName} ai`,
        commands: [
          'status',
          'overview',
          'boundaries',
          'prompts',
          'study',
          'traces',
          'memory',
          'preferences',
          'preferences export',
          'preferences restore',
          'preferences set',
          'preferences patch',
          'preferences reset',
          'inspect',
          'matrix',
          'templates',
          'breakdown',
        ],
        summary: 'Inspect native AI evidence, supported preferences, and adjacent traces.',
      },
      {
        label: 'Raw access',
        prefix: `${commandName} read`,
        commands: ['<path>'],
        summary: 'Read a local file or directory as a raw evidence escape hatch.',
      },
    ],
    discovery: {
      label: 'Discovery',
      command: `${commandName} capabilities --json`,
      summary: 'Inspect the CLI command registry and capability groups.',
    },
    commonFlows: [
      `${commandName} doctor --json`,
      `${commandName} overview --json`,
      `${commandName} capabilities --json`,
      `${commandName} ai status --json`,
      `${commandName} ai overview --json`,
      `${commandName} ai preferences export ./preferences.snapshot.json --snapshot`,
      `${commandName} ai preferences restore ./preferences.snapshot.json --dry-run`,
      `${commandName} ai preferences set mindbooks_use_ai_ocr true`,
      `${commandName} ai preferences reset --all --dry-run`,
      `${commandName} app inventory`,
      `${commandName} read /Applications/MarginNote\\ 4.app/Contents/Info.plist`,
    ],
  };
}

function formatCommandSurfaceLine(label, body) {
  const spacing = Math.max(1, 13 - String(label || '').length);
  return `  ${label}:${' '.repeat(spacing)}${body}`;
}

function formatCommandSurfaceSection(section) {
  const commands = Array.isArray(section && section.commands) ? section.commands.join(' | ') : '';
  return formatCommandSurfaceLine(section.label, `${section.prefix} ${commands}`.trim());
}

function formatCommandSurfaceFooter(surfaceDocs = buildCommandSurfaceDocs()) {
  return [
    '',
    'Command groups:',
    ...surfaceDocs.sections.map(formatCommandSurfaceSection),
    formatCommandSurfaceLine(surfaceDocs.discovery.label, surfaceDocs.discovery.command),
    '',
    'Common flows:',
    ...surfaceDocs.commonFlows.map((flow) => `  ${flow}`),
  ].join('\n');
}

module.exports = {
  buildCommandSurfaceDocs,
  formatCommandSurfaceFooter,
  formatCommandSurfaceLine,
  formatCommandSurfaceSection,
};
