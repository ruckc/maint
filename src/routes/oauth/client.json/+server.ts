import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { clientMetadata } from '#lib/server/tasks.ts';

/** OAuth client ID metadata document (CIMD): this URL is Maint's client_id at Ruck Tasks. */
export const GET: RequestHandler = ({ url }) =>
	json(clientMetadata(url.origin), { headers: { 'cache-control': 'public, max-age=3600' } });
