const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const { after, before, test } = require('node:test');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

let facade;
let client;
let stderr = '';
const root = join(__dirname, '..');

before(async () => {
	facade = spawn(process.execPath, [
		join(root, 'out', 'abapFacade.js'),
		'--transport', 'http',
		'--host', '127.0.0.1',
		'--port', '0',
		'--core-server', join(__dirname, 'fixtures', 'facade-core.cjs'),
	], { stdio: ['ignore', 'ignore', 'pipe'] });

	const url = await new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('Facade did not start: ' + stderr)), 10000);
		facade.on('error', (error) => { clearTimeout(timer); reject(error); });
		facade.on('exit', (code) => { clearTimeout(timer); reject(new Error('Facade exited: ' + code + '\n' + stderr)); });
		facade.stderr.on('data', (chunk) => {
			stderr += chunk.toString();
			const match = stderr.match(/HTTP listening on (http:\/\/127\.0\.0\.1:[1-9]\d*\/mcp)/);
			if (match) { clearTimeout(timer); resolve(match[1]); }
		});
	});
	client = new Client({ name: 'facade-consumer-contract', version: '1' });
	await client.connect(new StreamableHTTPClientTransport(new URL(url)));
}, { timeout: 15000 });

after(async () => {
	try {
		await client?.close();
	} finally {
		if (facade && facade.exitCode === null && facade.signalCode === null) {
			const exited = once(facade, 'exit');
			facade.kill();
			const force = setTimeout(() => facade.kill('SIGKILL'), 2000);
			try { await exited; } finally { clearTimeout(force); }
		}
	}
});

function jsonContent(result) {
	assert.equal(result.isError ?? false, false);
	assert.equal(result.content[0].type, 'text');
	return JSON.parse(result.content[0].text);
}

test('Copilot-facing consumer sees only the five stable tool entry points', async () => {
	const { tools } = await client.listTools();
	assert.deepEqual(tools.map((tool) => tool.name).sort(), [
		'abap_execute', 'abap_read', 'abap_search', 'abap_tool_search', 'abap_write',
	]);
	for (const name of ['abap_read', 'abap_search', 'abap_write', 'abap_execute']) {
		const tool = tools.find((entry) => entry.name === name);
		assert.deepEqual([...tool.inputSchema.required].sort(), ['arguments', 'tool']);
		assert.equal(tool.inputSchema.properties.arguments.type, 'object');
	}
});

test('discover then read preserves consumer arguments and result', async () => {
	const search = jsonContent(await client.callTool({ name: 'abap_tool_search', arguments: { query: 'GetClass' } }));
	const found = search.results.find((tool) => tool.name === 'GetClass');
	assert.equal(found.facade, 'abap_read');
	assert.deepEqual(found.inputSchema.required, ['class_name']);
	const args = { class_name: 'ZCL_CONTRACT_EXAMPLE' };
	const read = jsonContent(await client.callTool({ name: found.facade, arguments: { tool: found.name, arguments: args } }));
	assert.deepEqual(read, { name: 'GetClass', arguments: args });
});

test('a write routed through read and a missing core tool are explicit errors', async () => {
	const write = await client.callTool({ name: 'abap_read', arguments: { tool: 'UpdateClass', arguments: { class_name: 'ZCL_EXAMPLE' } } });
	assert.equal(write.isError, true);
	assert.match(write.content[0].text, /Use abap_write/);
	const missing = await client.callTool({ name: 'abap_read', arguments: { tool: 'GetNonexistent', arguments: {} } });
	assert.equal(missing.isError, true);
	assert.match(missing.content[0].text, /Unknown core tool/);
});

test('core failure remains an error rather than becoming apparent success', async () => {
	const read = await client.callTool({ name: 'abap_read', arguments: { tool: 'GetClass', arguments: { class_name: 'Z_MISSING' } } });
	assert.equal(read.isError, true);
	assert.equal(read.content[0].text, 'Synthetic class not found');
});
