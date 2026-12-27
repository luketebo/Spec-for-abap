const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function load(file, intercept) {
  const original = Module._load;
  Module._load = function(name, parent, ...args) { const mock = intercept(name, parent); return mock === undefined ? original.call(this, name, parent, ...args) : mock; };
  try { const full = require.resolve(file); delete require.cache[full]; return require(full); }
  finally { Module._load = original; }
}

test('Change runtime registers only product command IDs', () => {
  const handlers = new Set();
  const vscode = { commands: { registerCommand(id) {
    assert.ok(!handlers.has(id));
    handlers.add(id);
    return { dispose() {} };
  } } };
  const runtime = load('../out/runtime/commands.js', (name, parent) => {
    if (name === 'vscode') return vscode;
    if (parent.filename.endsWith('/runtime/commands.js') && name.startsWith('../')) {
      return new Proxy({}, { get: () => async () => {} });
    }
  });
  runtime.registerCommands({ subscriptions: [] });
  assert.ok(handlers.has('specForAbap.scanSourceChange'));
  assert.ok(handlers.has('specForAbap.setChangeSystem'));
  assert.ok([...handlers].every(id => id.startsWith('specForAbap.')));
});

test('activation registers only the Change workflow', () => {
  const events = [];
  const lifecycle = load('../out/runtime/lifecycle.js', (name, parent) => {
    if (!parent.filename.endsWith('/runtime/lifecycle.js')) return undefined;
    if (name.endsWith('/logger')) return { logger: { dispose: () => events.push('disposed') } };
    if (name.endsWith('/workspace')) return { initializeChangeWorkspace: () => events.push('workspace') };
    if (name.endsWith('/commands')) return { registerCommands: () => events.push('commands') };
    if (name.endsWith('/abapWorkbench')) return { registerAbapWorkbench: () => events.push('workbench') };
    assert.fail(`Unexpected activation dependency: ${name}`);
  });
  lifecycle.activate({ subscriptions: [] });
  assert.deepEqual(events, ['workspace', 'commands', 'workbench']);
  lifecycle.deactivate();
  assert.equal(events.at(-1), 'disposed');
});
