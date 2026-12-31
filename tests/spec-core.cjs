const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  approveSpec, exportSpecTask, importSpecDraft, listSpecDocuments, runFsAnalysis, currentSpecApproval, readSpecDraft, recordSpecClarification, backfillFsAnalysis,
} = require('../out/core/spec.js');

test('CLI creates a compatible Change and core tracks FS, draft and approval versions', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spec-core-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sourceFile = path.join(root, 'fs.md');
  const quote = '超额时禁止保存。';
  await fs.writeFile(sourceFile, quote);
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [
    path.resolve(__dirname, '../out/cli.js'), ...args,
  ], { encoding: 'utf8' }));
  const { change, changeDir } = cli('init', root, sourceFile, 'SD', 'ZSD', 'REQ-1', 'CHG-1');
  assert.equal(change.fsFile, 'fs-source.md');
  const task = cli('export', changeDir);
  assert.equal(task.kind, 'fs-analysis');
  assert.equal(task.output, 'spec-draft');
  assert.equal(task.instructionVersion, 4);
  const result = {
    ...task.resultTemplate,
    rules: [{ id: 'R-001', sourceQuote: quote, condition: '超额', expected: '禁止保存', acceptance: '订单未保存' }],
    openQuestions: ['等于额度时是否允许保存？'],
  };
  await assert.rejects(importSpecDraft(changeDir, {
    ...result, rules: [{ ...result.rules[0], sourceQuote: '虚构引用' }],
  }), /Source quote/);
  assert.deepEqual(await runFsAnalysis(changeDir, async (task) => {
    assert.equal(task.kind, 'fs-analysis');
    assert.equal(task.sourceText, quote);
    return { status: 'deferred' };
  }), { status: 'deferred' });
  assert.deepEqual(await listSpecDocuments(changeDir), []);
  const { status, draft } = await runFsAnalysis(changeDir, async () => ({ status: 'completed', result }));
  assert.equal(status, 'completed');
  assert.deepEqual((await readSpecDraft(draft.file)).draft.rules, result.rules);
  const analysisFile = path.join(changeDir, 'fs-analysis.md');
  const analysis = await fs.readFile(analysisFile, 'utf8');
  assert.match(analysis, /## 最新 AI 分析/);
  assert.match(analysis, /原文引用：超额时禁止保存。/);
  assert.match(analysis, /等于额度时是否允许保存？/);
  await fs.writeFile(analysisFile, '# Analysis\n\n手写评审备注\n');
  await backfillFsAnalysis(changeDir);
  assert.match(await fs.readFile(analysisFile, 'utf8'), /手写评审备注/);
  assert.deepEqual(await importSpecDraft(changeDir, result), draft);
  await assert.rejects(approveSpec(changeDir, draft.version, '开发顾问'), /questions resolved/);
  await recordSpecClarification(draft.file, 0, '等于额度时允许保存。');
  await assert.rejects(importSpecDraft(changeDir, result), /confirmed answers have changed/);
  const revised = await exportSpecTask(changeDir);
  assert.match(revised.confirmedAnswers, /等于额度时允许保存/);
  const resultFile = path.join(root, 'result.json');
  await fs.writeFile(resultFile, JSON.stringify({
    ...result,
    contextSha256: revised.resultTemplate.contextSha256,
    openQuestions: [],
  }));
  const approved = cli('import', changeDir, resultFile);
  const previous = await readSpecDraft(draft.file);
  const revision = await runFsAnalysis(changeDir, async (task) => {
    assert.equal(task.previousDraft.version, draft.version);
    return { status: 'completed', result: JSON.parse(await fs.readFile(resultFile, 'utf8')) };
  }, undefined, previous);
  assert.equal((await readSpecDraft(revision.draft.file)).snapshot.previousVersion, draft.version);
  const revisedAnalysis = await fs.readFile(analysisFile, 'utf8');
  assert.match(revisedAnalysis, /手写评审备注/);
  assert.ok(revisedAnalysis.includes(revision.draft.version));
  assert.equal(revisedAnalysis.match(/spec-for-abap:analysis:start/g).length, 1);
  assert.doesNotMatch(revisedAnalysis, /等于额度时是否允许保存？/);
  assert.equal(cli('approve', changeDir, approved.version, '开发顾问').source.sha256, task.source.sha256);
  assert.deepEqual(cli('list', changeDir), JSON.parse(JSON.stringify(await listSpecDocuments(changeDir))));
  await assert.rejects(approveSpec(changeDir, approved.version, '另一顾问'), /already approved/);
  assert.equal(await currentSpecApproval(changeDir), approved.version);
  await fs.appendFile(path.join(changeDir, change.fsFile), '\n新规则');
  assert.equal(await currentSpecApproval(changeDir), undefined);
  await assert.rejects(approveSpec(changeDir, draft.version, '开发顾问'), /FS has changed/);
  assert.ok((await listSpecDocuments(changeDir)).find(({ version }) => version === approved.version).approval);
});

test('macOS automatically extracts text from a Word FS', { skip: process.platform !== 'darwin' }, async (t) => {
  const { createFsChange } = require('../out/core/change.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spec-docx-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const quote = '信用额度不足时阻止保存。';
  const sourceContent = execFileSync('/usr/bin/textutil', [
    '-convert', 'docx', '-format', 'txt', '-stdin', '-stdout',
  ], { input: quote });
  const { changeDir } = await createFsChange(root, {
    module: 'SD', packageName: 'ZSD', workItemId: 'REQ-1', sourcePath: 'FS.docx', sourceContent,
  });
  assert.equal((await exportSpecTask(changeDir)).sourceText, quote);
});
