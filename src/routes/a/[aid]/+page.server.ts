import type { PageServerLoad, Actions } from './$types';
import { env } from 'cloudflare:workers';
import { fail, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth.ts';
import { asset as loadAsset, canEdit } from '#lib/server/access.ts';
import { all, first, insert, newId, now, run, update } from '#lib/server/db.ts';
import { cents, date, invalid, number, oneOf, text } from '#lib/server/form.ts';
import { DOC_KIND_VALUES, KIND_VALUES } from '#lib/kinds.ts';
import { dueState, intervalAfterStart, monthlyRule, nextOccurrence } from '#lib/due.ts';
import { parseRRule } from '@ruckc/truss-ui/rrule';
import {
	Clients,
	alertTask,
	closeTask,
	complete,
	pushDetails,
	reconcile,
	type Schedule
} from '#lib/server/sync.ts';
import { storeFile, uploads } from '#lib/server/files.ts';
import { researchSchedule, type Extracted, type Source } from '#lib/server/gemini.ts';

type Metric = {
	id: string;
	name: string;
	unit: string;
	kind: string;
	alert_min: number | null;
	alert_max: number | null;
};
type Reading = {
	id: string;
	metric_id: string;
	value: number;
	taken_at: string;
	note: string | null;
};

export const load = (async ({ params, locals, url }) => {
	const user = requireUser(locals, url);
	const { asset, household } = await loadAsset(user.id, params.aid);
	const [
		parent,
		children,
		members,
		metrics,
		readings,
		schedules,
		services,
		documents,
		parts,
		run_
	] = await Promise.all([
		asset.parent_id
			? first<{ id: string; name: string }>(
					`select id, name from assets where id = ?`,
					asset.parent_id
				)
			: null,
		all<{ id: string; name: string; kind: string }>(
			`select id, name, kind from assets where parent_id = ? and archived = 0 order by name`,
			asset.id
		),
		all<{ id: string; name: string }>(
			`select u.id, u.name from members m join users u on u.id = m.user_id where m.household_id = ? order by u.name`,
			household.id
		),
		all<Metric>(
			`select id, name, unit, kind, alert_min, alert_max from metrics where asset_id = ? order by created_at`,
			asset.id
		),
		all<Reading>(
			`select r.id, r.metric_id, r.value, r.taken_at, r.note from readings r join metrics m on m.id = r.metric_id
			 where m.asset_id = ? order by r.taken_at desc limit 1000`,
			asset.id
		),
		all<Schedule & { assignee_name: string | null }>(
			`select s.*, u.name as assignee_name from schedules s left join users u on u.id = s.assignee_id where s.asset_id = ? order by s.active desc, s.title`,
			asset.id
		),
		all<{
			id: string;
			schedule_id: string | null;
			title: string;
			notes: string | null;
			performed_at: string;
			performed_by: string | null;
			parts_cost_cents: number;
			labor_cost_cents: number;
		}>(
			`select id, schedule_id, title, notes, performed_at, performed_by, parts_cost_cents, labor_cost_cents from service_records where asset_id = ? order by performed_at desc`,
			asset.id
		),
		all<{
			id: string;
			service_record_id: string | null;
			kind: string;
			filename: string;
			content_type: string;
			size: number;
			extracted: string | null;
			created_at: string;
		}>(
			`select id, service_record_id, kind, filename, content_type, size, extracted, created_at from documents where asset_id = ? order by created_at desc`,
			asset.id
		),
		all<{
			id: string;
			name: string;
			part_number: string | null;
			spec: string | null;
			notes: string | null;
		}>(`select * from parts where asset_id = ? order by name`, asset.id),
		first<{
			id: string;
			status: string;
			summary: string | null;
			error: string | null;
			created_at: string;
		}>(
			`select id, status, summary, error, created_at from research_runs where asset_id = ? order by created_at desc limit 1`,
			asset.id
		)
	]);
	const proposals = run_
		? await all<{
				id: string;
				title: string;
				instructions: string | null;
				interval_months: number | null;
				usage_interval: number | null;
				usage_unit: string | null;
				sources: string;
				confidence: string | null;
			}>(
				`select id, title, instructions, interval_months, usage_interval, usage_unit, sources, confidence from proposals where run_id = ? and status = 'pending'`,
				run_.id
			)
		: [];
	const latest = (metricId: string | null) =>
		readings.find((r) => r.metric_id === metricId)?.value ?? null;
	const at = new Date();
	return {
		title: asset.name,
		asset,
		household,
		parent,
		children,
		members,
		metrics,
		readings,
		services,
		parts,
		schedules: schedules.map((s) => ({
			...s,
			sources: JSON.parse(s.sources) as Source[],
			state: dueState(s, at, latest(s.metric_id)),
			latest: latest(s.metric_id)
		})),
		documents: documents.map((d) => ({
			...d,
			extracted: d.extracted ? (JSON.parse(d.extracted) as Extracted) : null
		})),
		research: run_,
		proposals: proposals.map((p) => ({ ...p, sources: JSON.parse(p.sources) as Source[] })),
		canEdit: canEdit(household.role),
		me: user.id,
		aiConfigured: !!env.GEMINI_API_KEY
	};
}) satisfies PageServerLoad;

/** Every action needs editor rights on the asset's household. */
async function ctx(event: { params: { aid: string }; locals: App.Locals; request: Request }) {
	const user = requireUser(event.locals);
	const { asset, household } = await loadAsset(user.id, event.params.aid, 'editor');
	return { user, asset, household, fd: await event.request.formData() };
}

const owned = <T>(table: string, id: string | null, assetId: string) =>
	id ? first<T>(`select * from ${table} where id = ? and asset_id = ?`, id, assetId) : null;

const member = async (householdId: string, userId: string | null) =>
	userId &&
	(await first(`select 1 from members where household_id = ? and user_id = ?`, householdId, userId))
		? userId
		: null;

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

export const actions = {
	update: async (event) => {
		const { asset, fd } = await ctx(event);
		const name = text(fd, 'name', 120);
		if (!name) return invalid('Give it a name');
		const warranty = date(fd, 'warranty_expires');
		await update('assets', asset.id, {
			name,
			kind: oneOf(fd, 'kind', KIND_VALUES, 'other'),
			make: text(fd, 'make', 80),
			model: text(fd, 'model', 80),
			serial: text(fd, 'serial', 80),
			year: number(fd, 'year'),
			location: text(fd, 'location', 120),
			notes: text(fd, 'notes', 4000),
			purchase_date: date(fd, 'purchase_date'),
			purchase_price_cents: cents(fd, 'purchase_price'),
			warranty_expires: warranty,
			// A changed expiry date deserves a fresh reminder.
			...(warranty !== asset.warranty_expires ? { warranty_task_id: null } : {})
		});
		return { saved: true };
	},
	archive: async (event) => {
		const { asset, fd } = await ctx(event);
		const archived = text(fd, 'archived') === '1' ? 1 : 0;
		await update('assets', asset.id, { archived });
		if (archived) {
			// Stop producing tasks for a thing that is gone; reconcile closes the open ones.
			await run(`update schedules set active = 0 where asset_id = ?`, asset.id);
			const clients = new Clients(event.url.origin);
			for (const s of await all<{ id: string }>(
				`select id from schedules where asset_id = ? and task_id is not null`,
				asset.id
			)) {
				await trySync(() => reconcile(s.id, clients, event.url.origin));
			}
			redirect(303, `/h/${asset.household_id}`);
		}
	},

	addPart: async (event) => {
		const { asset, fd } = await ctx(event);
		const name = text(fd, 'name', 120);
		if (!name) return invalid('Name the part');
		await insert('parts', {
			id: newId(),
			asset_id: asset.id,
			name,
			part_number: text(fd, 'part_number', 80),
			spec: text(fd, 'spec', 200),
			notes: text(fd, 'notes', 500)
		});
	},
	deletePart: async (event) => {
		const { asset, fd } = await ctx(event);
		await run(`delete from parts where id = ? and asset_id = ?`, text(fd, 'id'), asset.id);
	},

	addMetric: async (event) => {
		const { asset, fd } = await ctx(event);
		const name = text(fd, 'name', 60);
		const unit = text(fd, 'unit', 20);
		if (!name || !unit) return invalid('A metric needs a name and a unit');
		await insert('metrics', {
			id: newId(),
			asset_id: asset.id,
			name,
			unit,
			kind: oneOf(fd, 'kind', ['counter', 'gauge'] as const, 'gauge'),
			alert_min: number(fd, 'alert_min'),
			alert_max: number(fd, 'alert_max'),
			created_at: now()
		});
	},
	deleteMetric: async (event) => {
		const { asset, fd } = await ctx(event);
		await run(`delete from metrics where id = ? and asset_id = ?`, text(fd, 'id'), asset.id);
	},
	addReading: async (event) => {
		const { asset, fd, user } = await ctx(event);
		const metric = await owned<Metric>('metrics', text(fd, 'metric_id'), asset.id);
		const value = number(fd, 'value');
		if (!metric || value == null) return invalid('Enter a value');
		const takenAt = date(fd, 'taken_at');
		const today = now().slice(0, 10);
		await insert('readings', {
			id: newId(),
			metric_id: metric.id,
			value,
			note: text(fd, 'note', 300),
			user_id: user.id,
			taken_at: !takenAt || takenAt === today ? now() : `${takenAt}T12:00:00.000Z`
		});
		// A usage schedule that was waiting for its first reading starts counting from it.
		await run(
			`update schedules set next_due_value = ? + every_value where metric_id = ? and every_value is not null and next_due_value is null`,
			value,
			metric.id
		);
		const origin = event.url.origin;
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
			return { alert: `${metric.name} is outside its expected range.`, warning };
		}
		return { warning };
	},
	deleteReading: async (event) => {
		const { asset, fd } = await ctx(event);
		await run(
			`delete from readings where id = ? and metric_id in (select id from metrics where asset_id = ?)`,
			text(fd, 'id'),
			asset.id
		);
	},

	addSchedule: async (event) => {
		const { asset, household, fd, user } = await ctx(event);
		const title = text(fd, 'title', 120);
		if (!title) return invalid('Name the job');
		let rrule = text(fd, 'use_rrule') ? text(fd, 'rrule', 1000) : null;
		if (rrule) {
			try {
				parseRRule(rrule);
			} catch {
				return invalid('That repeat rule is not valid');
			}
		}
		const metric = await owned<Metric>('metrics', text(fd, 'metric_id'), asset.id);
		const every = metric ? number(fd, 'every_value') : null;
		if (every != null && every <= 0) return invalid('The usage interval must be more than zero');
		if (!rrule && !(metric && every))
			return invalid('Choose a calendar repeat, a usage interval, or both');
		rrule ||= null;
		const base = number(fd, 'last_done_value') ?? (await latestValue(metric?.id ?? null));
		const id = newId();
		await insert('schedules', {
			id,
			asset_id: asset.id,
			title,
			instructions: text(fd, 'instructions', 4000),
			rrule,
			anchor: oneOf(fd, 'anchor', ['completion', 'calendar'] as const, 'completion'),
			metric_id: metric && every ? metric.id : null,
			every_value: metric && every ? every : null,
			last_done_value: metric && every ? base : null,
			next_due_at: rrule ? nextOccurrence(rrule, new Date()) : null,
			next_due_value: metric && every && base != null ? base + every : null,
			assignee_id: await member(household.id, text(fd, 'assignee_id') ?? user.id),
			priority: Math.min(3, Math.max(0, number(fd, 'priority') ?? 2)),
			created_at: now()
		});
		return {
			warning: await trySync(() => reconcile(id, new Clients(event.url.origin), event.url.origin))
		};
	},
	updateSchedule: async (event) => {
		const { asset, household, fd } = await ctx(event);
		const s = await owned<Schedule>('schedules', text(fd, 'id'), asset.id);
		if (!s) return invalid('Unknown schedule');
		const op = text(fd, 'op');
		const origin = event.url.origin;
		const clients = new Clients(origin);
		if (op === 'delete') {
			await trySync(() => closeTask(s, clients, 'Closed by Maint: the schedule was deleted.'));
			await run(`delete from schedules where id = ?`, s.id);
			return;
		}
		if (op === 'pause' || op === 'resume')
			await update('schedules', s.id, { active: op === 'resume' ? 1 : 0 });
		if (op === 'assign')
			await update('schedules', s.id, {
				assignee_id: await member(household.id, text(fd, 'assignee_id'))
			});
		const warning = await trySync(async () => {
			await reconcile(s.id, clients, origin);
			await pushDetails(s.id, clients, origin);
		});
		return { warning };
	},

	logService: async (event) => {
		const { asset, household, fd, user } = await ctx(event);
		const s = await owned<Schedule>('schedules', text(fd, 'schedule_id'), asset.id);
		const title = text(fd, 'title', 160) ?? s?.title;
		if (!title) return invalid('Say what was done');
		const day = date(fd, 'performed_at');
		const today = now().slice(0, 10);
		const at = !day || day === today ? new Date() : new Date(`${day}T12:00:00.000Z`);
		const value = number(fd, 'value');
		const details = {
			at,
			title,
			notes: text(fd, 'notes', 4000),
			performedBy: text(fd, 'performed_by', 120),
			value,
			partsCents: cents(fd, 'parts_cost') ?? 0,
			laborCents: cents(fd, 'labor_cost') ?? 0,
			userId: user.id
		};
		const origin = event.url.origin;
		const clients = new Clients(origin);
		let recordId: string;
		let warning: string | undefined;
		if (s) {
			if (value != null && s.metric_id) {
				await insert('readings', {
					id: newId(),
					metric_id: s.metric_id,
					value,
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
		const fromDoc = text(fd, 'document_id');
		if (fromDoc)
			await run(
				`update documents set service_record_id = ? where id = ? and asset_id = ?`,
				recordId,
				fromDoc,
				asset.id
			);
		try {
			for (const f of uploads(fd)) {
				await storeFile(f, {
					householdId: household.id,
					assetId: asset.id,
					kind: oneOf(fd, 'doc_kind', DOC_KIND_VALUES, 'receipt'),
					userId: user.id,
					serviceRecordId: recordId
				});
			}
		} catch (e) {
			return fail(400, {
				error: `The service was logged, but an attachment failed: ${e instanceof Error ? e.message : 'upload error'}`
			});
		}
		if (warning) return { warning };
		redirect(303, `/a/${asset.id}?tab=service`);
	},
	deleteService: async (event) => {
		const { asset, fd } = await ctx(event);
		await run(
			`delete from service_records where id = ? and asset_id = ?`,
			text(fd, 'id'),
			asset.id
		);
	},

	upload: async (event) => {
		const { asset, household, fd, user } = await ctx(event);
		const files = uploads(fd);
		if (!files.length) return invalid('Choose a photo or file');
		if (files.length > 10) return invalid('Upload at most 10 files at a time');
		const kind = oneOf(fd, 'kind', DOC_KIND_VALUES, 'photo');
		const extract = !!text(fd, 'extract') && !!env.GEMINI_API_KEY;
		let warning: string | undefined;
		try {
			for (const f of files) {
				const r = await storeFile(f, {
					householdId: household.id,
					assetId: asset.id,
					kind,
					userId: user.id,
					extract
				});
				if (r.extractError)
					warning = `Uploaded, but it could not be read automatically: ${r.extractError}`;
			}
		} catch (e) {
			return invalid(e instanceof Error ? e.message : 'Upload failed');
		}
		return { warning };
	},
	deleteDocument: async (event) => {
		const { asset, fd } = await ctx(event);
		const doc = await owned<{ id: string; r2_key: string }>('documents', text(fd, 'id'), asset.id);
		if (!doc) return;
		await env.FILES.delete(doc.r2_key);
		await run(`delete from documents where id = ?`, doc.id);
	},
	/** Fills empty identity fields from what was read off a data plate; never overwrites what the user typed. */
	applyExtraction: async (event) => {
		const { asset, fd } = await ctx(event);
		const doc = await owned<{ extracted: string | null }>('documents', text(fd, 'id'), asset.id);
		if (!doc?.extracted) return invalid('Nothing was read from that file');
		const x = JSON.parse(doc.extracted) as Extracted;
		await update('assets', asset.id, {
			make: asset.make ?? x.make,
			model: asset.model ?? x.model,
			serial: asset.serial ?? x.serial,
			year: asset.year ?? x.year
		});
		return { saved: true };
	},

	research: async (event) => {
		const { asset, fd, user } = await ctx(event);
		void fd;
		if (!env.GEMINI_API_KEY) return invalid('The research agent is not configured');
		const recent = await first<{ n: number }>(
			`select count(*) as n from research_runs where user_id = ? and created_at > ?`,
			user.id,
			new Date(Date.now() - 3600_000).toISOString()
		);
		if ((recent?.n ?? 0) >= 20)
			return invalid('Too many research runs in the last hour; try again later');
		const runId = newId();
		await insert('research_runs', {
			id: runId,
			asset_id: asset.id,
			status: 'running',
			user_id: user.id,
			created_at: now()
		});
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
		} catch (e) {
			const message = e instanceof Error ? e.message : 'Research failed';
			await update('research_runs', runId, { status: 'failed', error: message.slice(0, 500) });
			return invalid(message);
		}
	},
	decideProposal: async (event) => {
		const { asset, household, fd, user } = await ctx(event);
		const p = await first<{
			id: string;
			title: string;
			instructions: string | null;
			sources: string;
		}>(
			`select id, title, instructions, sources from proposals where id = ? and asset_id = ? and status = 'pending'`,
			text(fd, 'id'),
			asset.id
		);
		if (!p) return invalid('That suggestion is no longer available');
		if (text(fd, 'op') !== 'accept') {
			await update('proposals', p.id, { status: 'rejected' });
			return;
		}
		// The user may have edited the suggestion; the posted values win.
		const months = number(fd, 'interval_months');
		const every = number(fd, 'usage_interval');
		const unit = text(fd, 'usage_unit', 20);
		if (!(months && months > 0) && !(every && every > 0))
			return invalid('Give the job a time interval, a usage interval, or both');
		let metricId: string | null = null;
		if (every && every > 0) {
			if (!unit) return invalid('A usage interval needs a unit');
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
		const id = newId();
		await insert('schedules', {
			id,
			asset_id: asset.id,
			title: text(fd, 'title', 120) ?? p.title,
			instructions: text(fd, 'instructions', 4000) ?? p.instructions,
			rrule,
			metric_id: metricId,
			every_value: metricId ? every : null,
			last_done_value: metricId ? latest : null,
			next_due_at: rrule ? intervalAfterStart(rrule) : null,
			next_due_value: metricId && latest != null ? latest + every! : null,
			assignee_id: await member(household.id, text(fd, 'assignee_id') ?? user.id),
			priority: 2,
			sources: p.sources,
			created_at: now()
		});
		await update('proposals', p.id, { status: 'accepted' });
		return {
			warning: await trySync(() => reconcile(id, new Clients(event.url.origin), event.url.origin))
		};
	}
} satisfies Actions;
