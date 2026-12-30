import { error } from '@sveltejs/kit';
import { all, first } from './db';

export type Role = 'owner' | 'editor' | 'viewer';
const rank: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };

export type Household = { id: string; name: string; timezone: string; role: Role };
export type Asset = {
	id: string;
	household_id: string;
	parent_id: string | null;
	kind: string;
	name: string;
	make: string | null;
	model: string | null;
	serial: string | null;
	year: number | null;
	location: string | null;
	notes: string | null;
	purchase_date: string | null;
	purchase_price_cents: number | null;
	warranty_expires: string | null;
	warranty_task_id: string | null;
	archived: number;
	created_by: string | null;
	created_at: string;
};

/**
 * Access works on one tree. A space (the `households` table) is the top of it and has members;
 * any thing below can additionally be shared with people (`asset_members`). A share covers the
 * thing and everything inside it. A person's role on a thing is the highest of their space role
 * and their roles on the thing and its ancestors.
 */

/** Every thing the user (?1) can see: all things of their spaces, plus shared things and what is inside them. */
export const VISIBLE = `with recursive vis(id) as (
	select a.id from assets a join members m on m.household_id = a.household_id and m.user_id = ?1
	union select asset_id from asset_members where user_id = ?1
	union select a.id from assets a join vis on a.parent_id = vis.id)`;

/** A thing (?1) and its ancestors. `union` rather than `union all`, so a bad parent loop still ends. */
const UP = `with recursive up(id, parent_id) as (
	select id, parent_id from assets where id = ?1
	union select a.id, a.parent_id from assets a join up on a.id = up.parent_id)`;

const best = (roles: (Role | null | undefined)[]): Role | null =>
	roles.reduce<Role | null>((top, r) => (r && (!top || rank[r] > rank[top]) ? r : top), null);

/** The space, if the user is a member of it with at least `min` role. 404 otherwise, so ids don't leak. */
export async function household(
	userId: string,
	householdId: string,
	min: Role = 'viewer'
): Promise<Household> {
	const h = await first<Household>(
		`select h.id, h.name, h.timezone, m.role from households h join members m on m.household_id = h.id
		 where h.id = ? and m.user_id = ?`,
		householdId,
		userId
	);
	if (!h) error(404, 'Not found');
	if (rank[h.role] < rank[min]) error(403, 'You do not have permission to do that');
	return h;
}

/** The space as seen by someone who is a member, or who only has things in it shared with them (role null). */
export async function spaceFor(userId: string, householdId: string) {
	const h = await first<{ id: string; name: string; timezone: string; role: Role | null }>(
		`select h.id, h.name, h.timezone,
			(select role from members where household_id = h.id and user_id = ?2) as role
		 from households h where h.id = ?1`,
		householdId,
		userId
	);
	if (!h) error(404, 'Not found');
	if (
		!h.role &&
		!(await first(
			`select 1 from asset_members am join assets a on a.id = am.asset_id where am.user_id = ? and a.household_id = ?`,
			userId,
			householdId
		))
	)
		error(404, 'Not found');
	return h;
}

/** A thing, with the user's effective role on it reported as the space's role. 404 without any access. */
export async function asset(userId: string, assetId: string, min: Role = 'viewer') {
	const a = await first<Asset>(`select * from assets where id = ?`, assetId);
	if (!a) error(404, 'Not found');
	const [h, roles] = await Promise.all([
		first<{ id: string; name: string; timezone: string }>(
			`select id, name, timezone from households where id = ?`,
			a.household_id
		),
		all<{ role: Role }>(
			`${UP} select role from asset_members where user_id = ?2 and asset_id in (select id from up)
			 union all select role from members where household_id = ?3 and user_id = ?2`,
			a.id,
			userId,
			a.household_id
		)
	]);
	const role = best(roles.map((r) => r.role));
	if (!h || !role) error(404, 'Not found');
	if (rank[role] < rank[min]) error(403, 'You do not have permission to do that');
	return { asset: a, household: { ...h, role } satisfies Household };
}

/** Everyone who has access to a thing: members of its space, and people it or an ancestor is shared with. */
export const people = (assetId: string) =>
	all<{ id: string; name: string }>(
		`${UP} select u.id, u.name from users u where u.id in (
			select m.user_id from members m join assets a on a.household_id = m.household_id where a.id = ?1
			union select user_id from asset_members where asset_id in (select id from up))
		 order by u.name`,
		assetId
	);

type Listed = {
	id: string;
	parent_id: string | null;
	kind: string;
	name: string;
	make: string | null;
	model: string | null;
	year: number | null;
	archived: number;
};

/** The things of a space that the user can see, each with the user's effective role on it. */
export async function visibleAssets(userId: string, householdId: string, spaceRole: Role | null) {
	const [rows, shares] = await Promise.all([
		all<Listed>(
			`${VISIBLE} select id, parent_id, kind, name, make, model, year, archived from assets
			 where household_id = ?2 and id in (select id from vis) order by name`,
			userId,
			householdId
		),
		all<{ asset_id: string; role: Role }>(
			`select am.asset_id, am.role from asset_members am join assets a on a.id = am.asset_id
			 where am.user_id = ? and a.household_id = ?`,
			userId,
			householdId
		)
	]);
	const own = new Map(shares.map((s) => [s.asset_id, s.role]));
	const byId = new Map(rows.map((r) => [r.id, r]));
	const roleOf = (r: Listed): Role => {
		const found: (Role | null | undefined)[] = [spaceRole];
		const seen = new Set<string>();
		for (
			let at: Listed | undefined = r;
			at && !seen.has(at.id);
			at = byId.get(at.parent_id ?? '')
		) {
			seen.add(at.id);
			found.push(own.get(at.id));
		}
		return best(found) ?? 'viewer';
	};
	return rows.map((r) => ({ ...r, role: roleOf(r) }));
}

export const canEdit = (role: Role | null) => !!role && rank[role] >= rank.editor;
export const isOwner = (role: Role | null) => role === 'owner';
