const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const Module = require('node:module');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

test('ADT virtual workspaces import local FS files and retain a local Change directory', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spec-virtual-workspace-'));
  const virtualRoot = path.join(root, 'virtual-only');
  const localRoot = path.join(root, 'Local Change Project');
  const sourcePath = path.join(root, '需求 01.pdf');
  const source = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
  const file = fsPath => ({ scheme: 'file', fsPath });
  const virtual = { name: 'ADT', uri: { scheme: 'adt', fsPath: virtualRoot } };
  const workspaceFolders = [virtual];
  const dialogs = [];
  const stored = new Map();
  const warnings = [];
  const opened = [];
  const externallyOpened = [];
  let provider;
  let cancelFolder = true;
  const responses = ['FI', 'ZPAYMENT', 'REQ-01', 'Payment', 'CHG-01'];
  const vscode = {
    Uri: { file },
    Range: class {},
    languages: {},
    env: { openExternal: async (uri) => { externallyOpened.push(uri.fsPath); return true; } },
    commands: { registerCommand() {} },
    workspace: {
      workspaceFolders,
      onDidChangeWorkspaceFolders() {},
      openTextDocument: async filename => { opened.push(filename); return filename; },
    },
    window: {
      registerWebviewViewProvider: (_id, viewProvider) => { provider = viewProvider; },
      showOpenDialog: async options => {
        dialogs.push(options);
        if (options.canSelectFolders) return cancelFolder ? undefined : [file(localRoot)];
        return [file(sourcePath)];
      },
      showInputBox: async () => responses.shift(),
      createOutputChannel: () => ({ info() {} }),
      showTextDocument() {},
      showWarningMessage: message => warnings.push(message),
      showInformationMessage() {},
    },
  };
  const original = Module._load;
  Module._load = function (name, ...args) {
    return name === 'vscode' ? vscode : original.call(this, name, ...args);
  };
  let workspace, documents, state, workbench, adt;
  try {
    workspace = require('../out/workflow/workspace.js');
    documents = require('../out/workflow/documentSpace.js');
    state = require('../out/workflow/abapWorkbench/state.js');
    workbench = require('../out/workflow/abapWorkbench/index.js');
    adt = require('../out/workflow/abapWorkbench/adtImplementation.js');
  } finally {
    Module._load = original;
  }
  try {
    await fs.mkdir(localRoot);
    await fs.writeFile(sourcePath, source);
    workspace.initializeChangeWorkspace({ get: key => stored.get(key), update: async (key, value) => stored.set(key, value) });
    assert.equal((await state.buildWorkbenchState()).primary.id, 'selectLocalRoot');
    await documents.importAbapFs();
    assert.equal(stored.size, 0);
    assert.equal(dialogs.length, 1);
    cancelFolder = false;
    await documents.importAbapFs();

    assert.ok(dialogs.every(options => options.defaultUri.scheme === 'file'));
    assert.equal(dialogs[2].defaultUri.fsPath, localRoot);
    assert.equal(workspace.workspaceRoot(), localRoot);
    assert.deepEqual(workspaceFolders, [virtual]);
    await assert.rejects(fs.stat(virtualRoot), { code: 'ENOENT' });
    const active = await documents.getActiveChange(localRoot);
    assert.equal(active.change.changeId, 'CHG-01');
    assert.deepEqual(await fs.readFile(path.join(active.changeDir, active.change.fsFile)), source);
    assert.equal(opened[0], path.join(active.changeDir, 'fs-analysis.md'));
    workbench.registerAbapWorkbench({ subscriptions: [] });
    const sourceRelative = path.relative(localRoot, path.join(active.changeDir, active.change.fsFile));
    await provider.openDocument(sourceRelative);
    assert.deepEqual(externallyOpened, [path.join(active.changeDir, active.change.fsFile)]);
    assert.equal(opened.length, 1);
    await provider.openDocument(path.relative(localRoot, path.join(active.changeDir, 'fs-analysis.md')));
    assert.equal(opened.length, 2);
    assert.equal((await state.buildWorkbenchState()).active.changeId, 'CHG-01');
    assert.deepEqual(warnings, []);
    const { exportSpecTask, importSpecDraft, approveSpec, readSpecDraft } = require('../out/core/spec.js');
    const transcription = '付款金额小于零时，系统阻止入账。';
    await assert.rejects(exportSpecTask(active.changeDir), /extracted UTF-8 text/);
    const confirmedAnswer = '业务顾问已确认：仅公司代码 1000 执行校验。';
    const confirmedReason = '业务理由：防止金额 < 0 的付款误入账 & 财务对账差异。';
    await fs.appendFile(path.join(active.changeDir, 'clarification.md'), '\n- ' + confirmedAnswer + '\n- ' + confirmedReason + '\n');
    const task = await exportSpecTask(active.changeDir, transcription);
    const result = {
      ...task.resultTemplate,
      rules: [{ id: 'R-001', sourceQuote: transcription, rationaleQuote: confirmedReason, condition: '金额小于零', expected: '阻止入账', acceptance: '负数付款无法入账' }],
    };
    await assert.rejects(importSpecDraft(active.changeDir, result, '其他文本'), /FS text or confirmed answers/);
    const { version, file: draftFile } = await importSpecDraft(active.changeDir, result, transcription);
    const { renderSpecPreview } = require('../out/workflow/abapWorkbench/specPreview.js');
    const preview = renderSpecPreview(await readSpecDraft(draftFile), 'test-nonce');
    assert.match(preview, /业务理由原文/);
    assert.ok(preview.includes('防止金额 &lt; 0 的付款误入账 &amp; 财务对账差异。'));
    const pending = await state.buildWorkbenchState();
    assert.equal(pending.documents.find(document => document.key === version).badge, '草稿');
    assert.ok(pending.aiActions.some(action => action.id === 'approveSpec'));
    await approveSpec(active.changeDir, version, 'Reviewer');
    const approved = await state.buildWorkbenchState();
    assert.equal(approved.documents.find(document => document.key === version).badge, '已批准');
    assert.ok(approved.documents.some(document => document.key === version + '-approval'));
    assert.equal(approved.approvedSpecVersion, version);
    assert.equal(approved.primary.label, '确认 FS，进入技术设计');
    assert.equal(approved.primary.enabled, true);
    const clarification = path.join(active.changeDir, 'clarification.md');
    const template = await fs.readFile(clarification, 'utf8');
    await fs.writeFile(clarification, template.replace('- [ ] ', '- [ ] 哪些公司代码需要执行校验？'));
    assert.equal((await state.buildWorkbenchState()).primary.enabled, false);
    await fs.writeFile(clarification, template);
    await documents.approveAbapFs();
    assert.equal((await state.buildWorkbenchState()).primary.id, 'generateTs');
    await documents.generateAbapTs();
    assert.equal((await state.buildWorkbenchState()).primary.id, 'approveTs');
    const updatedAnswer = '新版确认：仅公司代码 2000 执行校验。';
    await fs.appendFile(clarification, '\n- ' + updatedAnswer + '\n');
    const newTask = await exportSpecTask(active.changeDir, transcription);
    const revised = await importSpecDraft(active.changeDir, {
      ...newTask.resultTemplate,
      rules: [{ ...result.rules[0], expected: '仅公司代码 2000 执行校验' }],
    }, transcription);
    await approveSpec(active.changeDir, revised.version, 'Reviewer');
    const validation = path.join(active.changeDir, 'validation.md');
    await fs.appendFile(validation, '\n- Evidence reference: runs/ATC-001\n');
    const technical = await state.buildWorkbenchState();
    const cli = (...args) => JSON.parse(execFileSync(process.execPath, [
      path.resolve(__dirname, '../out/cli.js'), 'workspace', localRoot, ...args,
    ], { encoding: 'utf8' }));
    const [cliChange] = cli(active.change.changeId).changes;
    assert.deepEqual(cliChange.technicalBasis, { kind: 'approved-spec', version });
    assert.deepEqual(cliChange.technicalBasis, technical.active.technicalBasis);
    assert.equal(cliChange.status, technical.active.status);
    assert.deepEqual(cliChange.evidenceReferences, ['runs/ATC-001']);
    assert.deepEqual(cliChange.evidenceReferences, technical.active.evidenceReferences);
    assert.equal(cli().changes.length, 1);
    assert.equal(technical.aiStage, 'TS');
    assert.deepEqual(technical.aiActions.map(action => action.id), ['runTsAnalysis']);
    const { runTsAnalysis } = require('../out/core/tsAnalysis.js');
    const tsFile = path.join(active.changeDir, active.change.tsFile);
    const originalTs = await fs.readFile(tsFile, 'utf8');
    await assert.rejects(runTsAnalysis(active.changeDir, async (task) => ({
      status: 'completed', result: { ...task.resultTemplate, contextSha256: 'stale', markdown: '设计' },
    })), /任务版本不匹配/);
    const tsDraft = await runTsAnalysis(active.changeDir, async (task) => {
      assert.equal(task.kind, 'ts-analysis');
      assert.equal(task.input.specVersion, version);
      assert.equal(task.input.rules[0].id, 'R-001');
      assert.equal(task.input.rules[0].rationaleQuote, confirmedReason);
      assert.ok(task.input.confirmedAnswers.includes(confirmedAnswer));
      assert.ok(!task.input.confirmedAnswers.includes(updatedAnswer));
      assert.ok(task.instructions.some(line => line.includes('Do not repeat resolved FS questions')));
      return { status: 'completed', result: { ...task.resultTemplate, markdown: 'R-001 的技术设计' } };
    });
    assert.match(await fs.readFile(tsDraft.file, 'utf8'), /R-001 的技术设计/);
    assert.equal(await fs.readFile(tsFile, 'utf8'), originalTs);
    assert.ok((await state.buildWorkbenchState()).documents.some(document => document.key === 'tsAiDraft'));


    const { createFsChange } = require('../out/core/change.js');
    const manual = await createFsChange(localRoot, {
      module: 'FI', packageName: 'ZPAYMENT', workItemId: 'MANUAL', changeId: 'MANUAL-01',
      sourcePath: 'fs.md', sourceContent: Buffer.from(transcription),
    });
    await documents.setActiveChange(localRoot, manual.change.changeId, manual.changeDir);
    await fs.appendFile(path.join(manual.changeDir, 'clarification.md'), '\n- 已人工确认。\n');
    await documents.approveAbapFs();
    await documents.generateAbapTs();
    assert.deepEqual(cli('MANUAL-01').changes[0].technicalBasis, { kind: 'manual-fs' });
    await assert.rejects(runTsAnalysis(manual.changeDir, async () => {
      assert.fail('No AI call without approved Spec');
    }), /请先批准/);
    const metadataFile = path.join(manual.changeDir, 'change.json');
    const legacy = JSON.parse(await fs.readFile(metadataFile, 'utf8'));
    delete legacy.technicalBasis;
    await fs.writeFile(metadataFile, JSON.stringify(legacy));
    assert.equal(cli('MANUAL-01').changes[0].technicalBasis, null);
    await documents.setActiveChange(localRoot, active.change.changeId, active.changeDir);
    const activeMetadata = path.join(active.changeDir, 'change.json');
    const writeStatus = async (status) => {
      const data = JSON.parse(await fs.readFile(activeMetadata, 'utf8'));
      await fs.writeFile(activeMetadata, JSON.stringify({ ...data, status }));
    };
    await writeStatus('implementation-approved');
    vscode.workspace.textDocuments = [];
    await documents.approveAbapTs();
    responses.push('DEV');
    await documents.setAbapChangeSystem();
    responses.push('E19K905635');
    await documents.setAbapTransportRequest();
    const waiting = await state.buildWorkbenchState();
    assert.equal(waiting.active.status, 'implementation-approved');
    assert.equal(waiting.active.transportRequest, 'E19K905635');
    assert.equal(waiting.primary.id, 'implementAdt');
    assert.equal(waiting.primary.enabled, true);
    assert.deepEqual(waiting.active.technicalBasis, { kind: 'approved-spec', version });

    // The dialog can be open while another entry point updates the same Change.
    vscode.window.showInputBox = async () => {
      await writeStatus('implementing');
      return 'E19K905636';
    };
    await documents.setAbapTransportRequest();
    const progressed = await documents.getActiveChange(localRoot);
    assert.equal(progressed.change.status, 'implementing');
    assert.equal(progressed.change.transportRequest, 'E19K905636');

    let abapSource = 'REPORT zspec.';
    const objectUri = { scheme: 'abap', toString: () => 'abap://DEV/zspec' };
    const adtDocument = {
      uri: objectUri, version: 1, getText: () => abapSource, positionAt: (offset) => offset,
      save: async () => true,
    };
    vscode.window.activeTextEditor = { document: adtDocument };
    vscode.window.showTextDocument = async (target) => target === adtDocument ? {
      edit: async (operation) => { operation({ replace: (_range, value) => { abapSource = value; } }); return true; },
    } : undefined;
    let diagnosticsListener;
    Object.assign(vscode.languages, {
      onDidChangeDiagnostics: (callback) => { diagnosticsListener = callback; return { dispose() {} }; },
      getDiagnostics: () => [{ message: 'Example diagnostic', severity: 1, range: { start: { line: 1 } } }],
    });
    const calls = [];
    vscode.commands.getCommands = async () => ['adt-vscode.checkObject'];
    vscode.commands.executeCommand = async (command) => {
      calls.push(command);
      if (command === 'adt-vscode.checkObject') diagnosticsListener({ uris: [objectUri] });
    };
    const execute = async (task) => {
      assert.equal(task.input.specVersion, version);
      assert.equal(task.input.source, 'REPORT zspec.');
      return { status: 'completed', result: {
        ...task.resultTemplate,
        source: "REPORT zspec.\nWRITE 'OK'.", ruleIds: ['R-001'], summary: 'Rule R-001',
      } };
    };
    vscode.window.showInformationMessage = async () => undefined;
    await adt.implementAdtObject(localRoot, execute);
    assert.equal(abapSource, 'REPORT zspec.');
    assert.deepEqual(calls, ['vscode.diff']);
    vscode.window.showInformationMessage = async (_message, action) => action;
    await adt.implementAdtObject(localRoot, execute);
    assert.match(abapSource, /WRITE/);
    assert.deepEqual(calls, ['vscode.diff', 'vscode.diff', 'adt-vscode.checkObject']);
    const activity = await fs.readFile(path.join(active.changeDir, 'activity.jsonl'), 'utf8');
    const event = activity.trim().split('\n').map(JSON.parse).findLast((entry) => entry.event === 'adt-object-implementation');
    const check = JSON.parse(await fs.readFile(path.join(active.changeDir, event.evidence), 'utf8'));
    assert.equal(check.status, 'diagnostics-received');
    assert.equal(check.diagnostics[0].message, 'Example diagnostic');
    assert.deepEqual(check.ruleIds, ['R-001']);
    const evidenceFolder = path.dirname(path.join(active.changeDir, event.evidence));
    assert.equal(await fs.readFile(path.join(evidenceFolder, 'saved.abap'), 'utf8'), abapSource);
    assert.ok((await state.buildWorkbenchState()).documents.some(document => document.label === 'ADT 实际保存差异'));
    await documents.verifyAbapChange();
    const checklist = await fs.readFile(validation, 'utf8');
    assert.match(checklist, /### Rule "R-001"/);
    assert.match(checklist, /Expected: 负数付款无法入账/);
    assert.match(checklist, /Result: pending/);
    await documents.markAbapChangeVerified();
    assert.equal((await documents.getActiveChange(localRoot)).change.status, 'verifying');
    const passedChecklist = checklist
      .replace('- Actual: ', '- Actual: 负数付款被拒绝')
      .replace('- Result: pending', '- Result: passed')
      .replace(/^- Evidence reference: $/m, '- Evidence reference: tests/payment-negative');
    vscode.window.showQuickPick = async (choices) => choices[0];
    // A reviewer cannot silently change or remove the approved acceptance baseline.
    for (const changedChecklist of [
      passedChecklist.replace('- Expected: 负数付款无法入账', '- Expected: 负数付款可以入账'),
      passedChecklist.replace('- Expected: 负数付款无法入账', ''),
      passedChecklist.replace('- Expected: 负数付款无法入账', '- Expected: 负数付款无法入账\n- Expected: 负数付款可以入账'),
    ]) {
      await fs.writeFile(validation, changedChecklist);
      const blocked = await state.buildWorkbenchState();
      assert.ok(blocked.blockers.some(blocker => blocker.includes('R-001')));
      await documents.markAbapChangeVerified();
      assert.equal((await documents.getActiveChange(localRoot)).change.status, 'verifying');
    }
    await fs.writeFile(validation, passedChecklist.replace(/\r?\n/g, '\r\n'));
    // The acceptance dialog must confirm the same evidence and Change that it originally reviewed.
    const reviewedEvidence = await fs.readFile(validation, 'utf8');
    vscode.window.showQuickPick = async (choices) => {
      await fs.writeFile(validation, reviewedEvidence.replace('- Result: passed', '- Result: pending'));
      return choices[0];
    };
    await documents.markAbapChangeVerified();
    assert.equal((await documents.getActiveChange(localRoot)).change.status, 'verifying');
    assert.match(warnings.at(-1), /验收.*变化/);
    await fs.writeFile(validation, reviewedEvidence);
    const reviewedMetadata = JSON.parse(await fs.readFile(activeMetadata, 'utf8'));
    vscode.window.showQuickPick = async (choices) => {
      await fs.writeFile(activeMetadata, JSON.stringify({ ...reviewedMetadata, status: 'implementing' }));
      return choices[0];
    };
    await documents.markAbapChangeVerified();
    assert.equal((await documents.getActiveChange(localRoot)).change.status, 'implementing');
    await fs.writeFile(activeMetadata, JSON.stringify(reviewedMetadata));
    vscode.window.showQuickPick = async (choices) => {
      await documents.setActiveChange(localRoot, manual.change.changeId, manual.changeDir);
      return choices[0];
    };
    await documents.markAbapChangeVerified();
    assert.equal((await documents.getActiveChange(localRoot)).change.changeId, manual.change.changeId);
    assert.equal(JSON.parse(await fs.readFile(activeMetadata, 'utf8')).status, 'verifying');
    await documents.setActiveChange(localRoot, active.change.changeId, active.changeDir);
    vscode.window.showQuickPick = async (choices) => {
      vscode.workspace.textDocuments = [{ isDirty: true, uri: file(validation) }];
      return choices[0];
    };
    await documents.markAbapChangeVerified();
    assert.equal((await documents.getActiveChange(localRoot)).change.status, 'verifying');
    vscode.window.showQuickPick = async () => assert.fail('Unsaved evidence must not open the confirmation');
    await documents.markAbapChangeVerified();
    assert.equal((await documents.getActiveChange(localRoot)).change.status, 'verifying');
    vscode.workspace.textDocuments = [];
    vscode.window.showQuickPick = async (choices) => choices[0];
    await documents.markAbapChangeVerified();
    assert.equal((await documents.getActiveChange(localRoot)).change.status, 'verified');

    workspaceFolders.push({ name: 'Local project', uri: file(root) });
    assert.equal(workspace.workspaceRoot(), root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
