import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { requireUser, safeNext } from '#lib/server/auth.ts';
import { authorizeUrl } from '#lib/server/tasks.ts';

/** Starts connecting Ruck Tasks. The rest of the path is where to return to (the dashboard when empty). */
export const GET: RequestHandler = async ({ url, locals, params }) => {
	const user = requireUser(locals, url);
	redirect(302, await authorizeUrl(url.origin, user.id, safeNext(`/${params.next}`)), {
		external: true
	});
};
