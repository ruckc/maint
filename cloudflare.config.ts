import { bindings, defineConfig } from 'cf/config';

/**
 * Cloudflare deployment config. The SvelteKit adapter supplies the Worker entrypoint.
 * Secrets (set once with `npx cf secret put <NAME>` or in the dashboard):
 * OIDC_PRIVATE_KEY, VAPID_PRIVATE_KEY, GEMINI_API_KEY, SESSION_SECRET, SYNC_SECRET.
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
			// Sign-in: auth.ruck.io, where this app is registered as the client external/maint.
			OIDC_ISSUER: bindings.text('https://auth.ruck.io'),
			OIDC_CLIENT_ID: bindings.text('rio_xcc6vx6a36ffnlqeykle6uob4p'),
			// ES256 private key as a JWK; auth.ruck.io holds only the public half (see scripts/keygen.mjs).
			OIDC_PRIVATE_KEY: bindings.secret(),
			// Push notifications (VAPID): the key pair is created by the deploy workflow.
			VAPID_SUBJECT: bindings.text('https://maint.ruck.io'),
			VAPID_PRIVATE_KEY: bindings.secret(),
			GEMINI_API_KEY: bindings.secret(),
			SESSION_SECRET: bindings.secret(),
			SYNC_SECRET: bindings.secret()
		}
	}
});
