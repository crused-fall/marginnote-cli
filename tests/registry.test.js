const assert = require('node:assert/strict');
const test = require('node:test');

const {
  capabilityRegistry,
  flattenCapabilities,
  buildCommandSurfaceDocs,
} = require('../src/registry');
const {
  formatCommandSurfaceFooter,
} = require('../src/surface-docs');

test('registry exposes the expected groups and command count', () => {
  assert.deepEqual(Object.keys(capabilityRegistry), ['meta', 'app', 'ai', 'raw']);

  const flattened = flattenCapabilities();
  assert.equal(flattened.length, 24);
  assert.equal(new Set(flattened.map((entry) => entry.group)).size, 4);
  assert.equal(flattened.filter((entry) => entry.group === 'ai').length, 17);
});

test('surface docs stay aligned with the registry footer', () => {
  const docs = buildCommandSurfaceDocs();
  assert.equal(docs.sections.length, 4);
  assert.ok(docs.commonFlows.includes('marginnote-cli ai preferences export ./preferences.snapshot.json --snapshot'));
  assert.ok(docs.commonFlows.includes('marginnote-cli ai preferences reset --all --dry-run'));

  const footer = formatCommandSurfaceFooter(docs);
  assert.match(footer, /marginnote-cli capabilities --json/);
  assert.match(footer, /marginnote-cli ai preferences export \.\/preferences\.snapshot\.json --snapshot/);
});
