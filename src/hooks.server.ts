import type { Handle } from '@sveltejs/kit/hooks';
import { ready } from '#lib/server/db.ts';
import { sessionUser } from '#lib/server/auth.ts';

export const handle: Handle = async ({ event, resolve }) => {
	await ready();
	event.locals.user = await sessionUser(event.cookies);
	const response = await resolve(event);
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('x-frame-options', 'DENY');
	response.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	return response;
};
