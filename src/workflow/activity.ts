import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export async function appendActivity(
	changeDir: string,
	event: string,
	details: Record<string, unknown> = {},
): Promise<void> {
	await fs.appendFile(
		path.join(changeDir, 'activity.jsonl'),
		JSON.stringify({ at: new Date().toISOString(), event, ...details }) + '\n',
		'utf8',
	);
}
