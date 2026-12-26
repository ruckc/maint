import { env } from 'cloudflare:workers';

const enc = new TextEncoder();
export const base64url = (b: ArrayBuffer | Uint8Array) => b64u(b);
const b64u = (b: ArrayBuffer | Uint8Array) =>
	btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
const unb64u = (s: string) =>
	Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

export const randomToken = (bytes = 32) => b64u(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async (s: string) =>
	b64u(await crypto.subtle.digest('SHA-256', enc.encode(s)));

function secret(): string {
	const s = env.SESSION_SECRET;
	if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set to at least 32 characters');
	return s;
}

let key: Promise<CryptoKey> | null = null;
const aesKey = () =>
	(key ??= crypto.subtle
		.digest('SHA-256', enc.encode('maint-token-encryption:' + secret()))
		.then((raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])));

/** AES-256-GCM, used for third-party tokens at rest in D1. */
export async function seal(plain: string): Promise<string> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ct = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv },
		await aesKey(),
		enc.encode(plain)
	);
	return `${b64u(iv)}.${b64u(ct)}`;
}

export async function unseal(sealed: string): Promise<string> {
	const [iv, ct] = sealed.split('.');
	const pt = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: unb64u(iv) },
		await aesKey(),
		unb64u(ct)
	);
	return new TextDecoder().decode(pt);
}

export const pkce = async () => {
	const verifier = randomToken(48);
	return { verifier, challenge: await sha256(verifier) };
};
