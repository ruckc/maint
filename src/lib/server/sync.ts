import { all, first, insert, newId, now, update } from './db';
import { advance, dueState, type DueInput } from '#lib/due.ts';
import { TasksClient, type Task, type TaskInput } from './tasks';
import { sendPush, watchers } from './push';

export const PROJECT = 'Maintenance';

export type Schedule = DueInput & {
	id: string;
	asset_id: string;
	title: string;
	instructions: string | null;
	metric_id: string | null;
	last_done_at: string | null;
	last_done_value: number | null;
	assignee_id: string | null;
	priority: number;
	active: number;
	anchor: 'completion' | 'calendar';
	sources: string;
	task_id: string | null;
	task_user_id: string | null;
	usage_flagged: number;
	created_at: string;
};
type Ctx = Schedule & {
	asset_name: string;
	metric_name: string | null;
	unit: string | null;
	latest: number | null;
};

const CTX = `select s.*, a.name as asset_name, m.name as metric_name, m.unit,
	(select r.value from readings r where r.metric_id = s.metric_id order by r.taken_at desc limit 1) as latest
	from schedules s join assets a on a.id = s.asset_id left join metrics m on m.id = s.metric_id`;

/** Caches one tracker client per user for the duration of a sync pass. */
export class Clients {
	private map = new Map<string, Promise<TasksClient | null>>();
	private lists = new Map<string, Promise<Map<string, Task>>>();
	/** With `preload`, task states come from one list call per user instead of one call per task (a full sync must stay within the Worker's subrequest limit). */
	constructor(
		private origin: string,
		private preload = false
	) {}

	/** The current state of a task, or null when it was deleted in the tracker. */
	async task(client: TasksClient, userId: string, taskId: string): Promise<Task | null> {
		if (this.preload) {
			let list = this.lists.get(userId);
			if (!list)
				this.lists.set(
					userId,
					(list = client.list(PROJECT).then(
						(ts) => new Map(ts.map((t) => [t.id, t])),
						() => new Map()
					))
				);
			const hit = (await list).get(taskId);
			if (hit) return hit;
		}
		// Not in the list (moved to another project, or the list was cut short): ask for it directly.
		return client.get(taskId);
	}
	get(userId: string) {
		let c = this.map.get(userId);
		if (!c) this.map.set(userId, (c = TasksClient.for(this.origin, userId).catch(() => null)));
		return c;
	}
}

function taskFor(s: Ctx, origin: string): TaskInput {
	const lines = [
		s.instructions,
		s.next_due_value != null
			? `Due at ${fmt(s.next_due_value)} ${s.unit ?? ''}`.trim() +
				(s.latest != null ? ` (now ${fmt(s.latest)})` : '')
			: null,
		`Log it in Maint: ${origin}/a/${s.asset_id}/schedules`
	].filter(Boolean);
	return {
		title: `${s.asset_name}: ${s.title}`.slice(0, 300),
		notes: lines.join('\n\n'),
		project: PROJECT,
		priority: s.priority,
		due_at: s.next_due_at
	};
}
const fmt = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);

/**
 * Brings one schedule and its tracker task into agreement: records a completion made in the tracker,
 * keeps exactly one open task for an active schedule, and flags a usage threshold that was reached.
 */
export async function reconcile(
	scheduleId: string,
	clients: Clients,
	origin: string
): Promise<void> {
	let s = await first<Ctx>(`${CTX} where s.id = ?`, scheduleId);
	if (!s) return;

	if (s.task_id && s.task_user_id) {
		const client = await clients.get(s.task_user_id);
		if (client) {
			const task = await clients.task(client, s.task_user_id, s.task_id);
			if (!task) {
				await update('schedules', s.id, { task_id: null, task_user_id: null });
				s.task_id = null;
			} else if (task.status === 'done') {
				await complete(s, {
					at: new Date(),
					title: s.title,
					notes: 'Completed in Ruck Tasks.',
					userId: s.task_user_id
				});
				s = (await first<Ctx>(`${CTX} where s.id = ?`, scheduleId))!;
			} else if (!s.active || s.assignee_id !== s.task_user_id) {
				// Paused or reassigned: close the old task without recording a service.
				await client
					.note(s.task_id, 'Closed by Maint: the schedule was paused or reassigned.')
					.catch(() => {});
				await client.update(s.task_id, { status: 'done' }).catch(() => {});
				await update('schedules', s.id, { task_id: null, task_user_id: null });
				s.task_id = null;
			}
		}
	}

	if (!s.active || !s.assignee_id) return;
	const client = await clients.get(s.assignee_id);
	if (!client) return;
	const usageDue =
		dueState(s, new Date(), s.latest) === 'overdue' &&
		s.next_due_value != null &&
		s.latest != null &&
		s.latest >= s.next_due_value;

	if (!s.task_id) {
		if (!s.next_due_at && s.next_due_value == null) return;
		const input = taskFor(s, origin);
		if (usageDue) input.due_at = now();
		const task = await client.create(input);
		await update('schedules', s.id, {
			task_id: task.id,
			task_user_id: s.assignee_id,
			usage_flagged: usageDue ? 1 : 0
		});
	} else if (usageDue && !s.usage_flagged) {
		await client.update(s.task_id, { due_at: now(), priority: Math.min(s.priority, 1) });
		await client
			.note(
				s.task_id,
				`${s.metric_name} reached ${fmt(s.latest!)} ${s.unit ?? ''}; this is now due.`
			)
			.catch(() => {});
		await update('schedules', s.id, { usage_flagged: 1 });
	}
}

/** Pushes edited schedule details (title, due date, priority) to its open task. */
export async function pushDetails(scheduleId: string, clients: Clients, origin: string) {
	const s = await first<Ctx>(`${CTX} where s.id = ?`, scheduleId);
	if (!s?.task_id || !s.task_user_id) return;
	const client = await clients.get(s.task_user_id);
	await client?.update(s.task_id, taskFor(s, origin)).catch(() => {});
}

export type Completion = {
	at: Date;
	title: string;
	notes?: string | null;
	performedBy?: string | null;
	value?: number | null;
	partsCents?: number;
	laborCents?: number;
	userId: string | null;
};

/** Records a service against a schedule and moves the schedule to its next due point. Returns the service record id. */
export async function complete(
	s: Schedule & { latest?: number | null },
	c: Completion
): Promise<string> {
	const value = c.value ?? (s.metric_id ? (s.latest ?? null) : null);
	const id = newId();
	await insert('service_records', {
		id,
		asset_id: s.asset_id,
		schedule_id: s.id,
		title: c.title,
		notes: c.notes,
		performed_at: c.at.toISOString(),
		performed_by: c.performedBy,
		parts_cost_cents: c.partsCents ?? 0,
		labor_cost_cents: c.laborCents ?? 0,
		user_id: c.userId,
		created_at: now()
	});
	await update('schedules', s.id, {
		...advance(s, c.at, value),
		task_id: null,
		task_user_id: null,
		usage_flagged: 0
	});
	return id;
}

/** Marks the open task done when a service is logged in Maint, before {@link complete} clears the link. */
export async function closeTask(s: Schedule, clients: Clients, note: string) {
	if (!s.task_id || !s.task_user_id) return;
	const client = await clients.get(s.task_user_id);
	if (!client) return;
	await client.note(s.task_id, note).catch(() => {});
	await client.update(s.task_id, { status: 'done' }).catch(() => {});
}

/** Creates a reminder task 30 days before a warranty runs out, once per asset. */
async function warrantyReminders(clients: Clients, origin: string, householdId?: string) {
	const soon = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
	const rows = await all<{
		id: string;
		name: string;
		warranty_expires: string;
		created_by: string;
	}>(
		`select id, name, warranty_expires, created_by from assets
		 where warranty_expires is not null and warranty_task_id is null and archived = 0 and created_by is not null
		 and warranty_expires <= ? and warranty_expires >= ? ${householdId ? 'and household_id = ?' : ''}`,
		...[soon, now().slice(0, 10), ...(householdId ? [householdId] : [])]
	);
	for (const a of await all<{ id: string; name: string; warranty_expires: string }>(
		`select id, name, warranty_expires from assets
		 where warranty_expires is not null and warranty_pushed = 0 and archived = 0
		 and warranty_expires <= ? and warranty_expires >= ? ${householdId ? 'and household_id = ?' : ''}`,
		...[soon, now().slice(0, 10), ...(householdId ? [householdId] : [])]
	)) {
		await update('assets', a.id, { warranty_pushed: 1 });
		await sendPush(await watchers(a.id), {
			title: `${a.name}: warranty ends ${a.warranty_expires}`,
			body: 'Check for anything worth claiming before it runs out.',
			url: `/a/${a.id}`,
			tag: `warranty-${a.id}`
		});
	}
	for (const a of rows) {
		const client = await clients.get(a.created_by);
		if (!client) continue;
		const task = await client.create({
			title: `${a.name}: warranty expires ${a.warranty_expires}`,
			notes: `Check for anything worth claiming before the warranty ends.\n\n${origin}/a/${a.id}`,
			project: PROJECT,
			priority: 2,
			due_at: a.warranty_expires
		});
		await update('assets', a.id, { warranty_task_id: task.id });
	}
}

/** Pushes once when a job becomes due soon, and once more when it becomes overdue. */
async function notifyDue(scheduleId: string) {
	const s = await first<Ctx & { notified_state: string | null }>(
		`${CTX} where s.id = ?`,
		scheduleId
	);
	if (!s) return;
	const state = s.active ? dueState(s, new Date(), s.latest) : 'upcoming';
	if (state === s.notified_state) return;
	await update('schedules', s.id, { notified_state: state });
	// The first pass after a schedule is created only records where it stands.
	const worse = state === 'overdue' || (state === 'due-soon' && s.notified_state !== 'overdue');
	if (!worse || s.notified_state === null) return;
	await sendPush([s.assignee_id], {
		title: `${s.asset_name}: ${s.title}`,
		body: state === 'overdue' ? 'This is now overdue.' : 'This is due soon.',
		url: `/a/${s.asset_id}/schedules`,
		tag: `schedule-${s.id}`
	});
}

/** Reconciles every schedule (optionally of one household). One failing schedule does not stop the rest. */
export async function syncAll(origin: string, householdId?: string) {
	const clients = new Clients(origin, true);
	const ids = await all<{ id: string }>(
		`select s.id from schedules s join assets a on a.id = s.asset_id
		 where (s.active = 1 or s.task_id is not null) ${householdId ? 'and a.household_id = ?' : ''}`,
		...(householdId ? [householdId] : [])
	);
	let failed = 0;
	for (const { id } of ids) {
		try {
			await reconcile(id, clients, origin);
			await notifyDue(id);
		} catch (e) {
			failed++;
			console.error('sync failed for schedule', id, e);
		}
	}
	await warrantyReminders(clients, origin, householdId).catch((e) =>
		console.error('warranty reminders failed', e)
	);
	return { schedules: ids.length, failed };
}

/** Out-of-range alert: one task for the person who logged the reading. */
export async function alertTask(
	origin: string,
	userId: string,
	assetId: string,
	title: string,
	notes: string
) {
	const client = await TasksClient.for(origin, userId).catch(() => null);
	await client
		?.create({
			title,
			notes: `${notes}\n\n${origin}/a/${assetId}/metrics`,
			project: PROJECT,
			priority: 1,
			due_at: now()
		})
		.catch(() => {});
}
