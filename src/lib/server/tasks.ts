import { env } from 'cloudflare:workers';
import { error } from '@sveltejs/kit';
import { first, now, run } from './db';
import { seal, unseal } from './crypto';
import { saveState } from './auth';

/**
 * Ruck Tasks integration. Maint is a public OAuth client identified by its client ID metadata
 * document (CIMD) at /oauth/client.json; there is no dynamic client registration. Tasks are read and
 * written through the tracker's MCP endpoint with the user's own token.
 */
const SCOPE = 'tasks:read tasks:write';
export const clientId = (origin: string) => `${origin}/oauth/client.json`;
const redirectUri = (origin: string) => `${origin}/auth/tasks/callback`;
const resource = () => `${env.TASKS_URL}/mcp`;

export const clientMetadata = (origin: string) => ({
	client_id: clientId(origin),
	client_name: 'Maint',
	client_uri: origin,
	logo_uri: `${origin}/icon-192.png`,
	redirect_uris: [redirectUri(origin)],
	grant_types: ['authorization_code', 'refresh_token'],
	response_types: ['code'],
	token_endpoint_auth_method: 'none',
	scope: SCOPE
});

export async function authorizeUrl(origin: string, userId: string, returnTo: string) {
	const { state, challenge } = await saveState('tasks', userId, returnTo);
	const u = new URL(`${env.TASKS_URL}/oauth/authorize`);
	u.search = new URLSearchParams({
		response_type: 'code',
		client_id: clientId(origin),
		redirect_uri: redirectUri(origin),
		scope: SCOPE,
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		resource: resource()
	}).toString();
	return u.toString();
}

type TokenResponse = { access_token: string; refresh_token?: string; expires_in?: number };

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse | null> {
	const res = await fetch(`${env.TASKS_URL}/oauth/token`, {
		method: 'POST',
		headers: { accept: 'application/json' },
		body: new URLSearchParams({ ...params, resource: resource() })
	});
	return res.ok ? await res.json<TokenResponse>() : null;
}

async function store(userId: string, t: TokenResponse, previousRefresh?: string | null) {
	const refresh = t.refresh_token ?? previousRefresh ?? null;
	await run(
		`insert into tasks_connections (user_id, access_token, refresh_token, expires_at, connected_at) values (?, ?, ?, ?, ?)
		 on conflict (user_id) do update set access_token = excluded.access_token, refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`,
		userId,
		await seal(t.access_token),
		refresh ? await seal(refresh) : null,
		new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString(),
		now()
	);
}

export async function completeConnect(
	origin: string,
	userId: string,
	code: string,
	verifier: string
) {
	const t = await tokenRequest({
		grant_type: 'authorization_code',
		code,
		redirect_uri: redirectUri(origin),
		client_id: clientId(origin),
		code_verifier: verifier
	});
	if (!t) error(400, 'Ruck Tasks did not accept the connection');
	await store(userId, t);
}

export async function disconnect(origin: string, userId: string) {
	const c = await first<{ refresh_token: string | null; access_token: string }>(
		`select * from tasks_connections where user_id = ?`,
		userId
	);
	if (!c) return;
	const token = await unseal(c.refresh_token ?? c.access_token).catch(() => null);
	if (token) {
		await fetch(`${env.TASKS_URL}/oauth/revoke`, {
			method: 'POST',
			body: new URLSearchParams({ token, client_id: clientId(origin) })
		}).catch(() => {});
	}
	await run(`delete from tasks_connections where user_id = ?`, userId);
}

export const isConnected = async (userId: string) =>
	!!(await first(`select 1 from tasks_connections where user_id = ?`, userId));

/** A valid access token for the user, refreshed if needed; null when not connected or the grant was revoked. */
async function accessToken(origin: string, userId: string): Promise<string | null> {
	const c = await first<{ access_token: string; refresh_token: string | null; expires_at: string }>(
		`select access_token, refresh_token, expires_at from tasks_connections where user_id = ?`,
		userId
	);
	if (!c) return null;
	if (new Date(c.expires_at).getTime() - Date.now() > 60_000) return unseal(c.access_token);
	if (!c.refresh_token) return null;
	const refresh = await unseal(c.refresh_token);
	const t = await tokenRequest({
		grant_type: 'refresh_token',
		refresh_token: refresh,
		client_id: clientId(origin)
	});
	if (!t) {
		// The grant is gone (revoked or expired): forget it so the UI offers to reconnect.
		await run(`delete from tasks_connections where user_id = ?`, userId);
		return null;
	}
	await store(userId, t, refresh);
	return t.access_token;
}

export type Task = {
	id: string;
	title: string;
	status: 'todo' | 'doing' | 'blocked' | 'done';
	due_at?: string | null;
};
export type TaskInput = {
	title: string;
	notes?: string;
	priority?: number;
	project?: string;
	due_at?: string | null;
	status?: Task['status'];
};

/** Minimal MCP (streamable HTTP) client for one user's Ruck Tasks. */
export class TasksClient {
	private session: string | null = null;
	private started = false;
	private seq = 0;
	private constructor(private token: string) {}

	static async for(origin: string, userId: string): Promise<TasksClient | null> {
		const token = await accessToken(origin, userId);
		return token ? new TasksClient(token) : null;
	}

	private async rpc(method: string, params: unknown, notification = false): Promise<unknown> {
		const res = await fetch(resource(), {
			method: 'POST',
			headers: {
				authorization: `Bearer ${this.token}`,
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream',
				'mcp-protocol-version': '2025-06-18',
				...(this.session ? { 'mcp-session-id': this.session } : {})
			},
			body: JSON.stringify({
				jsonrpc: '2.0',
				method,
				params,
				...(notification ? {} : { id: ++this.seq })
			})
		});
		if (!res.ok) throw new Error(`Ruck Tasks ${method} failed: ${res.status}`);
		this.session = res.headers.get('mcp-session-id') ?? this.session;
		if (notification) return null;
		const text = await res.text();
		// A streamable HTTP server may answer as JSON or as one server-sent event carrying the JSON.
		const json = res.headers.get('content-type')?.includes('text/event-stream')
			? text
					.split('\n')
					.filter((l) => l.startsWith('data:'))
					.map((l) => l.slice(5).trim())
					.filter(Boolean)
					.at(-1)
			: text;
		const msg = JSON.parse(json ?? 'null') as {
			result?: unknown;
			error?: { message: string };
		} | null;
		if (!msg || msg.error)
			throw new Error(`Ruck Tasks ${method}: ${msg?.error?.message ?? 'empty response'}`);
		return msg.result;
	}

	private async call<T>(name: string, args: Record<string, unknown>): Promise<T> {
		if (!this.started) {
			await this.rpc('initialize', {
				protocolVersion: '2025-06-18',
				capabilities: {},
				clientInfo: { name: 'maint', version: '1' }
			});
			await this.rpc('notifications/initialized', {}, true).catch(() => {});
			this.started = true;
		}
		const r = (await this.rpc('tools/call', { name, arguments: args })) as {
			isError?: boolean;
			structuredContent?: unknown;
			content?: { type: string; text?: string }[];
		};
		const text = r.content?.find((c) => c.type === 'text')?.text;
		if (r.isError) throw new Error(`Ruck Tasks ${name}: ${text ?? 'error'}`);
		if (r.structuredContent) return r.structuredContent as T;
		return JSON.parse(text ?? 'null') as T;
	}

	private static task(r: unknown): Task {
		const t = (r && typeof r === 'object' && 'task' in r ? r.task : r) as Task | null;
		if (!t?.id) throw new Error('Ruck Tasks returned no task');
		return t;
	}

	create = async (t: TaskInput) => TasksClient.task(await this.call('create_task', strip(t)));
	update = async (id: string, t: Partial<TaskInput>) =>
		TasksClient.task(await this.call('update_task', { id, ...strip(t) }));
	note = (id: string, text: string) => this.call('add_note', { id, text });

	/** Every task of a project, done ones included, in one call. */
	async list(project: string): Promise<Task[]> {
		const r = await this.call<{ items?: Task[] } | Task[]>('list_tasks', {
			project,
			include_done: true
		});
		return Array.isArray(r) ? r : (r?.items ?? []);
	}

	/** The task, or null when it no longer exists (deleted in the tracker). */
	async get(id: string): Promise<Task | null> {
		try {
			return TasksClient.task(await this.call('get_task', { id }));
		} catch (e) {
			if (/not found|no task|404/i.test(String(e))) return null;
			throw e;
		}
	}
}

const strip = <T extends object>(o: T) =>
	Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
