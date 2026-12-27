import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as vscode from 'vscode';

const STORAGE_KEY = 'localChangeRoot';
let storage: vscode.Memento | undefined;

export function initializeChangeWorkspace(workspaceState: vscode.Memento): void {
	storage = workspaceState;
}

export function localWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
	return vscode.workspace.workspaceFolders?.find((folder) => folder.uri.scheme === 'file');
}

export function workspaceRoot(): string | undefined {
	return localWorkspaceFolder()?.uri.fsPath ?? storage?.get<string>(STORAGE_KEY);
}

export async function selectLocalChangeRoot(): Promise<string | undefined> {
	const [folder] =
		(await vscode.window.showOpenDialog({
			defaultUri: vscode.Uri.file(workspaceRoot() ?? homedir()),
			title: '选择本地 Change 存放目录',
			openLabel: '使用此目录',
			canSelectFiles: false,
			canSelectFolders: true,
			canSelectMany: false,
		})) ?? [];
	if (!folder) return;
	if (
		folder.scheme !== 'file' ||
		!(await stat(folder.fsPath).catch(() => undefined))?.isDirectory()
	) {
		void vscode.window.showWarningMessage('请选择一个存在的本地文件夹。');
		return;
	}
	await storage?.update(STORAGE_KEY, folder.fsPath);
	return folder.fsPath;
}
