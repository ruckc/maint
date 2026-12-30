import { describe, expect, it } from 'vitest';
import {
	CEK_INFO,
	KEY_INFO,
	NONCE_INFO,
	encrypt,
	hkdf,
	publicKeyOf,
	unb64u,
	vapidAuthorization
} from './webpush';

const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as ArrayBuffer).toString('base64url');

/** What a browser does with a received message (RFC 8291 section 3.4, receiver side). */
async function decrypt(
	body: Uint8Array<ArrayBuffer>,
	receiver: CryptoKeyPair,
	auth: Uint8Array<ArrayBuffer>
) {
	const salt = body.slice(0, 16);
	const keyLength = body[20];
	const senderPublic = body.slice(21, 21 + keyLength);
	const receiverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', receiver.publicKey));
	const shared = new Uint8Array(
		await crypto.subtle.deriveBits(
			{
				name: 'ECDH',
				public: await crypto.subtle.importKey(
					'raw',
					senderPublic,
					{ name: 'ECDH', namedCurve: 'P-256' },
					false,
					[]
				)
			},
			receiver.privateKey,
			256
		)
	);
	const ikm = await hkdf(
		auth,
		shared,
		new Uint8Array([...enc.encode(KEY_INFO), ...receiverPublic, ...senderPublic]),
		32
	);
	const key = await crypto.subtle.importKey(
		'raw',
		await hkdf(salt, ikm, enc.encode(CEK_INFO), 16),
		'AES-GCM',
		false,
		['decrypt']
	);
	const plain = new Uint8Array(
		await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: await hkdf(salt, ikm, enc.encode(NONCE_INFO), 12) },
			key,
			body.slice(21 + keyLength)
		)
	);
	expect(plain.at(-1)).toBe(2);
	return new TextDecoder().decode(plain.slice(0, -1));
}

describe('web push', () => {
	it('derives keys as in the RFC 8291 example', async () => {
		// RFC 8291 appendix A: the shared secret, auth secret and keys of the worked example.
		const receiverPublic = unb64u(
			'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
		);
		const senderPublic = unb64u(
			'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
		);
		const ikm = await hkdf(
			unb64u('BTBZMqHH6r4Tts7J_aSIgg'),
			unb64u('kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs'),
			new Uint8Array([...enc.encode(KEY_INFO), ...receiverPublic, ...senderPublic]),
			32
		);
		expect(b64u(ikm)).toBe('S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg');
		const salt = unb64u('DGv6ra1nlYgDCS1FRnbzlw');
		expect(b64u(await hkdf(salt, ikm, enc.encode(CEK_INFO), 16))).toBe('oIhVW04MRdy2XN9CiKLxTg');
		expect(b64u(await hkdf(salt, ikm, enc.encode(NONCE_INFO), 12))).toBe('4h_95klXJ5E_qnoN');
	});

	it('encrypts a message the subscriber can read', async () => {
		const receiver = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
			'deriveBits'
		]);
		const auth = crypto.getRandomValues(new Uint8Array(16));
		const message = JSON.stringify({ title: 'Oil change is due', url: '/a/1/schedules' });
		const body = await encrypt(
			message,
			b64u(await crypto.subtle.exportKey('raw', receiver.publicKey)),
			b64u(auth)
		);
		expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
		expect(await decrypt(body, receiver, auth)).toBe(message);
	});

	it('signs a VAPID token for the push service origin', async () => {
		const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
			'sign',
			'verify'
		]);
		const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as {
			kty: string;
			crv: string;
			x: string;
			y: string;
			d: string;
		};
		const header = await vapidAuthorization(
			jwk,
			'https://fcm.googleapis.com/fcm/send/abc',
			'https://maint.ruck.io'
		);
		const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
		expect(k).toBe(publicKeyOf(jwk));
		expect(b64u(await crypto.subtle.exportKey('raw', pair.publicKey))).toBe(k);
		const [h, c, s] = token.split('.');
		const claims = JSON.parse(Buffer.from(c, 'base64url').toString()) as Record<string, unknown>;
		expect(claims.aud).toBe('https://fcm.googleapis.com');
		expect(claims.sub).toBe('https://maint.ruck.io');
		expect(
			await crypto.subtle.verify(
				{ name: 'ECDSA', hash: 'SHA-256' },
				pair.publicKey,
				Buffer.from(s, 'base64url'),
				enc.encode(`${h}.${c}`)
			)
		).toBe(true);
	});
});
