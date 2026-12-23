// A synthetic MCP core. Never connects to an SAP system.
const readline = require('node:readline');
const schema = {
	type: 'object',
	properties: { class_name: { type: 'string' } },
	required: ['class_name'],
};
const tools = [
	{ name: 'GetClass', description: 'Read class', inputSchema: schema },
	{ name: 'UpdateClass', description: 'Update class', inputSchema: schema },
];
const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (line) => {
	const request = JSON.parse(line);
	if (request.id === undefined) return;
	let result;
	switch (request.method) {
		case 'initialize':
			result = { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
			break;
		case 'tools/list':
			result = { tools };
			break;
		case 'tools/call':
			result = request.params.arguments.class_name === 'Z_MISSING'
				? { isError: true, content: [{ type: 'text', text: 'Synthetic class not found' }] }
				: { content: [{ type: 'text', text: JSON.stringify(request.params) }] };
			break;
		default:
			throw new Error('Unexpected fixture request: ' + request.method);
	}
	process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n');
});
