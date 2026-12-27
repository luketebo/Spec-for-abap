import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
	buildImplementationTask,
	runImplementationTask,
	sourceHash,
} from '../../core/implementation';
import { appendActivity } from '../activity';
import { sourceEvidenceBlock } from '../sourceEvidence';
import { getActiveChange, implementAbapChange } from '../documentSpace';
import type { fileExecutor } from './taskExecutors';

const CHECK_COMMAND = 'adt-vscode.checkObject';

async function checkAdtObject(uri: vscode.Uri) {
	let received = false;
	let resolve: () => void = () => {};
	const event = new Promise<void>((done) => {
		resolve = done;
	});
	const listener = vscode.languages.onDidChangeDiagnostics(({ uris }) => {
		if (uris.some((candidate) => candidate.toString() === uri.toString())) {
			received = true;
			resolve();
		}
	});
	const timeout = setTimeout(resolve, 6000);
	try {
		await vscode.commands.executeCommand(CHECK_COMMAND);
		await event;
		return {
			status: received ? 'diagnostics-received' : 'no-diagnostic-update',
			diagnostics: received
				? vscode.languages.getDiagnostics(uri).map((item) => ({
						message: item.message,
						severity: item.severity,
						source: item.source,
						line: item.range.start.line + 1,
					}))
				: [],
		};
	} finally {
		clearTimeout(timeout);
		listener.dispose();
	}
}

export async function implementAdtObject(root: string, executor: ReturnType<typeof fileExecutor>) {
	const active = await getActiveChange(root);
	const document = vscode.window.activeTextEditor?.document;
	if (!active || !document || document.uri.scheme !== 'abap') {
		throw new Error('请在 ADT 编辑器打开要修改的 ABAP 对象。');
	}
	if (document.isDirty) throw new Error('请先保存当前 ADT 源码，以便建立可复核的改动基线。');
	if (!(await vscode.commands.getCommands(true)).includes(CHECK_COMMAND)) {
		throw new Error('当前 ADT 未提供 Check Object 命令。请先连接 SAP 系统并打开对象。');
	}
	const blocker = await sourceEvidenceBlock(root, active.changeDir);
	if (blocker) throw new Error(blocker);
	const source = document.getText();
	const object = document.uri.toString();
	const version = document.version;
	const review = await runImplementationTask(active.changeDir, object, source, executor);
	if (review.status !== 'completed') return;
	const result = review.result;
	const folder = await fs.mkdtemp(path.join(active.changeDir, 'adt-implementation-'));
	const before = path.join(folder, 'before.abap');
	const after = path.join(folder, 'after.abap');
	await Promise.all([fs.writeFile(before, source), fs.writeFile(after, result.source)]);
	await vscode.commands.executeCommand(
		'vscode.diff',
		vscode.Uri.file(before),
		vscode.Uri.file(after),
		`按 Spec 生成改动 · ${result.ruleIds.join(', ')}`,
	);
	const apply = '应用、保存并检查';
	const choice = await vscode.window.showInformationMessage(
		`请审阅 ADT 改动。规则：${result.ruleIds.join('、')}。${result.summary}`,
		apply,
	);
	if (choice !== apply) return;

	const latest = await getActiveChange(root);
	if (
		!latest ||
		latest.changeDir !== active.changeDir ||
		document.isClosed ||
		document.version !== version ||
		document.getText() !== source
	) {
		throw new Error('活动 Change 或 ADT 源码已变化，请重新生成改动。');
	}
	const current = await buildImplementationTask(active.changeDir, object, source);
	if (current.resultTemplate.contextSha256 !== result.contextSha256) {
		throw new Error('Spec、TS 或实施范围已变化，请重新生成改动。');
	}
	const editor = await vscode.window.showTextDocument(document);
	const range = new vscode.Range(document.positionAt(0), document.positionAt(source.length));
	if (!(await editor.edit((edit) => edit.replace(range, result.source)))) {
		throw new Error('ADT 编辑器拒绝应用代码改动。');
	}
	if (!(await document.save()))
		throw new Error('代码已写入编辑器，但 ADT 保存失败，尚未执行检查。');

	const savedSource = document.getText();
	await fs.writeFile(path.join(folder, 'saved.abap'), savedSource);
	if (vscode.window.activeTextEditor?.document !== document)
		await vscode.window.showTextDocument(document);
	if (latest.change.status !== 'implementing') {
		const currentChange = await getActiveChange(root);
		if (currentChange?.changeDir === latest.changeDir) await implementAbapChange();
	}
	const evidence = path.join(folder, 'check.json');
	const base = {
		object,
		changeId: active.change.changeId,
		specVersion: result.specVersion,
		tsHash: latest.change.approvedTsHash,
		beforeHash: sourceHash(source),
		generatedHash: sourceHash(result.source),
		savedHash: sourceHash(savedSource),
		ruleIds: result.ruleIds,
		transportRequest: latest.change.transportRequest,
	};
	const check = await checkAdtObject(document.uri).catch((error: unknown) => ({
		status: 'check-command-error',
		diagnostics: [],
		error: error instanceof Error ? error.message : String(error),
	}));
	await fs.writeFile(evidence, JSON.stringify({ ...base, ...check }, null, 2) + '\n');
	await appendActivity(active.changeDir, 'adt-object-implementation', {
		...base,
		evidence: path.relative(active.changeDir, evidence),
		status: check.status,
	});
	await vscode.window.showTextDocument(vscode.Uri.file(evidence), {
		preview: true,
		preserveFocus: true,
	});
}
