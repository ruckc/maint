import type { LayoutServerLoad } from './$types';
import { env } from 'cloudflare:workers';
import { requireUser } from '#lib/server/auth.ts';
import { asset as loadAsset, canEdit } from '#lib/server/access.ts';
import { all, first } from '#lib/server/db.ts';
import { dueState } from '#lib/due.ts';
import type { Schedule } from '#lib/server/sync.ts';
import type { Extracted, Source } from '#lib/server/gemini.ts';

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
}) satisfies LayoutServerLoad;
