const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('execution adapters return results to the same Core task contract', async () => {
  const task = { kind: 'fs-analysis', sourceText: 'FS' };
  const response = { rules: [] };
  const model = { name: 'Test', id: 'test', vendor: 'test', async sendRequest(messages) {
    assert.deepEqual(JSON.parse(messages[0]), task);
    return { text: (async function* () {
      yield '` ` `json\n'.replaceAll(' ', '');
      yield JSON.stringify(response);
      yield '\n```';
    })() };
  } };
  let choiceIndex = 0;
  let exported;
  const vscode = {
    Uri: { file: (value) => value },
    lm: { selectChatModels: async () => [model] },
    ProgressLocation: { Notification: 1 },
    LanguageModelChatMessage: { User: (value) => value },
    window: {
      showQuickPick: async (items) => items[choiceIndex],
      withProgress: async (_options, run) => run(undefined, { isCancellationRequested: false }),
      showSaveDialog: async () => 'task.json',
      showOpenDialog: async () => ['result.json'],
      showInformationMessage() {},
    },
    workspace: { fs: {
      writeFile: async (_file, bytes) => { exported = JSON.parse(bytes.toString()); },
      readFile: async () => Buffer.from(JSON.stringify(response)),
    } },
  };
  const original = Module._load;
  let adapters;
  try {
    Module._load = function (id, ...args) {
      return id === 'vscode' ? vscode : original.call(this, id, ...args);
    };
    adapters = require('../out/workflow/abapWorkbench/taskExecutors.js');
  } finally {
    Module._load = original;
  }
  assert.deepEqual(await adapters.vscodeModelExecutor(task), { status: 'completed', result: response });
  const file = adapters.fileExecutor('/change');
  assert.deepEqual(await file(task), { status: 'deferred' });
  assert.deepEqual(exported, task);
  choiceIndex = 1;
  assert.deepEqual(await file(task), { status: 'completed', result: response });
});
