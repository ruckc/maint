import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { publicJwk } from '#lib/server/auth.ts';

/** The public half of the key Maint signs its client assertions with (private_key_jwt). */
export const GET: RequestHandler = () => {
	const key = publicJwk();
	return json({ keys: key ? [key] : [] }, { headers: { 'cache-control': 'public, max-age=300' } });
};
