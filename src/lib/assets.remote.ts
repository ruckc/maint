import { env } from 'cloudflare:workers';
import * as v from 'valibot';
import { invalid, redirect } from '@sveltejs/kit';
import { form, getRequestEvent } from '$app/server';
import { parseRRule } from '@ruckc/truss-ui/rrule';
import { requireUser } from '#lib/server/auth.ts';
import { asset as loadAsset, people } from '#lib/server/access.ts';
import { all, first, insert, newId, now, run, update } from '#lib/server/db.ts';
import { cents, date, files, flag, id, number, oneOf, optionalId, text } from '#lib/server/form.ts';
import { DOC_KIND_VALUES, KIND_VALUES } from '#lib/kinds.ts';
import { intervalAfterStart, monthlyRule, nextOccurrence } from '#lib/due.ts';
import {
	Clients,
	alertTask,
	closeTask,
	complete,
	pushDetails,
	reconcile,
	type Schedule
} from '#lib/server/sync.ts';
import { storeFile } from '#lib/server/files.ts';
import { researchSchedule, type Extracted } from '#lib/server/gemini.ts';
import { sendPush, watchers } from '#lib/server/push.ts';

/** Everything that changes a thing: its details, parts, metrics, schedules, service log and documents. */
type Metric = {
	id: string;
	name: string;
	unit: string;
	kind: string;
	alert_min: number | null;
	alert_max: number | null;
};

/** Every change needs editor rights on the thing's household. */
async function ctx(aid: string) {
	const event = getRequestEvent();
	const user = requireUser(event.locals);
	const { asset, household } = await loadAsset(user.id, aid, 'editor');
	return { user, asset, household, origin: event.url.origin };
}

const owned = <T>(table: string, rowId: string | null, assetId: string) =>
	rowId ? first<T>(`select * from ${table} where id = ? and asset_id = ?`, rowId, assetId) : null;

/** A job can be assigned to anyone who has access to the thing. */
const member = async (assetId: string, userId: string | null) =>
	userId && (await people(assetId)).some((p) => p.id === userId) ? userId : null;

const latestValue = async (metricId: string | null) =>
	metricId
		? ((
				await first<{ value: number }>(
					`select value from readings where metric_id = ? order by taken_at desc limit 1`,
					metricId
				)
			)?.value ?? null)
		: null;

/** Tracker problems must never lose the user's edit: sync failures are reported, not thrown. */
async function trySync(fn: () => Promise<unknown>): Promise<string | undefined> {
	try {
		await fn();
	} catch (e) {
		console.error('task sync failed', e);
		return 'Saved, but Ruck Tasks could not be updated. It will be retried at the next sync.';
	}
}

export const updateAsset = form(
	v.object({
		aid: id,
		name: text(120),
		kind: oneOf(KIND_VALUES, 'other'),
		make: text(80),
		model: text(80),
		serial: text(80),
		year: number,
		location: text(120),
		notes: text(4000),
		purchase_date: date,
		purchase_price: cents,
		warranty_expires: date,
		moved: flag,
		parent_id: optionalId
	}),
	async (d) => {
		const { asset, user } = await ctx(d.aid);
		if (!d.name) invalid('Give it a name');
		// Moving: the destination must be in the same space, editable, and not the thing itself or inside it.
		let parent = asset.parent_id;
		if (d.moved && d.parent_id !== asset.parent_id) {
			if (d.parent_id) {
				const to = await loadAsset(user.id, d.parent_id, 'editor');
				const inside = await first(
					`with recursive down(id) as (select ?1 union select x.id from assets x join down on x.parent_id = down.id)
					 select 1 from down where id = ?2`,
					asset.id,
					d.parent_id
				);
				if (to.asset.household_id !== asset.household_id || inside)
					invalid('It cannot be moved there');
			} else if (
				!(await first(
					`select 1 from members where household_id = ? and user_id = ? and role in ('owner','editor')`,
					asset.household_id,
					user.id
				))
			)
				invalid('Only an editor of the space can move this to the top level');
			parent = d.parent_id;
		}
		await update('assets', asset.id, {
			name: d.name,
			parent_id: parent,
			kind: d.kind,
			make: d.make,
			model: d.model,
			serial: d.serial,
			year: d.year,
			location: d.location,
			notes: d.notes,
			purchase_date: d.purchase_date,
			purchase_price_cents: d.purchase_price,
			warranty_expires: d.warranty_expires,
			// A changed expiry date deserves a fresh reminder.
			...(d.warranty_expires !== asset.warranty_expires
				? { warranty_task_id: null, warranty_pushed: 0 }
				: {})
		});
		return { saved: true };
	}
);

export const archiveAsset = form(v.object({ aid: id, archived: flag }), async (d) => {
	const { asset, origin } = await ctx(d.aid);
	await update('assets', asset.id, { archived: d.archived ? 1 : 0 });
	if (d.archived) {
		// Stop producing tasks for a thing that is gone; reconcile closes the open ones.
		await run(`update schedules set active = 0 where asset_id = ?`, asset.id);
		const clients = new Clients(origin);
		for (const s of await all<{ id: string }>(
			`select id from schedules where asset_id = ? and task_id is not null`,
			asset.id
		)) {
			await trySync(() => reconcile(s.id, clients, origin));
		}
		redirect(303, `/s/${asset.household_id}`);
	}
});

export const addPart = form(
	v.object({ aid: id, name: text(120), part_number: text(80), spec: text(200), notes: text(500) }),
	async (d) => {
		const { asset } = await ctx(d.aid);
		if (!d.name) invalid('Name the part');
		await insert('parts', {
			id: newId(),
			asset_id: asset.id,
			name: d.name,
			part_number: d.part_number,
			spec: d.spec,
			notes: d.notes
		});
	}
);

const row = v.object({ aid: id, id });

export const deletePart = form(row, async (d) => {
	const { asset } = await ctx(d.aid);
	await run(`delete from parts where id = ? and asset_id = ?`, d.id, asset.id);
});

export const addMetric = form(
	v.object({
		aid: id,
		name: text(60),
		unit: text(20),
		kind: oneOf(['counter', 'gauge'] as const, 'gauge'),
		alert_min: number,
		alert_max: number
	}),
	async (d) => {
		const { asset } = await ctx(d.aid);
		if (!d.name || !d.unit) invalid('A metric needs a name and a unit');
		await insert('metrics', {
			id: newId(),
			asset_id: asset.id,
			name: d.name,
			unit: d.unit,
			kind: d.kind,
			alert_min: d.alert_min,
			alert_max: d.alert_max,
			created_at: now()
		});
	}
);

export const deleteMetric = form(row, async (d) => {
	const { asset } = await ctx(d.aid);
	await run(`delete from metrics where id = ? and asset_id = ?`, d.id, asset.id);
});

export const addReading = form(
	v.object({ aid: id, metric_id: id, value: number, taken_at: date, note: text(300) }),
	async (d) => {
		const { asset, user, origin } = await ctx(d.aid);
		const metric = await owned<Metric>('metrics', d.metric_id, asset.id);
		const value = d.value;
		if (!metric || value == null) invalid('Enter a value');
		const today = now().slice(0, 10);
		await insert('readings', {
			id: newId(),
			metric_id: metric.id,
			value,
			note: d.note,
			user_id: user.id,
			taken_at: !d.taken_at || d.taken_at === today ? now() : `${d.taken_at}T12:00:00.000Z`
		});
		// A usage schedule that was waiting for its first reading starts counting from it.
		await run(
			`update schedules set next_due_value = ? + every_value where metric_id = ? and every_value is not null and next_due_value is null`,
			value,
			metric.id
		);
		const clients = new Clients(origin);
		let warning: string | undefined;
		for (const s of await all<{ id: string }>(
			`select id from schedules where metric_id = ? and active = 1`,
			metric.id
		)) {
			warning = (await trySync(() => reconcile(s.id, clients, origin))) ?? warning;
		}
		const low = metric.alert_min != null && value < metric.alert_min;
		const high = metric.alert_max != null && value > metric.alert_max;
		if (low || high) {
			await alertTask(
				origin,
				user.id,
				asset.id,
				`${asset.name}: ${metric.name} is ${low ? 'low' : 'high'} (${value} ${metric.unit})`,
				`Expected ${metric.alert_min ?? '…'} to ${metric.alert_max ?? '…'} ${metric.unit}.`
			);
			await sendPush(
				(await watchers(asset.id)).filter((u) => u !== user.id),
				{
					title: `${asset.name}: ${metric.name} is ${low ? 'low' : 'high'}`,
					body: `${value} ${metric.unit}, expected ${metric.alert_min ?? '…'} to ${metric.alert_max ?? '…'}.`,
					url: `/a/${asset.id}/metrics`,
					tag: `metric-${metric.id}`
				}
			);
			return { alert: `${metric.name} is outside its expected range.`, warning };
		}
		return { warning };
	}
);

export const deleteReading = form(row, async (d) => {
	const { asset } = await ctx(d.aid);
	await run(
		`delete from readings where id = ? and metric_id in (select id from metrics where asset_id = ?)`,
		d.id,
		asset.id
	);
});

export const addSchedule = form(
	v.object({
		aid: id,
		title: text(120),
		instructions: text(4000),
		use_rrule: flag,
		rrule: text(1000),
		anchor: oneOf(['completion', 'calendar'] as const, 'completion'),
		metric_id: optionalId,
		every_value: number,
		last_done_value: number,
		assignee_id: optionalId,
		priority: number
	}),
	async (d) => {
		const { asset, user, origin } = await ctx(d.aid);
		if (!d.title) invalid('Name the job');
		const rrule = d.use_rrule ? d.rrule : null;
		if (rrule) {
			try {
				parseRRule(rrule);
			} catch {
				invalid('That repeat rule is not valid');
			}
		}
		const metric = await owned<Metric>('metrics', d.metric_id, asset.id);
		const every = metric ? d.every_value : null;
		if (every != null && every <= 0) invalid('The usage interval must be more than zero');
		if (!rrule && !(metric && every))
			invalid('Choose a calendar repeat, a usage interval, or both');
		const base = d.last_done_value ?? (await latestValue(metric?.id ?? null));
		const sid = newId();
		await insert('schedules', {
			id: sid,
			asset_id: asset.id,
			title: d.title,
			instructions: d.instructions,
			rrule,
			anchor: d.anchor,
			metric_id: metric && every ? metric.id : null,
			every_value: metric && every ? every : null,
			last_done_value: metric && every ? base : null,
			next_due_at: rrule ? nextOccurrence(rrule, new Date()) : null,
			next_due_value: metric && every && base != null ? base + every : null,
			assignee_id: await member(asset.id, d.assignee_id ?? user.id),
			priority: Math.min(3, Math.max(0, d.priority ?? 2)),
			created_at: now()
		});
		return { warning: await trySync(() => reconcile(sid, new Clients(origin), origin)) };
	}
);

export const updateSchedule = form(
	v.object({
		aid: id,
		id,
		op: oneOf(['pause', 'resume', 'assign', 'delete'] as const, 'assign'),
		assignee_id: optionalId
	}),
	async (d) => {
		const { asset, origin } = await ctx(d.aid);
		const s = await owned<Schedule>('schedules', d.id, asset.id);
		if (!s) invalid('Unknown schedule');
		const clients = new Clients(origin);
		if (d.op === 'delete') {
			await trySync(() => closeTask(s, clients, 'Closed by Maint: the schedule was deleted.'));
			await run(`delete from schedules where id = ?`, s.id);
			return;
		}
		if (d.op === 'pause' || d.op === 'resume')
			await update('schedules', s.id, { active: d.op === 'resume' ? 1 : 0 });
		if (d.op === 'assign')
			await update('schedules', s.id, { assignee_id: await member(asset.id, d.assignee_id) });
		const warning = await trySync(async () => {
			await reconcile(s.id, clients, origin);
			await pushDetails(s.id, clients, origin);
		});
		return { warning };
	}
);

export const logService = form(
	v.object({
		aid: id,
		schedule_id: optionalId,
		document_id: optionalId,
		title: text(160),
		performed_at: date,
		value: number,
		notes: text(4000),
		performed_by: text(120),
		parts_cost: cents,
		labor_cost: cents,
		doc_kind: oneOf(DOC_KIND_VALUES, 'receipt'),
		files
	}),
	async (d) => {
		const { asset, household, user, origin } = await ctx(d.aid);
		const s = await owned<Schedule>('schedules', d.schedule_id, asset.id);
		const title = d.title ?? s?.title;
		if (!title) invalid('Say what was done');
		const today = now().slice(0, 10);
		const at =
			!d.performed_at || d.performed_at === today
				? new Date()
				: new Date(`${d.performed_at}T12:00:00.000Z`);
		const details = {
			at,
			title,
			notes: d.notes,
			performedBy: d.performed_by,
			value: d.value,
			partsCents: d.parts_cost ?? 0,
			laborCents: d.labor_cost ?? 0,
			userId: user.id
		};
		const clients = new Clients(origin);
		let recordId: string;
		let warning: string | undefined;
		if (s) {
			if (d.value != null && s.metric_id) {
				await insert('readings', {
					id: newId(),
					metric_id: s.metric_id,
					value: d.value,
					taken_at: at.toISOString(),
					note: `At service: ${title}`,
					user_id: user.id
				});
			}
			warning = await trySync(() => closeTask(s, clients, `Logged in Maint by ${user.name}.`));
			recordId = await complete({ ...s, latest: await latestValue(s.metric_id) }, details);
			warning = (await trySync(() => reconcile(s.id, clients, origin))) ?? warning;
		} else {
			recordId = newId();
			await insert('service_records', {
				id: recordId,
				asset_id: asset.id,
				title,
				notes: details.notes,
				performed_at: at.toISOString(),
				performed_by: details.performedBy,
				parts_cost_cents: details.partsCents,
				labor_cost_cents: details.laborCents,
				user_id: user.id,
				created_at: now()
			});
		}
		if (d.document_id)
			await run(
				`update documents set service_record_id = ? where id = ? and asset_id = ?`,
				recordId,
				d.document_id,
				asset.id
			);
		try {
			for (const f of d.files) {
				await storeFile(f, {
					householdId: household.id,
					assetId: asset.id,
					kind: d.doc_kind,
					userId: user.id,
					serviceRecordId: recordId
				});
			}
		} catch (e) {
			return {
				warning: `The service was logged, but an attachment failed: ${e instanceof Error ? e.message : 'upload error'}`
			};
		}
		if (warning) return { warning };
		redirect(303, `/a/${asset.id}/service`);
	}
);

export const deleteService = form(row, async (d) => {
	const { asset } = await ctx(d.aid);
	await run(`delete from service_records where id = ? and asset_id = ?`, d.id, asset.id);
});

export const uploadDocuments = form(
	v.object({ aid: id, kind: oneOf(DOC_KIND_VALUES, 'photo'), extract: flag, files }),
	async (d) => {
		const { asset, household, user } = await ctx(d.aid);
		if (!d.files.length) invalid('Choose a photo or file');
		if (d.files.length > 10) invalid('Upload at most 10 files at a time');
		const extract = d.extract && !!env.GEMINI_API_KEY;
		let warning: string | undefined;
		try {
			for (const f of d.files) {
				const r = await storeFile(f, {
					householdId: household.id,
					assetId: asset.id,
					kind: d.kind,
					userId: user.id,
					extract
				});
				if (r.extractError)
					warning = `Uploaded, but it could not be read automatically: ${r.extractError}`;
			}
		} catch (e) {
			invalid(e instanceof Error ? e.message : 'Upload failed');
		}
		return { warning };
	}
);

export const deleteDocument = form(row, async (d) => {
	const { asset } = await ctx(d.aid);
	const doc = await owned<{ id: string; r2_key: string }>('documents', d.id, asset.id);
	if (!doc) return;
	await env.FILES.delete(doc.r2_key);
	await run(`delete from documents where id = ?`, doc.id);
});

/** Fills empty identity fields from what was read off a data plate; never overwrites what the user typed. */
export const applyExtraction = form(row, async (d) => {
	const { asset } = await ctx(d.aid);
	const doc = await owned<{ extracted: string | null }>('documents', d.id, asset.id);
	if (!doc?.extracted) invalid('Nothing was read from that file');
	const x = JSON.parse(doc.extracted) as Extracted;
	await update('assets', asset.id, {
		make: asset.make ?? x.make,
		model: asset.model ?? x.model,
		serial: asset.serial ?? x.serial,
		year: asset.year ?? x.year
	});
	return { saved: true };
});

export const research = form(v.object({ aid: id }), async (d) => {
	const { asset, user } = await ctx(d.aid);
	if (!env.GEMINI_API_KEY) invalid('The research agent is not configured');
	const recent = await first<{ n: number }>(
		`select count(*) as n from research_runs where user_id = ? and created_at > ?`,
		user.id,
		new Date(Date.now() - 3600_000).toISOString()
	);
	if ((recent?.n ?? 0) >= 20) invalid('Too many research runs in the last hour; try again later');
	const runId = newId();
	await insert('research_runs', {
		id: runId,
		asset_id: asset.id,
		status: 'running',
		user_id: user.id,
		created_at: now()
	});
	let failure: string | undefined;
	try {
		const parent = asset.parent_id
			? await first<{ name: string }>(`select name from assets where id = ?`, asset.parent_id)
			: null;
		const result = await researchSchedule({
			kind: asset.kind,
			name: asset.name,
			make: asset.make,
			model: asset.model,
			year: asset.year,
			notes: asset.notes,
			location: asset.location,
			parent: parent?.name,
			metrics: await all(`select name, unit from metrics where asset_id = ?`, asset.id),
			existing: (
				await all<{ title: string }>(`select title from schedules where asset_id = ?`, asset.id)
			).map((s) => s.title)
		});
		await run(
			`update proposals set status = 'superseded' where asset_id = ? and status = 'pending'`,
			asset.id
		);
		for (const p of result.items) {
			await insert('proposals', {
				id: newId(),
				run_id: runId,
				asset_id: asset.id,
				title: p.title,
				instructions: p.instructions,
				interval_months: p.interval_months,
				usage_interval: p.usage_interval,
				usage_unit: p.usage_unit,
				sources: JSON.stringify(p.sources),
				confidence: p.confidence
			});
		}
		await update('research_runs', runId, { status: 'done', summary: result.summary });
		await sendPush([user.id], {
			title: `${asset.name}: schedule research is ready`,
			body: `${result.items.length} suggested job${result.items.length === 1 ? '' : 's'} to review.`,
			url: `/a/${asset.id}/schedules`,
			tag: `research-${asset.id}`
		});
	} catch (e) {
		console.error('research failed', e);
		failure = e instanceof Error ? e.message : 'Research failed';
		await update('research_runs', runId, { status: 'failed', error: failure.slice(0, 500) });
	}
	// The failure is kept on the run and shown on the page, so the form itself succeeded.
	return { failed: !!failure };
});

export const decideProposal = form(
	v.object({
		aid: id,
		id,
		op: oneOf(['accept', 'reject'] as const, 'reject'),
		title: text(120),
		instructions: text(4000),
		interval_months: number,
		usage_interval: number,
		usage_unit: text(20),
		assignee_id: optionalId
	}),
	async (d) => {
		const { asset, household, user, origin } = await ctx(d.aid);
		const p = await first<{
			id: string;
			title: string;
			instructions: string | null;
			sources: string;
		}>(
			`select id, title, instructions, sources from proposals where id = ? and asset_id = ? and status = 'pending'`,
			d.id,
			asset.id
		);
		if (!p) invalid('That suggestion is no longer available');
		if (d.op !== 'accept') {
			await update('proposals', p.id, { status: 'rejected' });
			return;
		}
		// The user may have edited the suggestion; the posted values win.
		const months = d.interval_months;
		const every = d.usage_interval;
		const unit = d.usage_unit;
		if (!(months && months > 0) && !(every && every > 0))
			invalid('Give the job a time interval, a usage interval, or both');
		let metricId: string | null = null;
		if (every && every > 0) {
			if (!unit) invalid('A usage interval needs a unit');
			const existing = await first<{ id: string }>(
				`select id from metrics where asset_id = ? and lower(unit) = lower(?) and kind = 'counter'`,
				asset.id,
				unit
			);
			metricId = existing?.id ?? newId();
			if (!existing) {
				const name = /^(mi|km|miles|kilometers)$/i.test(unit)
					? 'Odometer'
					: /^(h|hr|hrs|hours)$/i.test(unit)
						? 'Engine hours'
						: `Usage (${unit})`;
				await insert('metrics', {
					id: metricId,
					asset_id: asset.id,
					name,
					unit,
					kind: 'counter',
					created_at: now()
				});
			}
		}
		const rrule = months && months > 0 ? monthlyRule(months, household.timezone, new Date()) : null;
		const latest = await latestValue(metricId);
		const sid = newId();
		await insert('schedules', {
			id: sid,
			asset_id: asset.id,
			title: d.title ?? p.title,
			instructions: d.instructions ?? p.instructions,
			rrule,
			metric_id: metricId,
			every_value: metricId ? every : null,
			last_done_value: metricId ? latest : null,
			next_due_at: rrule ? intervalAfterStart(rrule) : null,
			next_due_value: metricId && latest != null ? latest + every! : null,
			assignee_id: await member(asset.id, d.assignee_id ?? user.id),
			priority: 2,
			sources: p.sources,
			created_at: now()
		});
		await update('proposals', p.id, { status: 'accepted' });
		return { warning: await trySync(() => reconcile(sid, new Clients(origin), origin)) };
	}
);
