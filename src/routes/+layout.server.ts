import type { LayoutServerLoad } from './$types';
import { all } from '#lib/server/db.ts';
import { isConnected } from '#lib/server/tasks.ts';

export const load = (async ({ locals }) => {
	const user = locals.user;
	if (!user) return { user: null, households: [], tasksConnected: false };
	const households = await all<{ id: string; name: string; role: string }>(
		`select h.id, h.name, m.role from households h join members m on m.household_id = h.id where m.user_id = ? order by h.name`,
		user.id
	);
	return { user, households, tasksConnected: await isConnected(user.id) };
}) satisfies LayoutServerLoad;
