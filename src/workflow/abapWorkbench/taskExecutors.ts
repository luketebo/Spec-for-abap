import * as path from 'node:path';
import * as vscode from 'vscode';
type AnalysisTask = { kind: 'fs-analysis' | 'ts-analysis' | 'abap-implementation' };
const taskLabel = (kind: AnalysisTask['kind']) =>
	({
		'ts-analysis': '分析 TS',
		'fs-analysis': '解析 FS',
		'abap-implementation': '按 Spec 生成改动',
	})[kind];
import type { TaskExecutor } from '../../core/taskExecution';

export const vscodeModelExecutor: TaskExecutor<AnalysisTask> = async (task) => {
	const models = await vscode.lm.selectChatModels();
	if (!models.length) {
		throw new Error(
			'没有可供扩展调用的 VS Code 模型。请授权一个模型，或将 FS 解析执行器设为 file。',
		);
	}
	const choice = await vscode.window.showQuickPick(
		models.map((model) => ({
			label: model.name,
			description: model.vendor,
			detail: model.id,
			model,
		})),
		{ placeHolder: `选择用于 ${taskLabel(task.kind)} 的模型。当前任务材料将发送给该模型。` },
	);
	if (!choice) return { status: 'cancelled' };
	return vscode.window.withProgress(
		{
			location: vscode.ProgressLocation.Notification,
			title: `正在${taskLabel(task.kind)}`,
			cancellable: true,
		},
		async (_progress, token) => {
			const message = vscode.LanguageModelChatMessage.User(JSON.stringify(task));
			try {
				const request = await choice.model.sendRequest([message], {}, token);
				const fragments: string[] = [];
				for await (const fragment of request.text) {
					if (token.isCancellationRequested) return { status: 'cancelled' };
					fragments.push(fragment);
				}
				if (token.isCancellationRequested) return { status: 'cancelled' };
				const body = fragments.join('').trim();
				const json = /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i.exec(body)?.[1] ?? body;
				try {
					return { status: 'completed', result: JSON.parse(json) as unknown };
				} catch {
					throw new Error('模型没有返回有效的任务 JSON。请重新解析或选择另一个模型。');
				}
			} catch (error) {
				if (token.isCancellationRequested) return { status: 'cancelled' };
				if (error instanceof vscode.LanguageModelError) {
					throw new Error(`无法调用所选模型（${error.code}）。请检查模型权限或额度后重试。`);
				}
				throw error;
			}
		},
	);
};

export function fileExecutor(changeDir: string): TaskExecutor<AnalysisTask> {
	return async (task) => {
		const choice = await vscode.window.showQuickPick(
			[
				{ id: 'export', label: '导出任务文件' },
				{ id: 'import', label: '提交 Agent 返回的草稿' },
			],
			{ placeHolder: `与外部 Agent 交接${taskLabel(task.kind)}任务` },
		);
		if (!choice) return { status: 'cancelled' };
		if (choice.id === 'import') {
			const [file] =
				(await vscode.window.showOpenDialog({
					canSelectMany: false,
					openLabel: '提交分析草稿',
					filters: { JSON: ['json'] },
				})) ?? [];
			if (!file) return { status: 'cancelled' };
			return {
				status: 'completed',
				result: JSON.parse(
					new TextDecoder().decode(await vscode.workspace.fs.readFile(file)),
				) as unknown,
			};
		}
		const destination = await vscode.window.showSaveDialog({
			defaultUri: vscode.Uri.file(path.join(changeDir, task.kind + '-task.json')),
			saveLabel: '导出分析任务',
			filters: { JSON: ['json'] },
		});
		if (!destination) return { status: 'cancelled' };
		await vscode.workspace.fs.writeFile(
			destination,
			Buffer.from(JSON.stringify(task, null, 2) + '\n'),
		);
		void vscode.window.showInformationMessage(
			`已导出任务。收到 Agent 的 JSON 后，再点「${taskLabel(task.kind)}」提交草稿。`,
		);
		return { status: 'deferred' };
	};
}
