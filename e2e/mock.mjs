// Stand-ins for Ruck Tasks (OAuth + MCP) and the Gemini API, used by e2e/run.mjs.
import http from 'node:http';

export function startMock(port) {
	const tasks = new Map();
	let seq = 0;
	const calls = { gemini: [] };
	const json = (res, body, status = 200, headers = {}) => {
		res.writeHead(status, { 'content-type': 'application/json', ...headers });
		res.end(JSON.stringify(body));
	};
	const tool = (name, a) => {
		if (name === 'create_task') {
			const t = { id: `t${++seq}`, status: 'todo', notes: '', ...a };
			tasks.set(t.id, t);
			return t;
		}
		if (name === 'list_tasks')
			return { items: [...tasks.values()].filter((t) => t.project === a.project) };
		const t = tasks.get(a.id);
		if (!t) throw new Error('Task not found');
		if (name === 'update_task') Object.assign(t, a);
		if (name === 'add_note') t.notes += `\n${a.text}`;
		return t;
	};
	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url, `http://localhost:${port}`);
		let body = '';
		for await (const c of req) body += c;
		if (url.pathname === '/oauth/authorize') {
			const back = new URL(url.searchParams.get('redirect_uri'));
			back.searchParams.set('code', 'code-1');
			back.searchParams.set('state', url.searchParams.get('state'));
			back.searchParams.set('iss', `http://localhost:${port}`);
			res.writeHead(302, { location: back.toString() });
			return res.end();
		}
		if (url.pathname === '/oauth/token')
			return json(res, { access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
		if (url.pathname === '/mcp') {
			if (req.headers.authorization !== 'Bearer at') return json(res, {}, 401);
			const msg = JSON.parse(body);
			if (msg.id === undefined) return res.writeHead(202).end();
			if (msg.method === 'initialize')
				return json(
					res,
					{
						jsonrpc: '2.0',
						id: msg.id,
						result: { protocolVersion: '2025-06-18', capabilities: {} }
					},
					200,
					{ 'mcp-session-id': 's1' }
				);
			try {
				const out = tool(msg.params.name, msg.params.arguments);
				// Answer as an SSE frame to exercise that branch of the client.
				res.writeHead(200, { 'content-type': 'text/event-stream' });
				return res.end(
					`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(out) }] } })}\n\n`
				);
			} catch (e) {
				return json(res, {
					jsonrpc: '2.0',
					id: msg.id,
					result: { isError: true, content: [{ type: 'text', text: e.message }] }
				});
			}
		}
		if (url.pathname.includes(':generateContent')) {
			const reqBody = JSON.parse(body);
			calls.gemini.push(reqBody);
			if (reqBody.tools) {
				const text =
					'Found it.\n```json\n' +
					JSON.stringify({
						summary: 'From the owner manual.',
						items: [
							{
								title: 'Change engine oil and filter',
								instructions: '0W-20, 4.4 qt',
								interval_months: 6,
								usage_interval: 5000,
								usage_unit: 'mi',
								confidence: 'high',
								sources: [{ url: 'https://example.com/manual', title: 'Owner manual' }]
							},
							{
								title: 'Replace cabin air filter',
								instructions: '',
								interval_months: 12,
								usage_interval: null,
								usage_unit: null,
								confidence: 'medium',
								sources: []
							}
						]
					}) +
					'\n```';
				return json(res, {
					candidates: [
						{
							content: { parts: [{ text }] },
							groundingMetadata: {
								groundingChunks: [{ web: { uri: 'https://example.com/g', title: 'Grounded' } }]
							}
						}
					]
				});
			}
			const text = JSON.stringify({
				doc_type: 'invoice',
				vendor: 'Acme Auto',
				date: '2026-12-01',
				total: 120.5,
				parts_cost: 80.5,
				labor_cost: 40,
				summary: 'Oil change',
				make: null,
				model: null,
				serial: null,
				year: null,
				reading: null,
				reading_unit: null,
				line_items: [{ description: 'Oil', amount: 80.5 }]
			});
			return json(res, { candidates: [{ content: { parts: [{ text }] } }] });
		}
		json(res, {}, 404);
	});
	return new Promise((resolve) =>
		server.listen(port, () => resolve({ tasks, calls, close: () => server.close() }))
	);
}
