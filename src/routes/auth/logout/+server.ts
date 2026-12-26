import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { endSession, providerLogoutUrl } from '#lib/server/auth.ts';

export const POST: RequestHandler = async ({ cookies, url }) => {
	await endSession(cookies);
	// Also end the session at the identity provider, otherwise "Sign in" would silently sign straight back in.
	const next = await providerLogoutUrl(url.origin);
	if (next) redirect(303, next, { external: true });
	redirect(303, '/');
};
