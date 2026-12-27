import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { DOCUMENT_SPACE_DIR } from '../workflow/storage';

export type AbapChangeStatus =
	| 'needs-clarification'
	| 'business-approved'
	| 'ts-draft'
	| 'technical-review'
	| 'technical-approved'
	| 'implementation-approved'
	| 'implementing'
	| 'verifying'
	| 'verified'
	| 'archived';

export type AbapValidationLevel =
	| 'not-started'
	| 'document-verified'
	| 'static-verified'
	| 'syntax-verified'
	| 'activation-verified'
	| 'runtime-verified'
	| 'business-accepted';

export type TechnicalBasis = { kind: 'approved-spec'; version: string } | { kind: 'manual-fs' };

export interface AbapChange {
	technicalBasis?: TechnicalBasis;
	approvedTsHash?: string;
	systemId?: string;
	changeId: string;
	module: string;
	packageName?: string;
	workItemId: string;
	workItemTitle: string;
	status: AbapChangeStatus;
	fsFile: string;
	tsFile: string;
	createdAt: string;
	updatedAt: string;
	transportRequest: string | null;
	validationLevel?: AbapValidationLevel;
	basedOnChangeId?: string;
	changeType?: 'initial' | 'enhancement';
	branch?: string;
}

export function safeSegment(value: string, fallback: string): string {
	const segment = value
		.trim()
		.replace(/[^a-zA-Z0-9._-]+/g, '-')
		.replace(/^-+|-+$/g, '');
	return segment || fallback;
}

export function utcStamp(): string {
	return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
}

export function clarificationTemplate(change: AbapChange): string {
	return (
		`# Clarification - ${change.workItemId} - ${change.changeId}\n\n` +
		'请将每个问题带回业务顾问确认。未确认前不要批准 FS，也不要修改 SAP。\n\n' +
		'## Open Questions\n\n' +
		'- [ ] \n\n' +
		'## Confirmed Answers\n\n' +
		'- \n'
	);
}

export function analysisTemplate(change: AbapChange): string {
	return (
		`# FS Analysis - ${change.workItemId} - ${change.changeId}\n\n` +
		'## Summary\n\n' +
		'## Functional Requirements\n\n' +
		'- FR-001: \n\n' +
		'## Inputs and Outputs\n\n' +
		'## Cross-system terminology and evidence\n\n' +
		'| Source context | Observable event | Target meaning | What it does not prove | Source / confirmation |\n' +
		'| --- | --- | --- | --- | --- |\n\n' +
		'## Business Rules\n\n' +
		'## Exception Scenarios\n\n' +
		'## Confirmed acceptance scenarios\n\n' +
		'| Case ID | Given | When | Then / must not happen | Confirmed by / source | Test evidence |\n' +
		'| --- | --- | --- | --- | --- | --- |\n\n' +
		'Unresolved decisions belong in clarification.md, not in expected outcomes.\n\n' +
		'## Affected Module\n\n' +
		`## Review notes\n\nRecord findings from the original functional specification.\n`
	);
}

export function tsTemplate(change: AbapChange): string {
	return (
		`# Technical Specification - ${change.workItemId} - ${change.changeId}\n\n` +
		`Source FS: ${change.fsFile}\n\n` +
		'## Technical Approach\n\n' +
		'## ABAP Objects\n\n' +
		'- Class: \n- Interface: \n- DDIC/CDS: \n\n' +
		'## APIs and Integrations\n\n' +
		'## Authorization, Locking, and Error Handling\n\n' +
		'## Activation Order\n\n' +
		'## Test Plan\n\n' +
		'## Acceptance Mapping\n'
	);
}

export function tasksTemplate(change: AbapChange): string {
	return (
		`# ABAP Tasks - ${change.workItemId} - ${change.changeId}\n\n` +
		'- [ ] TASK-001 Read existing SAP objects and confirm the design\n' +
		'- [ ] TASK-002 Implement the approved TS changes\n' +
		'- [ ] TASK-003 Run syntax checks and ABAP Unit\n' +
		'- [ ] TASK-004 Activate objects in dependency order\n' +
		'- [ ] TASK-005 Verify acceptance scenarios and update traceability\n'
	);
}

interface FsChangeInput {
	module: string;
	packageName: string;
	workItemId: string;
	workItemTitle?: string;
	changeId?: string;
	sourcePath: string;
	sourceContent: Buffer;
}

export async function createFsChange(root: string, input: FsChangeInput) {
	const module = safeSegment(input.module, 'GENERAL').toUpperCase();
	const packageName = input.packageName.trim();
	if (!packageName || !input.workItemId.trim())
		throw new Error('Package and work item are required.');
	const packageFolder = safeSegment(packageName, 'PACKAGE').toUpperCase();
	const workItemId = safeSegment(input.workItemId, 'WORK-ITEM').toUpperCase();
	const workItemTitle = input.workItemTitle?.trim() || workItemId;
	const defaultId = `CHG-${utcStamp()}`;
	const changeId = safeSegment(input.changeId ?? defaultId, defaultId);
	const segments = [module, packageFolder, workItemId, changeId];
	if (segments.some((segment) => segment === '.' || segment === '..'))
		throw new Error('Invalid Change path segment.');
	const parent = path.join(
		root,
		DOCUMENT_SPACE_DIR,
		'modules',
		module,
		'packages',
		packageFolder,
		'changes',
		workItemId,
	);
	const changeDir = path.join(parent, changeId);
	const sourceName = `fs-source${path.extname(input.sourcePath).toLowerCase() || '.md'}`;
	await fs.mkdir(parent, { recursive: true });
	await fs.mkdir(changeDir).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'EEXIST') throw new Error(`Change ${changeId} 已存在，未覆盖现有文档。`);
		throw error;
	});
	const writeText = (file: string, text: string) => fs.writeFile(file, text, 'utf8');
	try {
		await fs.writeFile(path.join(changeDir, sourceName), input.sourceContent);
		const now = new Date().toISOString();
		const change: AbapChange = {
			changeId,
			module,
			packageName,
			workItemId,
			workItemTitle,
			status: 'needs-clarification',
			fsFile: sourceName,
			tsFile: 'ts.md',
			createdAt: now,
			updatedAt: now,
			transportRequest: null,
			validationLevel: 'not-started',
			changeType: 'initial',
		};
		await writeText(path.join(changeDir, 'fs-analysis.md'), analysisTemplate(change));
		await writeText(path.join(changeDir, 'clarification.md'), clarificationTemplate(change));
		await writeText(path.join(changeDir, 'ts.md'), tsTemplate(change));
		await writeText(path.join(changeDir, 'tasks.md'), tasksTemplate(change));
		await writeText(
			path.join(changeDir, 'traceability.md'),
			`# Traceability - ${workItemId} - ${changeId}\n\n| FS requirement | TS section | ABAP object | Test | Status |\n| --- | --- | --- | --- | --- |\n`,
		);
		await writeText(
			path.join(changeDir, 'validation.md'),
			`# Validation - ${workItemId} - ${changeId}\n\n- Status: not-started\n- Evidence level: not-started\n`,
		);
		await writeText(path.join(changeDir, 'change.json'), JSON.stringify(change, null, 2) + '\n');
		return { change, changeDir };
	} catch (error) {
		await fs.rm(changeDir, { recursive: true, force: true });
		throw error;
	}
}
