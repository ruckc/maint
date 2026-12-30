import type { PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth.ts';
import { env } from 'cloudflare:workers';
import { pushPublicKey } from '#lib/server/push.ts';

export const load = (async ({ locals, url, params }) => {
	requireUser(locals, url);
	if (params.notice && params.notice !== 'tasks-denied') error(404, 'Not found');
	return {
		title: 'Settings',
		tasksUrl: env.TASKS_URL,
		pushKey: pushPublicKey(),
		denied: params.notice === 'tasks-denied'
	};
}) satisfies PageServerLoad;
