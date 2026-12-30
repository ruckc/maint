import type { PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth.ts';
import { env } from 'cloudflare:workers';

export const load = (async ({ locals, url, params }) => {
	requireUser(locals, url);
	if (params.notice && params.notice !== 'tasks-denied') error(404, 'Not found');
	return {
		title: 'Settings',
		tasksUrl: env.TASKS_URL,
		denied: params.notice === 'tasks-denied'
	};
}) satisfies PageServerLoad;
