const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { getAbapWorkbenchScript } = require('../out/workflow/abapWorkbench/script.js');

test('workbench renders target system and evidence and serializes actions until completion', () => {
  const attributes = new Map();
  const root = {
    innerHTML: '',
    querySelector: () => null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
  };
  const elements = { root, status: {} };
  const listeners = {};
  const posts = [];
  const active = {
    changeId: 'CHG-1', module: 'FI', workItemId: 'ZREPORT', workItemTitle: '<unsafe>',
    statusLabel: '待澄清', systemId: 'dev', packageName: 'ZTEST', transportRequest: null,
    validationLabel: '未开始', changeType: 'enhancement',
  };
  const state = {
    hasWorkspace: true, active, steps: [{ state: 'current', label: '定义' }],
    blockers: ['确认验收条件'],
    secondary: [
      { id: 'setSystem', label: '设置目标系统', enabled: true },
      { id: 'scanSource', label: '扫描源码差异', enabled: true },
    ],
    aiActions: [
      { id: 'runFsAnalysis', label: '解析 FS', enabled: true },
    ],
    documents: [{ key: 'sourceDiff', label: '源码差异', relativePath: 'change/source.diff', exists: true }],
    changes: [],
  };
  class Element {
    constructor(dataset, disabled = false) { this.dataset = dataset; this.disabled = disabled; }
    closest() { return this; }
  }
  vm.runInNewContext(getAbapWorkbenchScript(JSON.stringify(state)), {
    acquireVsCodeApi: () => ({ postMessage: message => posts.push(message) }),
    document: {
      getElementById: key => elements[key],
      addEventListener: (name, handler) => { listeners[name] = handler; },
    },
    window: { addEventListener: (name, handler) => { listeners[name] = handler; } },
    Element,
    HTMLButtonElement: Element,
  });

  assert.match(root.innerHTML, /SAP 系统/);
  assert.match(root.innerHTML, /dev/);
  assert.match(root.innerHTML, /源码差异/);
  assert.match(root.innerHTML, /AI 交接 · FS 解析/);
  assert.match(root.innerHTML, /data-action="runFsAnalysis"/);
  assert.doesNotMatch(root.innerHTML, /data-action="(?:exportFsTask|importFsDraft)"/);
  assert.match(root.innerHTML, /&lt;unsafe&gt;/);
  assert.doesNotMatch(root.innerHTML, /<unsafe>/);
  assert.match(root.innerHTML, /aria-current="step"/);

  listeners.click({ target: new Element({ action: 'setSystem' }) });
  listeners.click({ target: new Element({ action: 'scanSource' }) });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].id, 'setSystem');
  assert.equal(attributes.get('aria-busy'), 'true');

  listeners.message({ data: { type: 'status', text: '操作失败', isError: true } });
  assert.equal(elements.status.textContent, '操作失败');
  assert.equal(attributes.has('aria-busy'), false);
  listeners.click({ target: new Element({ action: 'scanSource' }) });
  assert.equal(posts.at(-1).id, 'scanSource');
});
