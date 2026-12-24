import { env } from 'cloudflare:workers';
import { migrations } from './migrations';

let migrated: Promise<void> | null = null;

/** Applies pending migrations once per isolate. Cheap after the first call. */
export function ready(): Promise<void> {
	migrated ??= migrate().catch((e) => {
		migrated = null;
		throw e;
	});
	return migrated;
}

async function migrate() {
	const db = env.DB;
	await db
		.prepare(
			'create table if not exists _migrations (id text primary key, applied_at text not null)'
		)
		.run();
	const done = new Set(
		(await db.prepare('select id from _migrations').all<{ id: string }>()).results.map((r) => r.id)
	);
	for (const m of migrations) {
		if (done.has(m.id)) continue;
		await db.batch([
			...m.sql.map((s) => db.prepare(s)),
			db.prepare('insert into _migrations (id, applied_at) values (?, ?)').bind(m.id, now())
		]);
	}
}

type Param = string | number | null | undefined;
const bind = (sql: string, params: Param[]) =>
	env.DB.prepare(sql).bind(...params.map((p) => p ?? null));

export const all = async <T>(sql: string, ...params: Param[]) =>
	(await bind(sql, params).all<T>()).results;
export const first = <T>(sql: string, ...params: Param[]) => bind(sql, params).first<T>();
export const run = (sql: string, ...params: Param[]) => bind(sql, params).run();

/** Insert a row from an object; keys are trusted column names from our own code. */
export function insert(table: string, row: Record<string, Param>) {
	const keys = Object.keys(row);
	return run(
		`insert into ${table} (${keys.join(',')}) values (${keys.map(() => '?').join(',')})`,
		...keys.map((k) => row[k])
	);
}

/** Update columns by id; keys are trusted column names from our own code. */
export function update(table: string, id: string, row: Record<string, Param>) {
	const keys = Object.keys(row);
	if (!keys.length) return;
	return run(
		`update ${table} set ${keys.map((k) => `${k} = ?`).join(',')} where id = ?`,
		...keys.map((k) => row[k]),
		id
	);
}

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();
