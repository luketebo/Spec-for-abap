import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { readSpecDraft, recordSpecClarification } from '../../core/spec';

function escape(value: string): string {
	return value.replace(
		/[&<>]/g,
		(char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char] ?? char,
	);
}

export function renderSpecPreview(
	{ version, draft }: Awaited<ReturnType<typeof readSpecDraft>>,
	nonce: string,
	changes?: string,
): string {
	const rules = draft.rules
		.map(
			(rule) => `
		<li><h3>${escape(rule.id)}</h3><dl>
		<dt>触发条件</dt><dd>${escape(rule.condition)}</dd>
		<dt>预期行为</dt><dd>${escape(rule.expected)}</dd>
		<dt>验收场景</dt><dd>${escape(rule.acceptance)}</dd>
		<dt>原文引用</dt><dd><blockquote>${escape(rule.sourceQuote)}</blockquote></dd>
		<dt>业务理由原文</dt><dd>${rule.rationaleQuote ? `<blockquote>${escape(rule.rationaleQuote)}</blockquote>` : '本版未记录'}</dd>
		</dl></li>`,
		)
		.join('');
	const questions = draft.openQuestions
		.map(
			(question, index) =>
				`<li><p>${escape(question)}</p><button data-action="chat" data-index="${index}">在 Chat 中讨论</button> <button data-action="answer" data-index="${index}">记录确认答案</button></li>`,
		)
		.join('');
	return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
		<meta name="viewport" content="width=device-width, initial-scale=1">
		<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'">
		<title>Spec 评审</title>
		<style>
			body{max-width:56rem;margin:2rem auto;padding:0 1.5rem;font:var(--vscode-font-size)/1.6 var(--vscode-font-family)}
			ol,ul{padding-left:1.5rem} dt{font-weight:600} dd{margin:0 0 .65rem;white-space:pre-wrap;overflow-wrap:anywhere}
			button{margin:.25rem 0;padding:.3rem .65rem;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:1px solid transparent;cursor:pointer} button:disabled{opacity:.55}
			blockquote{border-left:2px solid var(--vscode-focusBorder);margin:0;padding-left:.8rem}
		</style>
		<main><h1>Spec 评审</h1><p>${escape(draft.changeId)} · ${escape(version.slice(0, 12))}</p>
		${changes ? `<p>${escape(changes)}</p>` : ''}
		<section><h2>业务规则</h2>${rules ? `<ol>${rules}</ol>` : '<p>本版未提取到业务规则。</p>'}</section>
		<section><h2>待澄清项</h2>${questions ? `<ul>${questions}</ul>` : '<p>本版未记录待澄清项。</p>'}</section>
		<p id="status" role="status"></p>
		<button data-action="revise">根据确认答案生成新版</button></main>
		<script nonce="${nonce}">
			const host = acquireVsCodeApi();
			const buttons = document.querySelectorAll('button[data-action]');
			for (const button of buttons) button.addEventListener('click', () => {
				for (const item of buttons) item.disabled = true;
				host.postMessage({ action: button.dataset.action, index: Number(button.dataset.index) });
			});
			window.addEventListener('message', ({ data }) => {
				document.getElementById('status').textContent = data.status;
				for (const item of buttons) item.disabled = false;
			});
		</script></html>`;
}

export async function openSpecPreview(
	file: string,
	revise: (file: string) => Promise<void>,
): Promise<void> {
	const spec = await readSpecDraft(file);
	const panel = vscode.window.createWebviewPanel(
		'specForAbap.specPreview',
		`Spec · ${spec.version.slice(0, 12)}`,
		vscode.ViewColumn.Active,
		{ enableScripts: true, localResourceRoots: [] },
	);
	let changes: string | undefined;
	const previousVersion = spec.snapshot.previousVersion;
	if (typeof previousVersion === 'string' && /^[a-f0-9]{64}$/.test(previousVersion)) {
		const previous = await readSpecDraft(
			path.join(path.dirname(file), previousVersion + '.draft.json'),
		).catch(() => undefined);
		if (previous) {
			const before = new Map(previous.draft.rules.map((rule) => [rule.id, JSON.stringify(rule)]));
			const after = new Map(spec.draft.rules.map((rule) => [rule.id, JSON.stringify(rule)]));
			const added = [...after.keys()].filter((id) => !before.has(id));
			const removed = [...before.keys()].filter((id) => !after.has(id));
			const changed = [...after.keys()].filter(
				(id) => before.has(id) && before.get(id) !== after.get(id),
			);
			changes = [
				`基于 Spec ${previousVersion.slice(0, 12)}。`,
				added.length ? `新增 ${added.join('、')}。` : '',
				changed.length ? `修改 ${changed.join('、')}。` : '',
				removed.length ? `移除 ${removed.join('、')}。` : '',
				`待澄清项 ${previous.draft.openQuestions.length} → ${spec.draft.openQuestions.length}。`,
			]
				.filter(Boolean)
				.join(' ');
		}
	}
	panel.webview.html = renderSpecPreview(spec, randomUUID(), changes);
	let busy = false;
	const listener = panel.webview.onDidReceiveMessage(async ({ action, index }) => {
		if (busy) return;
		busy = true;
		let status = '';
		try {
			const question = Number.isInteger(index) ? spec.draft.openQuestions[index] : undefined;
			if (action === 'chat' && question) {
				const query = [
					'帮助我澄清以下待确认的业务规则。根据 FS 提问并讨论，最终列出需要业务顾问确认的答案。',
					'Change：' + spec.draft.changeId,
					'Spec 版本：' + spec.version,
					'待澄清问题：' + question,
					'现有规则与引用：' + JSON.stringify(spec.draft.rules),
					'FS 原文：' + String(spec.snapshot.sourceText ?? ''),
				].join('\n\n');
				await vscode.commands.executeCommand('workbench.action.chat.open', {
					query,
					isPartialQuery: true,
				});
			} else if (action === 'answer' && question) {
				const answer = await vscode.window.showInputBox({
					title: '记录业务顾问确认的答案',
					prompt: question,
				});
				if (answer?.trim()) {
					await recordSpecClarification(file, index, answer);
					status = '确认答案已保存。可以继续澄清，或根据确认答案生成新版。';
				}
			} else if (action === 'revise') {
				await revise(file);
			}
		} catch (error) {
			status = error instanceof Error ? error.message : String(error);
		} finally {
			busy = false;
			void panel.webview.postMessage({ status });
		}
	});
	panel.onDidDispose(() => listener.dispose());
}
