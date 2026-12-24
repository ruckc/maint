import { DurableObject } from 'cloudflare:workers';
import { nextOccurrences } from '@ruckc/truss-ui/rrule';

type Env = {
	SCHEDULER: DurableObjectNamespace<Scheduler>;
	MAINT_URL: string;
	SYNC_RRULE: string;
	SYNC_SECRET: string;
};

/** A single instance whose alarm calls Maint's sync endpoint, then re-arms itself from the recurrence rule. */
export class Scheduler extends DurableObject<Env> {
	/** Arms the alarm if none is pending. Returns when the next run is. */
	async ensure(): Promise<string> {
		const pending = await this.ctx.storage.getAlarm();
		if (pending) return new Date(pending).toISOString();
		return this.arm();
	}

	private async arm(): Promise<string> {
		const [next] = nextOccurrences(this.env.SYNC_RRULE, { count: 1 });
		// A rule that has ended (COUNT or UNTIL) would stop syncing silently; fall back to hourly instead.
		const at = next ?? new Date(Date.now() + 3600_000);
		await this.ctx.storage.setAlarm(at);
		return at.toISOString();
	}

	async alarm(): Promise<void> {
		// Re-arm first so a failing sync can never stop the schedule.
		await this.arm();
		const res = await fetch(`${this.env.MAINT_URL}/api/internal/sync`, {
			method: 'POST',
			// A JSON body keeps SvelteKit's form CSRF check (which applies to bodiless POSTs) out of the way.
			headers: {
				authorization: `Bearer ${this.env.SYNC_SECRET}`,
				'content-type': 'application/json'
			},
			body: '{}'
		});
		console.log('sync', res.status, await res.text());
	}
}

export default {
	/** Any request makes sure the schedule is armed. It reveals only the next run time. */
	async fetch(_request: Request, env: Env): Promise<Response> {
		const next = await env.SCHEDULER.getByName('main').ensure();
		return Response.json({ next });
	}
} satisfies ExportedHandler<Env>;
