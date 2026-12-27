export function getAbapWorkbenchStyle(): string {
	return `
:root {
	--ink: var(--vscode-sideBar-foreground, var(--vscode-foreground));
	--muted: var(--vscode-descriptionForeground);
	--line: var(--vscode-panel-border, transparent);
	--surface: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
	--accent: var(--vscode-textLink-foreground);
	--warning: var(--vscode-editorWarning-foreground);
	--mono: var(--vscode-editor-font-family, monospace);
}

*, *::before, *::after { box-sizing: border-box; }

body {
	margin: 0;
	color: var(--ink);
	font-family: var(--vscode-font-family);
	font-size: var(--vscode-font-size, 13px);
	line-height: 1.5;
	overflow-wrap: anywhere;
}

main { padding: 16px clamp(10px, 5vw, 22px) 24px; }
#root { display: grid; gap: 18px; }
h1, h2, p, ol, ul, dl, dd { margin: 0; }
h1 { font-size: 1.46em; font-weight: 650; line-height: 1.3; }
h2, summary { font-size: 1em; font-weight: 600; }
h2 { margin-bottom: 7px; }
.muted, .item-reference, .row-detail, .identifier, .count { color: var(--muted); }
.identifier, .item-reference { font-family: var(--mono); font-size: 0.86em; }

.change-header { display: grid; gap: 8px; }
.header-line { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 10px; }
.state-label {
	color: var(--vscode-badge-foreground);
	background: var(--vscode-badge-background);
	font-size: 0.84em;
	padding: 2px 7px;
	border-radius: 4px;
}
.phases {
	display: grid;
	grid-template-columns: repeat(4, minmax(0, 1fr));
	gap: 4px;
	list-style: none;
	padding: 0;
	margin-top: 7px;
	font-size: 0.86em;
}
.phases li {
	border-top: 3px solid var(--line);
	padding-top: 5px;
	color: var(--muted);
}
.phases .done { border-color: var(--vscode-testing-iconPassed, var(--accent)); }
.phases .current { border-color: var(--accent); color: var(--ink); font-weight: 650; }

.metadata {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(100%, 96px), 1fr));
	gap: 8px 12px;
	padding-top: 8px;
}
.metadata dt { color: var(--muted); font-size: 0.83em; }
.metadata dd { font-size: 0.93em; }

.next-action {
	display: grid;
	gap: 8px;
	padding: 10px 12px;
	background: var(--surface);
	border: 1px solid var(--line);
	border-radius: 6px;
}
.next-action h2 { margin: 0; }
.blockers {
	padding-inline-start: 16px;
	color: var(--muted);
	font-size: 0.92em;
}
.blockers li + li { margin-top: 4px; }
.blockers li::marker { color: var(--warning); }

button {
	font: inherit;
	color: inherit;
	cursor: pointer;
	min-height: 32px;
	border: 1px solid transparent;
	border-radius: 4px;
}
button:disabled { cursor: default; color: var(--muted); }
button:focus-visible, summary:focus-visible {
	outline: 2px solid var(--vscode-focusBorder);
	outline-offset: 1px;
}
.primary, .secondary { padding: 5px 9px; }
.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); font-weight: 600; }
.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
.primary:disabled { background: var(--surface); border-color: var(--line); }
.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
.action-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 114px), 1fr)); gap: 6px; }
.change-actions { border-block: 1px solid var(--line); padding: 7px 0; }
.change-actions summary { padding: 4px 2px; cursor: pointer; }
.change-actions[open] .action-grid { margin: 6px 0 3px; }

.rows { border-block: 1px solid var(--line); }
.row {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(0, auto);
	align-items: center;
	gap: 8px;
	width: 100%;
	background: transparent;
	border-radius: 0;
	text-align: left;
	padding: 5px 6px;
}
.row + .row { border-top-color: var(--line); }
.row:hover:not(:disabled) { background: var(--vscode-list-hoverBackground); }
.row[aria-current="true"] {
	background: var(--vscode-list-inactiveSelectionBackground);
	color: var(--vscode-list-inactiveSelectionForeground, var(--ink));
	box-shadow: inset 2px 0 var(--accent);
}
.row-detail { font-size: 0.86em; text-align: right; }
.change-list-title { display: grid; gap: 1px; }
.count { font-size: 0.88em; font-weight: 400; margin-inline-start: 4px; }
.empty p { margin-top: 6px; }
.status { color: var(--muted); margin-top: 8px; }
.status:empty { margin: 0; }
.status.error { color: var(--vscode-errorForeground); }
`.trim();
}
