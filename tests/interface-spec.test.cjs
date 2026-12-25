const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');
const manifest = require('../package.json');
const english = require('../package.nls.json');
const chinese = require('../package.nls.zh-cn.json');

const command = 'dnova-copilot.openAbapInterfaceSpec';
const callbacks = new Map();
const opened = [];
const shown = [];
const vscode = {
	env: { language: 'en' },
	commands: {
		registerCommand(id, callback) {
			callbacks.set(id, callback);
			return { dispose() {} };
		},
	},
	workspace: {
		async openTextDocument(options) {
			opened.push(options);
			return { isUntitled: true, ...options };
		},
		// No file system, MCP, or SAP access: opening a draft must not need them.
	},
	window: {
		async showTextDocument(document) {
			shown.push(document);
		},
	},
};

const load = Module._load;
let registerCommands;
try {
	Module._load = function (name, ...args) {
		if (name === 'vscode') return vscode;
		// Isolate the actual registered command from unrelated extension services.
		if (['../i18n', '../logger', '../provider/debug', './agentGuide', './mcp'].includes(name)) {
			return {};
		}
		return load.call(this, name, ...args);
	};
	({ registerCommands } = require('../out/runtime/commands.js'));
} finally {
	Module._load = load;
}
registerCommands({ subscriptions: [] });

test('command is discoverable in the manifest and both localized palettes', () => {
	const contribution = manifest.contributes.commands.find((entry) => entry.command === command);
	assert.ok(contribution);
	const titleKey = contribution.title.replace(/^%|%$/g, '');
	assert.equal(english[titleKey], 'DNova: Open ABAP Interface Spec Template');
	assert.equal(chinese[titleKey], 'DNova: 打开 ABAP 接口规格模板');
	assert.equal(typeof callbacks.get(command), 'function');
});

test('command opens an untitled English review draft without workspace or SAP access', async () => {
	vscode.env.language = 'en-US';
	await callbacks.get(command)();
	const draft = shown.at(-1);
	assert.ok(draft.isUntitled);
	assert.equal(draft.language, 'markdown');
	assert.equal(draft.content, opened.at(-1).content);
	assert.match(draft.content, /Business intent and scope/);
	assert.match(draft.content, /Confirmed acceptance cases[\s\S]*Confirmed by \/ source \| Test evidence/);
	assert.match(draft.content, /Open decisions — not acceptance tests[\s\S]*Decision needed \| Owner \/ source/);
	assert.match(draft.content, /Business review status: Pending/);
	// The tables start empty, never with a fabricated confirmed row.
	assert.match(draft.content, /\| Case ID[^\n]+\n\| ---[^\n]+\n\n## Open decisions/);
});

test('Chinese draft preserves the same confirmation boundary; each invocation opens a new editor', async () => {
	vscode.env.language = 'zh-cn';
	const previous = shown.at(-1);
	await callbacks.get(command)();
	const draft = shown.at(-1);
	assert.notEqual(draft, previous);
	assert.match(draft.content, /已确认的验收场景[\s\S]*确认人 \/ 来源 \| 测试证据/);
	assert.match(draft.content, /待确认事项 — 非验收测试[\s\S]*需要确认的决策 \| 负责人 \/ 来源/);
	assert.match(draft.content, /业务评审状态：待确认/);
	assert.match(draft.content, /\| 场景 ID[^\n]+\n\| ---[^\n]+\n\n## 待确认事项/);
});
