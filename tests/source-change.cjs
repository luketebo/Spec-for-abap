const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Module = require('node:module');

test('real Git scan creates snapshots, skips duplicates, then creates a linked incremental Change', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spec-source-test-'));
  let active;
  const messages = [], calls = [];
  const source = path.join(root, 'zreport.abap');
  const uri = { scheme: 'file', fsPath: source, toString: () => source };
  const vscode = { workspace: { getWorkspaceFolder: () => ({ uri: { fsPath: root } }), textDocuments: [] },
    window: { showInputBox: async ({ prompt }) => prompt === 'SAP Package' ? 'ZTEST' : 'Business change', showWarningMessage: m => messages.push(m), showInformationMessage: m => messages.push(m) },
    commands: { executeCommand: async (...args) => calls.push(args) } };
  const load = Module._load;
  Module._load = function(name, parent, ...args) {
    if (name === 'vscode') return vscode;
    if (name === './documentSpace' && parent.filename.endsWith('sourceChange.js')) return {
      getActiveChange: async () => active,
      setActiveChange: async (workspace, id, relativeDir) => {
        const changeDir = path.join(workspace, relativeDir);
        active = { changeDir, change: JSON.parse(await fs.readFile(path.join(changeDir, 'change.json'), 'utf8')) };
      },
    };
    return load.call(this, name, parent, ...args);
  };
  let scan;
  try { scan = require('../out/workflow/sourceChange.js').scanSourceChange; }
  finally { Module._load = load; }
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    git('init');
    await fs.writeFile(source, "REPORT zreport.\nWRITE 'before'.\n");
    git('add', '.');
    git('-c', 'user.name=Spec test', '-c', 'user.email=spec-test@example.invalid', 'commit', '-m', 'baseline');
    await scan(uri);
    assert.equal(active, undefined);
    await fs.writeFile(source, "REPORT zreport.\nWRITE 'after'.\n");
    await scan(uri);
    const first = active;
    assert.equal(first.change.status, 'needs-clarification');
    assert.equal(first.change.transportRequest, null);
    assert.match(await fs.readFile(path.join(first.changeDir, 'source.diff'), 'utf8'), /after/);
    assert.match(await fs.readFile(path.join(first.changeDir, 'source-before.abap'), 'utf8'), /before/);
    assert.deepEqual(calls.map(([command]) => command), [
      'specForAbap.openAbapWorkbench', 'specForAbap.refreshAbapWorkbench',
    ]);
    await scan(uri);
    assert.equal(active.change.changeId, first.change.changeId);
    assert.match(await fs.readFile(path.join(first.changeDir, 'activity.jsonl'), 'utf8'), /source-rescan-unchanged/);
    await fs.writeFile(source, "REPORT zreport.\nWRITE 'next'.\n");
    await scan(uri);
    assert.equal(active.change.basedOnChangeId, first.change.changeId);
    assert.match(await fs.readFile(path.join(active.changeDir, 'source-before.abap'), 'utf8'), /after/);
    assert.match(await fs.readFile(path.join(active.changeDir, 'source-after.abap'), 'utf8'), /next/);
    assert.equal(JSON.parse(await fs.readFile(path.join(active.changeDir, 'source-baseline.json'), 'utf8')).baselineKind, 'previous-scan');
    assert.equal(git('log', '--format=%s').toString().trim(), 'baseline');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
