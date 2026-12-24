import type { PageServerLoad, Actions } from './$types';
import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth.ts';
import { household } from '#lib/server/access.ts';
import { all, first, run } from '#lib/server/db.ts';
import { invalid, oneOf, text } from '#lib/server/form.ts';

const ROLES = ['owner', 'editor', 'viewer'] as const;

export const load = (async ({ params, locals, url }) => {
	const user = requireUser(locals, url);
	const h = await household(user.id, params.hid);
	const members = await all<{ user_id: string; name: string; email: string; role: string }>(
		`select m.user_id, u.name, u.email, m.role from members m join users u on u.id = m.user_id where m.household_id = ? order by u.name`,
		h.id
	);
	const invites = await all<{ email: string; role: string }>(
		`select email, role from invites where household_id = ? order by email`,
		h.id
	);
	return { title: `${h.name} settings`, household: h, members, invites, me: user.id };
}) satisfies PageServerLoad;

const owners = async (hid: string) =>
	(
		await first<{ n: number }>(
			`select count(*) as n from members where household_id = ? and role = 'owner'`,
			hid
		)
	)?.n ?? 0;

export const actions = {
	rename: async ({ request, params, locals }) => {
		const h = await household(requireUser(locals).id, params.hid, 'owner');
		const fd = await request.formData();
		const name = text(fd, 'name', 80);
		if (!name) return invalid('Give the household a name');
		await run(`update households set name = ? where id = ?`, name, h.id);
	},
	invite: async ({ request, params, locals }) => {
		const h = await household(requireUser(locals).id, params.hid, 'owner');
		const fd = await request.formData();
		const email = text(fd, 'email', 200)?.toLowerCase();
		if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
			return invalid('Enter an email address');
		const role = oneOf(fd, 'role', ROLES, 'editor');
		const existing = await first<{ id: string }>(`select id from users where email = ?`, email);
		if (existing) {
			await run(
				`insert or ignore into members (household_id, user_id, role) values (?, ?, ?)`,
				h.id,
				existing.id,
				role
			);
		} else {
			await run(
				`insert or replace into invites (household_id, email, role, created_at) values (?, ?, ?, ?)`,
				h.id,
				email,
				role,
				new Date().toISOString()
			);
		}
	},
	uninvite: async ({ request, params, locals }) => {
		const h = await household(requireUser(locals).id, params.hid, 'owner');
		await run(
			`delete from invites where household_id = ? and email = ?`,
			h.id,
			text(await request.formData(), 'email')
		);
	},
	setRole: async ({ request, params, locals }) => {
		const h = await household(requireUser(locals).id, params.hid, 'owner');
		const fd = await request.formData();
		const userId = text(fd, 'user_id');
		const role = oneOf(fd, 'role', ROLES, 'viewer');
		const current = await first<{ role: string }>(
			`select role from members where household_id = ? and user_id = ?`,
			h.id,
			userId
		);
		if (!current) return invalid('Not a member');
		if (current.role === 'owner' && role !== 'owner' && (await owners(h.id)) <= 1)
			return invalid('A household needs at least one owner');
		await run(
			`update members set role = ? where household_id = ? and user_id = ?`,
			role,
			h.id,
			userId
		);
	},
	remove: async ({ request, params, locals }) => {
		const user = requireUser(locals);
		const fd = await request.formData();
		const userId = text(fd, 'user_id');
		// Anyone may leave; only owners remove others.
		const h = await household(user.id, params.hid, userId === user.id ? 'viewer' : 'owner');
		const current = await first<{ role: string }>(
			`select role from members where household_id = ? and user_id = ?`,
			h.id,
			userId
		);
		if (!current) return invalid('Not a member');
		if (current.role === 'owner' && (await owners(h.id)) <= 1)
			return invalid('A household needs at least one owner');
		await run(`delete from members where household_id = ? and user_id = ?`, h.id, userId);
		// Their schedules stay but stop producing tasks until reassigned.
		await run(
			`update schedules set assignee_id = null where assignee_id = ? and asset_id in (select id from assets where household_id = ?)`,
			userId,
			h.id
		);
		if (userId === user.id) redirect(303, '/');
	}
} satisfies Actions;
