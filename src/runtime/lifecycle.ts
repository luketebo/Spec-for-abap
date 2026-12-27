import { initializeChangeWorkspace } from '../workflow/workspace';
import type { ExtensionContext } from 'vscode';
import { logger } from '../logger';
import { registerAbapWorkbench } from '../workflow/abapWorkbench';
import { registerCommands } from './commands';

export function activate(context: ExtensionContext): void {
	initializeChangeWorkspace(context.workspaceState);
	registerCommands(context);
	registerAbapWorkbench(context);
}

export function deactivate(): void {
	logger.dispose();
}
