import { implementAdtObject } from './adtImplementation';
import { runTsAnalysis } from '../../core/tsAnalysis';
import { stat } from 'node:fs/promises';
import { openSpecPreview } from './specPreview';
import {
	approveSpec,
	backfillFsAnalysis,
	FsTextRequiredError,
	listSpecDocuments,
	readSpecDraft,
	runFsAnalysis,
} from '../../core/spec';
import { fileExecutor, vscodeModelExecutor } from './taskExecutors';
import { selectLocalChangeRoot, workspaceRoot } from '../workspace';
import * as path from 'node:path';
import { DOCUMENT_SPACE_DIR } from '../storage';
import * as vscode from 'vscode';
import { logger } from '../../logger';
import {
	activateAbapChange,
	setAbapChangeSystem,
	approveAbapFs,
	approveAbapImplementation,
	approveAbapTs,
	archiveAbapChange,
	createAbapChangeFromExisting,
	generateAbapTs,
	getActiveChange,
	implementAbapChange,
	importAbapFs,
	markAbapChangeVerified,
	setAbapPackage,
	setAbapTransportRequest,
	setAbapWorkItemIdentity,
	verifyAbapChange,
} from '../documentSpace';
import { getAbapWorkbenchHtml } from './html';
import { buildWorkbenchState, type WorkbenchActionId, type WorkbenchState } from './state';

/**
 * ABAP Workbench — the guided single surface for the spec-coding workflow.
 *
 * The document space workflow used to require hunting through ~15 palette
 * commands. This view keeps the state machine, the blocking conditions and the
 * next action in one place, so a developer only has to press the button the
 * panel highlights.
 */

export const ABAP_WORKBENCH_VIEW_ID = 'specForAbap.abapWorkbench';
export const OPEN_ABAP_WORKBENCH_COMMAND = 'specForAbap.openAbapWorkbench';
export const REFRESH_ABAP_WORKBENCH_COMMAND = 'specForAbap.refreshAbapWorkbench';

const REFRESH_DEBOUNCE_MS = 150;

interface WorkbenchMessage {
	type?: string;
	id?: string;
	relativePath?: string;
	relativeDir?: string;
}

class AbapWorkbenchProvider implements vscode.WebviewViewProvider {
	private view: vscode.WebviewView | undefined;
	private refreshTimer: ReturnType<typeof setTimeout> | undefined;
	private isDispatching = false;
	private watchedRoot?: string;
	private watcher?: vscode.FileSystemWatcher;

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this.view = view;
		view.webview.options = { enableScripts: true };
		const messages = view.webview.onDidReceiveMessage((message: WorkbenchMessage) => {
			void this.handleMessage(message);
		});
		view.onDidDispose(() => {
			messages.dispose();
			if (this.view === view) this.view = undefined;
		});
		this.watchChangeWorkspace();
		const state = await this.safeState();
		if (this.view === view) view.webview.html = getAbapWorkbenchHtml(state);
	}

	/** Build the snapshot, falling back to an actionable error state. */
	private async safeState(): Promise<WorkbenchState> {
		try {
			return await buildWorkbenchState();
		} catch (error) {
			logger.warn('ABAP Workbench: failed to build initial state', error);
			return {
				hasWorkspace: Boolean(workspaceRoot()),
				steps: [],
				documents: [],
				blockers: ['工作台状态读取失败，请查看 Spec for ABAP 日志。'],
				secondary: [],
				changes: [],
				totalChanges: 0,
			};
		}
	}

	/** Rebuild the snapshot and push it to the webview. */
	async refresh(): Promise<void> {
		this.watchChangeWorkspace();
		const view = this.view;
		if (!view) return;
		try {
			const state = await buildWorkbenchState();
			await view.webview.postMessage({ type: 'state', state });
		} catch (error) {
			logger.warn('ABAP Workbench: failed to build state', error);
			await view.webview.postMessage({
				type: 'status',
				text: '工作台状态读取失败，请查看 Spec for ABAP 日志。',
				isError: true,
			});
		}
	}

	private watchChangeWorkspace(): void {
		const root = workspaceRoot();
		if (this.watchedRoot === root) return;
		this.watcher?.dispose();
		this.watchedRoot = root;
		this.watcher = root
			? vscode.workspace.createFileSystemWatcher(
					new vscode.RelativePattern(vscode.Uri.file(root), `${DOCUMENT_SPACE_DIR}/**`),
				)
			: undefined;
		this.watcher?.onDidChange(() => this.scheduleRefresh());
		this.watcher?.onDidCreate(() => this.scheduleRefresh());
		this.watcher?.onDidDelete(() => this.scheduleRefresh());
	}

	dispose(): void {
		this.watcher?.dispose();
		if (this.refreshTimer) clearTimeout(this.refreshTimer);
	}

	/** Debounced refresh, used by the document space file watcher. */
	scheduleRefresh(): void {
		if (this.refreshTimer) {
			clearTimeout(this.refreshTimer);
		}
		this.refreshTimer = setTimeout(() => {
			this.refreshTimer = undefined;
			void this.refresh();
		}, REFRESH_DEBOUNCE_MS);
	}

	/** Bring the view into focus (Activity Bar container). */
	reveal(): void {
		void vscode.commands.executeCommand(`${ABAP_WORKBENCH_VIEW_ID}.focus`);
	}

	private async handleMessage(message: WorkbenchMessage): Promise<void> {
		if (!message || typeof message.type !== 'string') return;
		if (this.isDispatching) return;
		this.isDispatching = true;
		let errorText = '';
		try {
			switch (message.type) {
				case 'refresh':
					await this.refresh();
					break;
				case 'action':
					await this.runAction(message.id);
					break;
				case 'openDocument':
					await this.openDocument(message.relativePath);
					break;
				case 'switchChange':
					await this.switchChange(message.relativeDir);
					break;
				default:
					break;
			}
		} catch (error) {
			logger.warn('ABAP Workbench: action failed', error);
			const aiAction =
				message.type === 'action' &&
				['runFsAnalysis', 'runTsAnalysis', 'approveSpec', 'implementAdt'].includes(
					message.id ?? '',
				);
			errorText =
				aiAction && error instanceof Error
					? error.message
					: '操作失败，请查看 Spec for ABAP 日志。';
		} finally {
			this.isDispatching = false;
		}
		const view = this.view;
		if (view) {
			await view.webview.postMessage({
				type: 'status',
				text: errorText,
				isError: Boolean(errorText),
			});
		}
	}

	private async runAction(actionId: string | undefined): Promise<void> {
		if (!actionId || actionId === 'refresh') {
			await this.refresh();
			return;
		}
		const handler = ACTION_HANDLERS[actionId as WorkbenchActionId];
		if (!Object.hasOwn(ACTION_HANDLERS, actionId) || !handler) return;

		// The workflow functions open their own dialogs, so refresh afterwards to
		// reflect whatever the developer confirmed or cancelled.
		await handler();
		if (actionId === 'import') {
			this.reveal();
		}
		await this.refresh();
	}

	private async openDocument(relativePath: string | undefined): Promise<void> {
		const root = workspaceRoot();
		if (!root || !relativePath) return;
		try {
			const file = path.resolve(root, relativePath);
			const uri = vscode.Uri.file(file);
			const folder = path.dirname(file);
			const active = await getActiveChange(root);
			if (
				active &&
				path.dirname(folder) === active.changeDir &&
				path.basename(folder).startsWith('adt-implementation-') &&
				path.basename(file) === 'before.abap'
			) {
				await vscode.commands.executeCommand(
					'vscode.diff',
					uri,
					vscode.Uri.file(path.join(folder, 'saved.abap')),
					'ADT 实际保存差异',
				);
				return;
			}
			if (/\.(docx|pdf)$/i.test(file)) {
				const active = await getActiveChange(root);
				if (!active || file !== path.resolve(active.changeDir, active.change.fsFile)) return;
				const metadata = await stat(file);
				if (!metadata.isFile()) throw new Error('FS 原文路径没有指向文件。');
				if (!(await vscode.env.openExternal(uri))) {
					void vscode.window.showWarningMessage(
						`无法使用系统默认应用打开 FS 原文：${path.basename(file)}。`,
					);
				}
				return;
			}
			if (/^[a-f0-9]{64}\.draft\.json$/.test(path.basename(file))) {
				await openSpecPreview(file, (previous) =>
					analyzeChangeFs(path.dirname(path.dirname(file)), previous),
				);
				return;
			}
			if (path.basename(file) === 'fs-analysis.md') {
				const active = await getActiveChange(root);
				if (active && file === path.join(active.changeDir, 'fs-analysis.md')) {
					await backfillFsAnalysis(active.changeDir);
				}
			}
			const document = await vscode.workspace.openTextDocument(uri);
			await vscode.window.showTextDocument(document, { preview: true });
		} catch (error) {
			logger.warn('ABAP Workbench: unable to open document', error);
			const missing =
				(error as NodeJS.ErrnoException).code === 'ENOENT' ||
				(error as NodeJS.ErrnoException).code === 'FileNotFound';
			void vscode.window.showWarningMessage(
				missing
					? `找不到文件：${relativePath}。`
					: `无法打开文件：${relativePath}。请查看 Spec for ABAP 日志。`,
			);
		}
	}

	private async switchChange(relativeDir: string | undefined): Promise<void> {
		const root = workspaceRoot();
		if (!root || !relativeDir) return;
		await activateAbapChange(root, relativeDir);
		await this.refresh();
	}
}

async function withFsText<T>(operation: (text?: string) => Promise<T>): Promise<T | undefined> {
	try {
		return await operation();
	} catch (error) {
		if (!(error instanceof FsTextRequiredError)) throw error;
	}
	const [file] =
		(await vscode.window.showOpenDialog({
			canSelectMany: false,
			title: '选择从 FS 提取的 UTF-8 文本',
			openLabel: '使用提取文本',
			filters: { Text: ['txt', 'md'] },
		})) ?? [];
	if (!file) return;
	const text = new TextDecoder('utf-8', { fatal: true }).decode(
		await vscode.workspace.fs.readFile(file),
	);
	return operation(text);
}

async function analyzeActiveFs(): Promise<void> {
	const root = workspaceRoot();
	const active = root ? await getActiveChange(root) : undefined;
	if (!active) return;
	await analyzeChangeFs(active.changeDir);
}

async function analyzeChangeFs(changeDir: string, previousFile?: string): Promise<void> {
	const previous = previousFile ? await readSpecDraft(previousFile) : undefined;
	const execute = configuredExecutor(changeDir);
	const analysis = await withFsText((text) => runFsAnalysis(changeDir, execute, text, previous));
	if (analysis?.status !== 'completed') return;
	await openSpecPreview(analysis.draft.file, (file) => analyzeChangeFs(changeDir, file));
	void vscode.window.showInformationMessage(
		`Spec 草稿 ${analysis.draft.version.slice(0, 12)} 已生成，等待评审。`,
	);
}

function configuredExecutor(changeDir: string) {
	const executor = vscode.workspace
		.getConfiguration('specForAbap')
		.get<string>('ai.fsAnalysisExecutor', 'vscode-lm');
	const executors = new Map([
		['vscode-lm', vscodeModelExecutor],
		['file', fileExecutor(changeDir)],
	]);
	const execute = executors.get(executor);
	if (!execute) throw new Error(`未知的 AI 执行器：${executor}`);
	return execute;
}

async function analyzeActiveTs(): Promise<void> {
	const root = workspaceRoot();
	const active = root ? await getActiveChange(root) : undefined;
	if (!active) return;
	if (
		vscode.workspace.textDocuments.some(
			(document) =>
				document.isDirty &&
				document.uri.fsPath === path.join(active.changeDir, active.change.tsFile),
		)
	)
		throw new Error('请先保存 TS 草稿，再开始分析。');
	const result = await runTsAnalysis(active.changeDir, configuredExecutor(active.changeDir));
	if (result.status !== 'completed') return;
	await vscode.window.showTextDocument(vscode.Uri.file(result.file), { preview: true });
}

async function approveActiveSpec(): Promise<void> {
	const root = workspaceRoot();
	if (!root) return;
	const active = await getActiveChange(root);
	if (!active) return;
	const specs = await listSpecDocuments(active.changeDir);
	const dateFormat = new Intl.DateTimeFormat('zh-CN', {
		dateStyle: 'short',
		timeStyle: 'medium',
		hour12: false,
	});
	const candidates = await Promise.all(
		specs
			.filter((spec) => !spec.approval)
			.map(async (spec) => {
				const file = path.join(active.changeDir, spec.draft);
				const [{ draft, snapshot }, metadata] = await Promise.all([
					readSpecDraft(file),
					stat(file),
				]);
				const time = metadata.mtimeMs;
				const ruleSummary = draft.rules
					.slice(0, 2)
					.map(({ expected }) => expected.replace(/\s+/g, ' ').slice(0, 48))
					.join('；');
				const version = spec.version.slice(0, 12);
				return {
					label: `${snapshot.previousVersion ? '修订草稿' : '解析草稿'} · ${dateFormat.format(time)}`,
					description: `${draft.rules.length} 条规则 · ${draft.openQuestions.length} 项待澄清`,
					detail: `${ruleSummary || '未提取业务规则'} · 版本 ${version}`,
					file,
					time,
					version: spec.version,
					approvable: draft.rules.length > 0 && draft.openQuestions.length === 0,
				};
			}),
	);
	const selected = await vscode.window.showQuickPick(
		candidates.sort((left, right) => right.time - left.time),
		{ placeHolder: '按时间和内容选择草稿，打开评审页核对', matchOnDetail: true },
	);
	if (!selected) return;
	await openSpecPreview(selected.file, (file) => analyzeChangeFs(active.changeDir, file));
	if (!selected.approvable) {
		void vscode.window.showInformationMessage(
			'请在评审页查看草稿。批准前至少需要一条规则，且待澄清项已解决。',
		);
		return;
	}
	const proceed = '批准此版本';
	const decision = await vscode.window.showInformationMessage(
		`已打开 ${selected.label}。核对规则后可批准此版本。`,
		proceed,
	);
	if (decision !== proceed) return;
	const reviewer = await vscode.window.showInputBox({
		prompt: `批准 Spec ${selected.label}，请输入审批人`,
		validateInput: (value) => (value.trim() ? undefined : '请输入审批人'),
	});
	if (!reviewer) return;
	await approveSpec(active.changeDir, selected.version, reviewer);
	void vscode.window.showInformationMessage(
		`已批准 Spec ${selected.label}。请查看工作台的「下一步」。`,
	);
}

const ACTION_HANDLERS: Partial<Record<WorkbenchActionId, () => Promise<void>>> = {
	selectLocalRoot: async () => {
		await selectLocalChangeRoot();
	},
	setSystem: setAbapChangeSystem,
	scanSource: async () => {
		await vscode.commands.executeCommand('specForAbap.scanSourceChange');
	},
	import: importAbapFs,
	createEnhancement: createAbapChangeFromExisting,
	approveFs: approveAbapFs,
	generateTs: generateAbapTs,
	approveTs: approveAbapTs,
	approveImplementation: approveAbapImplementation,
	implement: implementAbapChange,
	implementAdt: async () => {
		const root = workspaceRoot();
		const active = root ? await getActiveChange(root) : undefined;
		if (root && active) await implementAdtObject(root, configuredExecutor(active.changeDir));
	},
	verify: verifyAbapChange,
	markVerified: markAbapChangeVerified,
	archive: archiveAbapChange,
	setTransport: setAbapTransportRequest,
	setPackage: setAbapPackage,
	setIdentity: setAbapWorkItemIdentity,
	approveSpec: approveActiveSpec,
	runFsAnalysis: analyzeActiveFs,
	runTsAnalysis: analyzeActiveTs,
};

export function registerAbapWorkbench(context: vscode.ExtensionContext): void {
	const provider = new AbapWorkbenchProvider();

	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(ABAP_WORKBENCH_VIEW_ID, provider, {
			webviewOptions: { retainContextWhenHidden: true },
		}),
		vscode.commands.registerCommand(OPEN_ABAP_WORKBENCH_COMMAND, () => provider.reveal()),
		vscode.commands.registerCommand(REFRESH_ABAP_WORKBENCH_COMMAND, () => provider.refresh()),
	);

	context.subscriptions.push(
		provider,
		vscode.workspace.onDidChangeWorkspaceFolders(() => provider.scheduleRefresh()),
	);
}
