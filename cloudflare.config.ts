import { bindings, defineConfig } from 'cf/config';

/**
 * Cloudflare deployment config. The SvelteKit adapter supplies the Worker entrypoint.
 * Secrets (set once with `npx cf secret put <NAME>` or in the dashboard):
 * GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GEMINI_API_KEY, SESSION_SECRET, SYNC_SECRET.
 */
export default defineConfig({
	worker: {
		name: 'maint',
		compatibilityDate: '2026-12-01',
		compatibilityFlags: ['nodejs_compat'],
		domains: ['maint.ruck.io'],
		observability: { logs: { enabled: true } },
		env: {
			DB: bindings.d1({ name: 'maint' }),
			FILES: bindings.r2({ name: 'maint-files' }),
			TASKS_URL: bindings.text('https://tasks.ruck.io'),
			GEMINI_MODEL: bindings.text('gemini-flash-latest'),
			// Point this at a gateway to route Gemini calls through it.
			GEMINI_BASE_URL: bindings.text('https://generativelanguage.googleapis.com'),
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
			GEMINI_API_KEY: bindings.secret(),
			SESSION_SECRET: bindings.secret(),
			SYNC_SECRET: bindings.secret()
		}
	}
});
