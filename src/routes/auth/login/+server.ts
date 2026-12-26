import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { loginUrl, safeNext } from '#lib/server/auth.ts';

export const GET: RequestHandler = async ({ url }) =>
	redirect(302, await loginUrl(url.origin, safeNext(url.searchParams.get('next'))), {
		external: true
	});
