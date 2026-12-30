import { env } from 'cloudflare:workers';
import { dev } from '$app/env';
import { all, run } from './db';
import { encrypt, publicKeyOf, vapidAuthorization } from './webpush';

/** Push notifications to the devices people enabled them on. Never throws: a push is best effort. */
export type PushMessage = {
	title: string;
	body?: string;
	/** Path to open when the notification is tapped. */
	url: string;
	/** Notifications with the same tag replace each other on the device. */
	tag?: string;
};

const vapidKey = () =>
	env.VAPID_PRIVATE_KEY
		? (JSON.parse(env.VAPID_PRIVATE_KEY) as {
				kty: string;
				crv: string;
				x: string;
				y: string;
				d: string;
			})
		: null;

/** The key a browser subscribes with, or null when push is not configured. */
export const pushPublicKey = () => {
	const key = vapidKey();
	return key ? publicKeyOf(key) : null;
};

/** Subscriptions are only ever posted to a browser vendor's push service, never an arbitrary URL. */
const PUSH_HOSTS =
	/(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
export function allowedEndpoint(endpoint: string): boolean {
	try {
		const u = new URL(endpoint);
		if (dev && u.hostname === 'localhost') return true;
		return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname);
	} catch {
		return false;
	}
}

export async function sendPush(userIds: (string | null | undefined)[], message: PushMessage) {
	const key = vapidKey();
	const ids = [...new Set(userIds.filter((u): u is string => !!u))];
	if (!key || !ids.length) return;
	try {
		const subs = await all<{ id: string; endpoint: string; p256dh: string; auth: string }>(
			`select id, endpoint, p256dh, auth from push_subscriptions where user_id in (${ids.map(() => '?').join(',')})`,
			...ids
		);
		await Promise.all(
			subs.map(async (s) => {
				try {
					if (!allowedEndpoint(s.endpoint)) return;
					const res = await fetch(s.endpoint, {
						method: 'POST',
						headers: {
							authorization: await vapidAuthorization(key, s.endpoint, env.VAPID_SUBJECT),
							'content-encoding': 'aes128gcm',
							'content-type': 'application/octet-stream',
							ttl: '86400',
							urgency: 'normal'
						},
						body: await encrypt(JSON.stringify(message), s.p256dh, s.auth)
					});
					// The browser dropped this subscription: forget it.
					if (res.status === 404 || res.status === 410)
						await run(`delete from push_subscriptions where id = ?`, s.id);
					else if (!res.ok) console.error('push rejected', res.status, new URL(s.endpoint).host);
				} catch (e) {
					console.error('push failed', e);
				}
			})
		);
	} catch (e) {
		console.error('push failed', e);
	}
}

/** Everyone who can see a thing: the members of its household. */
export const watchers = async (assetId: string) =>
	(
		await all<{ user_id: string }>(
			`select m.user_id from members m join assets a on a.household_id = m.household_id where a.id = ?`,
			assetId
		)
	).map((m) => m.user_id);
