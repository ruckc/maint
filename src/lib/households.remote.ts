import { env } from 'cloudflare:workers';
import * as v from 'valibot';
import { invalid, redirect } from '@sveltejs/kit';
import { form, getRequestEvent } from '$app/server';
import { requireUser } from '#lib/server/auth.ts';
import { asset, household, isOwner } from '#lib/server/access.ts';
import { first, insert, newId, now, run } from '#lib/server/db.ts';
import { id, number, oneOf, optionalId, text } from '#lib/server/form.ts';
import { KIND_VALUES } from '#lib/kinds.ts';
import { syncAll } from '#lib/server/sync.ts';
import { disconnect } from '#lib/server/tasks.ts';

/** Spaces (stored as households), their members, sharing of single things, and the signed-in person's own settings. */
const ROLES = ['owner', 'editor', 'viewer'] as const;
const me = () => requireUser(getRequestEvent().locals);

export const createHousehold = form(v.object({ name: text(80), timezone: text(64) }), async (d) => {
	const user = me();
	if (!d.name) invalid('Give the space a name');
	let timezone = d.timezone ?? 'UTC';
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: timezone });
	} catch {
		timezone = 'UTC';
	}
	const hid = newId();
	await insert('households', { id: hid, name: d.name, timezone, created_at: now() });
	await insert('members', { household_id: hid, user_id: user.id, role: 'owner' });
	redirect(303, `/s/${hid}`);
});

export const createAsset = form(
	v.object({
		hid: id,
		name: text(120),
		kind: oneOf(KIND_VALUES, 'other'),
		parent_id: optionalId,
		make: text(80),
		model: text(80),
		year: number
	}),
	async (d) => {
		const user = me();
		// Adding inside a thing needs editor rights on that thing; adding at the top needs them on the space.
		const h = d.parent_id
			? (await asset(user.id, d.parent_id, 'editor')).household
			: await household(user.id, d.hid, 'editor');
		if (h.id !== d.hid) invalid('Unknown parent');
		if (!d.name) invalid('Give it a name');
		const aid = newId();
		await insert('assets', {
			id: aid,
			household_id: h.id,
			parent_id: d.parent_id,
			kind: d.kind,
			name: d.name,
			make: d.make,
			model: d.model,
			year: d.year,
			created_by: user.id,
			created_at: now()
		});
		// With the research agent available, open the tab that looks up the maintenance schedule.
		redirect(303, env.GEMINI_API_KEY ? `/a/${aid}/schedules` : `/a/${aid}`);
	}
);

export const syncHousehold = form(v.object({ hid: id }), async (d) => {
	const h = await household(me().id, d.hid, 'editor');
	return { synced: await syncAll(getRequestEvent().url.origin, h.id) };
});

export const renameHousehold = form(v.object({ hid: id, name: text(80) }), async (d) => {
	const h = await household(me().id, d.hid, 'owner');
	if (!d.name) invalid('Give the space a name');
	await run(`update households set name = ? where id = ?`, d.name, h.id);
	return { saved: true };
});

export const invite = form(
	v.object({ hid: id, email: text(200), role: oneOf(ROLES, 'editor') }),
	async (d) => {
		const h = await household(me().id, d.hid, 'owner');
		const email = d.email?.toLowerCase();
		if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) invalid('Enter an email address');
		const existing = await first<{ id: string }>(`select id from users where email = ?`, email);
		if (existing) {
			await run(
				`insert or ignore into members (household_id, user_id, role) values (?, ?, ?)`,
				h.id,
				existing.id,
				d.role
			);
		} else {
			await run(
				`insert or replace into invites (household_id, email, role, created_at) values (?, ?, ?, ?)`,
				h.id,
				email,
				d.role,
				now()
			);
		}
	}
);

export const uninvite = form(v.object({ hid: id, email: text(200) }), async (d) => {
	const h = await household(me().id, d.hid, 'owner');
	await run(`delete from invites where household_id = ? and email = ?`, h.id, d.email);
});

const owners = async (hid: string) =>
	(
		await first<{ n: number }>(
			`select count(*) as n from members where household_id = ? and role = 'owner'`,
			hid
		)
	)?.n ?? 0;
const roleOf = (hid: string, userId: string) =>
	first<{ role: string }>(
		`select role from members where household_id = ? and user_id = ?`,
		hid,
		userId
	);

export const setRole = form(
	v.object({ hid: id, user_id: id, role: oneOf(ROLES, 'viewer') }),
	async (d) => {
		const h = await household(me().id, d.hid, 'owner');
		const current = await roleOf(h.id, d.user_id);
		if (!current) invalid('Not a member');
		if (current.role === 'owner' && d.role !== 'owner' && (await owners(h.id)) <= 1)
			invalid('A space needs at least one owner');
		await run(
			`update members set role = ? where household_id = ? and user_id = ?`,
			d.role,
			h.id,
			d.user_id
		);
		return { saved: true };
	}
);

export const removeMember = form(v.object({ hid: id, user_id: id }), async (d) => {
	const user = me();
	// Anyone may leave; only owners remove others.
	const h = await household(user.id, d.hid, d.user_id === user.id ? 'viewer' : 'owner');
	const current = await roleOf(h.id, d.user_id);
	if (!current) invalid('Not a member');
	if (current.role === 'owner' && (await owners(h.id)) <= 1)
		invalid('A space needs at least one owner');
	await run(`delete from members where household_id = ? and user_id = ?`, h.id, d.user_id);
	// Their schedules stay but stop producing tasks until reassigned.
	await run(
		`update schedules set assignee_id = null where assignee_id = ? and asset_id in (select id from assets where household_id = ?)`,
		d.user_id,
		h.id
	);
	if (d.user_id === user.id) redirect(303, '/');
});

/** Sharing one thing (and everything inside it) needs the owner role on it. */
async function ownedAsset(aid: string) {
	const { asset: a, household: h } = await asset(me().id, aid);
	if (!isOwner(h.role)) invalid('Only an owner can change who this is shared with');
	return a;
}

export const shareAsset = form(
	v.object({ aid: id, email: text(200), role: oneOf(ROLES, 'viewer') }),
	async (d) => {
		const a = await ownedAsset(d.aid);
		const email = d.email?.toLowerCase();
		if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) invalid('Enter an email address');
		const existing = await first<{ id: string }>(`select id from users where email = ?`, email);
		if (existing) {
			await run(
				`insert or replace into asset_members (asset_id, user_id, role) values (?, ?, ?)`,
				a.id,
				existing.id,
				d.role
			);
		} else {
			await run(
				`insert or replace into asset_invites (asset_id, email, role, created_at) values (?, ?, ?, ?)`,
				a.id,
				email,
				d.role,
				now()
			);
		}
	}
);

export const unshareAsset = form(
	v.object({ aid: id, user_id: optionalId, email: text(200) }),
	async (d) => {
		const a = await ownedAsset(d.aid);
		if (d.user_id) {
			await run(`delete from asset_members where asset_id = ? and user_id = ?`, a.id, d.user_id);
			// Jobs assigned to someone who can no longer see the thing stop producing tasks until reassigned.
			await run(
				`with recursive down(id) as (select ?2 union select x.id from assets x join down on x.parent_id = down.id)
				 update schedules set assignee_id = null where assignee_id = ?1 and asset_id in (select id from down)
				 and not exists (select 1 from members m where m.household_id = ?3 and m.user_id = ?1)`,
				d.user_id,
				a.id,
				a.household_id
			);
		}
		if (d.email)
			await run(`delete from asset_invites where asset_id = ? and email = ?`, a.id, d.email);
	}
);

export const disconnectTasks = form(async () => {
	await disconnect(getRequestEvent().url.origin, me().id);
});
