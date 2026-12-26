import type { RequestHandler } from './$types';
import { dev } from '$app/env';
import { error, redirect } from '@sveltejs/kit';
import { startSession, upsertUser } from '#lib/server/auth.ts';

/** Local development only: signs in as any email without the identity provider. Never available in a built Worker. */
export const GET: RequestHandler = async ({ url, cookies }) => {
	if (!dev) error(404, 'Not found');
	const email = url.searchParams.get('email') ?? 'dev@example.com';
	await startSession(
		cookies,
		await upsertUser({ sub: `dev:${email}`, email, name: email.split('@')[0] })
	);
	redirect(303, '/');
};
