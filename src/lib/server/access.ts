import { error } from '@sveltejs/kit';
import { first } from './db';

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

/** The household, if the user is a member with at least `min` role. 404 otherwise, so ids don't leak. */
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

export async function asset(userId: string, assetId: string, min: Role = 'viewer') {
	const a = await first<Asset>(`select * from assets where id = ?`, assetId);
	if (!a) error(404, 'Not found');
	const h = await household(userId, a.household_id, min);
	return { asset: a, household: h };
}

export const canEdit = (role: Role) => rank[role] >= rank.editor;
