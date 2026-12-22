const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const { test } = require('node:test');

const files = new Map();
const noop = () => {};
const vscode = {
	env: { language: 'en' },
	Uri: { joinPath: (root, file) => root + '/' + file },
	RelativePattern: class RelativePattern {},
	workspace: {
		workspaceFolders: [{ uri: '/abap' }],
		getConfiguration: () => ({ get: (_key, fallback) => fallback }),
		findFiles: async () => ['order.abap'],
		fs: {
			readFile: async (uri) => {
				if (!files.has(uri)) throw new Error('not found');
				return Buffer.from(files.get(uri));
			},
			writeFile: async (uri, bytes) => files.set(uri, bytes.toString('utf8')),
			delete: async (uri) => files.delete(uri),
		},
	},
	window: {
		showInformationMessage: noop,
		showWarningMessage: noop,
		createOutputChannel: () => ({ info: noop, warn: noop }),
	},
};
const load = Module._load;
let guide;
try {
	Module._load = function (name, ...args) {
		return name === 'vscode' ? vscode : load.call(this, name, ...args);
	};
	guide = require('../out/runtime/agentGuide.js');
} finally {
	Module._load = load;
}

test('update command adds context-specific acceptance guidance without replacing user text', async () => {
	const path = '/abap/AGENTS.md';
	files.set(path, '# My workspace notes\n');
	await guide.createAbapAgentGuide();
	const content = files.get(path);
	assert.match(content, /# My workspace notes/);
	assert.match(content, /source context and map it to the target/);
	assert.match(content, /middleware receipt is not proof of SAP\naccounting posting/);
	assert.match(content, /pending business confirmation/);
	await guide.createAbapAgentGuide();
	assert.equal(files.get(path).match(/### Specify cross-system behavior/g).length, 1);
	await guide.removeAbapAgentGuide();
	assert.equal(files.get(path), '# My workspace notes\n');
});

test('the shipped skill distinguishes receipt from posting and leaves the retry decision open', () => {
	const skill = readFileSync('skills/dnova-abap-adt/SKILL.md', 'utf8');
	assert.match(skill, /Middleware \| Message acknowledged \| Message received \| Document posted in SAP/);
	assert.match(skill, /SAP accounting \| Posting confirmed \| Document posted/);
	assert.match(skill, /Retry requested \| Pending business confirmation \| Successful posting \| Open/);
});
