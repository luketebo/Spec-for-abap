const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const { test } = require('node:test');

const files = new Map();
const writes = [];
const messages = [];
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
			writeFile: async (uri, bytes) => {
				writes.push(uri);
				files.set(uri, bytes.toString('utf8'));
			},
			delete: async (uri) => files.delete(uri),
		},
	},
	window: {
		showInformationMessage: (message) => messages.push(message),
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

test('repeated startup and manual refresh leave an unchanged guide byte-for-byte intact', async () => {
	const path = '/abap/AGENTS.md';
	files.delete(path);
	const before = writes.length;
	await guide.ensureAbapAgentGuide();
	const initial = files.get(path);
	assert.ok(initial.includes('DNOVA ABAP AGENT GUIDE:START'));
	await guide.ensureAbapAgentGuide();
	await guide.createAbapAgentGuide();
	assert.equal(files.get(path), initial);
	assert.equal(writes.length - before, 1);
	assert.match(messages.at(-1), /already up to date/);
});

test('refresh replaces outdated generated content but preserves all surrounding CRLF user text', async () => {
	const path = '/abap/AGENTS.md';
	const prefix = '# My workspace notes  \r\n\r\n\r\n';
	const suffix = '\r\n\r\n# My own rule  \r\n\r\n';
	const start = '<!-- DNOVA ABAP AGENT GUIDE:START -->';
	const end = '<!-- DNOVA ABAP AGENT GUIDE:END -->';
	files.set(path, prefix + start + '\r\nold guide\r\n' + end + suffix);
	const before = writes.length;
	await guide.createAbapAgentGuide();
	const refreshed = files.get(path);
	assert.ok(refreshed.startsWith(prefix + start + '\r\n'));
	assert.ok(refreshed.endsWith(end + suffix));
	assert.ok(!refreshed.includes('old guide'));
	assert.ok(!/(?<!\r)\n/.test(refreshed));
	await guide.ensureAbapAgentGuide();
	assert.equal(files.get(path), refreshed);
	assert.equal(writes.length - before, 1);
});

test('adding the guide preserves existing bytes and follows its line endings', async () => {
	const path = '/abap/AGENTS.md';
	const original = '# Notes  \r\n\r\n\r\n';
	files.set(path, original);
	await guide.createAbapAgentGuide();
	const result = files.get(path);
	assert.ok(result.startsWith(original + '<!-- DNOVA ABAP AGENT GUIDE:START -->'));
	assert.ok(!/(?<!\r)\n/.test(result));
});
