import * as fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import * as path from 'node:path';
import type { AbapChange } from './change';
import { DOCUMENT_SPACE_DIR } from '../workflow/storage';

/** A Change discovered on disk inside the workspace document space. */
export interface AbapChangeListEntry {
	change: AbapChange;
	changeDir: string;
	relativeDir: string;
}

/**
 * List every Change in the document space, newest first.
 *
 * The tree is walked recursively instead of assuming a fixed depth so that
 * Changes created before packages / work items were introduced (legacy
 * `changes/<changeId>` layout) are still discovered.
 */
export async function listAbapChanges(root: string): Promise<AbapChangeListEntry[]> {
	const changeFiles = await findChangeMetadataFiles(
		path.join(root, DOCUMENT_SPACE_DIR, 'modules'),
		8,
	);
	const entries: AbapChangeListEntry[] = [];
	for (const changeFile of changeFiles) {
		try {
			const change = JSON.parse(await fs.readFile(changeFile, 'utf8')) as AbapChange;
			if (!change?.changeId) continue;
			const changeDir = path.dirname(changeFile);
			entries.push({ change, changeDir, relativeDir: path.relative(root, changeDir) });
		} catch {
			// Ignore unreadable or malformed Change metadata.
		}
	}
	return entries.sort((a, b) => (b.change.updatedAt ?? '').localeCompare(a.change.updatedAt ?? ''));
}

async function findChangeMetadataFiles(dir: string, maxDepth: number): Promise<string[]> {
	if (maxDepth < 0) return [];
	let entries: Dirent[];
	try {
		entries = await fs.readdir(dir, { withFileTypes: true });
	} catch {
		return [];
	}
	const found: string[] = [];
	for (const entry of entries) {
		const entryPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			found.push(...(await findChangeMetadataFiles(entryPath, maxDepth - 1)));
			continue;
		}
		if (entry.isFile() && entry.name === 'change.json') {
			found.push(entryPath);
		}
	}
	return found;
}

export async function inspectWorkspace(root: string, selector?: string) {
	const documentSpace = path.join(root, DOCUMENT_SPACE_DIR);
	const metadata = await fs.stat(documentSpace).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return undefined;
		throw error;
	});
	if (!metadata?.isDirectory()) throw new Error(`Spec Workspace not found: ${root}`);
	const entries = await listAbapChanges(root);
	const selected = selector
		? entries.filter(
				(entry) => entry.relativeDir === selector || entry.change.changeId === selector,
			)
		: entries;
	if (selector && selected.length !== 1) {
		throw new Error('Change not found or ambiguous. Use its workspace-relative directory.');
	}
	return { workspace: root, changes: await Promise.all(selected.map(inspectChange)) };
}

export async function inspectChange({ change, changeDir, relativeDir }: AbapChangeListEntry) {
	const validation = await fs
		.readFile(path.join(changeDir, 'validation.md'), 'utf8')
		.catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return '';
			throw error;
		});
	const evidenceReferences = [...validation.matchAll(/^- Evidence reference:[ \t]*(.+)$/gm)]
		.map((match) => match[1].trim())
		.filter(Boolean);
	return {
		changeId: change.changeId,
		workItemTitle: change.workItemTitle,
		status: change.status,
		relativeDir,
		technicalBasis: change.technicalBasis ?? null,
		fsFile: change.fsFile,
		tsFile: change.tsFile,
		transportRequest: change.transportRequest ?? null,
		evidenceReferences,
	};
}
