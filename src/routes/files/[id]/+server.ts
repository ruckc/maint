import type { RequestHandler } from './$types';
import { env } from 'cloudflare:workers';
import { error } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth.ts';
import { asset, household } from '#lib/server/access.ts';
import { first } from '#lib/server/db.ts';

const INLINE = /^(image\/(jpeg|png|webp|gif|avif)|application\/pdf)$/;

export const GET: RequestHandler = async ({ params, locals, url }) => {
	const user = requireUser(locals, url);
	const doc = await first<{
		household_id: string;
		asset_id: string | null;
		r2_key: string;
		content_type: string;
		filename: string;
	}>(
		`select household_id, asset_id, r2_key, content_type, filename from documents where id = ?`,
		params.id
	);
	if (!doc) error(404, 'Not found');
	// A file is as visible as the thing it belongs to.
	if (doc.asset_id) await asset(user.id, doc.asset_id);
	else await household(user.id, doc.household_id);
	const obj = await env.FILES.get(doc.r2_key);
	if (!obj) error(404, 'Not found');
	// Only known-safe types render in the browser; anything else (HTML, SVG...) is forced to download.
	const inline = INLINE.test(doc.content_type);
	return new Response(obj.body, {
		headers: {
			'content-type': inline ? doc.content_type : 'application/octet-stream',
			'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(doc.filename)}`,
			'content-security-policy': "default-src 'none'; sandbox",
			'cache-control': 'private, max-age=86400'
		}
	});
};
