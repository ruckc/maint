import type { RequestHandler } from './$types';
import { env } from 'cloudflare:workers';
import { dev } from '$app/env';
import { redirect } from '@sveltejs/kit';
import { loginUrl, safeNext } from '#lib/server/auth.ts';

/** Starts sign-in. The rest of the path is where to return to: /auth/login/a/123 comes back to /a/123. */
export const GET: RequestHandler = async ({ url, params }) => {
	// Local development without the identity provider's key uses the fake sign-in.
	if (dev && !env.OIDC_PRIVATE_KEY) redirect(302, '/auth/dev');
	redirect(302, await loginUrl(url.origin, safeNext(`/${params.next}`)), { external: true });
};
