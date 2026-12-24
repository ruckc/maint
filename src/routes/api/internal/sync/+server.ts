import type { RequestHandler } from './$types';
import { env } from 'cloudflare:workers';
import { error, json } from '@sveltejs/kit';
import { sha256 } from '#lib/server/crypto.ts';
import { syncAll } from '#lib/server/sync.ts';

/** Called by the companion scheduler Worker (see scheduler/). Authenticated with the shared SYNC_SECRET. */
export const POST: RequestHandler = async ({ request, url }) => {
	const given = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
	// Compare digests so the comparison does not leak the secret's length or prefix.
	if (!env.SYNC_SECRET || (await sha256(given)) !== (await sha256(env.SYNC_SECRET)))
		error(401, 'Unauthorized');
	return json(await syncAll(url.origin));
};
