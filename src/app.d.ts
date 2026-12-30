import type { D1Database, R2Bucket } from '@cloudflare/workers-types';

declare global {
	namespace App {
		interface Locals {
			user: { id: string; email: string; name: string; picture: string | null } | null;
		}
	}
}

declare module 'cloudflare:workers' {
	export function waitUntil(promise: Promise<unknown>): void;
	export const env: {
		DB: D1Database;
		FILES: R2Bucket;
		TASKS_URL: string;
		GEMINI_MODEL: string;
		/** Optional override of the Gemini API origin (a gateway, or the mock used by e2e tests). */
		GEMINI_BASE_URL: string;
		OIDC_ISSUER: string;
		OIDC_CLIENT_ID: string;
		OIDC_PRIVATE_KEY?: string;
		/** Contact for push services (a URL or mailto:), sent with every push. */
		VAPID_SUBJECT: string;
		/** ES256 private key (JWK) that identifies this server to push services. */
		VAPID_PRIVATE_KEY?: string;
		GEMINI_API_KEY?: string;
		SESSION_SECRET?: string;
		SYNC_SECRET?: string;
	};
}

export {};
