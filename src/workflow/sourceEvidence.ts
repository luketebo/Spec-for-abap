import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createHash } from 'node:crypto';

/** Detect a stale scan before approving its derived specification. */
export async function sourceEvidenceBlock(
	root: string,
	changeDir: string,
): Promise<string | undefined> {
	let text: string;
	try {
		text = await fs.readFile(path.join(changeDir, 'source-baseline.json'), 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
		throw error;
	}
	try {
		const evidence = JSON.parse(text) as {
			workspaceRelativePath?: string;
			beforeHash?: string;
			afterHash?: string;
		};
		if (!evidence.workspaceRelativePath || !evidence.beforeHash || !evidence.afterHash)
			return '扫描证据不完整，请重新扫描源码。';
		const source = path.resolve(root, evidence.workspaceRelativePath);
		const relative = path.relative(root, source);
		if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
			return '扫描源码路径超出工作区。';
		const hash = (value: string) => createHash('sha256').update(value).digest('hex');
		const before = await fs.readFile(path.join(changeDir, 'source-before.abap'), 'utf8');
		const after = await fs.readFile(path.join(changeDir, 'source-after.abap'), 'utf8');
		if (hash(before) !== evidence.beforeHash || hash(after) !== evidence.afterHash)
			return '源码快照已被修改，请恢复证据后重新扫描。';
		if (hash(await fs.readFile(source, 'utf8')) !== evidence.afterHash)
			return '源码在扫描后发生变化，请重新扫描并确认增量规格。';
		return undefined;
	} catch {
		return '无法读取扫描证据或源码，请恢复文件后重新扫描。';
	}
}
