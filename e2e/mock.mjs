// Stand-ins for Ruck Tasks (OAuth + MCP) and the Gemini API, used by e2e/run.mjs.
import http from 'node:http';
import crypto from 'node:crypto';

export function startMock(port, clientPublicJwk) {
	const usedJti = new Set();
	/** Checks a private_key_jwt client assertion the way auth.ruck.io does. */
	const assertionOk = (form, tokenEndpoint) => {
		if (
			form.get('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
		)
			return false;
		const [h, p, sig] = (form.get('client_assertion') ?? '').split('.');
		if (!sig) return false;
		const header = JSON.parse(Buffer.from(h, 'base64url'));
		const claims = JSON.parse(Buffer.from(p, 'base64url'));
		const now = Date.now() / 1000;
		const valid = crypto.verify(
			'sha256',
			Buffer.from(`${h}.${p}`),
			{
				key: crypto.createPublicKey({ key: clientPublicJwk, format: 'jwk' }),
				dsaEncoding: 'ieee-p1363'
			},
			Buffer.from(sig, 'base64url')
		);
		const ok =
			valid &&
			header.alg === 'ES256' &&
			header.kid === clientPublicJwk.kid &&
			claims.iss === form.get('client_id') &&
			claims.sub === claims.iss &&
			claims.aud === tokenEndpoint &&
			claims.exp > now &&
			claims.exp - claims.iat <= 300 &&
			!usedJti.has(claims.jti);
		usedJti.add(claims.jti);
		return ok;
	};
	const tasks = new Map();
	let seq = 0;
	const calls = { gemini: [] };
	const origin = `http://localhost:${port}`;
	// The identity provider half of the mock: who signs in next, and the nonce each issued code must echo.
	const idp = { email: 'alex@example.com', verified: true, nonces: new Map() };
	const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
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
		if (url.pathname === '/.well-known/openid-configuration')
			return json(res, {
				issuer: origin,
				authorization_endpoint: origin + '/authorize',
				token_endpoint: origin + '/token',
				end_session_endpoint: origin + '/end_session'
			});
		if (url.pathname === '/authorize') {
			const code = 'idp-' + (idp.nonces.size + 1);
			idp.nonces.set(code, {
				nonce: url.searchParams.get('nonce'),
				aud: url.searchParams.get('client_id'),
				email: idp.email,
				verified: idp.verified
			});
			const back = new URL(url.searchParams.get('redirect_uri'));
			back.searchParams.set('code', code);
			back.searchParams.set('state', url.searchParams.get('state'));
			back.searchParams.set('iss', origin);
			res.writeHead(302, { location: back.toString() });
			return res.end();
		}
		if (url.pathname === '/token') {
			const form = new URLSearchParams(body);
			const issued = idp.nonces.get(form.get('code'));
			if (!issued || !form.get('code_verifier')) return json(res, { error: 'invalid_grant' }, 400);
			if (form.get('client_secret') || !assertionOk(form, origin + '/token'))
				return json(res, { error: 'invalid_client' }, 401);
			idp.nonces.delete(form.get('code'));
			calls.token = Object.fromEntries(form);
			const claims = {
				iss: origin,
				aud: issued.aud,
				sub: 'sub-' + issued.email,
				email: issued.email,
				email_verified: issued.verified,
				name: issued.email.split('@')[0],
				nonce: issued.nonce,
				exp: Math.floor(Date.now() / 1000) + 300
			};
			return json(res, {
				access_token: 'x',
				id_token: [b64u({ alg: 'none' }), b64u(claims), 'sig'].join('.')
			});
		}
		if (url.pathname === '/end_session') {
			res.writeHead(302, { location: url.searchParams.get('post_logout_redirect_uri') });
			return res.end();
		}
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
								sources: [
									{ url: 'https://example.com/manual', title: 'Owner manual' },
									// Real answers often cite the same page twice.
									{ url: 'https://example.com/manual', title: 'Owner manual, page 2' }
								]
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
		server.listen(port, () => resolve({ tasks, calls, idp, close: () => server.close() }))
	);
}
