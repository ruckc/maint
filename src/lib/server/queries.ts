import { all } from './db';
import { VISIBLE } from './access';
import { dueState, type DueState } from '#lib/due.ts';

export type DueItem = {
	id: string;
	title: string;
	asset_id: string;
	asset_name: string;
	household_id: string;
	household_name: string;
	rrule: string | null;
	every_value: number | null;
	next_due_at: string | null;
	next_due_value: number | null;
	unit: string | null;
	latest: number | null;
	assignee_name: string | null;
	task_id: string | null;
	state: DueState;
};

const order: Record<DueState, number> = { overdue: 0, 'due-soon': 1, upcoming: 2, unscheduled: 3 };

/** Active schedules the user can see, most urgent first. */
export async function dueItems(userId: string, householdId?: string): Promise<DueItem[]> {
	const rows = await all<Omit<DueItem, 'state'>>(
		`${VISIBLE} select s.id, s.title, s.asset_id, a.name as asset_name, h.id as household_id, h.name as household_name,
			s.rrule, s.every_value, s.next_due_at, s.next_due_value, m.unit, u.name as assignee_name, s.task_id,
			(select r.value from readings r where r.metric_id = s.metric_id order by r.taken_at desc limit 1) as latest
		 from schedules s join assets a on a.id = s.asset_id join households h on h.id = a.household_id
		 left join metrics m on m.id = s.metric_id left join users u on u.id = s.assignee_id
		 where s.active = 1 and a.archived = 0 and a.id in (select id from vis) ${householdId ? 'and h.id = ?2' : ''}`,
		...[userId, ...(householdId ? [householdId] : [])]
	);
	const at = new Date();
	return rows
		.map((r) => ({ ...r, state: dueState(r, at, r.latest) }))
		.sort(
			(a, b) =>
				order[a.state] - order[b.state] ||
				(a.next_due_at ?? '9').localeCompare(b.next_due_at ?? '9')
		);
}
