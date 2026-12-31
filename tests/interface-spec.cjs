const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { recordSpecClarification, importSpecDraft, currentSpecApproval, readSpecDraft } = require('../out/core/spec.js');

test('the documented interface example drives the CLI contract and preserves review notes', async (t) => {
  const doc = await fs.readFile(path.join(__dirname, '../docs/examples/interface-spec.md'), 'utf8');
  const blocks = [...doc.matchAll(/\x60\x60\x60json\r?\n([\s\S]*?)\r?\n\x60\x60\x60/g)];
  assert.equal(blocks.length, 1);
  const fixture = JSON.parse(blocks[0][1]);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spec-interface-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [
    path.resolve(__dirname, '../out/cli.js'), ...args,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  const source = path.join(root, 'interface.md');
  await fs.writeFile(source, fixture.sourceText);
  const { changeDir } = cli('init', root, source, 'FI', 'ZDEMO', 'DEMO-1', 'CHG-1');
  const analysis = path.join(changeDir, 'fs-analysis.md');
  const initial = await fs.readFile(analysis, 'utf8');
  assert.match(initial, /What it does not prove/);
  assert.match(initial, /Confirmed acceptance scenarios/);
  const note = '## Manual review\r\nKeep these spaces  \r\n';
  await fs.writeFile(analysis, '# Review\r\n' + note);
  const task = cli('export', changeDir);
  assert.equal(task.kind, 'fs-analysis');
  assert.equal(task.instructionVersion, 4);
  assert.match(task.instructions.join(' '), /receipt is not accounting posting/);
  const result = { ...task.resultTemplate, rules: fixture.rules, openQuestions: [fixture.question] };
  const resultFile = path.join(root, 'result.json');
  // A claimed business reason must be a quote from the current FS or confirmed answers.
  await fs.writeFile(resultFile, JSON.stringify({
    ...result, rules: [{ ...fixture.rules[0], rationaleQuote: 'Invented business rationale.' }],
  }));
  assert.throws(() => cli('import', changeDir, resultFile), /Rationale quote/);
  assert.deepEqual(await fs.readdir(path.join(changeDir, 'spec')).catch(() => []), []);
  await fs.writeFile(resultFile, JSON.stringify(result));
  const draft = cli('import', changeDir, resultFile);
  const rendered = await fs.readFile(analysis, 'utf8');
  assert.ok(rendered.endsWith(note));
  assert.doesNotMatch(rendered, /(?<!\r)\n/);
  assert.match(rendered, /not proof of SAP posting/);
  assert.ok(rendered.includes(fixture.rules[0].rationaleQuote));
  assert.equal((await readSpecDraft(draft.file)).draft.rules[0].rationaleQuote, fixture.rules[0].rationaleQuote);
  assert.equal((await readSpecDraft(draft.file)).draft.rules[1].rationaleQuote, undefined);
  assert.throws(() => cli('approve', changeDir, draft.version, 'Reviewer'), /questions resolved/);
  assert.equal(await currentSpecApproval(changeDir), undefined);
  // A repeat import must not rewrite the analysis file or modify manual text.
  const old = new Date('2000-01-01T00:00:00Z');
  await fs.utimes(analysis, old, old);
  assert.deepEqual(await importSpecDraft(changeDir, result), draft);
  assert.equal((await fs.stat(analysis)).mtimeMs, old.getTime());
  assert.equal(await fs.readFile(analysis, 'utf8'), rendered);
  await recordSpecClarification(draft.file, 0, fixture.answer);
  await assert.rejects(importSpecDraft(changeDir, result), /confirmed answers have changed/);
  const revised = cli('export', changeDir);
  assert.match(revised.confirmedAnswers, /reconcile the document reference/);
  await fs.writeFile(resultFile, JSON.stringify({
    ...revised.resultTemplate, rules: [...fixture.rules, fixture.revisedRule], openQuestions: [],
  }));
  const next = cli('import', changeDir, resultFile);
  assert.notEqual(next.version, draft.version);
  assert.deepEqual((await readSpecDraft(next.file)).draft.rules, [...fixture.rules, fixture.revisedRule]);
  assert.equal(cli('approve', changeDir, next.version, 'Reviewer').version, next.version);
  assert.equal(await currentSpecApproval(changeDir), next.version);
  const refreshed = await fs.readFile(analysis, 'utf8');
  assert.ok(refreshed.endsWith(note));
  assert.ok(refreshed.includes(fixture.revisedRule.rationaleQuote));
  assert.doesNotMatch(refreshed, /(?<!\r)\n/);
  assert.equal(refreshed.match(/spec-for-abap:analysis:start/g).length, 1);
});
