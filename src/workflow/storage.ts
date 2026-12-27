import * as path from 'node:path';

export const DOCUMENT_SPACE_DIR = '.spec-for-abap/document-space';

export function activeChangeFile(root: string): string {
	return path.join(root, DOCUMENT_SPACE_DIR, 'active-change.json');
}
