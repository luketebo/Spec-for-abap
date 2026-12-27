import { randomBytes } from 'node:crypto';
import { getAbapWorkbenchScript } from './script';
import type { WorkbenchState } from './state';
import { getAbapWorkbenchStyle } from './style';

const PANEL_TITLE = 'Spec for ABAP';

export function getAbapWorkbenchHtml(state: WorkbenchState): string {
	const nonce = createNonce();
	const csp = [
		"default-src 'none'",
		`style-src 'nonce-${nonce}'`,
		`script-src 'nonce-${nonce}'`,
	].join('; ');

	return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="${csp}">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>${PANEL_TITLE}</title>
	<style nonce="${nonce}">${getAbapWorkbenchStyle()}</style>
</head>
<body>
	<main>
		<div id="root"></div>
		<div id="status" class="status" role="status" aria-live="polite"></div>
	</main>
	<script nonce="${nonce}">${getAbapWorkbenchScript(escapeScriptJson(state))}</script>
</body>
</html>`;
}

function createNonce(): string {
	return randomBytes(16).toString('base64');
}

function escapeScriptJson(value: unknown): string {
	return JSON.stringify(value)
		.replaceAll('<', '\\u003c')
		.replaceAll('\u2028', '\\u2028')
		.replaceAll('\u2029', '\\u2029');
}
