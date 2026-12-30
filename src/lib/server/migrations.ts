/** Ordered, append-only schema migrations. Applied automatically (see db.ts); never edit a shipped entry. */
export const migrations: { id: string; sql: string[] }[] = [
	{
		id: '0001_init',
		sql: [
			`create table users (
				id text primary key, google_sub text not null unique, email text not null unique,
				name text not null, picture text, created_at text not null)`,
			`create table sessions (id_hash text primary key, user_id text not null references users(id) on delete cascade, expires_at text not null)`,
			`create table oauth_states (state text primary key, kind text not null, verifier text not null, user_id text, return_to text, created_at text not null)`,
			`create table households (id text primary key, name text not null, timezone text not null, created_at text not null)`,
			`create table members (
				household_id text not null references households(id) on delete cascade,
				user_id text not null references users(id) on delete cascade,
				role text not null check (role in ('owner','editor','viewer')),
				primary key (household_id, user_id))`,
			`create table invites (
				household_id text not null references households(id) on delete cascade,
				email text not null, role text not null, created_at text not null,
				primary key (household_id, email))`,
			`create table tasks_connections (
				user_id text primary key references users(id) on delete cascade,
				access_token text not null, refresh_token text, expires_at text not null, connected_at text not null)`,
			`create table assets (
				id text primary key, household_id text not null references households(id) on delete cascade,
				parent_id text references assets(id) on delete set null,
				kind text not null, name text not null, make text, model text, serial text, year integer,
				location text, notes text, purchase_date text, purchase_price_cents integer,
				warranty_expires text, warranty_task_id text, archived integer not null default 0,
				created_by text references users(id), created_at text not null)`,
			`create index assets_household on assets(household_id)`,
			`create table parts (
				id text primary key, asset_id text not null references assets(id) on delete cascade,
				name text not null, part_number text, spec text, notes text)`,
			`create table metrics (
				id text primary key, asset_id text not null references assets(id) on delete cascade,
				name text not null, unit text not null, kind text not null check (kind in ('counter','gauge')),
				alert_min real, alert_max real, created_at text not null)`,
			`create table readings (
				id text primary key, metric_id text not null references metrics(id) on delete cascade,
				value real not null, taken_at text not null, note text, user_id text references users(id))`,
			`create index readings_metric on readings(metric_id, taken_at)`,
			`create table schedules (
				id text primary key, asset_id text not null references assets(id) on delete cascade,
				title text not null, instructions text, rrule text,
				anchor text not null default 'completion' check (anchor in ('completion','calendar')),
				metric_id text references metrics(id) on delete set null, every_value real,
				last_done_at text, last_done_value real, next_due_at text, next_due_value real,
				assignee_id text references users(id), priority integer not null default 2,
				active integer not null default 1, sources text not null default '[]',
				task_id text, task_user_id text, usage_flagged integer not null default 0,
				created_at text not null)`,
			`create index schedules_asset on schedules(asset_id)`,
			`create table service_records (
				id text primary key, asset_id text not null references assets(id) on delete cascade,
				schedule_id text references schedules(id) on delete set null,
				title text not null, notes text, performed_at text not null, performed_by text,
				parts_cost_cents integer not null default 0, labor_cost_cents integer not null default 0,
				user_id text references users(id), created_at text not null)`,
			`create index service_asset on service_records(asset_id, performed_at)`,
			`create table documents (
				id text primary key, household_id text not null references households(id) on delete cascade,
				asset_id text references assets(id) on delete cascade,
				service_record_id text references service_records(id) on delete set null,
				kind text not null, filename text not null, content_type text not null, size integer not null,
				r2_key text not null, extracted text, user_id text references users(id), created_at text not null)`,
			`create index documents_asset on documents(asset_id)`,
			`create table research_runs (
				id text primary key, asset_id text not null references assets(id) on delete cascade,
				status text not null, summary text, error text, user_id text, created_at text not null)`,
			`create table proposals (
				id text primary key, run_id text not null references research_runs(id) on delete cascade,
				asset_id text not null references assets(id) on delete cascade,
				title text not null, instructions text, interval_months integer, usage_interval real, usage_unit text,
				sources text not null default '[]', confidence text, status text not null default 'pending')`
		]
	},
	{
		// Sign-in moved from Google to auth.ruck.io: the subject is no longer Google's.
		id: '0002_oidc_subject',
		sql: [`alter table users rename column google_sub to sub`]
	},
	{
		// Push notifications: the devices to notify, and what each schedule and warranty was last pushed for.
		id: '0003_push',
		sql: [
			`create table push_subscriptions (
				id text primary key, user_id text not null references users(id) on delete cascade,
				endpoint text not null unique, p256dh text not null, auth text not null, created_at text not null)`,
			`create index push_user on push_subscriptions(user_id)`,
			`alter table schedules add column notified_state text`,
			`alter table assets add column warranty_pushed integer not null default 0`
		]
	},
	{
		// Sharing at any level: a thing can have its own members, who also get everything inside it.
		id: '0004_asset_sharing',
		sql: [
			`create table asset_members (
				asset_id text not null references assets(id) on delete cascade,
				user_id text not null references users(id) on delete cascade,
				role text not null check (role in ('owner','editor','viewer')),
				primary key (asset_id, user_id))`,
			`create index asset_members_user on asset_members(user_id)`,
			`create table asset_invites (
				asset_id text not null references assets(id) on delete cascade,
				email text not null, role text not null, created_at text not null,
				primary key (asset_id, email))`
		]
	}
];
