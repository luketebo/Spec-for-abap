import {
	pendingAcceptanceRules,
	prepareRuleAcceptance,
	readAcceptanceRules,
} from '../core/ruleAcceptance';
import { sourceHash } from '../core/implementation';
export { listAbapChanges } from '../core/workspace';
import { captureTechnicalBasis } from '../core/tsAnalysis';
import { currentSpecApproval } from '../core/spec';
import { selectLocalChangeRoot, workspaceRoot } from './workspace';
import { ACCEPTANCE_TEMPLATE, hasAcceptedEvidence } from './acceptance';
import { sourceEvidenceBlock } from './sourceEvidence';
import { appendActivity } from './activity';
import * as cp from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { logger } from '../logger';

import { activeChangeFile, DOCUMENT_SPACE_DIR } from './storage';
const execFile = promisify(cp.execFile);

export type { AbapChange, AbapChangeStatus, AbapValidationLevel } from '../core/change';
import {
	analysisTemplate,
	clarificationTemplate,
	createFsChange,
	safeSegment,
	tasksTemplate,
	tsTemplate,
	utcStamp,
	type AbapChange,
	type AbapChangeStatus,
} from '../core/change';

interface ActiveChange {
	changeId: string;
	changeDir: string;
}

async function writeText(filePath: string, content: string): Promise<void> {
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, content, 'utf8');
}

export async function setActiveChange(
	root: string,
	changeId: string,
	changeDir: string,
): Promise<void> {
	await writeText(
		activeChangeFile(root),
		JSON.stringify({ changeId, changeDir } satisfies ActiveChange, null, 2) + '\n',
	);
}

export async function getActiveChange(
	root: string,
): Promise<{ change: AbapChange; changeDir: string } | undefined> {
	try {
		const active = JSON.parse(await fs.readFile(activeChangeFile(root), 'utf8')) as ActiveChange;
		const changeDir = path.isAbsolute(active.changeDir)
			? active.changeDir
			: path.join(root, active.changeDir);
		const change = JSON.parse(
			await fs.readFile(path.join(changeDir, 'change.json'), 'utf8'),
		) as AbapChange;
		return { change, changeDir };
	} catch {
		return undefined;
	}
}

async function selectCurrentChange(
	root: string,
): Promise<{ change: AbapChange; changeDir: string } | undefined> {
	const active = await getActiveChange(root);
	if (active) return active;
	void vscode.window.showWarningMessage(
		'还没有活动的 ABAP Change，请先运行 Spec for ABAP: Import ABAP FS。',
	);
	return undefined;
}

export const ALLOWED_STATUS_TRANSITIONS: Record<AbapChangeStatus, AbapChangeStatus[]> = {
	'needs-clarification': ['business-approved'],
	'business-approved': ['ts-draft'],
	'ts-draft': ['technical-review', 'technical-approved'],
	'technical-review': ['technical-approved'],
	'technical-approved': ['implementation-approved'],
	'implementation-approved': ['implementing'],
	implementing: ['verifying'],
	verifying: ['verified', 'implementing'],
	verified: ['archived'],
	archived: [],
};

export async function readClarificationState(
	changeDir: string,
): Promise<{ openQuestions: number; confirmedAnswers: number }> {
	try {
		const content = await fs.readFile(path.join(changeDir, 'clarification.md'), 'utf8');
		const openSection =
			content.match(/## Open Questions([\s\S]*?)(?=## Confirmed Answers|$)/i)?.[1] ?? '';
		const confirmedSection = content.match(/## Confirmed Answers([\s\S]*)/i)?.[1] ?? '';
		const openQuestions = (openSection.match(/^- \[ \][ \t]+\S/gm) ?? []).length;
		const confirmedAnswers = (confirmedSection.match(/^[-*][ \t]+\S/gm) ?? []).length;
		return { openQuestions, confirmedAnswers };
	} catch {
		return { openQuestions: 1, confirmedAnswers: 0 };
	}
}

async function updateChangeMetadata(
	active: { change: AbapChange; changeDir: string },
	change: AbapChange,
): Promise<void> {
	await writeText(
		path.join(active.changeDir, 'change.json'),
		JSON.stringify(change, null, 2) + '\n',
	);
	await appendActivity(active.changeDir, 'change-metadata-updated', {
		fromStatus: active.change.status,
		toStatus: change.status,
		systemId: change.systemId ?? 'default',
		transportRequest: change.transportRequest,
		validationLevel: change.validationLevel,
	});
	if (change.status === 'verifying' && !change.validationLevel) {
		await writeText(
			path.join(active.changeDir, 'validation.md'),
			(
				await fs.readFile(path.join(active.changeDir, 'validation.md'), 'utf8').catch(() => '')
			).replace(/^- Status:.*$/m, '- Status: validating\n- Evidence level: not-started'),
		);
	}
}

async function runGit(root: string, args: string[]): Promise<string> {
	const result = await execFile('git', args, { cwd: root, encoding: 'utf8' });
	return result.stdout.trim();
}

export async function importAbapFs(): Promise<void> {
	const root = workspaceRoot() ?? (await selectLocalChangeRoot());
	if (!root) return;
	const [source] =
		(await vscode.window.showOpenDialog({
			defaultUri: vscode.Uri.file(root),
			canSelectMany: false,
			openLabel: '导入本地 FS',
			filters: { 'Functional Specification': ['md', 'txt', 'pdf', 'docx'], 'All files': ['*'] },
		})) ?? [];
	if (!source) return;
	if (source.scheme !== 'file') {
		void vscode.window.showWarningMessage('请选择磁盘上的本地 FS 文件。');
		return;
	}
	let sourceContent: Buffer;
	try {
		sourceContent = await fs.readFile(source.fsPath);
	} catch (error) {
		logger.warn('ABAP Document Space: unable to read the selected FS', error);
		void vscode.window.showWarningMessage('无法读取所选 FS，请确认本地文件存在且可读取。');
		return;
	}

	const module = safeSegment(
		(await vscode.window.showInputBox({
			prompt: '输入 ABAP 模块，例如 FI、MM、SD',
			value: 'GENERAL',
		})) ?? '',
		'GENERAL',
	).toUpperCase();
	const packageInput = await vscode.window.showInputBox({
		prompt: '输入 SAP Package，例如 ZFI_CORE 或 /ABC/FINANCE',
		placeHolder: 'SAP Package（必填）',
		validateInput: (value) => (value.trim() ? undefined : 'SAP Package 不能为空'),
	});
	if (!packageInput?.trim()) return;
	const packageName = packageInput.trim();
	const workItemInput = await vscode.window.showInputBox({
		prompt: '输入程序名或需求编号，例如 FICOR106、REQ-2026-001',
		placeHolder: '程序名或需求编号（必填）',
		validateInput: (value) => (value.trim() ? undefined : '程序名或需求编号不能为空'),
	});
	if (!workItemInput?.trim()) return;
	const workItemId = safeSegment(workItemInput, 'WORK-ITEM').toUpperCase();
	const workItemTitle =
		(
			await vscode.window.showInputBox({
				prompt: '输入需求标题（可选）',
				value: workItemId,
			})
		)?.trim() || workItemId;
	const defaultId = `CHG-${utcStamp()}`;
	const changeId = safeSegment(
		(await vscode.window.showInputBox({ prompt: '输入 Change ID', value: defaultId })) ?? '',
		defaultId,
	);
	const { changeDir } = await createFsChange(root, {
		module,
		packageName,
		workItemId,
		workItemTitle,
		changeId,
		sourcePath: source.fsPath,
		sourceContent,
	});
	await setActiveChange(root, changeId, path.relative(root, changeDir));

	logger.info(`ABAP Document Space: imported ${source.fsPath} as ${changeId}`);
	const document = await vscode.workspace.openTextDocument(path.join(changeDir, 'fs-analysis.md'));
	await vscode.window.showTextDocument(document);
	void vscode.window.showInformationMessage(
		`已导入 ${workItemId}（Package ${packageName}），创建 ${changeId}。请审阅原始规格并记录需要澄清的问题。`,
	);
}

async function updateChangeStatus(status: AbapChangeStatus): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	if (
		active.change.status !== status &&
		!ALLOWED_STATUS_TRANSITIONS[active.change.status].includes(status)
	) {
		void vscode.window.showWarningMessage(
			`不能将 ${active.change.changeId} 从 ${active.change.status} 直接切换为 ${status}。请按文档空间流程推进。`,
		);
		return;
	}
	const change = { ...active.change, status, updatedAt: new Date().toISOString() };
	await updateChangeMetadata(active, change);
	void vscode.window.showInformationMessage(`${change.changeId} 状态已更新为 ${status}。`);
}

export async function approveAbapFs(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const sourceBlock = await sourceEvidenceBlock(root, active.changeDir);
	if (sourceBlock) {
		await appendActivity(active.changeDir, 'source-evidence-blocked', {
			action: 'approveAbapFs',
			reason: sourceBlock,
		});
		void vscode.window.showWarningMessage(sourceBlock);
		return;
	}
	const clarification = await readClarificationState(active.changeDir);
	if (clarification.openQuestions > 0) {
		void vscode.window.showWarningMessage(
			`当前 Change 还有 ${clarification.openQuestions} 个未回答的澄清问题，请先完成 clarification.md。`,
		);
		return;
	}
	if (clarification.confirmedAnswers === 0 && !(await currentSpecApproval(active.changeDir))) {
		void vscode.window.showWarningMessage('clarification.md 没有确认答案，不能批准 FS。');
		return;
	}
	await updateChangeStatus('business-approved');
}

export async function generateAbapTs(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	if (active.change.status !== 'business-approved') {
		void vscode.window.showWarningMessage('请先批准 FS，才能生成 TS 草稿。');
		return;
	}
	const document = await vscode.workspace.openTextDocument(
		path.join(active.changeDir, active.change.tsFile),
	);
	await vscode.window.showTextDocument(document);
	await updateChangeMetadata(active, {
		...active.change,
		status: 'ts-draft',
		technicalBasis: await captureTechnicalBasis(active.changeDir),
		updatedAt: new Date().toISOString(),
	});
}

export async function approveAbapTs(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const sourceBlock = await sourceEvidenceBlock(root, active.changeDir);
	if (sourceBlock) {
		await appendActivity(active.changeDir, 'source-evidence-blocked', {
			action: 'approveAbapTs',
			reason: sourceBlock,
		});
		void vscode.window.showWarningMessage(sourceBlock);
		return;
	}
	if (
		![
			'ts-draft',
			'technical-review',
			'technical-approved',
			'implementation-approved',
			'implementing',
		].includes(active.change.status)
	) {
		void vscode.window.showWarningMessage('当前 Change 尚未处于 TS 评审阶段。');
		return;
	}
	const tsPath = path.join(active.changeDir, active.change.tsFile);
	if (
		vscode.workspace.textDocuments.some(
			(document) => document.isDirty && document.uri.fsPath === tsPath,
		)
	) {
		void vscode.window.showWarningMessage('请先保存 TS，再批准。');
		return;
	}
	const content = await fs.readFile(tsPath, 'utf8');
	await updateChangeMetadata(active, {
		...active.change,
		status: ['ts-draft', 'technical-review'].includes(active.change.status)
			? 'technical-approved'
			: active.change.status,
		approvedTsHash: sourceHash(content),
		updatedAt: new Date().toISOString(),
	});
}

export async function approveAbapImplementation(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const sourceBlock = await sourceEvidenceBlock(root, active.changeDir);
	if (sourceBlock) {
		await appendActivity(active.changeDir, 'source-evidence-blocked', {
			action: 'approveAbapImplementation',
			reason: sourceBlock,
		});
		void vscode.window.showWarningMessage(sourceBlock);
		return;
	}
	if (active.change.status !== 'technical-approved') {
		void vscode.window.showWarningMessage('请先批准 TS，再批准实现。');
		return;
	}
	await updateChangeStatus('implementation-approved');
}

export async function setAbapChangeSystem(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	if (['implementing', 'verifying', 'verified', 'archived'].includes(active.change.status)) {
		void vscode.window.showWarningMessage('实施开始后不能更换目标系统，请创建增量 Change。');
		return;
	}
	const input = await vscode.window.showInputBox({
		prompt: '记录此 Change 的 SAP 目标系统标识',
		value: active.change.systemId ?? '',
		validateInput: (value) => (value.trim() ? undefined : '请输入目标系统标识'),
	});
	const systemId = input?.trim();
	if (!systemId || systemId === active.change.systemId) return;
	const latest = await getActiveChange(root);
	if (
		!latest ||
		latest.changeDir !== active.changeDir ||
		latest.change.changeId !== active.change.changeId
	) {
		void vscode.window.showWarningMessage('活动 Change 已切换，请重新设置目标系统。');
		return;
	}
	if (['implementing', 'verifying', 'verified', 'archived'].includes(latest.change.status)) {
		void vscode.window.showWarningMessage('实施开始后不能更换目标系统，请创建增量 Change。');
		return;
	}
	if (systemId === latest.change.systemId) return;
	const switchingSystem = Boolean(latest.change.systemId);
	await updateChangeMetadata(latest, {
		...latest.change,
		systemId,
		...(switchingSystem
			? {
					transportRequest: null,
					status: 'needs-clarification',
					technicalBasis: undefined,
					approvedTsHash: undefined,
					validationLevel: 'not-started',
				}
			: {}),
		updatedAt: new Date().toISOString(),
	});
	void vscode.window.showInformationMessage(
		switchingSystem
			? '目标系统已更换；Transport 和批准状态已重置，请重新确认规格。'
			: `已记录目标系统 ${systemId}。`,
	);
}

export async function setAbapTransportRequest(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const transportRequest = await vscode.window.showInputBox({
		prompt: '输入 SAP Transport Request，例如 E19K905635',
		value: active.change.transportRequest ?? '',
		validateInput: (value) =>
			/^[A-Za-z][A-Za-z0-9]{5,}$/.test(value.trim())
				? undefined
				: '请输入有效的 Transport Request 编号',
	});
	if (!transportRequest?.trim()) return;
	const latest = await getActiveChange(root);
	if (
		!latest ||
		latest.changeDir !== active.changeDir ||
		latest.change.changeId !== active.change.changeId
	) {
		void vscode.window.showWarningMessage('活动 Change 已切换，请重新设置 Transport。');
		return;
	}
	if (latest.change.systemId !== active.change.systemId) {
		void vscode.window.showWarningMessage('目标系统已变更，请核对后重新设置 Transport。');
		return;
	}
	const change = {
		...latest.change,
		transportRequest: transportRequest.trim(),
		updatedAt: new Date().toISOString(),
	};
	await updateChangeMetadata(latest, change);
	void vscode.window.showInformationMessage(
		`${change.changeId} 已关联 Transport Request ${change.transportRequest}。`,
	);
}

export async function setAbapPackage(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const packageInput = await vscode.window.showInputBox({
		prompt: '输入 SAP Package，例如 ZFI_CORE 或 /ABC/FINANCE',
		value: active.change.packageName ?? '',
		placeHolder: 'SAP Package（必填）',
		validateInput: (value) => (value.trim() ? undefined : 'SAP Package 不能为空'),
	});
	if (!packageInput?.trim()) return;
	const packageName = packageInput.trim();
	const change = { ...active.change, packageName, updatedAt: new Date().toISOString() };

	if (active.change.packageName) {
		await writeText(
			path.join(active.changeDir, 'change.json'),
			JSON.stringify(change, null, 2) + '\n',
		);
		void vscode.window.showInformationMessage(
			`已更新当前 Change 的 SAP Package 为 ${packageName}。`,
		);
		return;
	}

	const packageFolder = safeSegment(packageName, 'PACKAGE').toUpperCase();
	const moduleDir = path.join(root, DOCUMENT_SPACE_DIR, 'modules', active.change.module);
	const targetDir = path.join(
		moduleDir,
		'packages',
		packageFolder,
		'changes',
		active.change.workItemId || 'LEGACY',
		active.change.changeId,
	);
	try {
		await fs.access(targetDir);
		void vscode.window.showErrorMessage(`目标 Change 目录已存在：${targetDir}`);
		return;
	} catch {
		// The target directory does not exist yet.
	}
	await fs.mkdir(path.dirname(targetDir), { recursive: true });
	await fs.rename(active.changeDir, targetDir);
	await writeText(path.join(targetDir, 'change.json'), JSON.stringify(change, null, 2) + '\n');
	await setActiveChange(root, change.changeId, path.relative(root, targetDir));
	void vscode.window.showInformationMessage(`已将当前 Change 移动到 Package ${packageName} 下。`);
}

export async function setAbapWorkItemIdentity(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const workItemInput = await vscode.window.showInputBox({
		prompt: '输入程序名或需求编号，例如 FICOR106、REQ-2026-001',
		value: active.change.workItemId ?? '',
		validateInput: (value) => (value.trim() ? undefined : '程序名或需求编号不能为空'),
	});
	if (!workItemInput?.trim()) return;
	const workItemId = safeSegment(workItemInput, 'WORK-ITEM').toUpperCase();
	const workItemTitle =
		(
			await vscode.window.showInputBox({
				prompt: '输入需求标题（可选）',
				value: active.change.workItemTitle ?? workItemId,
			})
		)?.trim() ||
		active.change.workItemTitle ||
		workItemId;
	if (active.change.workItemId) {
		const change = {
			...active.change,
			workItemId,
			workItemTitle,
			updatedAt: new Date().toISOString(),
		};
		await writeText(
			path.join(active.changeDir, 'change.json'),
			JSON.stringify(change, null, 2) + '\n',
		);
		void vscode.window.showInformationMessage(
			`已更新当前 Change 的程序/需求标识为 ${workItemId}。`,
		);
		return;
	}
	const changesDir = path.dirname(active.changeDir);
	const targetDir = path.join(changesDir, workItemId, active.change.changeId);
	try {
		await fs.access(targetDir);
		void vscode.window.showErrorMessage(`目标 Change 目录已存在：${targetDir}`);
		return;
	} catch {
		// The target directory does not exist yet.
	}
	await fs.mkdir(path.dirname(targetDir), { recursive: true });
	await fs.rename(active.changeDir, targetDir);
	const change = {
		...active.change,
		workItemId,
		workItemTitle,
		updatedAt: new Date().toISOString(),
	};
	await writeText(path.join(targetDir, 'change.json'), JSON.stringify(change, null, 2) + '\n');
	await setActiveChange(root, change.changeId, path.relative(root, targetDir));
	void vscode.window.showInformationMessage(
		`已将当前 Change 移动到 ${workItemId}/${change.changeId}。`,
	);
}

export async function implementAbapChange(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const sourceBlock = await sourceEvidenceBlock(root, active.changeDir);
	if (sourceBlock) {
		await appendActivity(active.changeDir, 'source-evidence-blocked', {
			action: 'implementAbapChange',
			reason: sourceBlock,
		});
		void vscode.window.showWarningMessage(sourceBlock);
		return;
	}
	if (!['technical-approved', 'implementation-approved'].includes(active.change.status)) {
		void vscode.window.showWarningMessage('请先批准 ABAP 实现，才能开始开发。');
		return;
	}
	if (!active.change.transportRequest) {
		void vscode.window.showWarningMessage('请先为当前 Change 设置 Transport Request。');
		return;
	}
	if (!active.change.packageName) {
		void vscode.window.showWarningMessage('请先为当前 Change 设置 SAP Package。');
		return;
	}
	if (active.change.packageName.toUpperCase() === '$TMP') {
		void vscode.window.showWarningMessage(
			'正式开发不能使用 $TMP Package，请设置正式开发 Package。',
		);
		return;
	}
	await updateChangeMetadata(active, {
		...active.change,
		status: 'implementing',
		updatedAt: new Date().toISOString(),
	});
}

export async function verifyAbapChange(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	if (!['implementing', 'verifying'].includes(active.change.status)) {
		void vscode.window.showWarningMessage('当前 Change 尚未进入实现阶段。');
		return;
	}
	const rules = await readAcceptanceRules(active.changeDir, active.change);
	const change = {
		...active.change,
		status: 'verifying' as const,
		validationLevel: 'document-verified' as const,
		updatedAt: new Date().toISOString(),
	};
	await updateChangeMetadata(active, change);
	const evidencePath = path.join(active.changeDir, 'validation.md');
	const previousEvidence = await fs.readFile(evidencePath, 'utf8').catch(() => '');
	const updatedEvidence = previousEvidence
		.replace(/^- Status:.*$/m, '- Status: validating')
		.replace(/^- Evidence level:.*$/m, '- Evidence level: document-verified');
	await writeText(
		evidencePath,
		rules
			? prepareRuleAcceptance(updatedEvidence, rules)
			: /^- Acceptance result:/m.test(updatedEvidence)
				? updatedEvidence
				: updatedEvidence.trimEnd() + '\n\n' + ACCEPTANCE_TEMPLATE,
	);

	void vscode.window.showInformationMessage(
		`${change.changeId} 已进入验证阶段，需补充运行时验收证据。`,
	);
	const evidence = await vscode.workspace.openTextDocument(
		path.join(active.changeDir, 'validation.md'),
	);
	await vscode.window.showTextDocument(evidence);
}

export async function markAbapChangeVerified(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	if (active.change.status !== 'verifying') {
		void vscode.window.showWarningMessage('当前 Change 尚未处于验证阶段。');
		return;
	}
	const validationPath = path.join(active.changeDir, 'validation.md');
	const hasUnsavedEvidence = () =>
		vscode.workspace.textDocuments.some(
			(document) => document.isDirty && document.uri.fsPath === validationPath,
		);
	if (hasUnsavedEvidence()) {
		void vscode.window.showWarningMessage('请先保存 validation.md，再确认业务验收。');
		return;
	}
	let validationContent = '';
	try {
		validationContent = await fs.readFile(validationPath, 'utf8');
	} catch {
		void vscode.window.showWarningMessage('找不到 validation.md，不能完成验证。');
		return;
	}
	const rules = await readAcceptanceRules(active.changeDir, active.change);
	const pending = rules ? pendingAcceptanceRules(validationContent, rules) : [];
	if (pending.length) {
		void vscode.window.showWarningMessage(
			`请在 validation.md 核对规则 ${pending.join('、')} 的 Expected 与批准的 Spec 一致，并填写实际结果、通过状态和证据引用。`,
		);
		return;
	}
	if (!rules && !hasAcceptedEvidence(validationContent)) {
		void vscode.window.showWarningMessage(
			'请在 validation.md 将 Acceptance result 设为 passed，并在 Evidence reference 填写证据引用。',
		);
		return;
	}
	const confirmation = await vscode.window.showQuickPick(['确认运行时验收通过', '取消'], {
		placeHolder: '请确认 validation.md 已记录真实运行、激活和业务验收证据',
	});
	if (confirmation !== '确认运行时验收通过') return;

	// Bind the confirmation to the saved evidence and Change observed before the dialog.
	const latestEvidence = await fs.readFile(validationPath, 'utf8').catch(() => undefined);
	const latest = await getActiveChange(root);
	if (
		workspaceRoot() !== root ||
		!latest ||
		latest.changeDir !== active.changeDir ||
		JSON.stringify(latest.change) !== JSON.stringify(active.change) ||
		latestEvidence !== validationContent ||
		hasUnsavedEvidence()
	) {
		void vscode.window.showWarningMessage(
			'验收依据或活动 Change 已变化，请保存并重新确认业务验收。',
		);
		return;
	}
	const change = {
		...latest.change,
		status: 'verified' as const,
		validationLevel: 'business-accepted' as const,
		updatedAt: new Date().toISOString(),
	};
	await updateChangeMetadata(latest, change);
	void vscode.window.showInformationMessage(`${change.changeId} 已完成业务验收并标记为 verified。`);
}

export async function createAbapChangeFromExisting(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const changeId = safeSegment(
		(await vscode.window.showInputBox({
			prompt: `输入基于 ${active.change.changeId} 的新 Change ID`,
			value: `CHG-${utcStamp()}`,
		})) ?? '',
		`CHG-${utcStamp()}`,
	);
	const title =
		(
			await vscode.window.showInputBox({
				prompt: '输入本次需求调整标题',
				value: `${active.change.workItemTitle} - Enhancement`,
			})
		)?.trim() || `${active.change.workItemTitle} - Enhancement`;
	const packageFolder = safeSegment(
		active.change.packageName ?? 'PACKAGE',
		'PACKAGE',
	).toUpperCase();
	const targetDir = path.join(
		root,
		DOCUMENT_SPACE_DIR,
		'modules',
		active.change.module,
		'packages',
		packageFolder,
		'changes',
		active.change.workItemId,
		changeId,
	);
	try {
		await fs.access(targetDir);
		void vscode.window.showErrorMessage(`Change ${changeId} 已存在，未覆盖现有文档。`);
		return;
	} catch {
		// The target Change does not exist yet.
	}
	await fs.cp(active.changeDir, targetDir, { recursive: true });
	await fs.rm(path.join(targetDir, 'activity.jsonl'), { force: true });
	await appendActivity(targetDir, 'enhancement-created', {
		basedOnChangeId: active.change.changeId,
	});
	const now = new Date().toISOString();
	const change: AbapChange = {
		...active.change,
		changeId,
		workItemTitle: title,
		status: 'needs-clarification',
		technicalBasis: undefined,
		approvedTsHash: undefined,
		transportRequest: null,
		validationLevel: 'not-started',
		basedOnChangeId: active.change.changeId,
		changeType: 'enhancement',
		createdAt: now,
		updatedAt: now,
	};
	await writeText(path.join(targetDir, 'clarification.md'), clarificationTemplate(change));
	await writeText(path.join(targetDir, 'fs-analysis.md'), analysisTemplate(change));
	await writeText(path.join(targetDir, 'ts.md'), tsTemplate(change));
	await writeText(path.join(targetDir, 'tasks.md'), tasksTemplate(change));
	await writeText(
		path.join(targetDir, 'traceability.md'),
		`# Traceability - ${change.workItemId} - ${changeId}\n\n| FS requirement | TS section | ABAP object | Test | Status |\n| --- | --- | --- | --- | --- |\n`,
	);
	await writeText(
		path.join(targetDir, 'validation.md'),
		`# Validation - ${change.workItemId} - ${changeId}\n\n- Status: not-started\n- Evidence level: not-started\n`,
	);
	await writeText(
		path.join(targetDir, 'baseline-change.json'),
		JSON.stringify(active.change, null, 2) + '\n',
	);
	await writeText(
		path.join(targetDir, 'fs-delta.md'),
		`# FS Delta - ${change.workItemId} - ${changeId}\n\n` +
			`Based on Change: ${active.change.changeId}\n\n` +
			'请只描述相对于基线 Change 的新增、修改和删除需求。\n\n' +
			'## Change Scope\n\n' +
			'## Functional Delta\n\n' +
			'## Regression Impact\n\n' +
			'## Acceptance Criteria\n',
	);
	change.fsFile = 'fs-delta.md';
	await writeText(path.join(targetDir, 'change.json'), JSON.stringify(change, null, 2) + '\n');
	await setActiveChange(root, changeId, path.relative(root, targetDir));
	const document = await vscode.workspace.openTextDocument(path.join(targetDir, 'fs-delta.md'));
	await vscode.window.showTextDocument(document);
	void vscode.window.showInformationMessage(
		`已从 ${active.change.changeId} 创建增量 Change ${changeId}，请先填写 fs-delta.md。`,
	);
}

export async function createAbapChangeBranch(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const branch = `change/${active.change.changeId}`;
	try {
		await runGit(root, ['rev-parse', '--show-toplevel']);
		const current = await runGit(root, ['branch', '--show-current']);
		if (current !== branch) {
			const existing = await runGit(root, ['branch', '--list', branch]);
			await runGit(root, existing ? ['switch', branch] : ['switch', '-c', branch]);
		}
		const change = { ...active.change, branch, updatedAt: new Date().toISOString() };
		await writeText(
			path.join(active.changeDir, 'change.json'),
			JSON.stringify(change, null, 2) + '\n',
		);
		void vscode.window.showInformationMessage(`当前 Change 已关联 Git 分支 ${branch}。`);
	} catch (error) {
		logger.warn('ABAP Document Space: failed to create Git branch', error);
		void vscode.window.showErrorMessage(
			`无法创建 Git 分支 ${branch}：${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

export async function commitAbapChangeDocuments(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const message = await vscode.window.showInputBox({
		prompt: '输入文档提交信息',
		value: `docs(${active.change.module}): update ${active.change.changeId}`,
	});
	if (!message?.trim()) return;
	try {
		await runGit(root, ['add', '--', DOCUMENT_SPACE_DIR]);
		await runGit(root, ['commit', '-m', message.trim()]);
		void vscode.window.showInformationMessage(`已提交 ${active.change.changeId} 的文档变更。`);
	} catch (error) {
		logger.warn('ABAP Document Space: failed to commit documents', error);
		void vscode.window.showErrorMessage(
			`无法提交文档变更：${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

export async function showAbapChangeStatus(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	const report = [
		`Change: ${active.change.changeId}`,
		`Module: ${active.change.module}`,
		`Package: ${active.change.packageName ?? '(not assigned)'}`,
		`Program/Requirement: ${active.change.workItemId ?? '(legacy Change)'}`,
		`Title: ${active.change.workItemTitle ?? '(none)'}`,
		`Status: ${active.change.status}`,
		`Validation: ${active.change.validationLevel ?? 'not-started'}`,
		`Based On: ${active.change.basedOnChangeId ?? '(initial Change)'}`,
		`FS: ${active.change.fsFile}`,
		`TS: ${active.change.tsFile}`,
		`Transport: ${active.change.transportRequest ?? '(not assigned)'}`,
		`Directory: ${active.changeDir}`,
	].join('\n');
	const channel = vscode.window.createOutputChannel('Spec for ABAP Document Space');
	channel.clear();
	channel.appendLine(report);
	channel.show();
}

/** Resolve a Change directory that is stored relative to the workspace root. */
export function resolveChangeDir(root: string, changeDirOrRelative: string): string {
	return path.isAbsolute(changeDirOrRelative)
		? changeDirOrRelative
		: path.join(root, changeDirOrRelative);
}

/** Make a discovered Change the active one. */
export async function activateAbapChange(
	root: string,
	relativeDir: string,
): Promise<AbapChange | undefined> {
	const changeDir = resolveChangeDir(root, relativeDir);
	try {
		const change = JSON.parse(
			await fs.readFile(path.join(changeDir, 'change.json'), 'utf8'),
		) as AbapChange;
		await setActiveChange(root, change.changeId, path.relative(root, changeDir));
		void vscode.window.showInformationMessage(`已切换到 ${change.changeId}。`);
		return change;
	} catch (error) {
		logger.warn('ABAP Document Space: failed to activate Change', error);
		void vscode.window.showErrorMessage('无法切换 Change，change.json 读取失败。');
		return undefined;
	}
}

/** Command handler — close a verified Change and write an archive summary. */
export async function archiveAbapChange(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await selectCurrentChange(root);
	if (!active) return;
	if (active.change.status !== 'verified') {
		void vscode.window.showWarningMessage('只有已验证（verified）的 Change 才能归档。');
		return;
	}
	const confirmation = await vscode.window.showQuickPick(['确认归档当前 Change', '取消'], {
		placeHolder: '归档后状态变为 archived，文档保留在文档空间中作为交付记录',
	});
	if (confirmation !== '确认归档当前 Change') return;
	const now = new Date().toISOString();
	const change: AbapChange = { ...active.change, status: 'archived', updatedAt: now };
	await updateChangeMetadata(active, change);
	await writeText(
		path.join(active.changeDir, 'archive.md'),
		`# Archive - ${active.change.workItemId} - ${active.change.changeId}\n\n` +
			`- Archived at: ${now}\n` +
			`- Module: ${active.change.module}\n` +
			`- Package: ${active.change.packageName ?? '(none)'}\n` +
			`- Transport: ${active.change.transportRequest ?? '(none)'}\n` +
			`- Validation: ${change.validationLevel ?? 'not-started'}\n` +
			`- Based on: ${active.change.basedOnChangeId ?? '(initial Change)'}\n\n` +
			'## Delivered Documents\n\n' +
			`- ${active.change.fsFile}\n- fs-analysis.md\n- clarification.md\n` +
			`- ${active.change.tsFile}\n- tasks.md\n- traceability.md\n- validation.md\n`,
	);
	void vscode.window.showInformationMessage(`${change.changeId} 已归档，交付记录写入 archive.md。`);
}
