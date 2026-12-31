import type { TaskExecutor } from './taskExecution';
import { execFile } from 'node:child_process';
import { fsAnalysisTask } from './fsAnalysisTask';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

interface Source {
	changeId: string;
	file: string;
	sha256: string;
}

export interface Rule {
	id: string;
	sourceQuote: string;
	rationaleQuote?: string;
	condition: string;
	expected: string;
	acceptance: string;
}

interface Draft {
	schemaVersion: 1;
	changeId: string;
	sourceSha256: string;
	contextSha256: string;
	rules: Rule[];
	openQuestions: string[];
}

const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const digest = /^[a-f0-9]{64}$/;
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

function record(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error('Expected a JSON object.');
	}
	return value as Record<string, unknown>;
}

function required(value: unknown, field: string): string {
	if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing ${field}.`);
	return value.trim();
}

async function readSource(changeDir: string): Promise<{ source: Source; bytes: Buffer }> {
	const change = record(JSON.parse(await fs.readFile(path.join(changeDir, 'change.json'), 'utf8')));
	const file = required(change.fsFile, 'fsFile');
	if (file === '.' || file === '..' || /[/\\]/.test(file)) throw new Error('Invalid FS filename.');
	const bytes = await fs.readFile(path.join(changeDir, file));
	return {
		source: { changeId: required(change.changeId, 'changeId'), file, sha256: hash(bytes) },
		bytes,
	};
}

async function readClarifications(changeDir: string) {
	const content = await fs
		.readFile(path.join(changeDir, 'clarification.md'), 'utf8')
		.catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return '';
			throw error;
		});
	const confirmed = /^## Confirmed Answers[ \t]*\r?\n/m.exec(content);
	// Keep multiline answers and ignore the blank bullet in the template.
	const answers = confirmed
		? content
				.slice(confirmed.index + confirmed[0].length)
				.split(/^## /m)[0]
				.trim()
		: '';
	return /^[-*]$/.test(answers) ? '' : answers;
}

export class FsTextRequiredError extends Error {
	constructor() {
		super('Missing FS text (provide an extracted UTF-8 text file for Word or PDF).');
	}
}

async function extractDocx(bytes: Buffer): Promise<string | undefined> {
	if (process.platform !== 'darwin') return undefined;
	return new Promise((resolve) => {
		const child = execFile(
			'/usr/bin/textutil',
			['-convert', 'txt', '-format', 'docx', '-stdin', '-stdout'],
			{ timeout: 10_000, maxBuffer: 16 * 1024 * 1024 },
			(error, stdout) => resolve(error ? undefined : stdout),
		);
		child.stdin?.on('error', () => {});
		child.stdin?.end(bytes);
	});
}

export async function exportSpecTask(changeDir: string, transcription?: string) {
	const { source, bytes } = await readSource(changeDir);
	const isText = /\.(md|txt)$/i.test(source.file);
	const sourceText = isText
		? new TextDecoder('utf-8', { fatal: true }).decode(bytes)
		: (transcription ?? (/\.docx$/i.test(source.file) ? await extractDocx(bytes) : undefined));
	if (!sourceText?.trim()) throw new FsTextRequiredError();
	const readableText = sourceText.trim();
	const confirmedAnswers = await readClarifications(changeDir);
	return {
		...fsAnalysisTask,
		source,
		sourceText: readableText,
		confirmedAnswers,
		resultTemplate: {
			schemaVersion: 1,
			changeId: source.changeId,
			sourceSha256: source.sha256,
			contextSha256: hash(json([readableText, confirmedAnswers])),
			rules: [
				{
					id: 'R-001',
					sourceQuote: '<exact quotation>',
					rationaleQuote: '<exact business reason quotation, omit if unknown>',
					condition: '<trigger or condition>',
					expected: '<expected behavior>',
					acceptance: '<test scenario>',
				},
			],
			openQuestions: [],
		},
	};
}

export type FsAnalysisTask = Awaited<ReturnType<typeof exportSpecTask>> & {
	previousDraft?: Draft & { version: string };
};

export async function runFsAnalysis(
	changeDir: string,
	execute: TaskExecutor<FsAnalysisTask>,
	transcription?: string,
	previous?: Awaited<ReturnType<typeof readSpecDraft>>,
) {
	const task = await exportSpecTask(changeDir, transcription);
	const execution = await execute(
		previous
			? {
					...task,
					previousDraft: { version: previous.version, ...previous.draft },
				}
			: task,
	);
	if (execution.status !== 'completed') return execution;
	return {
		status: 'completed' as const,
		draft: await importSpecDraft(changeDir, execution.result, transcription, previous?.version),
	};
}

function parseDraft(input: unknown): Draft {
	const result = record(input);
	if (
		result.schemaVersion !== 1 ||
		!Array.isArray(result.rules) ||
		!Array.isArray(result.openQuestions)
	) {
		throw new Error('Expected a version 1 spec result with rules and openQuestions arrays.');
	}
	const ids = new Set<string>();
	const rules = result.rules.map((item: unknown): Rule => {
		const rule = record(item);
		const id = required(rule.id, 'rule ID');
		if (ids.has(id)) throw new Error(`Duplicate rule ID: ${id}`);
		ids.add(id);
		return {
			id,
			sourceQuote: required(rule.sourceQuote, 'source quote'),
			condition: required(rule.condition, 'condition'),
			expected: required(rule.expected, 'expected behavior'),
			acceptance: required(rule.acceptance, 'acceptance scenario'),
			...(rule.rationaleQuote === undefined
				? {}
				: { rationaleQuote: required(rule.rationaleQuote, 'rationale quote') }),
		};
	});
	return {
		schemaVersion: 1,
		changeId: required(result.changeId, 'changeId'),
		sourceSha256: required(result.sourceSha256, 'sourceSha256'),
		contextSha256: required(result.contextSha256, 'contextSha256'),
		rules,
		openQuestions: result.openQuestions.map((question: unknown) =>
			required(question, 'open question'),
		),
	};
}

async function saveOnce(file: string, contents: string): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
	try {
		await fs.writeFile(temp, contents, { flag: 'wx' });
		await fs.link(temp, file);
	} finally {
		await fs.rm(temp, { force: true });
	}
}

const analysisStart = '<!-- spec-for-abap:analysis:start -->';
const analysisEnd = '<!-- spec-for-abap:analysis:end -->';

async function updateFsAnalysis(
	changeDir: string,
	version: string,
	draft: Draft,
	backfill = false,
) {
	const file = path.join(changeDir, 'fs-analysis.md');
	const content = await fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return '# FS Analysis\n';
		throw error;
	});
	const start = content.indexOf(analysisStart);
	const end = content.indexOf(analysisEnd, Math.max(0, start));
	if (backfill && start !== -1) return;
	if ((start === -1) !== (end === -1)) throw new Error('FS 分析文档中的生成区块标记不完整。');
	const inline = (value: string) =>
		value
			.replace(/\s+/g, ' ')
			.replace(/[&<>]/g, (char) => (char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;'));
	const lines = [
		analysisStart,
		'## 最新 AI 分析',
		'',
		`Spec 草稿：[${version.slice(0, 12)}](spec/${version}.draft.json)`,
		'',
		'### 业务规则',
		'',
		...draft.rules.flatMap((rule) => [
			`#### ${inline(rule.id)}`,
			`- 触发条件：${inline(rule.condition)}`,
			`- 预期行为：${inline(rule.expected)}`,
			`- 原文引用：${inline(rule.sourceQuote)}`,
			`- 业务理由原文：${rule.rationaleQuote ? inline(rule.rationaleQuote) : '本版未记录'}`,
			`- 验收场景：${inline(rule.acceptance)}`,
			'',
		]),
		'### 待澄清项',
		'',
		...(draft.openQuestions.length
			? draft.openQuestions.map((question) => '- ' + inline(question))
			: ['本版未记录待澄清项。']),
		'',
		analysisEnd,
	];
	const eol = content.match(/\r\n|\n/)?.[0] ?? '\n';
	const section = lines.join(eol);
	const firstLineEnd = content.indexOf('\n') + 1;
	const next =
		start === -1
			? content.slice(0, firstLineEnd) + eol + section + eol + content.slice(firstLineEnd)
			: content.slice(0, start) + section + content.slice(end + analysisEnd.length);
	if (next === content) return;
	const temp = path.join(changeDir, `.fs-analysis-${randomUUID()}.tmp`);
	try {
		await fs.writeFile(temp, next, { flag: 'wx' });
		await fs.rename(temp, file);
	} finally {
		await fs.rm(temp, { force: true });
	}
}

export async function backfillFsAnalysis(changeDir: string): Promise<void> {
	const versions = await Promise.all(
		(await listSpecDocuments(changeDir)).map(async ({ draft }) => {
			const file = path.join(changeDir, draft);
			return { file, savedAt: (await fs.stat(file)).mtimeMs };
		}),
	);
	const latest = versions.sort((a, b) => b.savedAt - a.savedAt)[0];
	if (!latest) return;
	const { version, draft } = await readSpecDraft(latest.file);
	await updateFsAnalysis(changeDir, version, draft, true);
}

export async function importSpecDraft(
	changeDir: string,
	result: unknown,
	transcription?: string,
	previousVersion?: string,
) {
	const task = await exportSpecTask(changeDir, transcription);
	const draft = parseDraft(result);
	if (draft.changeId !== task.source.changeId || draft.sourceSha256 !== task.source.sha256) {
		throw new Error('The result refers to a different Change or FS version.');
	}
	if (draft.contextSha256 !== task.resultTemplate.contextSha256) {
		throw new Error('FS text or confirmed answers have changed. Export a new task.');
	}
	for (const rule of draft.rules) {
		if (
			!task.sourceText.includes(rule.sourceQuote) &&
			!task.confirmedAnswers.includes(rule.sourceQuote)
		)
			throw new Error(`Source quote not found for ${rule.id}.`);
		if (
			rule.rationaleQuote &&
			!task.sourceText.includes(rule.rationaleQuote) &&
			!task.confirmedAnswers.includes(rule.rationaleQuote)
		)
			throw new Error(`Rationale quote not found for ${rule.id}.`);
	}
	const contents = json({
		source: task.source,
		sourceText: task.sourceText,
		confirmedAnswers: task.confirmedAnswers,
		previousVersion,
		draft,
	});
	const version = hash(contents);
	const file = path.join(changeDir, 'spec', version + '.draft.json');
	try {
		await saveOnce(file, contents);
	} catch (error) {
		if (
			(error as NodeJS.ErrnoException).code !== 'EEXIST' ||
			(await fs.readFile(file, 'utf8')) !== contents
		)
			throw error;
	}
	await updateFsAnalysis(changeDir, version, draft);
	return { version, file };
}

export async function readSpecDraft(file: string) {
	const version = path.basename(file, '.draft.json');
	if (!digest.test(version)) throw new Error('Invalid Spec draft filename.');
	const contents = await fs.readFile(file, 'utf8');
	if (hash(contents) !== version)
		throw new Error('The draft contents no longer match the version.');
	const snapshot = record(JSON.parse(contents));
	return { version, snapshot, draft: parseDraft(snapshot.draft) };
}

export async function recordSpecClarification(file: string, questionIndex: number, answer: string) {
	const { version, draft } = await readSpecDraft(file);
	const question = draft.openQuestions[questionIndex];
	if (!question) throw new Error('找不到这条待澄清问题。');
	const changeDir = path.dirname(path.dirname(file));
	const { source } = await readSource(changeDir);
	if (source.changeId !== draft.changeId || source.sha256 !== draft.sourceSha256) {
		throw new Error('FS 已变化，请先根据当前 FS 重新解析。');
	}
	const clarification = path.join(changeDir, 'clarification.md');
	const content = await fs.readFile(clarification, 'utf8');
	const heading = /^## Confirmed Answers[ \t]*\r?$/m;
	const line = `- 问题：${question.replace(/\s+/g, ' ')} 答复：${required(answer, 'answer').replace(/[\r\n]+/g, ' ')}（Spec ${version.slice(0, 12)}）`;
	if (content.split(/\r?\n/).includes(line)) return;
	const updated = heading.test(content)
		? content.replace(heading, (header) => `${header.trimEnd()}\n\n${line}`)
		: `${content.trimEnd()}\n\n## Confirmed Answers\n\n${line}\n`;
	await fs.writeFile(clarification, updated, 'utf8');
}

export async function approveSpec(changeDir: string, version: string, reviewer: string) {
	if (!digest.test(version)) throw new Error('Expected a full Spec version hash.');
	const name = required(reviewer, 'reviewer');
	const { snapshot, draft } = await readSpecDraft(
		path.join(changeDir, 'spec', version + '.draft.json'),
	);
	const { source } = await readSource(changeDir);
	if (draft.changeId !== source.changeId || draft.sourceSha256 !== source.sha256) {
		throw new Error('The FS has changed since this draft was created.');
	}
	if (
		draft.contextSha256 !== hash(json([snapshot.sourceText, await readClarifications(changeDir)]))
	) {
		throw new Error('Confirmed answers have changed since this draft was created.');
	}
	if (!draft.rules.length || draft.openQuestions.length) {
		throw new Error('Approval requires at least one rule and all questions resolved.');
	}
	const approvalFile = path.join(changeDir, 'spec', version + '.approval.json');
	const approval = { version, source, reviewer: name, approvedAt: new Date().toISOString() };
	try {
		await saveOnce(approvalFile, json(approval));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST')
			throw new Error('This Spec version is already approved.');
		throw error;
	}
	return approval;
}

export async function listSpecDocuments(changeDir: string) {
	const files: string[] = await fs
		.readdir(path.join(changeDir, 'spec'))
		.catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return [];
			throw error;
		});
	return files
		.filter((file) => /^[a-f0-9]{64}\.draft\.json$/.test(file))
		.map((file) => {
			const version = file.slice(0, 64);
			const approval = version + '.approval.json';
			return {
				version,
				draft: 'spec/' + file,
				approval: files.includes(approval) ? 'spec/' + approval : undefined,
			};
		});
}

export async function currentSpecApproval(changeDir: string): Promise<string | undefined> {
	const approved = (await listSpecDocuments(changeDir)).flatMap((spec) =>
		spec.approval ? [{ ...spec, approval: spec.approval }] : [],
	);
	if (!approved.length) return undefined;
	const [{ source }, answers] = await Promise.all([
		readSource(changeDir),
		readClarifications(changeDir),
	]).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return [{ source: undefined }, ''] as const;
		throw error;
	});
	if (!source) return undefined;
	let current: { version: string; approvedAt: number } | undefined;
	for (const spec of approved) {
		const contents = await fs.readFile(path.join(changeDir, spec.draft), 'utf8');
		if (hash(contents) !== spec.version) continue;
		const snapshot = record(JSON.parse(contents));
		const draft = parseDraft(snapshot.draft);
		if (
			draft.changeId !== source.changeId ||
			draft.sourceSha256 !== source.sha256 ||
			draft.contextSha256 !== hash(json([snapshot.sourceText, answers]))
		)
			continue;
		const approval = record(
			JSON.parse(await fs.readFile(path.join(changeDir, spec.approval), 'utf8')),
		);
		if (approval.version !== spec.version || typeof approval.approvedAt !== 'string') continue;
		const approvedAt = Date.parse(approval.approvedAt);
		if (Number.isFinite(approvedAt) && (!current || approvedAt > current.approvedAt)) {
			current = { version: spec.version, approvedAt };
		}
	}
	return current?.version;
}
