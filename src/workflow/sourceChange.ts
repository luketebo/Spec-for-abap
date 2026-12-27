import * as os from 'node:os';
import { appendActivity } from './activity';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { DOCUMENT_SPACE_DIR } from './storage';
import { getActiveChange, setActiveChange, type AbapChange } from './documentSpace';

const run = promisify(execFile);

/** Compare a working file to a committed baseline without changing Git or SAP. */
export async function scanSourceChange(uri?: vscode.Uri): Promise<void> {
	const selected = uri ?? vscode.window.activeTextEditor?.document.uri;
	if (!selected) return;
	if (selected.scheme !== 'file') {
		void vscode.window.showWarningMessage(
			'源码差异扫描需要本地 Git 文件。可以通过 FS 导入创建 Change。',
		);
		return;
	}
	const folder = vscode.workspace.getWorkspaceFolder(selected);
	if (!folder) throw new Error('Select an ABAP file inside a workspace.');
	if (!/\.(abap|cds|ddls|clas|prog)$/i.test(selected.fsPath))
		throw new Error('Select an ABAP source file.');
	const document = vscode.workspace.textDocuments.find(
		(d) => d.uri.toString() === selected.toString(),
	);
	if (document?.isDirty) {
		void vscode.window.showWarningMessage('请先保存文件再扫描，以确保快照与磁盘一致。');
		return;
	}
	const root = folder.uri.fsPath;
	const repo = (await run('git', ['rev-parse', '--show-toplevel'], { cwd: root })).stdout.trim();
	const realSource = await fs.realpath(selected.fsPath);
	const realRepo = await fs.realpath(repo);
	const sourcePath = path.relative(realRepo, realSource).split(path.sep).join('/');
	if (sourcePath.startsWith('../') || path.isAbsolute(sourcePath))
		throw new Error('Source file must belong to the Git repository.');
	const revision = (await run('git', ['rev-parse', 'HEAD'], { cwd: repo })).stdout.trim();
	let baseline: string;
	try {
		baseline = (
			await run('git', ['show', `${revision}:${sourcePath}`], {
				cwd: repo,
				maxBuffer: 10 * 1024 * 1024,
			})
		).stdout;
	} catch {
		throw new Error('当前文件没有已提交的 Git 基线。请先提交基线，或使用 FS 导入流程创建新需求。');
	}
	const current = await fs.readFile(selected.fsPath, 'utf8');
	const existing = await getActiveChange(root);
	let baselineKind = 'git-head';
	let priorChangeId: string | undefined;
	if (existing) {
		let snapshot: { sourcePath?: string; afterHash?: string } | undefined;
		try {
			snapshot = JSON.parse(
				await fs.readFile(path.join(existing.changeDir, 'source-baseline.json'), 'utf8'),
			);
		} catch {
			/* Existing Change may originate from an FS. */
		}
		if (snapshot?.sourcePath === sourcePath) {
			baseline = await fs.readFile(path.join(existing.changeDir, 'source-after.abap'), 'utf8');
			baselineKind = 'previous-scan';
			priorChangeId = existing.change.changeId;
			if (createHash('sha256').update(baseline).digest('hex') !== snapshot.afterHash)
				throw new Error('Previous snapshot was modified; restore it before scanning again.');
		}
	}
	if (baseline === current) {
		if (existing)
			await appendActivity(existing.changeDir, 'source-rescan-unchanged', {
				sourcePath,
				baselineKind,
			});
		void vscode.window.showInformationMessage('文件与比较基线相同，没有创建重复 Change。');
		return;
	}
	let diff: string;
	if (baselineKind === 'git-head') {
		diff = (
			await run('git', ['diff', '--no-ext-diff', '--no-textconv', revision, '--', sourcePath], {
				cwd: repo,
				maxBuffer: 10 * 1024 * 1024,
			})
		).stdout;
	} else {
		const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'spec-abap-diff-'));
		try {
			await fs.writeFile(path.join(temp, 'before.abap'), baseline);
			await fs.writeFile(path.join(temp, 'after.abap'), current);
			try {
				diff = (
					await run(
						'git',
						[
							'diff',
							'--no-index',
							'--no-ext-diff',
							'--no-textconv',
							'--',
							'before.abap',
							'after.abap',
						],
						{ cwd: temp, maxBuffer: 10 * 1024 * 1024 },
					)
				).stdout;
			} catch (error) {
				const result = error as { code?: number; stdout?: string };
				if (result.code !== 1 || !result.stdout) throw error;
				diff = result.stdout;
			}
		} finally {
			await fs.rm(temp, { recursive: true, force: true });
		}
	}
	const packageName = await vscode.window.showInputBox({
		title: 'Create Change from source diff',
		prompt: 'SAP Package',
		value: existing?.change.packageName ?? '',
		validateInput: (v) => (v.trim() ? undefined : 'Package is required'),
	});
	if (!packageName?.trim()) return;
	const title = await vscode.window.showInputBox({
		prompt: '本次修改的业务目的（代码差异不能替代业务需求）',
		value: `调整 ${path.basename(selected.fsPath)}`,
	});
	if (!title?.trim()) return;
	const id = `CHG-${Date.now()}-${randomUUID().slice(0, 8)}`;
	const dir = path.join(
		root,
		DOCUMENT_SPACE_DIR,
		'modules',
		'GENERAL',
		'packages',
		packageName.replace(/[^a-zA-Z0-9_-]/g, '-'),
		'changes',
		path.basename(selected.fsPath).replace(/[^a-zA-Z0-9._-]/g, '-'),
		id,
	);
	await fs.mkdir(dir, { recursive: true });
	const now = new Date().toISOString();
	const change: AbapChange = {
		changeId: id,
		module: 'GENERAL',
		packageName: packageName.trim(),
		workItemId: path.basename(selected.fsPath),
		workItemTitle: title.trim(),
		status: 'needs-clarification',
		fsFile: 'fs.md',
		tsFile: 'ts.md',
		createdAt: now,
		updatedAt: now,
		transportRequest: null,
		validationLevel: 'not-started',
		changeType: 'enhancement',
		basedOnChangeId: priorChangeId,
		systemId: priorChangeId ? existing?.change.systemId : undefined,
	};
	const hash = (s: string) => createHash('sha256').update(s).digest('hex');
	const write = (name: string, value: string) => fs.writeFile(path.join(dir, name), value, 'utf8');
	await write('source-before.abap', baseline);
	await write('source-after.abap', current);
	await write('source.diff', diff);
	await write(
		'source-baseline.json',
		JSON.stringify(
			{
				sourcePath,
				workspaceRelativePath: path.relative(root, selected.fsPath),
				revision,
				baselineKind,
				priorChangeId,
				beforeHash: hash(baseline),
				afterHash: hash(current),
				scannedAt: now,
				scope: 'local Git source; SAP source not inspected',
			},
			null,
			2,
		),
	);
	await write('change.json', JSON.stringify(change, null, 2));
	await write(
		'fs.md',
		`# ${title}\n\nObserved source change: ${sourcePath}\nBaseline: ${revision}\n\nBusiness intent supplied by developer: ${title}\n\nThe diff is evidence of implementation changes, not approved business requirements. Confirm expected behavior and acceptance criteria before approval.\n`,
	);
	await write(
		'fs-analysis.md',
		'# Source change analysis\n\nReview source.diff and snapshots. Identify changed behavior, dependencies, authorization, performance, and regression risks. Business effects are unconfirmed until reviewed.\n',
	);
	await write(
		'clarification.md',
		'# Clarification\n\n## Open questions\n\n- [ ] What expected business behavior does this modification implement?\n- [ ] Which SAP system and object are affected?\n- [ ] What regression and acceptance cases are required?\n\n## Confirmed answers\n\n',
	);
	await write(
		'ts.md',
		'# Technical Specification\n\nDocument existing behavior, proposed changes, affected objects, dependencies, error handling, and rollback considerations.\n',
	);
	await write(
		'tasks.md',
		'# Tasks\n\n- [ ] Confirm baseline and target SAP system\n- [ ] Complete and approve FS and TS\n- [ ] Reconcile source changes with approved scope\n- [ ] Perform regression testing and record evidence\n',
	);
	await write(
		'traceability.md',
		'| Requirement | Source change | SAP object | Test | Status |\n| --- | --- | --- | --- | --- |\n',
	);
	await write(
		'validation.md',
		'# Validation\n\n- Status: not-started\n- Evidence level: not-started\n',
	);
	await write(
		'activity.jsonl',
		JSON.stringify({
			event: 'source-diff-scanned',
			at: now,
			sourcePath,
			revision,
			baselineKind,
			priorChangeId,
			beforeHash: hash(baseline),
			afterHash: hash(current),
		}) + '\n',
	);
	await setActiveChange(root, id, path.relative(root, dir));
	await vscode.commands.executeCommand('specForAbap.openAbapWorkbench');
	await vscode.commands.executeCommand('specForAbap.refreshAbapWorkbench');
}
