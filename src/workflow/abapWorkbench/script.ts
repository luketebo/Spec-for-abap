import type { WorkbenchAction, WorkbenchActiveChange, WorkbenchState } from './state';

type Request =
	| { type: 'action'; id: string }
	| { type: 'openDocument'; relativePath: string }
	| { type: 'switchChange'; relativeDir: string };

type Response =
	| { type: 'state'; state: WorkbenchState }
	| { type: 'status'; text: string; isError?: boolean };

declare function acquireVsCodeApi(): { postMessage(message: Request): void };

// The webview runs this self-contained function inside the nonce-protected script.
function mountWorkbench(initial: WorkbenchState): void {
	const vscode = acquireVsCodeApi();
	const container = document.getElementById('root');
	const status = document.getElementById('status');
	if (!container || !status) return;
	const root = container;
	let state = initial;
	let busy = false;

	function escape(value: string): string {
		return value
			.replaceAll('&', '&amp;')
			.replaceAll('<', '&lt;')
			.replaceAll('>', '&gt;')
			.replaceAll('"', '&quot;')
			.replaceAll("'", '&#39;');
	}

	function actionButton(action: WorkbenchAction, primary = false): string {
		return `<button class="${primary ? 'primary' : 'secondary'}" data-action="${escape(action.id)}"${action.enabled ? '' : ' disabled'}>${escape(action.label)}</button>`;
	}

	function changeHeader(change: WorkbenchActiveChange): string {
		const fields = [
			['模块', change.module],
			['SAP 系统', change.systemId ?? '未设置'],
			['Package', change.packageName ?? '未设置'],
			[
				'TS 依据',
				change.technicalBasis?.kind === 'approved-spec'
					? `Spec ${change.technicalBasis.version.slice(0, 12)}`
					: change.technicalBasis?.kind === 'manual-fs'
						? '手工 FS'
						: undefined,
			],
			['Transport', change.transportRequest ?? '未设置'],
			['验收', change.validationLabel],
			['基线', change.basedOnChangeId],
			['分支', change.branch === 'not-created' ? undefined : change.branch],
		];
		return `<header class="change-header">
			<div class="header-line"><span class="identifier">${escape(change.changeId)}</span><span class="state-label">${escape(change.statusLabel)}</span></div>
			<h1>${escape(change.workItemTitle || change.workItemId)}</h1>
			${change.workItemTitle && change.workItemTitle !== change.workItemId ? `<p class="item-reference">${escape(change.workItemId)}</p>` : ''}
			<ol class="phases" aria-label="变更阶段">${state.steps
				.map(
					(step) =>
						`<li class="${escape(step.state)}"${step.state === 'current' ? ' aria-current="step"' : ''}>${escape(step.label)}</li>`,
				)
				.join('')}</ol>
			<dl class="metadata">${fields
				.map(([label, value]) =>
					label && value ? `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>` : '',
				)
				.join('')}</dl>
		</header>`;
	}

	function nextAction(): string {
		const { primary, blockers, approvedSpecVersion } = state;
		if (!primary && blockers.length === 0 && !approvedSpecVersion) return '';
		return `<section class="next-action">
			${state.active ? '<h2>下一步</h2>' : ''}
			${approvedSpecVersion ? `<p>Spec ${escape(approvedSpecVersion.slice(0, 12))} 已批准</p>` : ''}
			${blockers.length ? `<ul class="blockers">${blockers.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>` : ''}
			${primary?.hint && blockers.length === 0 ? `<p class="muted">${escape(primary.hint)}</p>` : ''}
			${primary ? actionButton(primary, true) : ''}
		</section>`;
	}

	function aiHandoff(): string {
		if (!state.aiActions?.length) return '';
		return `<section><h2>AI 交接 · ${state.aiStage === 'TS' ? 'TS 分析' : state.aiStage === 'ABAP' ? 'ABAP 实施' : 'FS 解析'}</h2><div class="action-grid">${state.aiActions.map((action) => actionButton(action)).join('')}</div></section>`;
	}

	function documents(): string {
		if (!state.documents.length) return '';
		const rows = state.documents
			.map(
				(
					doc,
				) => `<button class="row document" data-doc="${escape(doc.relativePath)}"${doc.exists ? '' : ' disabled'}>
			<span class="row-label">${escape(doc.label)}</span>
			<span class="row-detail">${escape(doc.exists ? (doc.badge ?? '') : '待生成')}</span>
		</button>`,
			)
			.join('');
		return `<section><h2>变更文档</h2><div class="rows">${rows}</div></section>`;
	}

	function changeList(): string {
		if (!state.changes.length) return '';
		const rows = state.changes
			.map(
				(
					change,
				) => `<button class="row change-list-item" data-change="${escape(change.relativeDir)}"${change.isActive ? ' aria-current="true"' : ''}>
			<span class="change-list-title"><span>${escape(change.workItemTitle || change.workItemId)}</span><span class="identifier">${escape(change.changeId)}</span></span>
			<span class="row-detail">${escape(change.statusLabel)}</span>
		</button>`,
			)
			.join('');
		return `<section><h2>Change 列表 <span class="count">${state.changes.length}</span></h2><div class="rows">${rows}</div></section>`;
	}

	function actions(expanded: boolean): string {
		const available = state.secondary.filter(
			(action) => action.enabled && action.id !== state.primary?.id,
		);
		if (!available.length) return '';
		const buttons = available.map((action) => actionButton(action)).join('');
		return state.active
			? `<details class="change-actions"${expanded ? ' open' : ''}><summary>更多操作</summary><div class="action-grid">${buttons}</div></details>`
			: `<div class="action-grid">${buttons}</div>`;
	}

	function render(): void {
		const expanded = root.querySelector('details')?.open ?? false;
		const active = document.activeElement;
		const focused =
			active instanceof HTMLButtonElement
				? (active.dataset.action ?? active.dataset.doc ?? active.dataset.change)
				: undefined;
		root.innerHTML = state.hasWorkspace
			? [
					state.active ? changeHeader(state.active) : '<h1 class="empty-title">ABAP Change</h1>',
					nextAction(),
					aiHandoff(),
					documents(),
					actions(expanded),
					changeList(),
				].join('')
			: `<h1 class="empty-title">ABAP Change</h1>${nextAction()}`;
		if (focused) {
			const buttons = root.querySelectorAll('button');
			for (const button of buttons) {
				if ([button.dataset.action, button.dataset.doc, button.dataset.change].includes(focused)) {
					button.focus();
					break;
				}
			}
		}
	}

	document.addEventListener('click', (event) => {
		if (busy || !(event.target instanceof Element)) return;
		const button = event.target.closest<HTMLButtonElement>(
			'button[data-action], button[data-doc], button[data-change]',
		);
		if (!button || button.disabled) return;
		const { action, doc, change } = button.dataset;
		const request: Request | undefined = action
			? { type: 'action', id: action }
			: doc
				? { type: 'openDocument', relativePath: doc }
				: change
					? { type: 'switchChange', relativeDir: change }
					: undefined;
		if (!request) return;
		busy = true;
		root.setAttribute('aria-busy', 'true');
		status.className = 'status';
		status.textContent = '正在处理…';
		vscode.postMessage(request);
	});

	window.addEventListener('message', (event: MessageEvent<Response>) => {
		const message = event.data;
		if (message?.type === 'state') {
			state = message.state;
			render();
		} else if (message?.type === 'status') {
			busy = false;
			root.removeAttribute('aria-busy');
			status.className = message.isError ? 'status error' : 'status';
			status.textContent = message.text;
		}
	});

	render();
}

export function getAbapWorkbenchScript(stateJson: string): string {
	return `(${mountWorkbench.toString()})(${stateJson});`;
}
