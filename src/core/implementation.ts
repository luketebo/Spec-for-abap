import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { AbapChange } from './change';
import { readSpecDraft } from './spec';
import type { TaskExecutor } from './taskExecution';

export const sourceHash = (text: string) => createHash('sha256').update(text).digest('hex');

export async function buildImplementationTask(changeDir: string, object: string, source: string) {
	const change = JSON.parse(
		await fs.readFile(path.join(changeDir, 'change.json'), 'utf8'),
	) as AbapChange;
	if (!['technical-approved', 'implementation-approved', 'implementing'].includes(change.status)) {
		throw new Error('请先批准技术设计。');
	}
	const version =
		change.technicalBasis?.kind === 'approved-spec' ? change.technicalBasis.version : '';
	if (!/^[a-f0-9]{64}$/.test(version)) throw new Error('请先将技术设计关联到获批 Spec。');
	if (
		!change.transportRequest ||
		!change.packageName ||
		change.packageName.toUpperCase() === '$TMP'
	) {
		throw new Error('请先设置正式 SAP Package 和 Transport Request。');
	}
	const approval = JSON.parse(
		await fs.readFile(path.join(changeDir, 'spec', version + '.approval.json'), 'utf8'),
	);
	if (approval.version !== version) throw new Error('绑定的 Spec 审批记录无效。');
	const { draft, snapshot } = await readSpecDraft(
		path.join(changeDir, 'spec', version + '.draft.json'),
	);
	if (draft.changeId !== change.changeId) throw new Error('绑定的 Spec 属于另一个 Change。');
	if (
		!change.tsFile ||
		path.basename(change.tsFile) !== change.tsFile ||
		!/\.md$/i.test(change.tsFile)
	) {
		throw new Error('当前 Change 的 TS 文件路径无效。');
	}
	const technicalDesign = await fs.readFile(path.join(changeDir, change.tsFile), 'utf8');
	if (!change.approvedTsHash || change.approvedTsHash !== sourceHash(technicalDesign)) {
		throw new Error('当前 TS 缺少匹配的审批版本。请重新批准 TS，再生成代码。');
	}
	const input = {
		changeId: change.changeId,
		specVersion: version,
		rules: draft.rules,
		confirmedAnswers:
			typeof snapshot.confirmedAnswers === 'string' ? snapshot.confirmedAnswers : '',
		technicalDesign,
		object,
		source,
		packageName: change.packageName,
		transportRequest: change.transportRequest,
		targetSystem: change.systemId,
	};
	return {
		kind: 'abap-implementation' as const,
		instructionVersion: 1,
		input,
		instructions: [
			'Produce a minimal ABAP change to this one existing ADT object, using the approved rules and technical design.',
			'Preserve unrelated code. Return the full revised source and the IDs of the implemented rules. If the design cannot be implemented in this object, explain the blocker and leave the source unchanged.',
			'Return only JSON matching resultTemplate. Keep contextSha256 intact.',
		],
		resultTemplate: {
			contextSha256: sourceHash(JSON.stringify(input)),
			source,
			ruleIds: [] as string[],
			summary: '',
		},
	};
}

type ImplementationTask = Awaited<ReturnType<typeof buildImplementationTask>>;

export async function runImplementationTask(
	changeDir: string,
	object: string,
	source: string,
	execute: TaskExecutor<ImplementationTask>,
) {
	const task = await buildImplementationTask(changeDir, object, source);
	const execution = await execute(task);
	if (execution.status !== 'completed') return execution;
	const result = execution.result as Partial<ImplementationTask['resultTemplate']> | null;
	if (
		result?.contextSha256 !== task.resultTemplate.contextSha256 ||
		typeof result.source !== 'string' ||
		!result.source.trim() ||
		typeof result.summary !== 'string'
	) {
		throw new Error('代码结果无效，或与当前 Spec、TS 和源码版本不匹配。');
	}
	if (result.source === source) throw new Error(result.summary.trim() || '没有生成代码改动。');
	const known = new Set(task.input.rules.map((rule) => rule.id));
	if (
		!Array.isArray(result.ruleIds) ||
		!result.ruleIds.length ||
		result.ruleIds.some((id) => !known.has(id))
	) {
		throw new Error('代码改动必须引用获批 Spec 中的规则编号。');
	}
	return {
		status: 'completed' as const,
		result: {
			contextSha256: result.contextSha256,
			source: result.source,
			ruleIds: [...new Set(result.ruleIds)],
			summary: result.summary.trim(),
			specVersion: task.input.specVersion,
		},
	};
}
