import { scanSourceChange } from '../workflow/sourceChange';
import vscode from 'vscode';
import { logger } from '../logger';
import {
	setAbapChangeSystem,
	approveAbapFs,
	approveAbapImplementation,
	implementAbapChange,
	markAbapChangeVerified,
	setAbapTransportRequest,
	setAbapPackage,
	setAbapWorkItemIdentity,
	verifyAbapChange,
	approveAbapTs,
	commitAbapChangeDocuments,
	createAbapChangeBranch,
	createAbapChangeFromExisting,
	generateAbapTs,
	importAbapFs,
	showAbapChangeStatus,
} from '../workflow/documentSpace';
export function registerCommands(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.commands.registerCommand('specForAbap.scanSourceChange', async (uri?: vscode.Uri) => {
			try {
				await scanSourceChange(uri);
			} catch (error) {
				logger.error('Source scan failed', error);
				void vscode.window.showErrorMessage(String(error));
			}
		}),
	);
	context.subscriptions.push(
		vscode.commands.registerCommand('specForAbap.setChangeSystem', setAbapChangeSystem),
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('specForAbap.showLogs', () => logger.show()),
		vscode.commands.registerCommand('specForAbap.openSettings', () =>
			vscode.commands.executeCommand('workbench.action.openSettings', 'specForAbap'),
		),
		vscode.commands.registerCommand('specForAbap.importAbapFs', () => importAbapFs()),
		vscode.commands.registerCommand('specForAbap.createAbapChangeFromExisting', () =>
			createAbapChangeFromExisting(),
		),
		vscode.commands.registerCommand('specForAbap.approveAbapFs', () => approveAbapFs()),
		vscode.commands.registerCommand('specForAbap.generateAbapTs', () => generateAbapTs()),
		vscode.commands.registerCommand('specForAbap.approveAbapTs', () => approveAbapTs()),
		vscode.commands.registerCommand('specForAbap.approveAbapImplementation', () =>
			approveAbapImplementation(),
		),
		vscode.commands.registerCommand('specForAbap.showAbapChangeStatus', () =>
			showAbapChangeStatus(),
		),
		vscode.commands.registerCommand('specForAbap.createAbapChangeBranch', () =>
			createAbapChangeBranch(),
		),
		vscode.commands.registerCommand('specForAbap.commitAbapChangeDocuments', () =>
			commitAbapChangeDocuments(),
		),
		vscode.commands.registerCommand('specForAbap.setAbapTransportRequest', () =>
			setAbapTransportRequest(),
		),
		vscode.commands.registerCommand('specForAbap.setAbapPackage', () => setAbapPackage()),
		vscode.commands.registerCommand('specForAbap.setAbapWorkItemIdentity', () =>
			setAbapWorkItemIdentity(),
		),
		vscode.commands.registerCommand('specForAbap.implementAbapChange', () => implementAbapChange()),
		vscode.commands.registerCommand('specForAbap.verifyAbapChange', () => verifyAbapChange()),
		vscode.commands.registerCommand('specForAbap.markAbapChangeVerified', () =>
			markAbapChangeVerified(),
		),
	);
}
