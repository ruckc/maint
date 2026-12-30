import type { RequestHandler } from './$types';
import { env, waitUntil } from 'cloudflare:workers';
import { error, redirect } from '@sveltejs/kit';
import { requireUser, safeNext, takeState } from '#lib/server/auth.ts';
import { completeConnect } from '#lib/server/tasks.ts';
import { syncAll } from '#lib/server/sync.ts';

export const GET: RequestHandler = async ({ url, locals }) => {
	const user = requireUser(locals, url);
	const code = url.searchParams.get('code');
	if (!code) redirect(303, '/settings/tasks-denied');
	const iss = url.searchParams.get('iss');
	if (iss && iss !== env.TASKS_URL) error(400, 'Unexpected issuer');
	const state = await takeState('tasks', url.searchParams.get('state'));
	if (state.user_id !== user.id) error(400, 'This connection was started by a different account');
	await completeConnect(url.origin, user.id, code, state.verifier);
	// Create tasks for schedules that were waiting for this connection.
	waitUntil(syncAll(url.origin).catch(() => {}));
	redirect(303, safeNext(state.return_to));
};
