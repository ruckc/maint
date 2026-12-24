import type { PageServerLoad, Actions } from './$types';
import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth.ts';
import { disconnect } from '#lib/server/tasks.ts';
import { env } from 'cloudflare:workers';

export const load = (async ({ locals, url }) => {
	requireUser(locals, url);
	return {
		title: 'Settings',
		tasksUrl: env.TASKS_URL,
		denied: url.searchParams.get('tasks') === 'denied'
	};
}) satisfies PageServerLoad;

export const actions = {
	disconnect: async ({ locals, url }) => {
		await disconnect(url.origin, requireUser(locals).id);
		redirect(303, '/settings');
	}
} satisfies Actions;
