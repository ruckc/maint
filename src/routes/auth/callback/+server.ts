import type { RequestHandler } from './$types';
import { env } from 'cloudflare:workers';
import { error, redirect } from '@sveltejs/kit';
import { exchangeCode, safeNext, startSession, takeState, upsertUser } from '#lib/server/auth.ts';

export const GET: RequestHandler = async ({ url, cookies }) => {
	const code = url.searchParams.get('code');
	if (!code)
		error(
			400,
			url.searchParams.get('error') === 'access_denied' ? 'Sign-in was cancelled' : 'Missing code'
		);
	// The provider names itself on the response (RFC 9207); anything else did not come from it.
	const iss = url.searchParams.get('iss');
	if (iss && iss !== env.OIDC_ISSUER) error(400, 'Unexpected issuer');
	const state = await takeState('login', url.searchParams.get('state'));
	const claims = await exchangeCode(url.origin, code, state.verifier);
	await startSession(cookies, await upsertUser(claims));
	redirect(303, safeNext(state.return_to));
};
