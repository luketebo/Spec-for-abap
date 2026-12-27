#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { approveSpec, exportSpecTask, importSpecDraft, listSpecDocuments } from './core/spec';

import { inspectWorkspace } from './core/workspace';
import { createFsChange } from './core/change';

const usage = `Usage:
  node out/cli.js init WORKSPACE FS_FILE MODULE PACKAGE WORK_ITEM [CHANGE_ID]
  node out/cli.js export CHANGE_DIR [FS_TEXT_FILE] > task.json
  node out/cli.js import CHANGE_DIR RESULT_JSON [FS_TEXT_FILE]
  node out/cli.js approve CHANGE_DIR SPEC_VERSION REVIEWER
  node out/cli.js list CHANGE_DIR
  node out/cli.js workspace WORKSPACE [CHANGE_ID_OR_RELATIVE_DIR]`;

async function main() {
	const [action, directory, input, extra, ...rest] = process.argv.slice(2);
	if (!action || action === '--help') {
		console.log(usage);
		return;
	}
	if (!directory || (action !== 'init' && rest.length)) throw new Error(usage);
	const changeDir = path.resolve(directory);
	let result;
	switch (action) {
		case 'init': {
			const [packageName, workItemId, changeId, ...unexpected] = rest;
			if (!input || !extra || !packageName || !workItemId || unexpected.length)
				throw new Error(usage);
			result = await createFsChange(changeDir, {
				sourcePath: input,
				sourceContent: await fs.readFile(input),
				module: extra,
				packageName,
				workItemId,
				changeId,
			});
			break;
		}
		case 'export':
			if (extra) throw new Error(usage);
			result = await exportSpecTask(
				changeDir,
				input ? await fs.readFile(input, 'utf8') : undefined,
			);
			break;
		case 'import':
			if (!input) throw new Error(usage);
			result = await importSpecDraft(
				changeDir,
				JSON.parse(await fs.readFile(input, 'utf8')),
				extra ? await fs.readFile(extra, 'utf8') : undefined,
			);
			break;
		case 'approve':
			if (!input || !extra) throw new Error(usage);
			result = await approveSpec(changeDir, input, extra);
			break;
		case 'workspace': {
			if (extra) throw new Error(usage);
			result = await inspectWorkspace(changeDir, input);
			break;
		}
		case 'list':
			if (input) throw new Error(usage);
			result = await listSpecDocuments(changeDir);
			break;
		default:
			throw new Error(usage);
	}
	console.log(JSON.stringify(result, null, 2));
}

void main().catch((error: Error) => {
	console.error(error.message);
	process.exitCode = 1;
});
