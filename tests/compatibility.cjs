const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
test('active Change metadata uses the canonical document space', () => {
  const { activeChangeFile } = require('../out/workflow/storage.js');
  const root = path.join(os.tmpdir(), 'spec-workspace');
  assert.equal(activeChangeFile(root), path.join(root, '.spec-for-abap', 'document-space', 'active-change.json'));
});

test('source evidence detects stale and tampered snapshots before approval', async () => {
  const { sourceEvidenceBlock } = require('../out/workflow/sourceEvidence.js');
  const { createHash } = require('node:crypto');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-evidence-test-'));
  const dir = path.join(root, 'change'); fs.mkdirSync(dir);
  const hash = s => createHash('sha256').update(s).digest('hex');
  try {
    assert.equal(await sourceEvidenceBlock(root, dir), undefined);
    fs.writeFileSync(path.join(root, 'source.abap'), 'after');
    fs.writeFileSync(path.join(dir, 'source-before.abap'), 'before');
    fs.writeFileSync(path.join(dir, 'source-after.abap'), 'after');
    fs.writeFileSync(path.join(dir, 'source-baseline.json'), JSON.stringify({ workspaceRelativePath: 'source.abap', beforeHash: hash('before'), afterHash: hash('after') }));
    assert.equal(await sourceEvidenceBlock(root, dir), undefined);
    fs.writeFileSync(path.join(root, 'source.abap'), 'later');
    assert.match(await sourceEvidenceBlock(root, dir), /扫描后发生变化/);
    fs.writeFileSync(path.join(dir, 'source-before.abap'), 'tampered');
    assert.match(await sourceEvidenceBlock(root, dir), /快照已被修改/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('acceptance requires an explicit passing result and an evidence reference', () => {
  const { ACCEPTANCE_TEMPLATE, hasAcceptedEvidence } = require('../out/workflow/acceptance.js');
  assert.equal(hasAcceptedEvidence('运行时验收未通过'), false);
  assert.equal(hasAcceptedEvidence(ACCEPTANCE_TEMPLATE), false);
  assert.equal(hasAcceptedEvidence('- Acceptance result: passed\n- Evidence reference: \n'), false);
  assert.equal(hasAcceptedEvidence('- Acceptance result: passed\n- Acceptance result: failed\n- Evidence reference: report.md\n'), false);
  assert.equal(hasAcceptedEvidence('- Acceptance result: passed\r\n- Evidence reference: report.md\r\n'), true);
});
