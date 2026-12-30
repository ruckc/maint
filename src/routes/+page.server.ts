import type { PageServerLoad } from './$types';
import { redirect } from '@sveltejs/kit';
import { dueItems } from '#lib/server/queries.ts';

export const load = (async ({ locals, parent }) => {
	if (!locals.user) return { due: [] };
	// With a single household there is nothing to choose between: open it.
	const { households } = await parent();
	if (households.length === 1) redirect(303, `/h/${households[0].id}`);
	return {
		due: (await dueItems(locals.user.id)).filter(
			(d) => d.state !== 'upcoming' && d.state !== 'unscheduled'
		)
	};
}) satisfies PageServerLoad;
