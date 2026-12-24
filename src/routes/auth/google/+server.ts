import { redirect } from '@sveltejs/kit';
import { googleAuthUrl, safeNext } from '#lib/server/auth.ts';

export const GET = async ({ url }) =>
	redirect(302, await googleAuthUrl(url.origin, safeNext(url.searchParams.get('next'))), {
		external: true
	});
