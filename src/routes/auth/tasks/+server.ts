import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { requireUser, safeNext } from '#lib/server/auth.ts';
import { authorizeUrl } from '#lib/server/tasks.ts';

export const GET: RequestHandler = async ({ url, locals }) => {
	const user = requireUser(locals, url);
	redirect(
		302,
		await authorizeUrl(url.origin, user.id, safeNext(url.searchParams.get('next') ?? '/settings')),
		{ external: true }
	);
};
