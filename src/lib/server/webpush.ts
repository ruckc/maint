/**
 * Web Push without a library: message encryption (RFC 8291, aes128gcm content coding of RFC 8188)
 * and VAPID authentication (RFC 8292), on WebCrypto. No I/O here, so it can be tested directly.
 */
type Bytes = Uint8Array<ArrayBuffer>;
const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) =>
	btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
export const unb64u = (s: string): Bytes =>
	Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const concat = (...parts: Bytes[]): Bytes => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
};

/** HKDF (extract and one expand block, which covers every length used here). */
export async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
	const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
	return new Uint8Array(
		await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8)
	);
}

export const KEY_INFO = 'WebPush: info\0';
export const CEK_INFO = 'Content-Encoding: aes128gcm\0';
export const NONCE_INFO = 'Content-Encoding: nonce\0';

/** Encrypts a message for one subscription. `p256dh` and `auth` are the subscription's keys, base64url. */
export async function encrypt(payload: string, p256dh: string, auth: string): Promise<Bytes> {
	const receiverPublic = unb64u(p256dh);
	const receiverKey = await crypto.subtle.importKey(
		'raw',
		receiverPublic,
		{ name: 'ECDH', namedCurve: 'P-256' },
		false,
		[]
	);
	const sender = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
		'deriveBits'
	]);
	const senderPublic = new Uint8Array(await crypto.subtle.exportKey('raw', sender.publicKey));
	const shared = new Uint8Array(
		await crypto.subtle.deriveBits(
			// Workers types call the field `$public`; the WebCrypto name is `public`.
			{ name: 'ECDH', public: receiverKey },
			sender.privateKey,
			256
		)
	);
	const ikm = await hkdf(
		unb64u(auth),
		shared,
		concat(enc.encode(KEY_INFO), receiverPublic, senderPublic),
		32
	);
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const cek = await hkdf(salt, ikm, enc.encode(CEK_INFO), 16);
	const nonce = await hkdf(salt, ikm, enc.encode(NONCE_INFO), 12);
	const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
	// A single record: the message followed by the last-record delimiter.
	const cipher = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv: nonce },
			key,
			concat(enc.encode(payload), new Uint8Array([2]))
		)
	);
	const header = new Uint8Array(21 + senderPublic.length);
	header.set(salt, 0);
	new DataView(header.buffer).setUint32(16, 4096);
	header[20] = senderPublic.length;
	header.set(senderPublic, 21);
	return concat(header, cipher);
}

type EcJwk = { kty: string; crv: string; x: string; y: string; d?: string };

/** The application server key a browser subscribes with: the uncompressed P-256 point, base64url. */
export const publicKeyOf = (jwk: EcJwk) =>
	b64u(concat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));

/** The `Authorization` header that identifies this server to a push service. */
export async function vapidAuthorization(jwk: EcJwk, endpoint: string, subject: string) {
	const key = await crypto.subtle.importKey(
		'jwk',
		{ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d },
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['sign']
	);
	const input = [
		{ typ: 'JWT', alg: 'ES256' },
		{ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }
	]
		.map((part) => b64u(enc.encode(JSON.stringify(part))))
		.join('.');
	const signature = await crypto.subtle.sign(
		{ name: 'ECDSA', hash: 'SHA-256' },
		key,
		enc.encode(input)
	);
	return `vapid t=${input}.${b64u(signature)}, k=${publicKeyOf(jwk)}`;
}
