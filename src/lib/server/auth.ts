import { env } from 'cloudflare:workers';
import { error, redirect, type Cookies } from '@sveltejs/kit';
import { all, first, insert, newId, now, run } from './db';
import { pkce, randomToken, sha256 } from './crypto';

export type User = NonNullable<App.Locals['user']>;
const COOKIE = 'maint_session';
const SESSION_DAYS = 30;

export async function saveState(
	kind: 'google' | 'tasks',
	userId: string | null,
	returnTo: string | null
) {
	const { verifier, challenge } = await pkce();
	const state = randomToken(24);
	await run(
		`delete from oauth_states where created_at < ?`,
		new Date(Date.now() - 600_000).toISOString()
	);
	await insert('oauth_states', {
		state,
		kind,
		verifier,
		user_id: userId,
		return_to: returnTo,
		created_at: now()
	});
	return { state, challenge };
}

/** One-time use: the state row is deleted as it is read. */
export async function takeState(kind: 'google' | 'tasks', state: string | null) {
	if (!state) error(400, 'Missing state');
	const row = await first<{ verifier: string; user_id: string | null; return_to: string | null }>(
		`delete from oauth_states where state = ? and kind = ? and created_at > ? returning verifier, user_id, return_to`,
		state,
		kind,
		new Date(Date.now() - 600_000).toISOString()
	);
	if (!row) error(400, 'Sign-in expired, please try again');
	return row;
}

export async function googleAuthUrl(origin: string, returnTo: string | null) {
	if (!env.GOOGLE_CLIENT_ID) error(500, 'Google sign-in is not configured');
	const { state, challenge } = await saveState('google', null, returnTo);
	const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
	u.search = new URLSearchParams({
		client_id: env.GOOGLE_CLIENT_ID,
		redirect_uri: `${origin}/auth/google/callback`,
		response_type: 'code',
		scope: 'openid email profile',
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		prompt: 'select_account'
	}).toString();
	return u.toString();
}

export async function googleExchange(origin: string, code: string, verifier: string) {
	const res = await fetch('https://oauth2.googleapis.com/token', {
		method: 'POST',
		body: new URLSearchParams({
			code,
			client_id: env.GOOGLE_CLIENT_ID,
			client_secret: env.GOOGLE_CLIENT_SECRET,
			redirect_uri: `${origin}/auth/google/callback`,
			grant_type: 'authorization_code',
			code_verifier: verifier
		})
	});
	if (!res.ok) error(400, 'Google sign-in failed');
	const { id_token } = await res.json<{ id_token: string }>();
	// The ID token came straight from Google's token endpoint over TLS, so its claims are trusted
	// without a signature check (OpenID Connect Core 3.1.3.7).
	const claims = JSON.parse(
		new TextDecoder().decode(
			Uint8Array.from(atob(id_token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')), (c) =>
				c.charCodeAt(0)
			)
		)
	) as {
		sub: string;
		email: string;
		email_verified?: boolean;
		name?: string;
		picture?: string;
		aud: string;
		iss: string;
	};
	if (
		claims.aud !== env.GOOGLE_CLIENT_ID ||
		!/^(https:\/\/)?accounts\.google\.com$/.test(claims.iss)
	)
		error(400, 'Invalid Google token');
	if (!claims.email || claims.email_verified === false)
		error(403, 'Your Google email address is not verified');
	return claims;
}

/** Finds or creates the user, then turns any invitations for their email into memberships. */
export async function upsertUser(p: {
	sub: string;
	email: string;
	name?: string;
	picture?: string;
}): Promise<string> {
	const email = p.email.toLowerCase();
	let user = await first<{ id: string }>(`select id from users where google_sub = ?`, p.sub);
	if (user) {
		await run(
			`update users set email = ?, name = ?, picture = ? where id = ?`,
			email,
			p.name ?? email,
			p.picture,
			user.id
		);
	} else {
		user = { id: newId() };
		await insert('users', {
			id: user.id,
			google_sub: p.sub,
			email,
			name: p.name ?? email,
			picture: p.picture,
			created_at: now()
		});
	}
	const invites = await all<{ household_id: string; role: string }>(
		`select household_id, role from invites where email = ?`,
		email
	);
	for (const i of invites) {
		await run(
			`insert or ignore into members (household_id, user_id, role) values (?, ?, ?)`,
			i.household_id,
			user.id,
			i.role
		);
	}
	if (invites.length) await run(`delete from invites where email = ?`, email);
	return user.id;
}

export async function startSession(cookies: Cookies, userId: string) {
	const token = randomToken();
	const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
	await insert('sessions', {
		id_hash: await sha256(token),
		user_id: userId,
		expires_at: expires.toISOString()
	});
	cookies.set(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: true, expires });
}

export async function endSession(cookies: Cookies) {
	const token = cookies.get(COOKIE);
	if (token) await run(`delete from sessions where id_hash = ?`, await sha256(token));
	cookies.delete(COOKIE, { path: '/' });
}

export async function sessionUser(cookies: Cookies): Promise<User | null> {
	const token = cookies.get(COOKIE);
	if (!token) return null;
	return first<User>(
		`select u.id, u.email, u.name, u.picture from sessions s join users u on u.id = s.user_id
		 where s.id_hash = ? and s.expires_at > ?`,
		await sha256(token),
		now()
	);
}

export function requireUser(locals: App.Locals, url?: URL): User {
	if (!locals.user)
		redirect(303, url ? `/?next=${encodeURIComponent(url.pathname + url.search)}` : '/');
	return locals.user;
}

/** Only same-site relative paths are followed after sign-in. */
export const safeNext = (next: string | null | undefined) =>
	next && /^\/(?![/\\])/.test(next) ? next : '/';
