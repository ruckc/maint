import { env } from 'cloudflare:workers';
import { error, redirect, type Cookies } from '@sveltejs/kit';
import { all, first, insert, newId, now, run } from './db';
import { base64url, pkce, randomToken, sha256 } from './crypto';

export type User = NonNullable<App.Locals['user']>;
const COOKIE = 'maint_session';
const SESSION_DAYS = 30;

export async function saveState(
	kind: 'login' | 'tasks',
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
	return { state, challenge, verifier };
}

/** One-time use: the state row is deleted as it is read. */
export async function takeState(kind: 'login' | 'tasks', state: string | null) {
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

type Discovery = {
	issuer: string;
	authorization_endpoint: string;
	token_endpoint: string;
	end_session_endpoint?: string;
};
let discovery: Promise<Discovery> | null = null;

/** The identity provider's endpoints, read once per isolate from its OpenID discovery document. */
function provider(): Promise<Discovery> {
	if (!env.OIDC_ISSUER || !env.OIDC_CLIENT_ID) error(500, 'Sign-in is not configured');
	discovery ??= fetch(`${env.OIDC_ISSUER}/.well-known/openid-configuration`)
		.then(async (res) => {
			if (!res.ok) throw new Error(`discovery failed: ${res.status}`);
			const d = await res.json<Discovery>();
			// A discovery document that names another issuer must not be trusted (OIDC Discovery 4.3).
			if (d.issuer !== env.OIDC_ISSUER) throw new Error('issuer mismatch in discovery document');
			return d;
		})
		.catch((e) => {
			discovery = null;
			console.error('OIDC discovery', e);
			error(502, 'The sign-in service is unavailable');
		});
	return discovery;
}

const redirectUri = (origin: string) => `${origin}/auth/callback`;
/** Bound to this sign-in attempt through the stored PKCE verifier, so no extra state is kept for it. */
const nonceFor = (verifier: string) => sha256(`nonce:${verifier}`);

export async function loginUrl(origin: string, returnTo: string | null) {
	const { authorization_endpoint } = await provider();
	const { state, challenge, verifier } = await saveState('login', null, returnTo);
	const u = new URL(authorization_endpoint);
	u.search = new URLSearchParams({
		client_id: env.OIDC_CLIENT_ID,
		redirect_uri: redirectUri(origin),
		response_type: 'code',
		scope: 'openid email profile',
		state,
		nonce: await nonceFor(verifier),
		code_challenge: challenge,
		code_challenge_method: 'S256'
	}).toString();
	return u.toString();
}

/**
 * private_key_jwt client authentication (OIDC Core 9, RFC 7523): a short-lived, single-use JWT signed
 * with this app's ES256 key. The provider holds only the public key, so no shared secret exists.
 * Without a key (a public development client) PKCE alone authenticates the request.
 */
/** Public JWK of the client-assertion key, served at /oauth/jwks.json. Never includes `d`. */
export function publicJwk(): Record<string, string> | null {
	if (!env.OIDC_PRIVATE_KEY) return null;
	const { kty, crv, x, y, kid } = JSON.parse(env.OIDC_PRIVATE_KEY) as Record<string, string>;
	return { kty, crv, x, y, kid, use: 'sig', alg: 'ES256' };
}

async function clientAssertion(audience: string): Promise<Record<string, string>> {
	if (!env.OIDC_PRIVATE_KEY) return {};
	const jwk = JSON.parse(env.OIDC_PRIVATE_KEY) as JsonWebKey & { kid?: string };
	const key = await crypto.subtle.importKey(
		'jwk',
		jwk,
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['sign']
	);
	const iat = Math.floor(Date.now() / 1000);
	const signingInput = [
		{ alg: 'ES256', typ: 'JWT', kid: jwk.kid },
		{
			iss: env.OIDC_CLIENT_ID,
			sub: env.OIDC_CLIENT_ID,
			aud: audience,
			iat,
			exp: iat + 60,
			jti: randomToken(16)
		}
	]
		.map((part) => base64url(new TextEncoder().encode(JSON.stringify(part))))
		.join('.');
	// WebCrypto returns the raw r||s signature that ES256 requires.
	const signature = await crypto.subtle.sign(
		{ name: 'ECDSA', hash: 'SHA-256' },
		key,
		new TextEncoder().encode(signingInput)
	);
	return {
		client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
		client_assertion: `${signingInput}.${base64url(signature)}`
	};
}

export type Claims = { sub: string; email: string; name?: string; picture?: string };

export async function exchangeCode(
	origin: string,
	code: string,
	verifier: string
): Promise<Claims> {
	const { token_endpoint, issuer } = await provider();
	const res = await fetch(token_endpoint, {
		method: 'POST',
		headers: { accept: 'application/json' },
		body: new URLSearchParams({
			grant_type: 'authorization_code',
			code,
			redirect_uri: redirectUri(origin),
			client_id: env.OIDC_CLIENT_ID,
			code_verifier: verifier,
			...(await clientAssertion(token_endpoint))
		})
	});
	if (!res.ok) error(400, 'Sign-in failed');
	const { id_token } = await res.json<{ id_token?: string }>();
	if (!id_token) error(400, 'Sign-in failed');
	// The ID token came straight from the provider's token endpoint over TLS, so its claims are
	// trusted without a signature check (OpenID Connect Core 3.1.3.7).
	const claims = JSON.parse(
		new TextDecoder().decode(
			Uint8Array.from(atob(id_token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')), (c) =>
				c.charCodeAt(0)
			)
		)
	) as Claims & {
		email_verified?: boolean;
		aud: string | string[];
		iss: string;
		exp: number;
		nonce?: string;
	};
	const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
	if (
		claims.iss !== issuer ||
		!audiences.includes(env.OIDC_CLIENT_ID) ||
		claims.nonce !== (await nonceFor(verifier)) ||
		!(claims.exp * 1000 > Date.now()) ||
		!claims.sub
	)
		error(400, 'Invalid sign-in response');
	// Invitations and account matching go by email, so only an address the provider vouches for is accepted.
	if (!claims.email || claims.email_verified !== true)
		error(403, 'Your email address is not verified');
	return claims;
}

/** Where to send the browser after signing out here, so the provider's session ends too; null if it has no such endpoint. */
export async function providerLogoutUrl(origin: string): Promise<string | null> {
	const { end_session_endpoint } = await provider().catch(() => ({
		end_session_endpoint: undefined
	}));
	if (!end_session_endpoint) return null;
	const u = new URL(end_session_endpoint);
	u.search = new URLSearchParams({
		client_id: env.OIDC_CLIENT_ID,
		post_logout_redirect_uri: `${origin}/`
	}).toString();
	return u.toString();
}

/** Finds or creates the user, then turns any invitations for their email into memberships. */
export async function upsertUser(p: {
	sub: string;
	email: string;
	name?: string;
	picture?: string;
}): Promise<string> {
	const email = p.email.toLowerCase();
	let user = await first<{ id: string }>(`select id from users where sub = ?`, p.sub);
	// Someone who signed in before the identity provider changed keeps their account: the verified email carries it over.
	if (!user) {
		user = await first<{ id: string }>(`select id from users where email = ?`, email);
		if (user) await run(`update users set sub = ? where id = ?`, p.sub, user.id);
	}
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
			sub: p.sub,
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
	// Things that were shared with this email address before the person had an account.
	await run(
		`insert or ignore into asset_members (asset_id, user_id, role) select asset_id, ?, role from asset_invites where email = ?`,
		user.id,
		email
	);
	await run(`delete from asset_invites where email = ?`, email);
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
		// A deep link goes straight to sign-in and comes back to the same path afterwards.
		redirect(303, url && url.pathname !== '/' ? `/auth/login${url.pathname}` : '/');
	return locals.user;
}

/** Only same-site relative paths are followed after sign-in. */
export const safeNext = (next: string | null | undefined) =>
	next && /^\/(?![/\\])/.test(next) ? next : '/';
