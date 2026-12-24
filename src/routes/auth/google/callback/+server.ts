import type { RequestHandler } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { googleExchange, safeNext, startSession, takeState, upsertUser } from '#lib/server/auth.ts';

export const GET: RequestHandler = async ({ url, cookies }) => {
	const code = url.searchParams.get('code');
	if (!code)
		error(
			400,
			url.searchParams.get('error') === 'access_denied' ? 'Sign-in was cancelled' : 'Missing code'
		);
	const state = await takeState('google', url.searchParams.get('state'));
	const claims = await googleExchange(url.origin, code, state.verifier);
	await startSession(cookies, await upsertUser(claims));
	redirect(303, safeNext(state.return_to));
};
