import { pendingAcceptanceRules, readAcceptanceRules } from '../../core/ruleAcceptance';
import { inspectChange } from '../../core/workspace';
import type { TechnicalBasis } from '../../core/change';
import { currentSpecApproval, listSpecDocuments } from '../../core/spec';
import { localWorkspaceFolder, workspaceRoot } from '../workspace';
import { hasAcceptedEvidence } from '../acceptance';
import { sourceEvidenceBlock } from '../sourceEvidence';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
	getActiveChange,
	listAbapChanges,
	readClarificationState,
	type AbapChange,
	type AbapChangeStatus,
	type AbapValidationLevel,
} from '../documentSpace';

/**
 * ABAP Workbench state model.
 *
 * Turns the on-disk document space into a single snapshot the webview can
 * render: where the active Change stands, which document is missing, what
 * blocks the next workflow action, and which single action to take next.
 *
 */

export type WorkbenchActionId =
	| 'selectLocalRoot'
	| 'import'
	| 'createEnhancement'
	| 'approveFs'
	| 'approveSpec'
	| 'runFsAnalysis'
	| 'runTsAnalysis'
	| 'generateTs'
	| 'approveTs'
	| 'approveImplementation'
	| 'implement'
	| 'implementAdt'
	| 'verify'
	| 'markVerified'
	| 'archive'
	| 'setTransport'
	| 'setSystem'
	| 'scanSource'
	| 'setPackage'
	| 'setIdentity'
	| 'refresh';

export interface WorkbenchAction {
	id: WorkbenchActionId;
	label: string;
	hint?: string;
	kind: 'primary' | 'secondary';
	enabled: boolean;
}

export interface WorkbenchDocument {
	key: string;
	label: string;
	/** File name relative to the Change directory. */
	file: string;
	/** Workspace-relative path used by the webview to open the document. */
	relativePath: string;
	exists: boolean;
	badge?: string;
}

export interface WorkbenchStep {
	status: AbapChangeStatus;
	label: string;
	state: 'done' | 'current' | 'pending';
}

export interface WorkbenchChangeEntry {
	changeId: string;
	module: string;
	packageName?: string;
	workItemId: string;
	workItemTitle: string;
	status: AbapChangeStatus;
	statusLabel: string;
	transportRequest: string | null;
	relativeDir: string;
	isActive: boolean;
}

export interface WorkbenchActiveChange {
	technicalBasis?: TechnicalBasis | null;
	evidenceReferences?: string[];
	systemId?: string;
	changeId: string;
	module: string;
	packageName?: string;
	workItemId: string;
	workItemTitle: string;
	status: AbapChangeStatus;
	statusLabel: string;
	validationLevel: AbapValidationLevel;
	validationLabel: string;
	transportRequest: string | null;
	basedOnChangeId?: string;
	changeType: string;
	branch?: string;
	relativeDir: string;
	updatedAt: string;
}

export interface WorkbenchState {
	hasWorkspace: boolean;
	workspaceName?: string;
	active?: WorkbenchActiveChange;
	steps: WorkbenchStep[];
	documents: WorkbenchDocument[];
	blockers: string[];
	primary?: WorkbenchAction;
	secondary: WorkbenchAction[];
	aiActions?: WorkbenchAction[];
	aiStage?: 'FS' | 'TS' | 'ABAP';
	approvedSpecVersion?: string;
	changes: WorkbenchChangeEntry[];
	totalChanges: number;
}

/** The workflow order used to render the progress trail. */
const STATUS_FLOW: readonly { status: AbapChangeStatus; label: string }[] = [
	{ status: 'needs-clarification', label: '澄清需求' },
	{ status: 'business-approved', label: 'FS 已批准' },
	{ status: 'ts-draft', label: 'TS 草稿' },
	{ status: 'technical-review', label: '技术评审' },
	{ status: 'technical-approved', label: 'TS 已批准' },
	{ status: 'implementation-approved', label: '实现已批准' },
	{ status: 'implementing', label: 'SAP 实施' },
	{ status: 'verifying', label: '验证' },
	{ status: 'verified', label: '已验证' },
	{ status: 'archived', label: '已归档' },
];

const STATUS_LABELS: Record<AbapChangeStatus, string> = Object.fromEntries(
	STATUS_FLOW.map((step) => [step.status, step.label]),
) as Record<AbapChangeStatus, string>;

const VALIDATION_LABELS: Record<AbapValidationLevel, string> = {
	'not-started': '未验证',
	'document-verified': '文档已核',
	'static-verified': '静态检查已过',
	'syntax-verified': '语法检查已过',
	'activation-verified': '激活已确认',
	'runtime-verified': '运行时已确认',
	'business-accepted': '业务已验收',
};

const DOCUMENT_DEFINITIONS: readonly {
	key: string;
	label: string;
	file: keyof AbapChange | string;
}[] = [
	{ key: 'fs', label: 'FS 原文', file: 'fsFile' },
	{ key: 'analysis', label: 'FS 分析', file: 'fs-analysis.md' },
	{ key: 'clarification', label: '澄清问题', file: 'clarification.md' },
	{ key: 'ts', label: '技术方案 TS', file: 'tsFile' },
	{ key: 'tasks', label: '任务清单', file: 'tasks.md' },
	{ key: 'traceability', label: '需求追踪', file: 'traceability.md' },
	{ key: 'validation', label: '验证证据', file: 'validation.md' },
];

export async function buildWorkbenchState(): Promise<WorkbenchState> {
	const root = workspaceRoot();
	if (!root) {
		return {
			hasWorkspace: false,
			steps: [],
			documents: [],
			blockers: ['选择一个本地文件夹，用于保存规格文档和 Change 记录。'],
			primary: {
				id: 'selectLocalRoot',
				label: '选择本地 Change 目录',
				kind: 'primary',
				enabled: true,
			},
			secondary: [],
			changes: [],
			totalChanges: 0,
		};
	}

	const workspaceName = localWorkspaceFolder()?.name ?? path.basename(root);
	const [active, changes] = await Promise.all([getActiveChange(root), listAbapChanges(root)]);

	const entries: WorkbenchChangeEntry[] = changes.map((entry) => ({
		changeId: entry.change.changeId,
		module: entry.change.module,
		packageName: entry.change.packageName,
		workItemId: entry.change.workItemId,
		workItemTitle: entry.change.workItemTitle,
		status: entry.change.status,
		statusLabel: STATUS_LABELS[entry.change.status] ?? entry.change.status,
		transportRequest: entry.change.transportRequest ?? null,
		relativeDir: entry.relativeDir,
		isActive: entry.change.changeId === active?.change.changeId,
	}));

	if (!active) {
		return {
			hasWorkspace: true,
			workspaceName,
			steps: [],
			documents: [],
			blockers: [
				changes.length > 0
					? '文档空间里已有 Change，但还没有活动的 Change。请在下方列表中选择一个。'
					: '还没有任何 Change。可导入 FS 文档，或打开已有 ABAP 文件扫描代码差异。',
			],
			primary: {
				id: 'import',
				label: '导入 FS 文档',
				hint: '选择 FS（docx / pdf / md）并创建 Change',
				kind: 'primary',
				enabled: true,
			},
			secondary: buildSecondaryActions(false),
			changes: entries,
			totalChanges: entries.length,
		};
	}

	const { change, changeDir } = active;
	const summary = await inspectChange({
		change,
		changeDir,
		relativeDir: path.relative(root, changeDir),
	});
	const [documents, clarification, validationText, specs] = await Promise.all([
		buildDocuments(root, changeDir, change),
		readClarificationState(changeDir),
		readTextFile(path.join(changeDir, 'validation.md')),
		listSpecDocuments(changeDir),
	]);
	for (const spec of specs) {
		documents.push({
			key: spec.version,
			label: `Spec ${spec.version.slice(0, 12)}`,
			file: spec.draft,
			relativePath: path.relative(root, path.join(changeDir, spec.draft)),
			exists: true,
			badge: spec.approval ? '已批准' : '草稿',
		});
		if (spec.approval) {
			documents.push({
				key: spec.version + '-approval',
				label: `审批记录 ${spec.version.slice(0, 12)}`,
				file: spec.approval,
				relativePath: path.relative(root, path.join(changeDir, spec.approval)),
				exists: true,
			});
		}
	}
	const inTs = change.status === 'ts-draft' || change.status === 'technical-review';
	const inFs = change.status === 'needs-clarification' || change.status === 'business-approved';
	const canGenerate =
		change.status === 'implementing' && change.technicalBasis?.kind === 'approved-spec';
	const aiActions: WorkbenchAction[] = inTs
		? [{ id: 'runTsAnalysis', label: '分析 TS', enabled: true, kind: 'secondary' }]
		: inFs && documents.some((doc) => doc.key === 'fs' && doc.exists)
			? [{ id: 'runFsAnalysis', label: '解析 FS', enabled: true, kind: 'secondary' }]
			: [];
	if (canGenerate)
		aiActions.push({
			id: 'implementAdt',
			label: '按 Spec 生成改动',
			enabled: true,
			kind: 'secondary',
		});
	if ((inFs || inTs) && specs.some((spec) => !spec.approval)) {
		aiActions.push({
			id: 'approveSpec',
			label: '批准 Spec 版本',
			enabled: true,
			kind: 'secondary',
		});
	}
	const approvedSpecVersion = await currentSpecApproval(changeDir);
	const rules =
		change.status === 'verifying' ? await readAcceptanceRules(changeDir, change) : undefined;
	const blockers = computeBlockers(change, clarification, validationText, approvedSpecVersion);
	if (rules) {
		const pending = pendingAcceptanceRules(validationText ?? '', rules);
		if (pending.length) blockers.push(`待完成业务验收的规则：${pending.join('、')}`);
	}
	const sourceBlock = await sourceEvidenceBlock(root, changeDir);
	if (sourceBlock) blockers.push(sourceBlock);

	return {
		hasWorkspace: true,
		workspaceName,
		active: {
			technicalBasis: summary.technicalBasis,
			evidenceReferences: summary.evidenceReferences,
			systemId: change.systemId,
			changeId: change.changeId,
			module: change.module,
			packageName: change.packageName,
			workItemId: change.workItemId,
			workItemTitle: change.workItemTitle,
			status: change.status,
			statusLabel: STATUS_LABELS[change.status] ?? change.status,
			validationLevel: change.validationLevel ?? 'not-started',
			validationLabel: VALIDATION_LABELS[change.validationLevel ?? 'not-started'],
			transportRequest: change.transportRequest ?? null,
			basedOnChangeId: change.basedOnChangeId,
			changeType: change.changeType ?? 'initial',
			branch: change.branch,
			relativeDir: path.relative(root, changeDir),
			updatedAt: change.updatedAt,
		},
		steps: buildSteps(change.status),
		documents,
		blockers,
		primary: buildPrimaryAction(change, clarification, approvedSpecVersion),
		approvedSpecVersion,
		secondary: [
			...buildSecondaryActions(true),
			...(['technical-approved', 'implementation-approved', 'implementing'].includes(change.status)
				? [{ id: 'approveTs', label: '重新批准 TS', kind: 'secondary', enabled: true } as const]
				: []),
		],
		aiActions,
		aiStage: inTs ? 'TS' : inFs ? 'FS' : canGenerate ? 'ABAP' : undefined,
		changes: entries,
		totalChanges: entries.length,
	};
}

function buildSteps(current: AbapChangeStatus): WorkbenchStep[] {
	const phases = [
		{ status: 'needs-clarification', label: '定义' },
		{ status: 'business-approved', label: '评审' },
		{ status: 'implementing', label: '实施' },
		{ status: 'verifying', label: '验收交付' },
	] as const;
	const currentIndex = STATUS_FLOW.findIndex((step) => step.status === current);
	const phaseIndex =
		phases.filter(
			(phase) => STATUS_FLOW.findIndex((step) => step.status === phase.status) <= currentIndex,
		).length - 1;
	return phases.map((phase, index) => ({
		...phase,
		state:
			index < phaseIndex || current === 'archived'
				? 'done'
				: index === phaseIndex
					? 'current'
					: 'pending',
	}));
}

async function buildDocuments(
	root: string,
	changeDir: string,
	change: AbapChange,
): Promise<WorkbenchDocument[]> {
	const definitions = [...DOCUMENT_DEFINITIONS];
	for (const [key, label, file] of [
		['sourceBaseline', '源码基线与哈希', 'source-baseline.json'],
		['sourceBefore', '修改前源码', 'source-before.abap'],
		['sourceAfter', '扫描时源码', 'source-after.abap'],
		['sourceDiff', '源码差异', 'source.diff'],
		['activity', '活动日志', 'activity.jsonl'],
		['tsAiDraft', 'AI 技术设计草稿', 'ts-ai-draft.md'],
	]) {
		if (await fileExists(path.join(changeDir, file))) definitions.push({ key, label, file });
	}
	const entries = await fs.readdir(changeDir, { withFileTypes: true });
	for (const entry of entries) {
		if (!entry.isDirectory() || !entry.name.startsWith('adt-implementation-')) continue;
		const file = path.join(entry.name, 'check.json');
		if (await fileExists(path.join(changeDir, file))) {
			definitions.push({
				key: entry.name,
				label: `ADT 检查记录 · ${entry.name.slice('adt-implementation-'.length)}`,
				file,
			});
			const saved = path.join(entry.name, 'saved.abap');
			if (await fileExists(path.join(changeDir, saved))) {
				definitions.push({ key: entry.name + '-saved', label: 'ADT 实际保存源码', file: saved });
				definitions.push({
					key: entry.name + '-diff',
					label: 'ADT 实际保存差异',
					file: path.join(entry.name, 'before.abap'),
				});
			}
		}
	}
	const hasDelta = await fileExists(path.join(changeDir, 'fs-delta.md'));
	if (hasDelta) {
		definitions.push({ key: 'delta', label: 'FS 增量', file: 'fs-delta.md' });
	}

	const documents: WorkbenchDocument[] = [];
	for (const definition of definitions) {
		const file = resolveDocumentFile(change, definition.file);
		if (!file) continue;
		const absolute = path.join(changeDir, file);
		const exists = await fileExists(absolute);
		documents.push({
			key: definition.key,
			label: definition.label,
			file,
			relativePath: path.relative(root, absolute),
			exists,
			badge: exists ? await readDocumentBadge(definition.key, absolute, changeDir) : undefined,
		});
	}
	return documents;
}

function resolveDocumentFile(change: AbapChange, file: string): string | undefined {
	if (file === 'fsFile') return change.fsFile || undefined;
	if (file === 'tsFile') return change.tsFile || 'ts.md';
	return file;
}

async function readDocumentBadge(
	key: string,
	absolute: string,
	changeDir: string,
): Promise<string | undefined> {
	if (key === 'clarification') {
		const { openQuestions } = await readClarificationState(changeDir);
		return openQuestions > 0 ? `${openQuestions} 待答` : '已澄清';
	}
	const content = await readTextFile(absolute);
	if (content === undefined) return undefined;
	if (key === 'tasks') {
		const total = (content.match(/^- \[[ xX]\]/gm) ?? []).length;
		const done = (content.match(/^- \[[xX]\]/gm) ?? []).length;
		return total > 0 ? `${done}/${total}` : undefined;
	}
	if (key === 'traceability') {
		const rows = content
			.split(/\r?\n/)
			.filter((line) => line.trim().startsWith('|') && !/^\|[\s|:-]+\|$/.test(line.trim()));
		return rows.length > 1 ? `${rows.length - 1} 项` : undefined;
	}
	if (key === 'validation') {
		const level = content.match(/^- Evidence level:\s*(.+)$/m)?.[1]?.trim();
		return level ? (VALIDATION_LABELS[level as AbapValidationLevel] ?? level) : undefined;
	}
	return undefined;
}

function computeBlockers(
	change: AbapChange,
	clarification: { openQuestions: number; confirmedAnswers: number },
	validationText: string | undefined,
	approvedSpecVersion?: string,
): string[] {
	const blockers: string[] = [];

	if (
		change.status === 'implementation-approved' ||
		(change.status === 'technical-approved' && change.technicalBasis?.kind === 'approved-spec')
	) {
		if (!change.packageName) {
			blockers.push('未设置 SAP Package（开始实施前必填）');
		} else if (change.packageName.toUpperCase() === '$TMP') {
			blockers.push('$TMP 仅用于临时实验，正式开发请设置正式 Package');
		}
		if (!change.transportRequest) {
			blockers.push('未关联 Transport Request（开始实施前必填）');
		}
	}
	if (change.status === 'needs-clarification') {
		if (clarification.openQuestions > 0) {
			blockers.push(`clarification.md 还有 ${clarification.openQuestions} 个问题未回答`);
		}
		if (clarification.confirmedAnswers === 0 && !approvedSpecVersion) {
			blockers.push('clarification.md 还没有确认答案，不能批准 FS');
		}
	}
	if (
		change.status === 'verifying' &&
		change.technicalBasis?.kind !== 'approved-spec' &&
		!hasAcceptedEvidence(validationText)
	) {
		blockers.push('validation.md 需要填写验收结果和证据引用');
	}
	return blockers;
}

function buildPrimaryAction(
	change: AbapChange,
	clarification: { openQuestions: number; confirmedAnswers: number },
	approvedSpecVersion?: string,
): WorkbenchAction | undefined {
	const writeReady =
		Boolean(change.transportRequest) &&
		Boolean(change.packageName) &&
		change.packageName?.toUpperCase() !== '$TMP';

	if (
		change.technicalBasis?.kind === 'approved-spec' &&
		(change.status === 'technical-approved' || change.status === 'implementation-approved')
	) {
		return {
			id: 'implementAdt',
			label: '按 Spec 生成改动',
			hint: '打开 ADT 对象，生成并审阅差异，再应用和检查。',
			kind: 'primary',
			enabled: writeReady,
		};
	}

	switch (change.status) {
		case 'needs-clarification': {
			const ready =
				clarification.openQuestions === 0 &&
				(clarification.confirmedAnswers > 0 || Boolean(approvedSpecVersion));
			return {
				id: 'approveFs',
				label: approvedSpecVersion ? '确认 FS，进入技术设计' : '批准 FS',
				hint: ready ? '确认业务规则后即可打开 TS 草稿' : '先完成 clarification.md',
				kind: 'primary',
				enabled: ready,
			};
		}
		case 'business-approved':
			return {
				id: 'generateTs',
				label: '打开 TS 草稿',
				hint: '打开技术方案并记录实施范围',
				kind: 'primary',
				enabled: true,
			};
		case 'ts-draft':
		case 'technical-review':
			return {
				id: 'approveTs',
				label: '批准 TS',
				hint: '确认技术方案后进入实现准备',
				kind: 'primary',
				enabled: true,
			};
		case 'technical-approved':
			return {
				id: 'approveImplementation',
				label: '批准实现',
				hint: '确认本次实施范围',
				kind: 'primary',
				enabled: true,
			};
		case 'implementation-approved':
			return {
				id: 'implement',
				label: '开始实施',
				hint: writeReady ? '将 Change 标记为实施中' : '需先补齐 Package 与 Transport',
				kind: 'primary',
				enabled: writeReady,
			};
		case 'implementing':
			return {
				id: 'verify',
				label: '进入验证',
				hint: '执行语法检查、ABAP Unit、激活与验收',
				kind: 'primary',
				enabled: true,
			};
		case 'verifying':
			return {
				id: 'markVerified',
				label: '标记已验证',
				hint: '需 validation.md 已记录运行时/业务验收证据',
				kind: 'primary',
				enabled: true,
			};
		case 'verified':
			return {
				id: 'archive',
				label: '归档交付',
				hint: '写入交付记录并结束本次开发',
				kind: 'primary',
				enabled: true,
			};
		case 'archived':
			return {
				id: 'createEnhancement',
				label: '创建增量 Change',
				hint: '本次已交付，新需求请基于它创建增量',
				kind: 'primary',
				enabled: true,
			};
		default:
			return undefined;
	}
}

function buildSecondaryActions(hasActive: boolean): WorkbenchAction[] {
	return [
		...(!localWorkspaceFolder()
			? [
					{
						id: 'selectLocalRoot',
						label: '更换本地 Change 目录',
						kind: 'secondary',
						enabled: true,
					} as const,
				]
			: []),
		{ id: 'import', label: '导入 FS 文档', kind: 'secondary', enabled: true },
		{
			id: 'createEnhancement',
			label: '创建增量 Change',
			kind: 'secondary',
			enabled: hasActive,
		},
		{ id: 'setSystem', label: '设置目标系统', kind: 'secondary', enabled: hasActive },
		{ id: 'scanSource', label: '扫描当前代码差异', kind: 'secondary', enabled: true },
		{ id: 'setPackage', label: '设置 SAP Package', kind: 'secondary', enabled: hasActive },
		{
			id: 'setTransport',
			label: '设置 Transport',
			kind: 'secondary',
			enabled: hasActive,
		},
		{
			id: 'setIdentity',
			label: '设置程序名/需求号',
			kind: 'secondary',
			enabled: hasActive,
		},
	];
}

async function readTextFile(filePath: string): Promise<string | undefined> {
	try {
		return await fs.readFile(filePath, 'utf8');
	} catch {
		return undefined;
	}
}

async function fileExists(filePath: string): Promise<boolean> {
	try {
		await fs.access(filePath);
		return true;
	} catch {
		return false;
	}
}
