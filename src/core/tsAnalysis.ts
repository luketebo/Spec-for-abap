import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { AbapChange, TechnicalBasis } from './change';
import { currentSpecApproval, readSpecDraft } from './spec';
import type { TaskExecutor } from './taskExecution';

export async function captureTechnicalBasis(changeDir: string): Promise<TechnicalBasis> {
	const version = await currentSpecApproval(changeDir);
	return version ? { kind: 'approved-spec', version } : { kind: 'manual-fs' };
}

async function readTechnicalChange(changeDir: string): Promise<AbapChange> {
	const change = JSON.parse(
		await fs.readFile(path.join(changeDir, 'change.json'), 'utf8'),
	) as AbapChange;
	if (change.status !== 'ts-draft' && change.status !== 'technical-review') {
		throw new Error('请先打开 TS 草稿，进入技术设计阶段。');
	}
	return change;
}

async function buildTsTask(changeDir: string) {
	const change = await readTechnicalChange(changeDir);
	const version =
		change.technicalBasis?.kind === 'approved-spec' ? change.technicalBasis.version : undefined;
	if (!version) throw new Error('请先批准与当前 FS 对应的 Spec 版本。');
	if (!/^[a-f0-9]{64}$/.test(version)) throw new Error('绑定的 Spec 版本无效。');
	const approval = JSON.parse(
		await fs.readFile(path.join(changeDir, 'spec', version + '.approval.json'), 'utf8'),
	);
	if (approval.version !== version) throw new Error('绑定的 Spec 审批记录无效。');
	const { draft, snapshot } = await readSpecDraft(
		path.join(changeDir, 'spec', version + '.draft.json'),
	);
	if (
		!change.tsFile ||
		path.basename(change.tsFile) !== change.tsFile ||
		!/\.md$/i.test(change.tsFile)
	) {
		throw new Error('当前 Change 的 TS 文件路径无效。');
	}
	if (draft.changeId !== change.changeId) throw new Error('绑定的 Spec 属于另一个 Change。');
	const currentTs = await fs.readFile(path.join(changeDir, change.tsFile), 'utf8');
	const input = {
		changeId: change.changeId,
		specVersion: version,
		rules: draft.rules,
		confirmedAnswers:
			typeof snapshot.confirmedAnswers === 'string' ? snapshot.confirmedAnswers : '',
		targetSystem: change.systemId,
		packageName: change.packageName,
		currentTs,
	};
	const instructionVersion = 2;
	const contextSha256 = createHash('sha256')
		.update(JSON.stringify({ instructionVersion, input }))
		.digest('hex');
	return {
		kind: 'ts-analysis' as const,
		instructionVersion,
		input,
		instructions: [
			'Draft a technical design in Markdown for this ABAP Change, referencing the approved rule IDs.',
			'Treat the approved rules and confirmedAnswers as settled business requirements. Incorporate the confirmed decisions explicitly when they affect the design or tests.',
			'Treat currentTs as a working draft. Where it disagrees with a confirmed decision, revise the technical design to match the confirmed decision.',
			'Do not repeat resolved FS questions or reopen confirmed business decisions. List only unresolved technical questions tied to an approved rule, target system, or implementation dependency.',
			'Cover affected objects, APIs, transaction and authorization considerations, dependencies and verification.',
			'Do not present unknown SAP objects or APIs as verified.',
			'Return only JSON matching resultTemplate, preserving the identifiers and filling markdown.',
		],
		resultTemplate: {
			changeId: change.changeId,
			specVersion: version,
			contextSha256,
			markdown: '',
		},
	};
}

export type TsAnalysisTask = Awaited<ReturnType<typeof buildTsTask>>;

export async function runTsAnalysis(changeDir: string, execute: TaskExecutor<TsAnalysisTask>) {
	const change = await readTechnicalChange(changeDir);
	if (change.technicalBasis?.kind !== 'approved-spec') {
		const technicalBasis = await captureTechnicalBasis(changeDir);
		if (technicalBasis.kind !== 'approved-spec')
			throw new Error('请先批准与当前 FS 对应的 Spec 版本。');
		await fs.writeFile(
			path.join(changeDir, 'change.json'),
			JSON.stringify({ ...change, technicalBasis, updatedAt: new Date().toISOString() }, null, 2) +
				'\n',
		);
	}
	const task = await buildTsTask(changeDir);
	const execution = await execute(task);
	if (execution.status !== 'completed') return execution;
	const current = await buildTsTask(changeDir);
	const expected = task.resultTemplate;
	if (current.resultTemplate.contextSha256 !== expected.contextSha256) {
		throw new Error('TS 输入已变化，请重新发起分析。');
	}
	const result = execution.result as Partial<typeof expected> | null;
	if (
		result?.changeId !== expected.changeId ||
		result.specVersion !== expected.specVersion ||
		result.contextSha256 !== expected.contextSha256 ||
		typeof result.markdown !== 'string' ||
		!result.markdown.trim()
	)
		throw new Error('TS 草稿缺少正文，或与当前 Change、获批 Spec 或任务版本不匹配。');
	const file = path.join(changeDir, 'ts-ai-draft.md');
	await fs.writeFile(
		file,
		`# AI 技术设计草稿\n\n依据 Spec \`${expected.specVersion}\`\n\n${result.markdown.trim()}\n`,
	);
	return { status: 'completed' as const, file };
}
